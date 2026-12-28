// Test helpers; built into dist but never imported by production code.
import { type ServerType, serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.js";
import { type DB, openDb } from "./db.js";
import { createExecutor } from "./executor.js";
import { type ToolDef, ToolRegistry, agentTools } from "./registry.js";

export const TEST_TOKEN = "test-caller-token";
export const TEST_APP_TOKEN = "test-app-token";

export interface TestGateway {
  url: string;
  db: DB;
  close: () => Promise<void>;
}

export async function startTestGateway(
  tools: ToolDef[],
  opts: { now?: () => number; readinessProblems?: () => string[] } = {},
): Promise<TestGateway> {
  const db = openDb(":memory:");
  const registry = new ToolRegistry(agentTools(tools));
  const fullRegistry = new ToolRegistry(tools);
  const executorFor = (r: ToolRegistry) => createExecutor({ db, registry: r, ...(opts.now ? { now: opts.now } : {}), log: () => {} });
  const app = createApp({
    db,
    registry,
    executor: executorFor(registry),
    callerToken: TEST_TOKEN,
    appOnly: { registry: fullRegistry, executor: executorFor(fullRegistry), token: TEST_APP_TOKEN },
    version: "test",
    readinessProblems: opts.readinessProblems ?? (() => []),
  });
  const server: ServerType = await new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    db,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
