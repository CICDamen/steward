import { Hono } from "hono";
import { approvalRoutes } from "./approvals.js";
import { auditRoutes } from "./audit-api.js";
import { bearerMatches } from "./auth.js";
import type { DB } from "./db.js";
import type { Executor } from "./executor.js";
import { mcpHandler } from "./mcp.js";
import { type PushService, SendInput, SubscriptionInput } from "./push.js";
import type { ToolRegistry } from "./registry.js";

export interface AppDeps {
  db: DB;
  registry: ToolRegistry;
  executor: Executor;
  callerToken: string;
  /** Serves every tool, app-only ones included, on `/app/mcp`. Without a token of its own, the route doesn't exist. */
  appOnly?: { registry: ToolRegistry; executor: Executor; token: string; approvalTtlMs: number } | undefined;
  version: string;
  /** Clock for approval expiry; tests set it. */
  now?: () => number;
  /** Names of missing settings; empty when ready. Never values. */
  readinessProblems: () => string[];
  /** Absent when the VAPID Secret is missing; push routes then answer 503. */
  push?: { service: PushService; publicKey: string } | undefined;
}

export function createApp(deps: AppDeps): Hono {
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
  const mcp = mcpHandler(deps);
  app.post("/mcp", (c) => mcp(c));
  app.on(["GET", "DELETE"], "/mcp", (c) => c.json({ error: "method not allowed (stateless server)" }, 405));

  if (deps.appOnly) {
    const { registry, executor, token } = deps.appOnly;
    const appMcp = mcpHandler({ db: deps.db, registry, executor, callerToken: token, version: deps.version });
    app.post("/app/mcp", (c) => appMcp(c));
    app.on(["GET", "DELETE"], "/app/mcp", (c) => c.json({ error: "method not allowed (stateless server)" }, 405));
    app.route("/approvals", approvalRoutes({ db: deps.db, registry, token, ttlMs: deps.appOnly.approvalTtlMs, ...(deps.now ? { now: deps.now } : {}) }));
  }

  app.route("/audit", auditRoutes(deps));

  // Push API for the steward pod only (same caller token as MCP). Bodies are strict: a send
  // names a template and nothing else, so no content can ride along.
  app.use("/push/*", async (c, next) => {
    if (!bearerMatches(c.req.header("authorization"), deps.callerToken)) return c.json({ error: "unauthorized" }, 401);
    if (!deps.push) return c.json({ error: "push_not_configured" }, 503);
    await next();
  });
  const body = async (c: { req: { json: () => Promise<unknown> } }): Promise<unknown> => c.req.json().catch(() => undefined);
  app.get("/push/vapid-public-key", (c) => c.json({ publicKey: deps.push!.publicKey }));
  app.get("/push/subscriptions", (c) => c.json({ devices: deps.push!.service.list() }));
  app.post("/push/subscriptions", async (c) => {
    const parsed = SubscriptionInput.safeParse(await body(c));
    if (!parsed.success) return c.json({ error: "invalid_subscription" }, 400);
    return c.json({ device: deps.push!.service.subscribe(parsed.data) }, 201);
  });
  app.delete("/push/subscriptions/:id", (c) =>
    deps.push!.service.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404),
  );
  app.post("/push/send", async (c) => {
    const parsed = SendInput.safeParse(await body(c));
    if (!parsed.success) return c.json({ error: "invalid_template" }, 400);
    return c.json(await deps.push!.service.send(parsed.data.template));
  });
  return app;
}
