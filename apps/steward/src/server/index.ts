import { mkdirSync } from "node:fs";
import { serve } from "@hono/node-server";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ConfigError, loadConfig } from "@steward/config";
import { localDate } from "@steward/shared";
import { missingCredentials } from "./agent/credentials.js";
import type { AgentRuntime } from "./agent/options.js";
import type { QueryFn } from "./agent/runner.js";
import { createServer } from "./app.js";
import { createAuth, loadSessionSecret, loginFromEnv } from "./auth.js";
import { createAuditLog } from "./audit/log.js";
import { recordJob } from "./audit/record.js";
import { runCapture, sweepCaptureDir } from "./capture.js";
import { type BriefOutcome, needsCatchUp, runBrief } from "./brief.js";
import { conflictCheckJob, createGoogleSigninAlert, timeBlocksJob } from "./calendar-jobs.js";
import { openDb } from "./db.js";
import { type DraftTrigger, closeInterruptedRuns, pruneDraftRuns, runDrafts } from "./drafts.js";
import { createGatewayClient } from "./gateway.js";
import { runRetention } from "./retention.js";
import { startScheduler } from "./scheduler.js";
import { learnFromSent } from "./learn.js";
import { createStore } from "./store.js";
import { createTaskStore } from "./tasks.js";
import { createTimeBlocks, debounce } from "./time-blocks.js";
import { atlasSyncJob, createAtlasSync } from "./atlas-sync.js";
import { createSigninAlert } from "./signin-alert.js";
import { createStyleStore, pruneStyle } from "./style.js";

function main(): void {
  let config;
  try {
    config = loadConfig();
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
  const appToken = process.env.STEWARD_APP_TOKEN?.trim();
  if ((config.timeBlocks.enabled || config.atlas.enabled) && !appToken) missing.push("STEWARD_APP_TOKEN");

  let login;
  try {
    login = loginFromEnv(process.env);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  const auth = login ? createAuth(login.username, login.password, loadSessionSecret(`${dataDir}/session.key`)) : null;
  if (!auth) console.error("STEWARD_APP_USERNAME and STEWARD_APP_PASSWORD are not set: the app opens without signing in");

  const db = openDb(`${dataDir}/steward.db`);
  const store = createStore(db);
  const audit = createAuditLog(db);
  const orphans = audit.closeOrphans();
  if (orphans.runs + orphans.jobs > 0) console.error(`audit: closed ${orphans.runs} runs and ${orphans.jobs} jobs left open as aborted`);
  const runtime: AgentRuntime = { config, callerToken, claudeConfigDir, workDir };
  const gateway = createGatewayClient({ url: config.gateway.url, callerToken, appToken });
  const queryFn = query as QueryFn;
  const log = (m: string) => console.error(m);

  const tasks = createTaskStore(db);
  const briefDeps = { db, store, tasks, audit, gateway, runtime, queryFn, log };
  const style = createStyleStore(db);
  if (closeInterruptedRuns(db) > 0) log("drafts: closed a run left open by a restart");
  const learn = () =>
    learnFromSent({ db, style, gateway, audit, runtime, queryFn, log }).then((r) => log(`learn: ${JSON.stringify(r)}`));
  const draftDeps = { db, audit, gateway, runtime, queryFn, style, learn, log };
  const draftsJob = (trigger: DraftTrigger) =>
    recordJob(audit, "drafts", null, () => runDrafts(draftDeps, trigger), (r) => ({
      outcome: r !== "busy" && r.status === "failed" ? "error" : "ok",
      detail: r === "busy" ? "busy" : (r.error ?? `${r.items.filter((i) => i.outcome !== "skipped").length} drafts`),
    }), log);
  const briefJob = (date: string) =>
    recordJob(audit, "brief", null, () => runBrief(briefDeps, date), (r: BriefOutcome) => ({
      outcome: r === "failed" ? "error" : "ok",
      detail: r,
    }), log);
  const captureDir = `${dataDir}/capture`;
  sweepCaptureDir(captureDir);
  const blocks = config.timeBlocks.enabled ? createTimeBlocks({ db, config, tasks, gateway }) : null;
  const signinAlert = createGoogleSigninAlert({ db, gateway, log });
  const blocksJob = blocks ? () => timeBlocksJob({ audit, alert: signinAlert, log, blocks }) : undefined;
  const atlas = config.atlas.enabled ? createAtlasSync({ db, tasks, gateway, ownerEmails: config.owner.emails }) : null;
  const atlasSigninAlert = createSigninAlert({ db, gateway, key: "atlas_signin_alerted", template: "atlas_signin", name: "atlas sign-in", log });
  const atlasJob = atlas ? atlasSyncJob(audit, atlas, log, atlasSigninAlert) : undefined;
  const captureDeps = { tasks, audit, runtime, queryFn, captureDir, log };
  const app = createServer({
    db,
    store,
    audit,
    config,
    runtime,
    queryFn,
    gateway,
    briefJob,
    style,
    draftsJob,
    timeBlocks:
      blocks && blocksJob
        ? { blocks, sync: blocksJob, changed: debounce(() => void blocksJob().catch((e: unknown) => log(`time blocks job failed: ${String(e)}`)), 5000) }
        : undefined,
    atlas: atlas ?? undefined,
    atlasJob,
    capture: (input, abort) => runCapture(captureDeps, input, abort),
    log,
    auth,
    readinessProblems: () => [...missing],
    uiDir: process.env.STEWARD_UI_DIR ?? new URL("../../public", import.meta.url).pathname,
  });
  serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000), hostname: "0.0.0.0" }, (info) =>
    console.log(`steward listening on :${info.port}`),
  );
  if (missing.length > 0) console.error(`not ready, missing settings: ${missing.join(", ")}`);

  startScheduler(
    config,
    {
      brief: briefJob,
      drafts: () => draftsJob("schedule"),
      ...(blocksJob ? { timeBlocks: blocksJob } : {}),
      ...(atlasJob ? { atlasSync: atlasJob } : {}),
      conflicts: () => conflictCheckJob({ audit, alert: signinAlert, log, db, gateway, config }),
      retention: () =>
        recordJob(
          audit,
          "retention",
          null,
          () => ({
            ...runRetention(db, claudeConfigDir, config.retention),
            draftRuns: pruneDraftRuns(db, config.drafts.retentionDays),
            style: pruneStyle(db, config.drafts.retentionDays),
          }),
          undefined,
          log,
        ).then((r) =>
          log(`retention: ${JSON.stringify(r)}`),
        ),
      startup: async () => {
        const date = needsCatchUp(db, config, Date.now());
        if (date) {
          log(`brief for ${date} missed; catching up`);
          await briefJob(date);
        } else {
          log(`no brief catch-up needed (${localDate(Date.now(), config.timezone)})`);
        }
      },
    },
    log,
  );
}

main();
