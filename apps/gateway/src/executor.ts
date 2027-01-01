import { type Approval, type Decision, decide } from "@steward/policy";
import { argsHash } from "./canonical.js";
import { type DB, audit } from "./db.js";
import { type ToolRegistry, ToolError } from "./registry.js";

export type ExecuteResult =
  | { ok: true; result: unknown }
  | { ok: false; verdict: Decision["verdict"] | "error"; message: string };

/** What the agent's endpoint says: the agent can never obtain an approval. */
export const APPROVAL_UNAVAILABLE =
  "Approval required; approvals are not available in this version of steward. The action was not performed.";

/** What the app's endpoint says: approvals come only from my own action in the app, one per change. */
export const APPROVAL_MISSING =
  "Approval required: no unused approval matches this exact change. The action was not performed.";

interface ApprovalRow {
  id: string;
  session_id: string;
  tool: string;
  args_hash: string;
  expires_at: number;
  consumed: number;
}

export interface ExecutorOptions {
  db: DB;
  registry: ToolRegistry;
  now?: () => number;
  log?: (msg: string) => void;
  /** The message for a call that needs an approval and has none. */
  needsApprovalMessage?: string;
}

/**
 * Runs one tool call through the guardrail pipeline:
 * validate → decide → persist taint/consumption + audit (one transaction) → execute → audit outcome.
 */
export function createExecutor({ db, registry, now = Date.now, log = console.error, needsApprovalMessage = APPROVAL_UNAVAILABLE }: ExecutorOptions) {
  const loadSession = db.prepare("SELECT tainted FROM sessions WHERE id = ?");
  const saveSession = db.prepare(
    `INSERT INTO sessions (id, tainted, created_at, updated_at) VALUES (@id, @tainted, @ts, @ts)
     ON CONFLICT(id) DO UPDATE SET tainted = excluded.tainted, updated_at = excluded.updated_at`,
  );
  const loadApprovals = db.prepare(
    "SELECT * FROM approvals WHERE session_id = ? AND tool = ? AND args_hash = ? AND consumed = 0",
  );
  const consume = db.prepare("UPDATE approvals SET consumed = 1 WHERE id = ? AND consumed = 0");

  const decideAndRecord = db.transaction((tool: string, argsValid: boolean, hash: string, sessionId: string) => {
    const row = loadSession.get(sessionId) as { tainted: number } | undefined;
    const session = { tainted: row?.tainted === 1 };
    const approvals: Approval[] = (loadApprovals.all(sessionId, tool, hash) as ApprovalRow[]).map((a) => ({
      id: a.id,
      sessionId: a.session_id,
      tool: a.tool,
      argsHash: a.args_hash,
      expiresAt: a.expires_at,
      consumed: a.consumed === 1,
    }));
    const d = decide({ tool, argsValid, argsHash: hash, sessionId }, registry.policyRegistry(), session, approvals, now());
    if (d.verdict === "allow") {
      // Taint is persisted before the tool runs: conservative if the call later fails mid-way.
      saveSession.run({ id: sessionId, tainted: d.session.tainted ? 1 : 0, ts: new Date(now()).toISOString() });
      if (d.consumedApprovalId !== "") consume.run(d.consumedApprovalId);
    }
    audit(db, {
      kind: "tool_call",
      sessionId,
      tool,
      argsHash: hash,
      decision: d.verdict,
      reason: d.reason,
      tainted: d.session.tainted,
    });
    return d;
  });

  return {
    async execute(tool: string, rawArgs: unknown, sessionId: string, signal?: AbortSignal): Promise<ExecuteResult> {
      const input = rawArgs ?? {};
      const def = registry.get(tool);
      let hash: string;
      try {
        hash = argsHash(tool, input);
      } catch {
        hash = "unhashable";
      }
      const parsed = def?.input.safeParse(input);
      const argsValid = parsed?.success === true;

      const d = decideAndRecord(tool, argsValid, hash, sessionId);
      if (d.verdict === "needs_approval") return { ok: false, verdict: d.verdict, message: needsApprovalMessage };
      if (d.verdict === "deny" || !def || !parsed?.success) {
        const why = d.reason === "unknown_tool" ? `unknown tool "${tool}"` : "arguments do not match the tool's schema";
        return { ok: false, verdict: "deny", message: `Denied: ${why}.` };
      }

      try {
        const result = await def.handler(parsed.data, { sessionId, signal });
        audit(db, { kind: "tool_outcome", sessionId, tool, argsHash: hash, outcome: "ok", tainted: d.session.tainted });
        return { ok: true, result };
      } catch (e) {
        const category = e instanceof ToolError ? e.category : "internal";
        if (!(e instanceof ToolError)) log(`tool ${tool} failed: ${e instanceof Error ? e.message : String(e)}`);
        audit(db, {
          kind: "tool_outcome",
          sessionId,
          tool,
          argsHash: hash,
          outcome: `error:${category}`,
          tainted: d.session.tainted,
          detail: e instanceof ToolError ? (e.detail ?? null) : null,
        });
        const message = e instanceof ToolError ? e.message : "The tool failed unexpectedly.";
        return { ok: false, verdict: "error", message: `${category}: ${message}` };
      }
    },
  };
}

export type Executor = ReturnType<typeof createExecutor>;
