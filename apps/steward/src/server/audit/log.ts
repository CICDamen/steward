import type { DB } from "../db.js";

export type RunTrigger = "chat" | "chat_retry" | "brief" | "drafts" | "style" | "capture";
export type RunOutcome = "ok" | "error" | "aborted";
export type JobName = "brief" | "conflict_check" | "retention" | "drafts" | "time_blocks" | "atlas_sync";
export type RefusalSource = "guard" | "sdk_permission";

/** Figures from the SDK's result message. */
export interface RunFigures {
  tokensIn: number;
  tokensOut: number;
  cacheRead: number;
  cacheWrite: number;
  /** The SDK's estimate, cumulative over a resumed session. */
  costUsd: number;
  turns: number;
}

export interface RunClose {
  outcome: RunOutcome;
  errorKind?: string | null;
  figures?: RunFigures | null;
}

/**
 * Writes the app's audit trail: agent runs, tool-use and refusal events, and scheduler jobs.
 * Only codes, names and figures are accepted, never content.
 */
export function createAuditLog(db: DB, now: () => number = Date.now) {
  const iso = () => new Date(now()).toISOString();
  const openRun = db.prepare(
    `INSERT INTO agent_runs (id, trigger, session_id, thread_id, model, resumed, started_at)
     VALUES (@id, @trigger, @sessionId, @threadId, @model, @resumed, @ts)`,
  );
  const closeRun = db.prepare(
    `UPDATE agent_runs SET ended_at = @ts, outcome = @outcome, error_kind = @errorKind,
       tokens_in = @tokensIn, tokens_out = @tokensOut, cache_read = @cacheRead, cache_write = @cacheWrite,
       cost_reported_usd = @costUsd,
       -- A resumed session reports its running total; keep only what this run added.
       cost_usd = CASE WHEN @costUsd IS NULL THEN NULL WHEN resumed = 0 THEN @costUsd ELSE max(0, @costUsd - coalesce((
         SELECT p.cost_reported_usd FROM agent_runs p
         WHERE p.session_id = agent_runs.session_id AND p.seq < agent_runs.seq AND p.cost_reported_usd IS NOT NULL
         ORDER BY p.seq DESC LIMIT 1), 0)) END,
       turns = @turns,
       tool_calls = (SELECT count(*) FROM agent_events WHERE run_id = @id AND type = 'tool_use')
     WHERE id = @id AND ended_at IS NULL`,
  );
  const event = db.prepare(
    `INSERT INTO agent_events (ts, type, run_id, session_id, tool, source, reason)
     VALUES (@ts, @type, @runId, @sessionId, @tool, @source, @reason)`,
  );
  const openJob = db.prepare(
    "INSERT INTO job_runs (id, job, session_id, started_at) VALUES (@id, @job, @sessionId, @ts)",
  );
  const closeJob = db.prepare(
    "UPDATE job_runs SET ended_at = @ts, outcome = @outcome, detail = @detail WHERE id = @id AND ended_at IS NULL",
  );

  return {
    openRun(meta: { trigger: RunTrigger; sessionId: string; threadId: string | null; model: string; resumed?: boolean }): string {
      const id = crypto.randomUUID();
      const { resumed = false, ...rest } = meta;
      openRun.run({ id, ...rest, resumed: resumed ? 1 : 0, ts: iso() });
      return id;
    },
    closeRun(id: string, c: RunClose): void {
      const f = c.figures;
      closeRun.run({
        id,
        ts: iso(),
        outcome: c.outcome,
        errorKind: c.errorKind ?? null,
        tokensIn: f?.tokensIn ?? null,
        tokensOut: f?.tokensOut ?? null,
        cacheRead: f?.cacheRead ?? null,
        cacheWrite: f?.cacheWrite ?? null,
        costUsd: f?.costUsd ?? null,
        turns: f?.turns ?? null,
      });
    },
    toolUse(runId: string, sessionId: string, tool: string): void {
      event.run({ ts: iso(), type: "tool_use", runId, sessionId, tool, source: null, reason: null });
    },
    refusal(runId: string, sessionId: string, tool: string, source: RefusalSource, reason: string): void {
      event.run({ ts: iso(), type: "refusal", runId, sessionId, tool, source, reason });
    },
    openJob(job: JobName, sessionId: string | null = null): string {
      const id = crypto.randomUUID();
      openJob.run({ id, job, sessionId, ts: iso() });
      return id;
    },
    closeJob(id: string, outcome: RunOutcome, detail: string | null = null): void {
      closeJob.run({ id, ts: iso(), outcome, detail });
    },
    /** Closes runs and jobs left open by a previous process as `aborted`. */
    closeOrphans(): { runs: number; jobs: number } {
      const ts = iso();
      return db.transaction(() => ({
        runs: db.prepare("UPDATE agent_runs SET ended_at = ?, outcome = 'aborted' WHERE ended_at IS NULL").run(ts).changes,
        jobs: db.prepare("UPDATE job_runs SET ended_at = ?, outcome = 'aborted' WHERE ended_at IS NULL").run(ts).changes,
      }))();
    },
  };
}

export type AuditLog = ReturnType<typeof createAuditLog>;
