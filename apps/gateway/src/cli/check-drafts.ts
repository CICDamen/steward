#!/usr/bin/env node
// Checks steward's draft edit detection against Gmail, from inside the gateway pod:
//   kubectl -n steward exec deploy/gateway -- node dist/cli/check-drafts.js
// For each open draft record it prints the thread ID and match, differs, gone or error. No mail content.
//   kubectl -n steward exec deploy/gateway -- node dist/cli/check-drafts.js --fixture <threadId>
// prints one draft as a test fixture: its content hash and MIME structure with body data, without
// addresses, subject or any other header. Use it only on a draft for a test mail you wrote yourself.
import Database from "better-sqlite3";
import { readSecrets } from "../secrets.js";
import { gmailApi, oauthClient } from "../tools/google/adapters.js";
import { type DraftRecordRow, checkDrafts, redactPayload } from "../tools/google/draft-check.js";
import { gmailClient } from "../tools/google/gmail-transport.js";

const { secrets } = readSecrets();
if (!secrets.googleClientId || !secrets.googleClientSecret || !secrets.googleRefreshToken) {
  console.error("Google credentials are missing; run this inside the gateway pod.");
  process.exit(2);
}
const db = new Database(process.env.GATEWAY_DB ?? "/data/gateway.db", { readonly: true, fileMustExist: true });
const rows = db.prepare("SELECT thread_id, draft_id, content_hash FROM reply_drafts WHERE resolved = 0 ORDER BY created_at").all() as DraftRecordRow[];
const auth = oauthClient(secrets.googleClientId, secrets.googleClientSecret, secrets.googleRefreshToken);
const api = gmailApi(
  gmailClient(auth, {
    stewardDraftIds: () => rows.map((r) => r.draft_id),
    onDenied: (method, reason) => console.error(`mail guard refused ${method}: ${reason}`),
  }),
);

const i = process.argv.indexOf("--fixture");
if (i >= 0) {
  const threadId = process.argv[i + 1];
  const row = rows.find((r) => r.thread_id === threadId);
  if (!row) {
    console.error("No open draft record for that thread.");
    process.exit(1);
  }
  const msg = await api.getDraftMessage(row.draft_id);
  console.log(JSON.stringify({ contentHash: row.content_hash, payload: redactPayload(msg.payload) }, null, 2));
} else {
  const results = await checkDrafts(rows, api);
  for (const r of results) console.log(`${r.threadId}\t${r.result}`);
  const counts = results.reduce<Record<string, number>>((acc, r) => ((acc[r.result] = (acc[r.result] ?? 0) + 1), acc), {});
  console.log(`\n${results.length} open drafts: ${JSON.stringify(counts)}`);
  console.log('"differs" on a draft you never touched means edit detection is wrong; send the --fixture output for it.');
}
