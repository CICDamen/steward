import type { StewardConfig } from "@steward/config";
import type { ToolDef } from "../registry.js";
import { type DB, audit } from "../db.js";
import type { GatewaySecrets } from "../secrets.js";
import { calendarApi, chatApi, gmailApi, oauthClient } from "./google/adapters.js";
import { calendarTool } from "./google/calendar.js";
import { createDraftStore } from "./google/drafts.js";
import { MAIL_GUARD_DENIED, gmailClient } from "./google/gmail-transport.js";
import { chatTool } from "./google/chat.js";
import { mailTool } from "./google/mail.js";

/** All gateway tools. Without Google credentials there are none (and the gateway is not ready). */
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
  const tools = [calendarTool(config, calendarApi(auth)), mailTool(config, gmailApi(gmail))];
  if (config.google.chat.enabled) tools.push(chatTool(config, chatApi(auth)));
  return tools;
}
