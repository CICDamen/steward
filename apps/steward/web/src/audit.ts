// Audit trail shapes returned by /api/audit (mirrors src/server/audit) and the UI's pure helpers.

export type AuditEventType =
  | "run"
  | "job"
  | "tool_use"
  | "tool_call"
  | "tool_outcome"
  | "refusal"
  | "request_rejected"
  | "egress_refused"
  | "approval"
  | "push";

export type Decision = "allow" | "deny" | "needs_approval" | "reject";

export interface AuditEvent {
  id: string;
  ts: string;
  source: "gateway" | "app";
  type: AuditEventType;
  sessionId: string | null;
  runId: string | null;
  tool: string | null;
  decision: Decision | null;
  reason: string | null;
  outcome: string | null;
  tainted: boolean | null;
  argsHash: string | null;
  detail: string | null;
  refusal: boolean;
  run?: {
    trigger: string;
    threadId: string | null;
    model: string;
    endedAt: string | null;
    errorKind: string | null;
    tokensIn: number | null;
    tokensOut: number | null;
    cacheRead: number | null;
    cacheWrite: number | null;
    costUsd: number | null;
    turns: number | null;
    toolCalls: number | null;
  };
  job?: { job: string; endedAt: string | null };
}

export interface AuditPage {
  events: AuditEvent[];
  next: string | null;
  partial?: boolean;
}

export interface AuditSummary {
  window: { since: string; until: string; bucket: "hour" | "day" };
  runs: { total: number; byOutcome: Record<string, number>; byTrigger: Record<string, number> };
  jobs: { total: number; byOutcome: Record<string, number> };
  toolCalls: { total: number; byDecision: Record<string, number> };
  refusals: { total: number; bySource: Record<string, number>; byReason: Record<string, number> };
  errors: { total: number; byKind: Record<string, number> };
  tokens: { in: number; out: number; cacheRead: number; cacheWrite: number };
  costUsd: number;
  taintedSessions: number;
  buckets: { start: string; runs: number; toolCalls: number; refusals: number }[];
  partial?: boolean;
}

export type Verification = { ok: true; count: number } | { ok: false; count: number; firstBadId: number } | { ok: null; reason: string };

export interface SessionTrace {
  sessionId: string;
  events: AuditEvent[];
  taintedAt: string | null;
  thread: { id: string; title: string; exists: true } | { id: string; exists: false } | null;
  truncated: boolean;
  partial?: boolean;
}

export type WindowName = "today" | "7d" | "30d";

export const TYPE_LABELS: Record<AuditEventType, string> = {
  run: "Run",
  job: "Job",
  tool_use: "Tool use",
  tool_call: "Tool call",
  tool_outcome: "Outcome",
  refusal: "Refusal",
  request_rejected: "Rejected request",
  egress_refused: "Egress refused",
  approval: "Approval",
  push: "Push",
};

/** Types shown when no type filter is set; push events are noise unless asked for. */
export const DEFAULT_TYPES: AuditEventType[] = ["run", "job", "tool_use", "tool_call", "tool_outcome", "refusal", "request_rejected", "egress_refused", "approval"];

export interface Filters {
  types: AuditEventType[];
  decision: Decision[];
  tool: string | null;
  session: string | null;
  refusal: boolean;
  window: WindowName | "all";
}

export const NO_FILTERS: Filters = { types: [], decision: [], tool: null, session: null, refusal: false, window: "all" };

const TYPES = new Set(Object.keys(TYPE_LABELS));
const DECISIONS = new Set(["allow", "deny", "needs_approval", "reject"]);
const WINDOWS = new Set(["today", "7d", "30d", "all"]);

export function filtersFromSearch(search: string): Filters {
  const p = new URLSearchParams(search);
  const list = (k: string) => (p.get(k) ?? "").split(",").filter(Boolean);
  const w = p.get("window") ?? "all";
  return {
    types: list("type").filter((t) => TYPES.has(t)) as AuditEventType[],
    decision: list("decision").filter((d) => DECISIONS.has(d)) as Decision[],
    tool: p.get("tool") || null,
    session: p.get("session") || null,
    refusal: p.get("refusal") === "1",
    window: (WINDOWS.has(w) ? w : "all") as Filters["window"],
  };
}

export function filtersToSearch(f: Filters): string {
  const p = new URLSearchParams();
  if (f.types.length) p.set("type", f.types.join(","));
  if (f.decision.length) p.set("decision", f.decision.join(","));
  if (f.tool) p.set("tool", f.tool);
  if (f.session) p.set("session", f.session);
  if (f.refusal) p.set("refusal", "1");
  if (f.window !== "all") p.set("window", f.window);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Start of a window, local to the device (the server's summary uses the configured zone). */
export function windowSince(w: Filters["window"], now: number): string | null {
  if (w === "all") return null;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (w === "7d") d.setDate(d.getDate() - 6);
  if (w === "30d") d.setDate(d.getDate() - 29);
  return d.toISOString();
}

/** Query string for /api/audit/events and /export. */
export function apiQuery(f: Filters, now: number, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  p.set("type", (f.types.length ? f.types : DEFAULT_TYPES).join(","));
  if (f.decision.length) p.set("decision", f.decision.join(","));
  if (f.tool) p.set("tool", f.tool);
  if (f.session) p.set("session", f.session);
  if (f.refusal) p.set("refusal", "1");
  const since = windowSince(f.window, now);
  if (since) p.set("since", since);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/** Does a live event belong in a list shown with these filters? */
export function matches(e: AuditEvent, f: Filters, now: number): boolean {
  if (!(f.types.length ? f.types : DEFAULT_TYPES).includes(e.type)) return false;
  if (f.decision.length && (!e.decision || !f.decision.includes(e.decision))) return false;
  if (f.tool && e.tool !== f.tool) return false;
  if (f.session && e.sessionId !== f.session) return false;
  if (f.refusal && !e.refusal) return false;
  const since = windowSince(f.window, now);
  return !since || e.ts >= since;
}

/** Appends a page, dropping events already shown. */
export function appendPage(list: AuditEvent[], page: AuditEvent[]): AuditEvent[] {
  const seen = new Set(list.map((e) => e.id));
  return [...list, ...page.filter((e) => !seen.has(e.id))];
}

/** Adds or updates a live event, keeping newest first. A run that closed replaces its open version in place. */
export function upsertLive(list: AuditEvent[], e: AuditEvent): AuditEvent[] {
  const i = list.findIndex((x) => x.id === e.id);
  if (i >= 0) return list.map((x, j) => (j === i ? e : x));
  const at = list.findIndex((x) => x.ts < e.ts);
  return at < 0 ? [...list, e] : [...list.slice(0, at), e, ...list.slice(at)];
}

/** Groups a session's events by run: events outside any run (scheduler, gateway-only) go in a group of their own. */
export function groupByRun(events: AuditEvent[]): { run: AuditEvent | null; events: AuditEvent[] }[] {
  const groups: { run: AuditEvent | null; events: AuditEvent[] }[] = [];
  let current: { run: AuditEvent | null; events: AuditEvent[] } | null = null;
  for (const e of events) {
    if (e.type === "run") {
      current = { run: e, events: [] };
      groups.push(current);
      continue;
    }
    const inRun = current?.run && (e.runId === current.run.runId || (e.source === "gateway" && withinRun(e, current.run)));
    if (inRun) current!.events.push(e);
    else {
      const last = groups.at(-1);
      if (last && !last.run) last.events.push(e);
      else groups.push({ run: null, events: [e] });
      current = groups.at(-1)!;
    }
  }
  return groups;
}

function withinRun(e: AuditEvent, run: AuditEvent): boolean {
  const end = run.run?.endedAt;
  return e.ts >= run.ts && (!end || e.ts <= end);
}

export function formatTime(iso: string, withDate = false): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  return withDate ? `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}` : time;
}

export function formatCost(usd: number): string {
  return usd === 0 ? "$0" : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

export function formatCount(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function durationText(startIso: string, endIso: string | null | undefined): string | null {
  if (!endIso) return null;
  const ms = Date.parse(endIso) - Date.parse(startIso);
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}
