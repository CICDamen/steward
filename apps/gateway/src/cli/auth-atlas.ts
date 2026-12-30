#!/usr/bin/env node
// One-time local helper: signs in to Atlas in the browser and writes the gateway-atlas Secret's value.
// Run on your laptop, not in the cluster:
//   ATLAS_URL=... pnpm --filter @steward/gateway auth:atlas
// ATLAS_URL is Atlas's MCP address, the value of the STEWARD_ATLAS_URL Secret. The sign-in is written to a file
// (mode 0600) and never printed.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ATLAS_CREDENTIAL_VAR, CLIENT_NAME } from "../atlas/credential.js";
import { DEFAULT_REDIRECT_PORT, fingerprint, signInToAtlas } from "../atlas/sign-in.js";

const atlasUrl = process.env.ATLAS_URL;
const outFile = resolve(process.env.OUT_FILE ?? "atlas-credential.json");
if (!atlasUrl) {
  console.error("Set ATLAS_URL to Atlas's MCP address (the STEWARD_ATLAS_URL Secret). Keep it out of this repo and your shell history.");
  process.exit(2);
}

try {
  const secret = await signInToAtlas({
    atlasUrl,
    port: Number(process.env.ATLAS_REDIRECT_PORT ?? DEFAULT_REDIRECT_PORT),
    clientId: process.env.ATLAS_CLIENT_ID,
    openUrl: (u) => console.log(`Open this URL in your browser and sign in to Atlas. Atlas will show the client as "${CLIENT_NAME}".\n\n${u.href}\n`),
    onStrayCallback: (got, expected) =>
      console.error(`Ignored a callback for another sign-in (state ${got ? fingerprint(got) : "missing"}, expected ${fingerprint(expected)}). Still waiting.`),
  });
  writeFileSync(outFile, JSON.stringify(secret), { mode: 0o600 });
} catch (e) {
  console.error(`Sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

console.log(`Sign-in written to ${outFile} (mode 0600).

Create the gateway Secret (the value is read from the file, not your shell history):

  kubectl -n steward create secret generic gateway-atlas \\
    --from-file=${ATLAS_CREDENTIAL_VAR}=${outFile}

Then delete ${outFile}. Use this sign-in only for the gateway: Atlas replaces the refresh token at
each refresh, so a second user of the same sign-in would log the gateway out. A new Secret
replaces what the gateway refreshed, so after a new sign-in update the Secret and restart the gateway.`);
