import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type AuditEvent,
  type AuditSummary,
  NO_FILTERS,
  apiQuery,
  appendPage,
  filtersFromSearch,
  filtersToSearch,
  groupByRun,
  matches,
  upsertLive,
} from "../../audit.js";
import { REASONS, reasonText } from "../../audit-reasons.js";
import { OverviewView } from "./Overview.js";
import { RefusalsView, groupRefusals } from "./Refusals.js";
import { SessionTraceView } from "./SessionTrace.js";
import { FilterBar, TimelineList, activeCount } from "./Timeline.js";
import { ActivityTabs } from "./parts.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (el: React.ReactElement) =>
  html(el)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const ev = (id: string, patch: Partial<AuditEvent> = {}): AuditEvent => ({
  id,
  ts: "2026-12-27T09:00:00.000Z",
  source: "gateway",
  type: "tool_call",
  sessionId: "t1",
  runId: null,
  tool: "calendar_events",
  decision: "allow",
  reason: "allowed",
  outcome: null,
  tainted: false,
  argsHash: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2",
  detail: null,
  refusal: false,
  ...patch,
});

const run = (id: string, runId: string, ts: string, endedAt: string, patch: Partial<AuditEvent> = {}): AuditEvent =>
  ev(id, {
    source: "app",
    type: "run",
    ts,
    runId,
    tool: null,
    decision: null,
    reason: null,
    outcome: "ok",
    tainted: null,
    argsHash: null,
    detail: "chat",
    run: {
      trigger: "chat", threadId: "t1", model: "claude-sonnet-5-6", endedAt, errorKind: null,
      tokensIn: 1200, tokensOut: 80, cacheRead: 0, cacheWrite: 0, costUsd: 0.012, turns: 2, toolCalls: 1,
    },
    ...patch,
  });

const summary = (patch: Partial<AuditSummary> = {}): AuditSummary => ({
  window: { since: "2026-12-26T23:00:00.000Z", until: "2026-12-27T23:00:00.000Z", bucket: "hour" },
  runs: { total: 4, byOutcome: { ok: 3, error: 1 }, byTrigger: { chat: 3, brief: 1 } },
  jobs: { total: 2, byOutcome: { ok: 2 } },
  toolCalls: { total: 9, byDecision: { allow: 8, deny: 1 } },
  refusals: { total: 2, bySource: { gateway: 1, guard: 1 }, byReason: { unknown_tool: 1, not_gateway_tool: 1 } },
  errors: { total: 1, byKind: { "run:model_unreachable": 1 } },
  tokens: { in: 5000, out: 400, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0.0421,
  taintedSessions: 2,
  buckets: Array.from({ length: 24 }, (_, h) => ({
    start: new Date(Date.UTC(2026, 11, 26, 23 + h)).toISOString(),
    runs: h === 9 ? 2 : 0,
    toolCalls: h === 9 ? 5 : 0,
    refusals: h === 9 ? 1 : 0,
  })),
  ...patch,
});

describe("reason glossary", () => {
  // Every code the gateway (policy, MCP endpoint, proxy, Google tools) and the app (guard, SDK, runs, jobs) can record.
  const EMITTED = [
    "allowed", "approved", "unknown_tool", "invalid_arguments", "approval_required",
    "unauthenticated", "missing_session", "approval_created", "agent_tool", "invalid_request", "invalid_session",
    "host_not_allowed", "port_not_allowed", "bad_target", "not_connect",
    "not_gateway_tool", "permission_denied",
    "model_auth", "model_unreachable", "gateway_unreachable", "failed",
    "auth_expired", "rate_limited", "unavailable", "invalid_window", "internal",
    "not_found", "not_allowed", "rejected", "unexpected_result", "operation_refused", "atlas_operation_refused",
    "ready", "exists", "busy", "calendar_error", "write_error", "pushed", "exception", "app_token_missing",
  ];
  it("has a sentence for every emitted code", () => {
    for (const code of EMITTED) expect(REASONS[code], code).toMatch(/\w/);
  });
  it("says both what failed and why for a calendar job's detail", () => {
    expect(reasonText("calendar_error:auth_expired")).toBe("Calendar couldn't be read: Google needs a new sign-in");
    expect(reasonText("write_error:permission_denied")).toBe("Calendar couldn't be changed; tried again at the next check: Google refused access (scope or admin policy)");
    expect(reasonText("calendar_error:app_token_missing")).toBe("Calendar couldn't be read: steward's app token (STEWARD_APP_TOKEN) is not set");
    expect(reasonText("calendar_error:something_new")).toBe("calendar_error:something_new");
  });
  it("falls back to the code itself", () => {
    expect(reasonText("something_new")).toBe("something_new");
    expect(reasonText(null)).toBeNull();
  });
});

describe("filters", () => {
  it("round-trip through the URL and ignore junk", () => {
    const f = filtersFromSearch("?type=tool_call,bogus&decision=deny&refusal=1&session=t1&window=7d&tool=gmail_recent_important");
    expect(f).toEqual({ types: ["tool_call"], decision: ["deny"], tool: "gmail_recent_important", session: "t1", refusal: true, window: "7d" });
    expect(filtersFromSearch(filtersToSearch(f))).toEqual(f);
    expect(filtersToSearch(NO_FILTERS)).toBe("");
    expect(activeCount(f)).toBe(6);
  });

  it("hide push events unless asked for", () => {
    const q = new URLSearchParams(apiQuery(NO_FILTERS, Date.now()));
    expect(q.get("type")).not.toContain("push");
    expect(new URLSearchParams(apiQuery({ ...NO_FILTERS, types: ["push"] }, Date.now())).get("type")).toBe("push");
  });

  it("decide whether a live event belongs in the list", () => {
    const deny = ev("gw:2", { decision: "deny", refusal: true });
    expect(matches(deny, filtersFromSearch("?decision=deny"), Date.now())).toBe(true);
    expect(matches(ev("gw:1"), filtersFromSearch("?decision=deny"), Date.now())).toBe(false);
    expect(matches(ev("gw:1", { sessionId: "t2" }), filtersFromSearch("?session=t1"), Date.now())).toBe(false);
    expect(matches(ev("gw:3", { type: "push" }), NO_FILTERS, Date.now())).toBe(false);
  });

  it("render as pressed chips", () => {
    const out = html(<FilterBar filters={filtersFromSearch("?decision=deny&session=t1")} onChange={() => {}} />);
    expect(out).toMatch(/aria-pressed="true"[^>]*>Denied/);
    expect(out).toContain("Filters (2)");
    expect(text(<FilterBar filters={filtersFromSearch("?session=t1")} onChange={() => {}} />)).toContain("session t1 ×");
  });
});

describe("timeline list", () => {
  it("appends pages without duplicates", () => {
    const a = [ev("gw:3"), ev("gw:2")];
    expect(appendPage(a, [ev("gw:2"), ev("gw:1")]).map((e) => e.id)).toEqual(["gw:3", "gw:2", "gw:1"]);
  });

  it("inserts live events newest first and replaces a run when it closes", () => {
    const open = run("app:run:1", "r1", "2026-12-27T09:00:00.000Z", "", { outcome: null });
    let list = [open, ev("gw:0", { ts: "2026-12-27T08:00:00.000Z" })];
    list = upsertLive(list, ev("gw:9", { ts: "2026-12-27T09:30:00.000Z" }));
    expect(list.map((e) => e.id)).toEqual(["gw:9", "app:run:1", "gw:0"]);
    list = upsertLive(list, { ...open, outcome: "ok" });
    expect(list.map((e) => [e.id, e.outcome])).toEqual([["gw:9", null], ["app:run:1", "ok"], ["gw:0", null]]);
  });

  it("shows decision, reason in words, and the hash, but never argument values", () => {
    const deny = ev("gw:2", { decision: "deny", reason: "unknown_tool", tool: "nope", refusal: true, tainted: true });
    const out = html(<TimelineList events={[deny]} withDate={false} />);
    const s = text(<TimelineList events={[deny]} withDate={false} />);
    expect(s).toContain("denied");
    expect(s).toContain("The tool doesn't exist on the gateway unknown_tool");
    expect(s).toContain("sha256 a1b2c3d4e5f6a7b8…");
    expect(s).toContain("values are never stored");
    expect(out).toContain('class="event refusal"');
    expect(out).toContain('href="/activity/session/t1"');
    expect(out).toContain("<details>");
  });

  it("shows run figures", () => {
    const s = text(<TimelineList events={[run("app:run:1", "r1", "2026-12-27T09:00:00.000Z", "2026-12-27T09:00:04.200Z")]} withDate={false} />);
    expect(s).toContain("claude-sonnet-5-6");
    expect(s).toContain("1.2k in · 80 out");
    expect(s).toContain("$0.01");
    expect(s).toContain("4.2 s");
  });
});

describe("overview", () => {
  it("shows counts, refusals in warning colour linking to the refusals view, and the verified badge", () => {
    const out = html(<OverviewView window="today" summary={summary()} verify={{ ok: true, count: 1234 }} latestRefusals={[]} />);
    expect(out).toMatch(/class="stat warn" href="\/activity\/refusals\?window=today"/);
    const s = text(<OverviewView window="today" summary={summary()} verify={{ ok: true, count: 1234 }} latestRefusals={[]} />);
    expect(s).toContain("Runs 4 3 chat · 1 brief");
    expect(s).toContain("Refusals 2 1 gateway · 1 guard");
    expect(s).toContain("Log verified · 1.2k records");
    expect(s).toContain("$0.04");
    expect(s).toContain("2 tainted sessions");
    expect(out).toContain('class="strip-refusal"');
  });

  it("names the first bad record when the chain is broken", () => {
    const s = text(<OverviewView window="today" summary={summary()} verify={{ ok: false, count: 1233, firstBadId: 1234 }} latestRefusals={[]} />);
    expect(s).toContain("Log chain broken at record 1234");
  });

  it("names the cause of the most common job error", () => {
    const s = text(<OverviewView window="today" summary={summary({ errors: { total: 3, byKind: { "time_blocks:calendar_error:auth_expired": 3 } } })} verify={{ ok: true, count: 1 }} latestRefusals={[]} />);
    expect(s).toContain("3× Calendar couldn't be read: Google needs a new sign-in");
  });

  it("says plainly when nothing happened", () => {
    const empty = summary({
      runs: { total: 0, byOutcome: {}, byTrigger: {} },
      jobs: { total: 0, byOutcome: {} },
      toolCalls: { total: 0, byDecision: {} },
      refusals: { total: 0, bySource: {}, byReason: {} },
      errors: { total: 0, byKind: {} },
      taintedSessions: 0,
    });
    const out = html(<OverviewView window="today" summary={empty} verify={{ ok: true, count: 0 }} latestRefusals={[]} />);
    expect(out).toContain("No agent activity today");
    expect(out).not.toContain("<svg");
  });

  it("warns when the gateway part is missing", () => {
    expect(text(<OverviewView window="7d" summary={summary({ partial: true })} verify={null} latestRefusals={[]} />)).toContain(
      "gateway couldn't be reached",
    );
  });
});

describe("refusals view", () => {
  const refusals = [
    ev("gw:4", { type: "egress_refused", decision: "reject", reason: "host_not_allowed", tool: null, sessionId: null, detail: "evil.example:443", refusal: true }),
    ev("app:ev:2", { source: "app", type: "refusal", decision: null, reason: "not_gateway_tool", tool: "Bash", detail: "guard", refusal: true }),
    ev("app:ev:5", { source: "app", type: "refusal", decision: null, reason: "not_gateway_tool", tool: "WebFetch", detail: "guard", refusal: true }),
  ];
  it("groups by reason, largest first", () => {
    expect(groupRefusals(refusals).map((g) => [g.reason, g.events.length])).toEqual([["not_gateway_tool", 2], ["host_not_allowed", 1]]);
  });
  it("lists egress refusals with the refused host, and guard refusals with their source", () => {
    const s = text(<RefusalsView events={refusals} withDate capped={false} />);
    expect(s).toContain("Connection to a host outside the model allowlist host_not_allowed 1");
    expect(s).toContain("evil.example:443");
    expect(s).toContain("steward's tool guard");
    expect(html(<RefusalsView events={refusals} withDate capped={false} />)).toContain('href="/activity/session/t1"');
  });
  it("says when there are none", () => {
    expect(text(<RefusalsView events={[]} withDate capped={false} />)).toContain("No refusals in this window");
  });
});

describe("session trace", () => {
  const events = [
    run("app:run:1", "r1", "2026-12-27T09:00:00.000Z", "2026-12-27T09:00:40.000Z"),
    ev("app:ev:1", { source: "app", type: "tool_use", runId: "r1", ts: "2026-12-27T09:00:05.000Z", decision: null, reason: null, tainted: null, argsHash: null }),
    ev("gw:1", { ts: "2026-12-27T09:00:10.000Z", tainted: true }),
    ev("gw:3", { ts: "2026-12-27T09:00:30.000Z", decision: "deny", reason: "unknown_tool", tainted: true, refusal: true }),
    ev("gw:9", { ts: "2026-12-27T11:00:00.000Z", tainted: true }),
  ];
  it("groups by run and keeps later gateway records outside it", () => {
    expect(groupByRun(events).map((g) => [g.run?.id ?? null, g.events.map((e) => e.id)])).toEqual([
      ["app:run:1", ["app:ev:1", "gw:1", "gw:3"]],
      [null, ["gw:9"]],
    ]);
  });
  it("marks where the session became tainted and links the thread", () => {
    const trace = { sessionId: "t1", events, taintedAt: "gw:1", thread: { id: "t1", title: "what's next?", exists: true as const }, truncated: false };
    const out = html(<SessionTraceView trace={trace} />);
    expect(out.match(/taint-banner/g)).toHaveLength(1);
    expect(out.indexOf("taint-banner")).toBeLessThan(out.indexOf("gw:1"));
    expect(out).toContain('href="/t/t1"');
    expect(text(<SessionTraceView trace={trace} />)).toContain("Open conversation: what's next?");
  });
  it("says when the thread has expired", () => {
    const trace = { sessionId: "t1", events, taintedAt: null, thread: { id: "t1", exists: false as const }, truncated: false };
    const s = text(<SessionTraceView trace={trace} />);
    expect(s).toContain("Thread expired");
    expect(s).toContain("clean");
  });
});

describe("activity navigation", () => {
  it("marks the current tab", () => {
    expect(html(<ActivityTabs path="/activity/refusals" />)).toMatch(/href="\/activity\/refusals" aria-current="page"/);
  });
});
