import type { TurnEvent } from "../agent/runner.js";
import type { AuditLog, JobName, RunOutcome, RunTrigger } from "./log.js";

export interface RunMeta {
  trigger: RunTrigger;
  /** Gateway session (the thread ID for chat and briefs). */
  sessionId: string;
  threadId: string | null;
  model: string;
  resumed?: boolean;
}

/** Called by the PreToolUse guard for each tool it refuses. */
export type OnRefusal = (tool: string, reason: string) => void;

/**
 * Records one agent run around a `runTurn` stream: opens the run, logs each tool use, closes it with
 * the result's figures and permission denials, and closes it as `aborted` if the stream stops early.
 * Recording never breaks the turn: failures are logged as codes and the events pass through unchanged.
 */
export async function* recordRun(
  audit: AuditLog,
  meta: RunMeta,
  start: (onRefusal: OnRefusal) => AsyncGenerator<TurnEvent>,
  log: (msg: string) => void = console.error,
): AsyncGenerator<TurnEvent> {
  const safe = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      log(`audit: ${what} not recorded (${e instanceof Error ? e.name : "error"})`);
    }
  };
  let runId: string | null = null;
  safe("run start", () => {
    runId = audit.openRun(meta);
  });
  const sid = meta.sessionId;
  const onRefusal: OnRefusal = (tool, reason) => {
    if (runId) safe("refusal", () => audit.refusal(runId!, sid, tool, "guard", reason));
  };
  let closed = false;
  try {
    for await (const ev of start(onRefusal)) {
      if (runId && !closed) {
        const id: string = runId;
        if (ev.type === "tool") safe("tool use", () => audit.toolUse(id, sid, ev.name));
        else if (ev.type === "done" || ev.type === "error") {
          closed = true;
          safe("run end", () => {
            for (const tool of ev.meta?.denials ?? []) audit.refusal(id, sid, tool, "sdk_permission", "permission_denied");
            audit.closeRun(id, {
              outcome: ev.type === "done" ? "ok" : "error",
              errorKind: ev.type === "error" ? ev.kind : null,
              figures: ev.meta?.figures ?? null,
            });
          });
        }
      }
      yield ev;
    }
  } finally {
    if (runId && !closed) {
      const id: string = runId;
      safe("run end", () => audit.closeRun(id, { outcome: "aborted" }));
    }
  }
}

/**
 * Records one scheduler job execution. `classify` turns the job's result into an outcome and an
 * optional fixed code; a throw is recorded as `error` and rethrown.
 */
export async function recordJob<T>(
  audit: AuditLog,
  job: JobName,
  sessionId: string | null,
  fn: () => Promise<T> | T,
  classify: (result: T) => { outcome: RunOutcome; detail?: string | null } = () => ({ outcome: "ok" }),
  log: (msg: string) => void = console.error,
): Promise<T> {
  let id: string | null = null;
  try {
    id = audit.openJob(job, sessionId);
  } catch {
    log(`audit: job ${job} start not recorded`);
  }
  const close = (outcome: RunOutcome, detail: string | null) => {
    if (!id) return;
    try {
      audit.closeJob(id, outcome, detail);
    } catch {
      log(`audit: job ${job} end not recorded`);
    }
  };
  try {
    const result = await fn();
    const c = classify(result);
    close(c.outcome, c.detail ?? null);
    return result;
  } catch (e) {
    close("error", "exception");
    throw e;
  }
}
