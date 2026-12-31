import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { type Auth, authRoutes, requireSession } from "./auth.js";
import { auditRoutes } from "./audit/routes.js";
import { type ChatDeps, chatRoutes } from "./chat.js";
import { draftRoutes } from "./drafts-routes.js";
import type { DraftTrigger } from "./drafts.js";
import { type RouteDeps, appRoutes } from "./routes.js";
import { type TaskRouteDeps, taskRoutes } from "./tasks-routes.js";
import { createTaskStore } from "./tasks.js";
import { type StyleStore, createStyleStore } from "./style.js";

export interface ServerDeps extends ChatDeps, RouteDeps {
  /** Names of missing settings; empty when ready. Never values. */
  readinessProblems: () => string[];
  /** Writing-style memory; defaults to one on `db`. */
  style?: StyleStore;
  /** Starts a reply drafting run, as the scheduler does. */
  draftsJob?: (trigger: DraftTrigger) => Promise<unknown>;
  /** Turns a capture into draft tasks; absent in tests that don't capture. */
  capture?: TaskRouteDeps["capture"];
  /** Calendar time for tasks; absent while it is off. */
  timeBlocks?: TaskRouteDeps["timeBlocks"];
  /** Atlas sync; absent while it is off. */
  atlas?: TaskRouteDeps["atlas"];
  atlasJob?: TaskRouteDeps["atlasJob"];
  /** App password check and sessions; absent when no password is set. */
  auth?: Auth | null;
  /** Built UI (vite output); omitted in API-only tests. */
  uiDir?: string | undefined;
}

export function createServer(deps: ServerDeps): Hono {
  const app = new Hono();
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/readyz", (c) => {
    const missing = deps.readinessProblems();
    try {
      deps.db.prepare("SELECT 1").get();
    } catch {
      missing.push("database");
    }
    return missing.length === 0 ? c.json({ ready: true }) : c.json({ ready: false, missing }, 503);
  });
  const session = { auth: deps.auth ?? null, ...(deps.now ? { now: deps.now } : {}) };
  app.use("/api/*", requireSession(session));
  app.route("/api/auth", authRoutes(session));
  app.route("/api", chatRoutes(deps));
  app.route("/api", appRoutes(deps));
  app.route("/api/audit", auditRoutes(deps));
  app.route(
    "/api",
    draftRoutes({
      db: deps.db,
      config: deps.config,
      style: deps.style ?? createStyleStore(deps.db),
      draftsJob: deps.draftsJob ?? (async () => {}),
    }),
  );
  app.route(
    "/api",
    taskRoutes({
      config: deps.config,
      tasks: createTaskStore(deps.db, deps.now),
      gateway: deps.gateway,
      timeBlocks: deps.timeBlocks,
      atlas: deps.atlas,
      atlasJob: deps.atlasJob,
      capture: deps.capture ?? (async () => ({ ok: false, kind: "failed" })),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  const ui = deps.uiDir;
  if (ui && existsSync(join(ui, "index.html"))) {
    const index = readFileSync(join(ui, "index.html"), "utf8");
    app.use("/sw.js", async (c, next) => {
      await next();
      c.header("cache-control", "no-cache");
    });
    app.use("/*", serveStatic({ root: ui }));
    // Client-side routes (/brief/today, /tasks, /drafts/*, /style, /conflicts, /settings, /t/:id, /activity/*) get the app shell.
    app.get("*", (c) => c.html(index, 200, { "cache-control": "no-cache" }));
  }
  return app;
}
