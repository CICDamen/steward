import { describe, expect, it } from "vitest";
import type { ResultMeta, TurnEvent } from "../agent/runner.js";
import { openDb } from "../db.js";
import { type AuditLog, createAuditLog } from "./log.js";
import { recordJob, recordRun } from "./record.js";

const meta: ResultMeta = {
  figures: { tokensIn: 10, tokensOut: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, turns: 1 },
  denials: ["WebFetch"],
};
const runMeta = { trigger: "chat" as const, sessionId: "t1", threadId: "t1", model: "m" };

async function* events(list: TurnEvent[]): AsyncGenerator<TurnEvent> {
  for (const e of list) yield e;
}
async function drain(gen: AsyncGenerator<TurnEvent>): Promise<TurnEvent[]> {
  const out: TurnEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("recordRun", () => {
  it("records tool uses, permission denials, guard refusals and the result figures", async () => {
    const db = openDb(":memory:");
    const audit = createAuditLog(db);
    const out = await drain(
      recordRun(audit, runMeta, (onRefusal) => {
        onRefusal("Bash", "not_gateway_tool");
        return events([
          { type: "tool", id: "t1", name: "calendar_events" },
          { type: "text", delta: "hi" },
          { type: "done", text: "hi", sessionId: "s", meta },
        ]);
      }),
    );
    expect(out.map((e) => e.type)).toEqual(["tool", "text", "done"]);
    expect(db.prepare("SELECT type, tool, source, reason FROM agent_events ORDER BY seq").all()).toEqual([
      { type: "refusal", tool: "Bash", source: "guard", reason: "not_gateway_tool" },
      { type: "tool_use", tool: "calendar_events", source: null, reason: null },
      { type: "refusal", tool: "WebFetch", source: "sdk_permission", reason: "permission_denied" },
    ]);
    expect(db.prepare("SELECT trigger, outcome, tokens_in, tool_calls FROM agent_runs").get()).toEqual({
      trigger: "chat",
      outcome: "ok",
      tokens_in: 10,
      tool_calls: 1,
    });
  });

  it("records a model error with its kind", async () => {
    const db = openDb(":memory:");
    await drain(recordRun(createAuditLog(db), runMeta, () => events([{ type: "error", kind: "model_unreachable" }])));
    expect(db.prepare("SELECT outcome, error_kind, ended_at IS NOT NULL AS ended FROM agent_runs").get()).toEqual({
      outcome: "error",
      error_kind: "model_unreachable",
      ended: 1,
    });
  });

  it("closes the run as aborted when the consumer stops early", async () => {
    const db = openDb(":memory:");
    const gen = recordRun(createAuditLog(db), runMeta, () => events([{ type: "tool", id: "t1", name: "x" }, { type: "text", delta: "a" }]));
    await gen.next();
    await gen.return(undefined);
    expect(db.prepare("SELECT outcome FROM agent_runs").get()).toEqual({ outcome: "aborted" });
  });

  it("never breaks the turn when recording fails", async () => {
    const broken = new Proxy({} as AuditLog, {
      get: () => () => {
        throw new Error("disk full");
      },
    });
    const logs: string[] = [];
    const out = await drain(
      recordRun(broken, runMeta, () => events([{ type: "tool", id: "t1", name: "x" }, { type: "done", text: "secret reply", sessionId: "s", meta }]), (m) =>
        logs.push(m),
      ),
    );
    expect(out.at(-1)).toMatchObject({ type: "done", text: "secret reply" });
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join(" ")).not.toMatch(/secret reply|disk full/);
  });
});

describe("recordJob", () => {
  it("records outcome and detail, and records a throw as an error", async () => {
    const db = openDb(":memory:");
    const audit = createAuditLog(db);
    await recordJob(audit, "conflict_check", "scheduler:conflicts", async () => ({ status: "calendar_error" }), (r) => ({
      outcome: r.status === "ok" ? "ok" : "error",
      detail: r.status,
    }));
    await expect(recordJob(audit, "retention", null, () => {
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(db.prepare("SELECT job, session_id, outcome, detail FROM job_runs ORDER BY seq").all()).toEqual([
      { job: "conflict_check", session_id: "scheduler:conflicts", outcome: "error", detail: "calendar_error" },
      { job: "retention", session_id: null, outcome: "error", detail: "exception" },
    ]);
  });
});
