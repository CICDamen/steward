// POST /approvals (design D3): the app turns my click into one approval for one session, one
// app-only tool and its exact arguments. The gateway checks the tool and arguments, computes the
// hash itself and applies the configured expiry. Only the app token reaches this route; the agent
// has no way to create an approval. The audit record names the tool and hash, never the arguments.
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { bearerMatches, validSessionId } from "./auth.js";
import { argsHash } from "./canonical.js";
import { type DB, audit } from "./db.js";
import type { ToolRegistry } from "./registry.js";

export interface ApprovalDeps {
  db: DB;
  /** The app's registry: every tool, app-only ones included. */
  registry: ToolRegistry;
  /** The app token. */
  token: string;
  ttlMs: number;
  now?: () => number;
}

const Body = z.strictObject({ sessionId: z.string(), tool: z.string(), args: z.unknown() });

export type ApprovalRefusal = "invalid_request" | "invalid_session" | "unknown_tool" | "agent_tool" | "invalid_arguments";

export function approvalRoutes(deps: ApprovalDeps): Hono {
  const now = deps.now ?? Date.now;
  const insert = deps.db.prepare(
    "INSERT INTO approvals (id, session_id, tool, args_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const create = deps.db.transaction((sessionId: string, tool: string, hash: string) => {
    const id = randomUUID();
    const at = now();
    const expiresAt = at + deps.ttlMs;
    insert.run(id, sessionId, tool, hash, expiresAt, new Date(at).toISOString());
    audit(deps.db, { kind: "approval_created", sessionId, tool, argsHash: hash, reason: "approval_created" }, new Date(at));
    return { approvalId: id, expiresAt: new Date(expiresAt).toISOString() };
  });

  const app = new Hono();
  app.post("/", async (c) => {
    const refuse = (reason: ApprovalRefusal, status: 400 | 403, tool?: string | undefined) => {
      audit(deps.db, { kind: "request_rejected", tool: tool ?? null, decision: "reject", reason, detail: "approval" });
      return c.json({ error: reason }, status);
    };
    if (!bearerMatches(c.req.header("authorization"), deps.token)) {
      audit(deps.db, { kind: "request_rejected", decision: "reject", reason: "unauthenticated", detail: "approval" });
      return c.json({ error: "unauthorized" }, 401);
    }
    const parsed = Body.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return refuse("invalid_request", 400);
    const { sessionId, tool, args } = parsed.data;
    if (!validSessionId(sessionId)) return refuse("invalid_session", 400, tool);
    const def = deps.registry.get(tool);
    if (!def) return refuse("unknown_tool", 400, tool);
    // A tool the agent can call must never be approvable through the app's own route.
    if (def.audience !== "app") return refuse("agent_tool", 403, tool);
    const input = args ?? {};
    if (!def.input.safeParse(input).success) return refuse("invalid_arguments", 400, tool);
    let hash: string;
    try {
      hash = argsHash(tool, input);
    } catch {
      return refuse("invalid_arguments", 400, tool);
    }
    return c.json(create(sessionId, tool, hash), 201);
  });
  return app;
}
