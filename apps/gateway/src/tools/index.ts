import type { StewardConfig } from "@steward/config";
import type { ToolDef } from "../registry.js";
import { type DB, audit } from "../db.js";
import type { GatewaySecrets } from "../secrets.js";
import { calendarApi, chatApi, gmailApi, oauthClient } from "./google/adapters.js";
import { calendarTool } from "./google/calendar.js";
import { createDraftStore } from "./google/drafts.js";
import { MAIL_GUARD_DENIED, gmailClient } from "./google/gmail-transport.js";
import { chatReplyCandidatesTool } from "./google/chat-reply.js";
import { chatTool } from "./google/chat.js";
import { mailTool } from "./google/mail.js";
import { draftReplyTool, replyCandidatesTool, sentReplyTool, threadReadTool } from "./google/reply.js";

/**
 * All gateway tools. Without Google credentials there are none (and the gateway is not ready).
 * The reply-draft tools exist only while drafting is enabled.
 */
export function buildTools(config: StewardConfig, secrets: Partial<GatewaySecrets>, db: DB): ToolDef[] {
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
  const tools = [calendarTool(config, calendarApi(auth)), mailTool(config, mail)];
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
