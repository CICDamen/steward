#!/usr/bin/env node
// One-time local helper: obtains a Google refresh token with the loopback redirect flow.
// Run on your laptop, not in the cluster:
//   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... pnpm --filter @steward/gateway auth:google
// The refresh token is written to a file (mode 0600) and never printed.
import { writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { REQUESTED_SCOPES, missingScopes, subjectOf, unexpectedScopes } from "./scopes.js";

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const outFile = resolve(process.env.OUT_FILE ?? "google-refresh-token");
if (!clientId || !clientSecret) {
  console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Desktop app OAuth client).");
  process.exit(2);
}

const server = http.createServer();
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
const client = new OAuth2Client({ clientId, clientSecret, redirectUri });
const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
const state = crypto.randomUUID();
const url = client.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: [...REQUESTED_SCOPES],
  state,
  code_challenge: codeChallenge!,
  code_challenge_method: CodeChallengeMethod.S256,
});
console.log(`Open this URL in your browser and sign in with the Workspace account steward should read:\n\n${url}\n`);

const code = await new Promise<string>((resolveCode, reject) => {
  server.on("request", (req, res) => {
    const u = new URL(req.url ?? "/", redirectUri);
    if (u.pathname !== "/callback") return void res.writeHead(404).end();
    const err = u.searchParams.get("error");
    const c = u.searchParams.get("code");
    if (err || !c || u.searchParams.get("state") !== state) {
      res.writeHead(400, { "content-type": "text/plain" }).end("Authorization failed; see the terminal.");
      return reject(new Error(err ?? "missing code or state mismatch"));
    }
    res.writeHead(200, { "content-type": "text/plain" }).end("Done. You can close this tab.");
    resolveCode(c);
  });
});
server.close();

const { tokens } = await client.getToken({ code, codeVerifier });
if (!tokens.refresh_token) {
  console.error("Google returned no refresh token. Remove steward's access at myaccount.google.com/permissions and retry.");
  process.exit(1);
}
const granted = tokens.scope ?? "";
const extra = unexpectedScopes(granted);
if (extra.length > 0) {
  console.error(`Refusing: Google granted scopes steward does not request: ${extra.join(", ")}`);
  process.exit(1);
}
writeFileSync(outFile, tokens.refresh_token, { mode: 0o600 });

const missing = missingScopes(granted);
const sub = subjectOf(tokens.id_token);
console.log(`Refresh token written to ${outFile} (mode 0600). Granted scopes: read-only, plus Gmail compose for drafts and events on my own calendars for time blocks.`);
if (missing.length > 0) {
  console.log(`\nNot granted (admin policy?): ${missing.join(", ")}`);
  if (missing.some((s) => s.includes("/chat."))) console.log("If Chat is blocked, set google.chat.enabled: false in steward.yaml.");
}
if (sub) console.log(`\nFor @mention detection, set in steward.yaml:\n  google:\n    chat:\n      selfUserId: users/${sub}`);
console.log(`
Create the gateway Secret (the token is read from the file, not your shell history):

  kubectl -n steward create secret generic gateway-google \\
    --from-literal=GOOGLE_CLIENT_ID='${clientId}' \\
    --from-literal=GOOGLE_CLIENT_SECRET="$GOOGLE_CLIENT_SECRET" \\
    --from-file=GOOGLE_REFRESH_TOKEN=${outFile}

Then delete ${outFile}.`);
