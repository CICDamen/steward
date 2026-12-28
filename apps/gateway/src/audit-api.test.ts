import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "@steward/config";
import { audit, openDb } from "./db.js";
import { ToolRegistry } from "./registry.js";
import { buildTools } from "./tools/index.js";
import { TEST_TOKEN, type TestGateway, startTestGateway } from "./test-helpers.js";

let gw: TestGateway;
const get = (path: string, token: string | null = TEST_TOKEN, method = "GET") =>
  fetch(`${gw.url}${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeEach(async () => {
  gw = await startTestGateway([]);
  const at = (s: number) => new Date(Date.UTC(2026, 11, 27, 8, 0, s));
  audit(gw.db, { kind: "tool_call", sessionId: "t1", tool: "calendar_events", argsHash: "h1", decision: "allow", reason: "allowed", tainted: true }, at(0));
  audit(gw.db, { kind: "tool_outcome", sessionId: "t1", tool: "calendar_events", outcome: "ok", tainted: true }, at(1));
  audit(gw.db, { kind: "tool_call", sessionId: "t1", tool: "nope", decision: "deny", reason: "unknown_tool", tainted: true }, at(2));
  audit(gw.db, { kind: "egress_refused", decision: "reject", reason: "host_not_allowed", detail: "evil.example:443" }, at(3));
  audit(gw.db, { kind: "tool_outcome", sessionId: "t2", tool: "gmail_recent_important", outcome: "error:auth_expired", tainted: true }, at(4));
});
afterEach(() => gw.close());

describe("audit API", () => {
  it("requires the caller token", async () => {
    expect((await get("/audit/events", null)).status).toBe(401);
    expect((await get("/audit/summary", "wrong")).status).toBe(401);
    expect((await get("/audit/verify", null)).status).toBe(401);
  });

  it("is read-only", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect((await get("/audit/events", TEST_TOKEN, method)).status).toBe(405);
    }
  });

  it("filters by session, decision and kind", async () => {
    const bySession = (await (await get("/audit/events?session=t1")).json()) as { events: { id: number }[] };
    expect(bySession.events.map((e) => e.id)).toEqual([3, 2, 1]);
    const denies = (await (await get("/audit/events?decision=deny")).json()) as { events: { reason: string }[] };
    expect(denies.events).toEqual([expect.objectContaining({ reason: "unknown_tool" })]);
    const kinds = (await (await get("/audit/events?kind=egress_refused,tool_outcome")).json()) as { events: { kind: string }[] };
    expect(kinds.events.map((e) => e.kind)).toEqual(["tool_outcome", "egress_refused", "tool_outcome"]);
    const window = (await (await get("/audit/events?since=2026-12-27T08:00:02Z&until=2026-12-27T08:00:04Z")).json()) as { events: { id: number }[] };
    expect(window.events.map((e) => e.id)).toEqual([4, 3]);
  });

  it("filters to refusals only", async () => {
    const page = (await (await get("/audit/events?refusal=1")).json()) as { events: { id: number }[] };
    expect(page.events.map((e) => e.id)).toEqual([4, 3]);
  });

  it("counts per bucket between edges", async () => {
    const s = (await (await get("/audit/summary?edges=2026-12-27T08:00:00Z,2026-12-27T08:00:03Z,2026-12-27T08:00:10Z")).json()) as {
      buckets: unknown[];
    };
    expect(s.buckets).toEqual([
      { start: "2026-12-27T08:00:00.000Z", toolCalls: 2, refusals: 1 },
      { start: "2026-12-27T08:00:03.000Z", toolCalls: 0, refusals: 1 },
    ]);
  });

  it("pages by record ID without overlap", async () => {
    const seen: number[] = [];
    let path = "/audit/events?limit=2";
    for (;;) {
      const page = (await (await get(path)).json()) as { events: { id: number }[]; nextBefore: number | null };
      expect(page.events.length).toBeLessThanOrEqual(2);
      seen.push(...page.events.map((e) => e.id));
      if (page.nextBefore === null) break;
      path = `/audit/events?limit=2&before=${page.nextBefore}`;
    }
    expect(seen).toEqual([5, 4, 3, 2, 1]);
  });

  it("tails newer records oldest first", async () => {
    const page = (await (await get("/audit/events?after=3")).json()) as { events: { id: number }[] };
    expect(page.events.map((e) => e.id)).toEqual([4, 5]);
  });

  it("rejects invalid queries", async () => {
    expect((await get("/audit/events?limit=500")).status).toBe(400);
    expect((await get("/audit/events?since=yesterday")).status).toBe(400);
    expect((await get("/audit/events?bogus=1")).status).toBe(400);
  });

  it("summarises counts and refusals", async () => {
    const s = await (await get("/audit/summary")).json();
    expect(s).toMatchObject({
      total: 5,
      byDecision: { allow: 1, deny: 1 },
      refusalsByReason: { unknown_tool: 1, host_not_allowed: 1 },
      byOutcome: { ok: 1, auth_expired: 1 },
      taintedSessions: 1,
      lastId: 5,
    });
  });

  it("reports chain verification", async () => {
    expect(await (await get("/audit/verify")).json()).toEqual({ ok: true, count: 5 });
  });
});

describe("audit access for the agent", () => {
  it("is not exposed as an MCP tool", () => {
    const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
    const secrets = { googleClientId: "id", googleClientSecret: "secret", googleRefreshToken: "token" };
    const tools = new ToolRegistry(buildTools(config, secrets, openDb(":memory:"))).mcpToolList();
    expect(tools.length).toBeGreaterThan(0);
    for (const t of tools) expect(`${t.name} ${t.description}`).not.toMatch(/audit/i);
    expect(tools.map((t) => t.name).sort()).toEqual(["calendar_events", "chat_recent_mentions", "gmail_recent_important"]);
  });
});
