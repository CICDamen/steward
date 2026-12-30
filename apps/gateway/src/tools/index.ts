import type { StewardConfig } from "@steward/config";
import { createAtlasClient } from "../atlas/client.js";
import { AtlasCredentials, type AtlasSecret } from "../atlas/credential.js";
import type { ToolDef } from "../registry.js";
import { type DB, audit } from "../db.js";
import type { GatewaySecrets } from "../secrets.js";
import { calendarApi, chatApi, gmailApi, oauthClient } from "./google/adapters.js";
import { CALENDAR_GUARD_DENIED, calendarClient } from "./google/calendar-transport.js";
import { calendarTool } from "./google/calendar.js";
import { createDraftStore } from "./google/drafts.js";
import { MAIL_GUARD_DENIED, gmailClient } from "./google/gmail-transport.js";
import { chatReplyCandidatesTool } from "./google/chat-reply.js";
import { chatTool } from "./google/chat.js";
import { mailTool } from "./google/mail.js";
import { createBlockStore, timeBlockTools } from "./google/time-blocks.js";
import { draftReplyTool, replyCandidatesTool, sentReplyTool, threadReadTool } from "./google/reply.js";
import { atlasTools } from "./atlas.js";

/**
 * All gateway tools. The Atlas tools exist only while Atlas sync is enabled; without a valid Atlas
 * sign-in they answer `auth_expired` and everything else keeps working.
 */
export function buildTools(config: StewardConfig, secrets: Partial<GatewaySecrets>, db: DB, atlasSecret?: AtlasSecret): ToolDef[] {
  const atlas =
    config.atlas.enabled && config.atlas.url
      ? atlasTools(createAtlasClient({ url: config.atlas.url, credentials: new AtlasCredentials(db, atlasSecret), db }))
      : [];
  return [...googleTools(config, secrets, db), ...atlas];
}

/**
 * The Google tools. Without Google credentials there are none (and the gateway is not ready).
 * The reply-draft tools exist only while drafting is enabled, and the time block tools while time blocking is.
 */
function googleTools(config: StewardConfig, secrets: Partial<GatewaySecrets>, db: DB): ToolDef[] {
  const { googleClientId, googleClientSecret, googleRefreshToken } = secrets;
  if (!googleClientId || !googleClientSecret || !googleRefreshToken) return [];
  const auth = oauthClient(googleClientId, googleClientSecret, googleRefreshToken);
  const drafts = createDraftStore(db);
  const gmail = gmailClient(auth, {
    stewardDraftIds: drafts.draftIds,
    onDenied: (method, reason) =>
      audit(db, { kind: "egress_refused", decision: "reject", reason: MAIL_GUARD_DENIED, detail: `gmail ${method} ${reason}` }),
  });
  const mail = gmailApi(gmail);
  const blocks = createBlockStore(db);
  const calendar = calendarApi(
    calendarClient(auth, {
      blockEventIds: blocks.eventIds,
      onDenied: (method, reason) =>
        audit(db, { kind: "egress_refused", decision: "reject", reason: CALENDAR_GUARD_DENIED, detail: `calendar ${method} ${reason}` }),
    }),
  );
  const tools = [calendarTool(config, calendar, Date.now, blocks.blockOf), mailTool(config, mail)];
  if (config.timeBlocks.enabled) tools.push(...timeBlockTools(config, calendar, blocks));
  if (config.drafts.enabled) {
    tools.push(
      replyCandidatesTool(config, mail),
      threadReadTool(config, mail),
      draftReplyTool(config, mail, drafts),
      sentReplyTool(config, mail, drafts),
    );
  }
  if (config.google.chat.enabled) {
    const chat = chatApi(auth);
    tools.push(chatTool(config, chat));
    if (config.drafts.enabled && config.drafts.chat) tools.push(chatReplyCandidatesTool(config, chat));
  }
  return tools;
}
