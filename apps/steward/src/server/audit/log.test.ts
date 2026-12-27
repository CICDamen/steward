import { describe, expect, it } from "vitest";
import { openDb } from "../db.js";
import { createAuditLog } from "./log.js";

const figures = { tokensIn: 100, tokensOut: 20, cacheRead: 5, cacheWrite: 1, costUsd: 0.01, turns: 2 };
const run = { trigger: "chat" as const, sessionId: "t1", threadId: "t1", model: "m" };

function setup() {
  const db = openDb(":memory:");
  return { db, audit: createAuditLog(db) };
}

describe("app audit log", () => {
  it("closes a run once with its figures and tool count", () => {
    const { db, audit } = setup();
    const id = audit.openRun(run);
    audit.toolUse(id, "t1", "calendar_events");
    audit.toolUse(id, "t1", "gmail_recent_important");
    audit.closeRun(id, { outcome: "ok", figures });
    expect(db.prepare("SELECT * FROM agent_runs WHERE id = ?").get(id)).toMatchObject({
      outcome: "ok",
      tokens_in: 100,
      tokens_out: 20,
      cost_usd: 0.01,
      turns: 2,
      tool_calls: 2,
    });
    // A second close is a no-op through the API and refused at the database level.
    audit.closeRun(id, { outcome: "error", errorKind: "failed" });
    expect(db.prepare("SELECT outcome FROM agent_runs WHERE id = ?").get(id)).toEqual({ outcome: "ok" });
    expect(() => db.prepare("UPDATE agent_runs SET outcome = 'error' WHERE id = ?").run(id)).toThrow(/append-only/);
  });

  it("refuses changing identity fields while closing", () => {
    const { db, audit } = setup();
    const id = audit.openRun(run);
    expect(() =>
      db.prepare("UPDATE agent_runs SET ended_at = 'x', outcome = 'ok', session_id = 'other' WHERE id = ?").run(id),
    ).toThrow(/append-only/);
  });

  it("refuses deletes and event updates", () => {
    const { db, audit } = setup();
    const id = audit.openRun(run);
    audit.refusal(id, "t1", "Bash", "guard", "not_gateway_tool");
    const job = audit.openJob("retention");
    audit.closeJob(job, "ok");
    expect(() => db.prepare("DELETE FROM agent_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM agent_events").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM job_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE agent_events SET tool = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE job_runs SET outcome = 'error'").run()).toThrow(/append-only/);
  });

  it("keeps only what a resumed run added to the session's cost", () => {
    const { db, audit } = setup();
    const first = audit.openRun(run);
    audit.closeRun(first, { outcome: "ok", figures: { ...figures, costUsd: 0.02 } });
    const second = audit.openRun({ ...run, trigger: "chat", resumed: true });
    audit.closeRun(second, { outcome: "ok", figures: { ...figures, costUsd: 0.05 } });
    const cost = (id: string) => (db.prepare("SELECT cost_usd FROM agent_runs WHERE id = ?").get(id) as { cost_usd: number }).cost_usd;
    expect(cost(first)).toBeCloseTo(0.02);
    expect(cost(second)).toBeCloseTo(0.03);
  });

  it("closes runs and jobs left open by a previous process as aborted", () => {
    const { db, audit } = setup();
    const open = audit.openRun(run);
    const done = audit.openRun(run);
    audit.closeRun(done, { outcome: "ok", figures });
    audit.openJob("brief");
    expect(audit.closeOrphans()).toEqual({ runs: 1, jobs: 1 });
    expect(db.prepare("SELECT outcome FROM agent_runs WHERE id = ?").get(open)).toEqual({ outcome: "aborted" });
    expect(db.prepare("SELECT outcome FROM agent_runs WHERE id = ?").get(done)).toEqual({ outcome: "ok" });
    expect(audit.closeOrphans()).toEqual({ runs: 0, jobs: 0 });
  });
});
