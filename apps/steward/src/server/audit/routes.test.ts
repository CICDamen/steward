import { parseConfig } from "@steward/config";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, auditRow, startFakeGateway } from "../../test/fake-gateway.js";
import { openDb } from "../db.js";
import { createGatewayClient } from "../gateway.js";
import { createStore } from "../store.js";
import type { AuditEvent } from "./events.js";
import { createAuditLog } from "./log.js";
import { auditRoutes } from "./routes.js";

const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
const NOW = Date.parse("2026-12-27T10:00:00Z");
const at = (m: number, s = 0) => NOW - 3_600_000 + m * 60_000 + s * 1000;
const isoAt = (m: number, s = 0) => new Date(at(m, s)).toISOString();

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

/**
 * A chat session t1: run opened at 00:00, gateway allows calendar (tainting) at 00:10, guard refuses Bash at 00:20,
 * gateway denies an unknown tool at 00:30, run closes. Plus a conflict job and an egress refusal. The conflict job and
 * its gateway call share a timestamp: the gateway record sorts as the newer one.
 */
async function setup() {
  gw = await startFakeGateway();
  gw.auditRows = [
    auditRow({ id: 1, ts: isoAt(0, 10), kind: "tool_call", session_id: "t1", tool: "calendar_events", decision: "allow", reason: "allowed", tainted: 1, args_hash: "h1" }),
    auditRow({ id: 2, ts: isoAt(0, 11), kind: "tool_outcome", session_id: "t1", tool: "calendar_events", outcome: "ok", tainted: 1 }),
    auditRow({ id: 3, ts: isoAt(0, 30), kind: "tool_call", session_id: "t1", tool: "nope", decision: "deny", reason: "unknown_tool", tainted: 1 }),
    auditRow({ id: 4, ts: isoAt(5), kind: "egress_refused", decision: "reject", reason: "host_not_allowed", detail: "evil.example:443" }),
    auditRow({ id: 5, ts: isoAt(6), kind: "tool_call", session_id: "scheduler:conflicts", tool: "calendar_events", decision: "allow", reason: "allowed", tainted: 1 }),
  ];
  gw.auditSummary = {
    total: 5,
    byKind: { tool_call: 3, tool_outcome: 1, egress_refused: 1 },
    byDecision: { allow: 2, deny: 1 },
    refusalsByReason: { unknown_tool: 1, host_not_allowed: 1 },
    byOutcome: { ok: 1 },
    taintedSessions: 2,
    lastId: 5,
  };
  gw.auditVerify = { ok: true, count: 5 };
  const db = openDb(":memory:");
  let clock = at(0);
  const store = createStore(db, () => clock);
  const audit = createAuditLog(db, () => clock);
  const thread = store.createThread("chat", "what's next?", "t1");
  const run = audit.openRun({ trigger: "chat", sessionId: "t1", threadId: "t1", model: "m" });
  clock = at(0, 5);
  audit.toolUse(run, "t1", "calendar_events");
  clock = at(0, 20);
  audit.refusal(run, "t1", "Bash", "guard", "not_gateway_tool");
  clock = at(0, 40);
  audit.closeRun(run, { outcome: "ok", figures: { tokensIn: 100, tokensOut: 10, cacheRead: 0, cacheWrite: 0, costUsd: 0.02, turns: 2 } });
  clock = at(6);
  const job = audit.openJob("conflict_check", "scheduler:conflicts");
  audit.closeJob(job, "ok");
  const gateway = createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN });
  const app = new Hono().route("/api/audit", auditRoutes({ db, store, config, gateway, now: () => NOW, pollMs: 20, heartbeatMs: 1000 }));
  return { app, db, store, audit, thread, gw, setClock: (t: number) => (clock = t) };
}

const getJson = async <T>(app: Hono, path: string) => {
  const r = await app.request(path);
  expect(r.status).toBe(200);
  return (await r.json()) as T;
};
type Page = { events: AuditEvent[]; next: string | null; partial?: boolean; reason?: string };

describe("audit API (app)", () => {
  it("merges gateway and app records newest first", async () => {
    const { app } = await setup();
    const page = await getJson<Page>(app, "/api/audit/events");
    expect(page.events.map((e) => e.id)).toEqual(["gw:5", "app:job:1", "gw:4", "gw:3", "app:ev:2", "gw:2", "gw:1", "app:ev:1", "app:run:1"]);
    expect(page.next).toBeNull();
  });

  it("pages through the merged trail without duplicates or gaps", async () => {
    const { app } = await setup();
    const seen: string[] = [];
    let path = "/api/audit/events?limit=2";
    for (let i = 0; i < 10; i++) {
      const page = await getJson<Page>(app, path);
      expect(page.events.length).toBeLessThanOrEqual(2);
      seen.push(...page.events.map((e) => e.id));
      if (!page.next) break;
      path = `/api/audit/events?limit=2&cursor=${page.next}`;
    }
    expect(seen).toEqual(["gw:5", "app:job:1", "gw:4", "gw:3", "app:ev:2", "gw:2", "gw:1", "app:ev:1", "app:run:1"]);
  });

  it("filters by type, decision, session, tool and refusal", async () => {
    const { app } = await setup();
    const ids = async (q: string) => (await getJson<Page>(app, `/api/audit/events?${q}`)).events.map((e) => e.id);
    expect(await ids("decision=deny")).toEqual(["gw:3"]);
    expect(await ids("type=run,refusal")).toEqual(["app:ev:2", "app:run:1"]);
    expect(await ids("session=t1&type=tool_call")).toEqual(["gw:3", "gw:1"]);
    expect(await ids("tool=calendar_events")).toEqual(["gw:5", "gw:2", "gw:1", "app:ev:1"]);
    expect(await ids("refusal=1")).toEqual(["gw:4", "gw:3", "app:ev:2"]);
    expect(await ids(`since=${encodeURIComponent(isoAt(5))}`)).toEqual(["gw:5", "app:job:1", "gw:4"]);
  });

  it("rejects bad queries and cursors", async () => {
    const { app } = await setup();
    expect((await app.request("/api/audit/events?type=bogus")).status).toBe(400);
    expect((await app.request("/api/audit/events?cursor=notbase64json")).status).toBe(400);
    expect((await app.request("/api/audit/events?limit=1000")).status).toBe(400);
  });

  it("returns app records marked partial when the gateway is down", async () => {
    const { app, gw } = await setup();
    gw.auditDown = true;
    const page = await getJson<Page>(app, "/api/audit/events");
    expect(page).toMatchObject({ partial: true, reason: "gateway_unreachable" });
    expect(page.events.every((e) => e.source === "app")).toBe(true);
    expect(page.events).toHaveLength(4);
  });

  it("summarises both sources with tokens, cost and per-hour buckets", async () => {
    const { app } = await setup();
    const s = await getJson<Record<string, unknown> & { buckets: { start: string; runs: number; refusals: number; toolCalls: number }[] }>(
      app,
      "/api/audit/summary?window=today",
    );
    expect(s).toMatchObject({
      window: { bucket: "hour", since: "2026-12-26T23:00:00.000Z", until: "2026-12-27T23:00:00.000Z" },
      runs: { total: 1, byOutcome: { ok: 1 }, byTrigger: { chat: 1 } },
      jobs: { total: 1, byOutcome: { ok: 1 } },
      toolCalls: { total: 3, byDecision: { allow: 2, deny: 1 } },
      refusals: { total: 3, bySource: { guard: 1, gateway: 2 }, byReason: { not_gateway_tool: 1, unknown_tool: 1, host_not_allowed: 1 } },
      tokens: { in: 100, out: 10 },
      costUsd: 0.02,
      taintedSessions: 2,
    });
    expect(s.buckets).toHaveLength(24);
    const nine = s.buckets.find((b) => b.start === "2026-12-27T09:00:00.000Z")!;
    expect(nine).toEqual({ start: "2026-12-27T09:00:00.000Z", runs: 1, toolCalls: 3, refusals: 3 });
  });

  it("uses daily buckets for longer windows", async () => {
    const { app } = await setup();
    const s = await getJson<{ window: { bucket: string }; buckets: unknown[] }>(app, "/api/audit/summary?window=7d");
    expect(s.window.bucket).toBe("day");
    expect(s.buckets).toHaveLength(7);
  });

  it("traces one session oldest first with its taint point and thread", async () => {
    const { app } = await setup();
    const t = await getJson<{ events: AuditEvent[]; taintedAt: string; thread: unknown; truncated: boolean }>(app, "/api/audit/sessions/t1");
    expect(t.events.map((e) => e.id)).toEqual(["app:run:1", "app:ev:1", "gw:1", "gw:2", "app:ev:2", "gw:3"]);
    expect(t.taintedAt).toBe("gw:1");
    expect(t.thread).toEqual({ id: "t1", title: "what's next?", exists: true });
    expect(t.truncated).toBe(false);
  });

  it("marks a thread removed by retention as expired", async () => {
    const { app, db } = await setup();
    db.prepare("DELETE FROM threads WHERE id = 't1'").run();
    const t = await getJson<{ thread: unknown }>(app, "/api/audit/sessions/t1");
    expect(t.thread).toEqual({ id: "t1", exists: false });
  });

  it("relays chain verification, and says when it is unavailable", async () => {
    const { app, gw } = await setup();
    expect(await getJson(app, "/api/audit/verify")).toEqual({ ok: true, count: 5 });
    gw.auditDown = true;
    expect(await getJson(app, "/api/audit/verify")).toEqual({ ok: null, reason: "gateway_unreachable" });
  });

  it("counts refusals since Activity was last opened", async () => {
    const { app } = await setup();
    expect(await getJson(app, "/api/audit/unseen")).toMatchObject({ refusals: 3 });
    await app.request("/api/audit/seen", { method: "POST" });
    const after = await getJson<{ since: string; refusals: number }>(app, "/api/audit/unseen");
    expect(after.since).toBe(new Date(NOW).toISOString());
  });

  it("streams new and closed records", async () => {
    const { app, audit, gw, setClock } = await setup();
    const res = await app.request("/api/audit/stream");
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    await new Promise((r) => setTimeout(r, 50));
    setClock(at(30));
    const run = audit.openRun({ trigger: "chat", sessionId: "t2", threadId: "t2", model: "m" });
    audit.toolUse(run, "t2", "gmail_recent_important");
    gw.auditRows.push(auditRow({ id: 6, ts: isoAt(30, 1), kind: "tool_call", session_id: "t2", tool: "gmail_recent_important", decision: "allow" }));
    let buf = "";
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !(buf.includes("gw:6") && buf.includes("app:run:2") && buf.includes("app:ev:3"))) {
      buf += (await reader.read()).value ?? "";
    }
    audit.closeRun(run, { outcome: "ok" });
    while (Date.now() < deadline && !/"id":"app:run:2"[^\n]*"outcome":"ok"/.test(buf)) buf += (await reader.read()).value ?? "";
    await reader.cancel();
    expect(buf).toContain("event: audit");
    expect(buf).toMatch(/"id":"app:run:2"[^\n]*"outcome":"ok"/);
    expect(buf).not.toContain('"id":"gw:5"');
  });

  it("exports the filtered trail as JSONL", async () => {
    const { app } = await setup();
    const res = await app.request("/api/audit/export?session=t1");
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("content-disposition")).toContain("steward-audit-2026-12-27.jsonl");
    const lines = (await res.text()).trim().split("\n");
    expect(lines).toHaveLength(6);
    expect(lines.map((l) => (JSON.parse(l) as AuditEvent).sessionId)).toEqual(Array(6).fill("t1"));
  });
});
