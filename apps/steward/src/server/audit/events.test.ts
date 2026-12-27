import { describe, expect, it } from "vitest";
import { auditRow } from "../../test/fake-gateway.js";
import { fromEvent, fromGateway, fromJob, fromRun, isRefusal } from "./events.js";

describe("audit event normaliser", () => {
  it("maps gateway kinds and marks refusals", () => {
    const allow = fromGateway(auditRow({ id: 1, ts: "t", kind: "tool_call", decision: "allow", tainted: 1, args_hash: "h" }));
    expect(allow).toMatchObject({ id: "gw:1", source: "gateway", type: "tool_call", tainted: true, argsHash: "h", refusal: false });
    for (const decision of ["deny", "needs_approval"]) {
      expect(fromGateway(auditRow({ id: 2, ts: "t", kind: "tool_call", decision })).refusal).toBe(true);
    }
    expect(fromGateway(auditRow({ id: 3, ts: "t", kind: "request_rejected", decision: "reject" })).refusal).toBe(true);
    expect(fromGateway(auditRow({ id: 4, ts: "t", kind: "egress_refused", detail: "evil:443" }))).toMatchObject({
      type: "egress_refused",
      refusal: true,
      detail: "evil:443",
    });
    expect(fromGateway(auditRow({ id: 5, ts: "t", kind: "tool_outcome", outcome: "error:auth_expired" }))).toMatchObject({
      type: "tool_outcome",
      refusal: false,
    });
    expect(fromGateway(auditRow({ id: 6, ts: "t", kind: "push_sent", detail: "brief_ready" }))).toMatchObject({
      type: "push",
      detail: "sent: brief_ready",
      refusal: false,
    });
  });

  it("maps app runs, events and jobs", () => {
    const run = fromRun({
      seq: 7, id: "r1", trigger: "brief", session_id: "t1", thread_id: "t1", model: "m", started_at: "s", ended_at: "e",
      outcome: "error", error_kind: "model_unreachable", tokens_in: 1, tokens_out: 2, cache_read: 3, cache_write: 4,
      cost_usd: 0.1, turns: 1, tool_calls: 0,
    });
    expect(run).toMatchObject({ id: "app:run:7", type: "run", runId: "r1", outcome: "error", reason: "model_unreachable", refusal: false });
    expect(run.run).toMatchObject({ trigger: "brief", tokensIn: 1, costUsd: 0.1 });
    const refusal = fromEvent({ seq: 8, ts: "t", type: "refusal", run_id: "r1", session_id: "t1", tool: "Bash", source: "guard", reason: "not_gateway_tool" });
    expect(refusal).toMatchObject({ id: "app:ev:8", type: "refusal", detail: "guard", refusal: true });
    const use = fromEvent({ seq: 9, ts: "t", type: "tool_use", run_id: "r1", session_id: "t1", tool: "x", source: null, reason: null });
    expect(use.refusal).toBe(false);
    const job = fromJob({ seq: 1, id: "j", job: "conflict_check", session_id: "s", started_at: "t", ended_at: null, outcome: null, detail: null });
    expect(job).toMatchObject({ id: "app:job:1", type: "job", detail: "conflict_check", job: { endedAt: null } });
  });

  it("has one refusal rule", () => {
    expect(isRefusal({ source: "app", type: "refusal", decision: null })).toBe(true);
    expect(isRefusal({ source: "app", type: "run", decision: null })).toBe(false);
    expect(isRefusal({ source: "gateway", type: "tool_call", decision: "allow" })).toBe(false);
  });
});
