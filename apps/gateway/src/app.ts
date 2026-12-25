import { Hono } from "hono";
import type { DB } from "./db.js";
import type { Executor } from "./executor.js";
import { mcpHandler } from "./mcp.js";
import type { ToolRegistry } from "./registry.js";

export interface AppDeps {
  db: DB;
  registry: ToolRegistry;
  executor: Executor;
  callerToken: string;
  version: string;
  /** Names of missing settings; empty when ready. Never values. */
  readinessProblems: () => string[];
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
  return app;
}
