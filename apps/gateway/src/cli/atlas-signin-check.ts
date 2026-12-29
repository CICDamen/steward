#!/usr/bin/env node
// Atlas sign-in test for add-atlas-sync task 1.1. Not part of the gateway: it doesn't touch
// gateway.db and adds no tool. It only lists Atlas's tools and, with --read, reads my task list
// (only the size of the answer is printed). Tokens are shown as fingerprints, never in full.
//
// On the laptop (the address is never committed to this repo):
//   ATLAS_URL=https://<atlas mcp url> pnpm --filter @steward/gateway check:atlas sign-in
//   ... check [--read] | refresh | status
// In the gateway pod, with a state file from a second, separate laptop sign-in:
//   kubectl -n steward exec -i deploy/gateway -- node dist/cli/atlas-signin-check.js import < atlas-pod-state.json
//   kubectl -n steward exec deploy/gateway -- node dist/cli/atlas-signin-check.js check --read
// See docs/spike-atlas-signin.md for the full procedure and where to record the results.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type ConnectReport,
  DEFAULT_REDIRECT_PORT,
  NeedsSignInError,
  connectAndList,
  describeState,
  forceRefresh,
  loadState,
  saveState,
  signIn,
  type SpikeState,
} from "./atlas-spike.js";

const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(name);
const option = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const inPod = existsSync(process.env.GATEWAY_DB ?? "/data/gateway.db");
const statePath = resolve(option("--state") ?? process.env.ATLAS_STATE ?? (inPod ? "/data/atlas-spike-state.json" : "atlas-spike-state.json"));

function print(obj: unknown) {
  console.log(JSON.stringify(obj, null, 2));
}

function printConnect(r: ConnectReport) {
  print(r);
  const refreshed = r.tokenSaves > 0;
  console.log(
    `\nRESULT: connected. ${refreshed ? "The SDK refreshed the sign-in during this run" : "The saved access token was accepted"}` +
      `${r.before.expired ? " (it had expired by this machine's clock)" : ""}; ${r.tools.length} tools listed` +
      `${r.read ? `; ${r.read.tool} ${r.read.ok ? "answered" : "returned an error"} (${r.read.bytes} bytes)` : ""}.`,
  );
}

async function main(): Promise<number> {
  switch (command) {
    case "sign-in": {
      const atlasUrl = process.env.ATLAS_URL;
      if (!atlasUrl) {
        console.error("Set ATLAS_URL to Atlas's MCP address. Keep it out of the repo and shell history files.");
        return 2;
      }
      if (inPod) {
        console.error("Sign in on the laptop; the pod has no browser. Then use `import` in the pod.");
        return 2;
      }
      const port = Number(process.env.ATLAS_REDIRECT_PORT ?? DEFAULT_REDIRECT_PORT);
      await signIn({
        path: statePath,
        atlasUrl,
        port,
        clientId: process.env.ATLAS_CLIENT_ID,
        openUrl: (u) => console.log(`Open this URL in your browser and sign in to Atlas:\n\n${u.href}\n`),
      });
      print(describeState(loadState(statePath)));
      console.log(`\nRESULT: signed in. State written to ${statePath} (mode 0600). Next: check --read.`);
      return 0;
    }
    case "check":
      printConnect(await connectAndList(statePath, { read: flag("--read") }));
      return 0;
    case "refresh": {
      const r = await forceRefresh(statePath);
      print(r);
      console.log(`\nRESULT: refreshed. Refresh token ${r.refreshTokenRotated ? "was replaced (rotation): the new one is saved" : "stayed the same"}.`);
      return 0;
    }
    case "status":
      print(describeState(loadState(statePath)));
      return 0;
    case "import": {
      // Reads a state file on stdin, so the pod needs neither a shell nor tar.
      const s = JSON.parse(readFileSync(0, "utf8")) as SpikeState;
      if (!s.tokens?.refresh_token) {
        console.error("That state has no refresh token.");
        return 2;
      }
      saveState(statePath, s);
      print(describeState(s));
      console.log(`\nRESULT: imported to ${statePath}. Delete the copy on the laptop.`);
      return 0;
    }
    default:
      console.error("Usage: atlas-signin-check <sign-in | check [--read] | refresh | status | import> [--state <file>]");
      return 2;
  }
}

try {
  process.exitCode = await main();
} catch (e) {
  if (e instanceof NeedsSignInError) {
    console.error(`RESULT: needs sign-in. ${e.message}`);
    process.exitCode = 3;
  } else {
    const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
    console.error(`RESULT: failed. ${e instanceof Error ? `${e.name}: ${e.message}${cause}` : String(e)}`);
    process.exitCode = 1;
  }
}
