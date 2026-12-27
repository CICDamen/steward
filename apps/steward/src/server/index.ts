import { mkdirSync } from "node:fs";
import { serve } from "@hono/node-server";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ConfigError, loadConfig } from "@steward/config";
import { localDate } from "@steward/shared";
import { missingCredentials } from "./agent/credentials.js";
import type { AgentRuntime } from "./agent/options.js";
import type { QueryFn } from "./agent/runner.js";
import { createServer } from "./app.js";
import { needsCatchUp, runBrief } from "./brief.js";
import { checkConflicts } from "./conflicts.js";
import { openDb } from "./db.js";
import { createGatewayClient } from "./gateway.js";
import { runRetention } from "./retention.js";
import { startScheduler } from "./scheduler.js";
import { withOwnerEmails } from "./owner.js";
import { createStore } from "./store.js";

function main(): void {
  let config;
  try {
    config = withOwnerEmails(loadConfig(), process.env);
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : `cannot load config: ${String(e)}`);
    process.exit(1);
  }
  const dataDir = process.env.STEWARD_DATA ?? "/data";
  const claudeConfigDir = `${dataDir}/claude`;
  const workDir = `${dataDir}/work`;
  mkdirSync(claudeConfigDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });

  const callerToken = process.env.STEWARD_CALLER_TOKEN?.trim() ?? "";
  const missing = [...missingCredentials(config.model.auth, process.env), ...(callerToken ? [] : ["STEWARD_CALLER_TOKEN"])];

  const db = openDb(`${dataDir}/steward.db`);
  const store = createStore(db);
  const runtime: AgentRuntime = { config, callerToken, claudeConfigDir, workDir };
  const gateway = createGatewayClient({ url: config.gateway.url, callerToken });
  const queryFn = query as QueryFn;
  const log = (m: string) => console.error(m);

  const app = createServer({
    db,
    store,
    config,
    runtime,
    queryFn,
    gateway,
    log,
    readinessProblems: () => [...missing],
    uiDir: process.env.STEWARD_UI_DIR ?? new URL("../../public", import.meta.url).pathname,
  });
  serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000), hostname: "0.0.0.0" }, (info) =>
    console.log(`steward listening on :${info.port}`),
  );
  if (missing.length > 0) console.error(`not ready, missing settings: ${missing.join(", ")}`);

  const briefDeps = { db, store, gateway, runtime, queryFn, log };
  startScheduler(
    config,
    {
      brief: (date) => runBrief(briefDeps, date),
      conflicts: () => checkConflicts({ db, gateway, config }),
      retention: () => log(`retention: ${JSON.stringify(runRetention(db, claudeConfigDir, config.retention.chatDays))}`),
      startup: async () => {
        const date = needsCatchUp(db, config, Date.now());
        if (date) {
          log(`brief for ${date} missed; catching up`);
          await runBrief(briefDeps, date);
        } else {
          log(`no brief catch-up needed (${localDate(Date.now(), config.timezone)})`);
        }
      },
    },
    log,
  );
}

main();
