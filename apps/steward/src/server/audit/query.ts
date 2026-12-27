import { addDays, localDate, startOfLocalDate } from "@steward/shared";
import type { DB } from "../db.js";
import type { GatewayClient } from "../gateway.js";
import {
  type AuditEvent,
  type AuditEventType,
  type EventRow,
  type GatewayRow,
  type JobRow,
  type RunRow,
  fromEvent,
  fromGateway,
  fromJob,
  fromRun,
  gatewayKinds,
} from "./events.js";

export interface AuditFilter {
  since?: string | undefined;
  until?: string | undefined;
  types?: AuditEventType[] | undefined;
  decision?: string[] | undefined;
  tool?: string[] | undefined;
  session?: string | undefined;
  refusal?: boolean | undefined;
}

/** Position in the merged trail: gateway record ID and app (ts, key), each with an "exhausted" flag. */
interface Cursor {
  g: number | null;
  gd: boolean;
  a: [string, string] | null;
  ad: boolean;
}

export interface Page {
  events: AuditEvent[];
  next: string | null;
  partial?: true;
  reason?: "gateway_unreachable";
}

const encode = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");
export function decodeCursor(s: string | undefined): Cursor | null {
  if (!s) return { g: null, gd: false, a: null, ad: false };
  try {
    const c = JSON.parse(Buffer.from(s, "base64url").toString()) as Cursor;
    const okA = c.a === null || (Array.isArray(c.a) && c.a.length === 2 && c.a.every((x) => typeof x === "string"));
    if ((c.g === null || Number.isInteger(c.g)) && typeof c.gd === "boolean" && typeof c.ad === "boolean" && okA) return c;
  } catch {
    // fall through
  }
  return null;
}

const iso = (s: string) => new Date(s).toISOString();

/** Sort key within the app tables; zero-padded so string order matches insertion order. */
const appKey = (table: "run" | "ev" | "job", seq: number) => `${table}:${String(seq).padStart(12, "0")}`;

/** Newest first: by time, then gateway before app (gateway records are written during the run), then key. */
function newestFirst(x: { ts: string; key: string }, y: { ts: string; key: string }): number {
  if (x.ts !== y.ts) return x.ts < y.ts ? 1 : -1;
  return x.key < y.key ? 1 : x.key > y.key ? -1 : 0;
}

interface Keyed {
  ts: string;
  key: string;
  event: AuditEvent;
}

/** Reads the app's audit tables, newest first, honouring the filter and an optional (ts, key) cursor. */
export function appEvents(db: DB, f: AuditFilter, before: [string, string] | null, limit: number): Keyed[] {
  if (f.decision?.length) return []; // app records carry no policy decision
  const wants = (t: AuditEventType) => (!f.types?.length || f.types.includes(t)) && (!f.refusal || t === "refusal");
  const out: Keyed[] = [];
  const run = (table: string, prefix: "run" | "ev" | "job", tsCol: string, extra: string[], params: unknown[]) => {
    const where = [...extra];
    const p = [...params];
    if (f.since) {
      where.push(`${tsCol} >= ?`);
      p.push(iso(f.since));
    }
    if (f.until) {
      where.push(`${tsCol} < ?`);
      p.push(iso(f.until));
    }
    if (f.session) {
      where.push("session_id = ?");
      p.push(f.session);
    }
    if (before) {
      where.push(`(${tsCol} < ? OR (${tsCol} = ? AND '${prefix}:' || printf('%012d', seq) < ?))`);
      p.push(before[0], before[0], before[1]);
    }
    const sql = `SELECT * FROM ${table} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${tsCol} DESC, seq DESC LIMIT ?`;
    return db.prepare(sql).all(...p, limit) as unknown[];
  };
  if (wants("run") && !f.tool?.length) {
    for (const r of run("agent_runs", "run", "started_at", [], []) as RunRow[]) {
      out.push({ ts: r.started_at, key: appKey("run", r.seq), event: fromRun(r) });
    }
  }
  const evTypes = (["tool_use", "refusal"] as const).filter(wants);
  if (evTypes.length) {
    const extra = [`type IN (${evTypes.map(() => "?").join(",")})`];
    const params: unknown[] = [...evTypes];
    if (f.tool?.length) {
      extra.push(`tool IN (${f.tool.map(() => "?").join(",")})`);
      params.push(...f.tool);
    }
    for (const r of run("agent_events", "ev", "ts", extra, params) as EventRow[]) {
      out.push({ ts: r.ts, key: appKey("ev", r.seq), event: fromEvent(r) });
    }
  }
  if (wants("job") && !f.tool?.length) {
    for (const r of run("job_runs", "job", "started_at", [], []) as JobRow[]) {
      out.push({ ts: r.started_at, key: appKey("job", r.seq), event: fromJob(r) });
    }
  }
  return out.sort(newestFirst).slice(0, limit);
}

/** Query parameters for the gateway, or null when the filter excludes every gateway record. */
function gatewayQuery(f: AuditFilter): Record<string, string | undefined> | null {
  let kinds: string[] | undefined;
  if (f.types?.length) {
    kinds = f.types.flatMap(gatewayKinds);
    if (kinds.length === 0) return null;
  }
  return {
    since: f.since,
    until: f.until,
    kind: kinds?.join(","),
    decision: f.decision?.join(","),
    tool: f.tool?.join(","),
    session: f.session,
    refusal: f.refusal ? "1" : undefined,
  };
}

interface GatewayPage {
  events: GatewayRow[];
  nextBefore: number | null;
}

/** One page of the merged trail, newest first. */
export async function auditPage(
  db: DB,
  gateway: GatewayClient,
  f: AuditFilter,
  cursor: Cursor,
  limit: number,
): Promise<Page> {
  const gq = gatewayQuery(f);
  let partial = false;
  let gw: GatewayPage = { events: [], nextBefore: null };
  let gd = cursor.gd || gq === null;
  if (!gd) {
    try {
      gw = await gateway.audit<GatewayPage>("events", { ...gq, limit, before: cursor.g ?? undefined });
    } catch {
      partial = true;
      gd = true;
    }
  }
  const app = cursor.ad ? [] : appEvents(db, f, cursor.a, limit + 1);

  const merged: Keyed[] = [
    ...gw.events.map((r) => ({ ts: r.ts, key: `~gw:${String(r.id).padStart(12, "0")}`, event: fromGateway(r) })),
    ...app,
  ].sort(newestFirst);
  const taken = merged.slice(0, limit);

  const takenGw = taken.filter((k) => k.event.source === "gateway");
  const takenApp = taken.filter((k) => k.event.source === "app");
  const lastGw = takenGw.at(-1);
  const lastApp = takenApp.at(-1);
  const next: Cursor = {
    g: lastGw ? Number(lastGw.event.id.slice(3)) : cursor.g,
    gd: gd || (takenGw.length === gw.events.length && gw.nextBefore === null),
    a: lastApp ? [lastApp.ts, lastApp.key] : cursor.a,
    ad: cursor.ad || (takenApp.length === app.length && app.length <= limit),
  };
  const page: Page = { events: taken.map((k) => k.event), next: next.gd && next.ad ? null : encode(next) };
  if (partial) Object.assign(page, { partial: true, reason: "gateway_unreachable" });
  return page;
}

export interface SessionTrace {
  sessionId: string;
  events: AuditEvent[];
  /** ID of the first gateway decision that left the session tainted. */
  taintedAt: string | null;
  thread: { id: string; title: string; exists: true } | { id: string; exists: false } | null;
  truncated: boolean;
  partial?: true;
  reason?: "gateway_unreachable";
}

export const TRACE_CAP = 2000;

/** Everything recorded for one session, oldest first, capped at TRACE_CAP events. */
export async function sessionTrace(
  db: DB,
  gateway: GatewayClient,
  sessionId: string,
  thread: (id: string) => { id: string; title: string } | null,
): Promise<SessionTrace> {
  const gwRows: GatewayRow[] = [];
  let partial = false;
  try {
    let before: number | undefined;
    while (gwRows.length < TRACE_CAP) {
      const page = await gateway.audit<GatewayPage>("events", { session: sessionId, limit: 200, before });
      gwRows.push(...page.events);
      if (page.nextBefore === null) break;
      before = page.nextBefore;
    }
  } catch {
    partial = true;
  }
  const app = appEvents(db, { session: sessionId }, null, TRACE_CAP + 1);
  const all: Keyed[] = [
    ...gwRows.map((r) => ({ ts: r.ts, key: `~gw:${String(r.id).padStart(12, "0")}`, event: fromGateway(r) })),
    ...app,
  ].sort(newestFirst);
  const truncated = all.length > TRACE_CAP;
  const events = all.slice(0, TRACE_CAP).reverse().map((k) => k.event);
  const tainted = events.find((e) => e.type === "tool_call" && e.tainted === true);

  const threadId = events.find((e) => e.run?.threadId)?.run?.threadId ?? null;
  const t = threadId ? thread(threadId) : thread(sessionId);
  const trace: SessionTrace = {
    sessionId,
    events,
    taintedAt: tainted?.id ?? null,
    thread: t ? { id: t.id, title: t.title, exists: true } : threadId ? { id: threadId, exists: false } : null,
    truncated,
  };
  if (partial) Object.assign(trace, { partial: true, reason: "gateway_unreachable" });
  return trace;
}

export type WindowName = "today" | "7d" | "30d";

/** Time window and bucket edges in the configured zone: hourly for today, daily otherwise. */
export function windowEdges(name: WindowName, now: number, tz: string): { since: string; until: string; bucket: "hour" | "day"; edges: string[] } {
  const today = localDate(now, tz);
  const tomorrow = startOfLocalDate(addDays(today, 1), tz);
  if (name === "today") {
    const start = startOfLocalDate(today, tz);
    const edges: string[] = [];
    for (let t = start; t <= tomorrow; t += 3_600_000) edges.push(new Date(t).toISOString());
    if (edges.at(-1) !== new Date(tomorrow).toISOString()) edges.push(new Date(tomorrow).toISOString());
    return { since: edges[0]!, until: edges.at(-1)!, bucket: "hour", edges };
  }
  const days = name === "7d" ? 7 : 30;
  const edges: string[] = [];
  for (let i = days - 1; i >= -1; i--) edges.push(new Date(startOfLocalDate(addDays(today, -i), tz)).toISOString());
  return { since: edges[0]!, until: edges.at(-1)!, bucket: "day", edges };
}

interface GatewaySummary {
  total: number;
  byKind: Record<string, number>;
  byDecision: Record<string, number>;
  refusalsByReason: Record<string, number>;
  byOutcome: Record<string, number>;
  taintedSessions: number;
  lastId: number | null;
  buckets?: { start: string; toolCalls: number; refusals: number }[];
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
  partial?: true;
  reason?: "gateway_unreachable";
}

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
function addInto(target: Record<string, number>, src: Record<string, number>, prefix = "") {
  for (const [k, v] of Object.entries(src)) target[prefix + k] = (target[prefix + k] ?? 0) + v;
}

export async function auditSummary(
  db: DB,
  gateway: GatewayClient,
  w: { since: string; until: string; bucket: "hour" | "day"; edges: string[] },
): Promise<AuditSummary> {
  const group = (sql: string, ...p: unknown[]): Record<string, number> =>
    Object.fromEntries((db.prepare(sql).all(...p) as { k: string | null; n: number }[]).map((r) => [r.k ?? "unknown", r.n]));
  const runWin = "started_at >= ? AND started_at < ?";
  const evWin = "ts >= ? AND ts < ?";
  const win = [w.since, w.until];

  let gw: GatewaySummary | null = null;
  try {
    gw = await gateway.audit<GatewaySummary>("summary", { since: w.since, until: w.until, edges: w.edges.join(",") });
  } catch {
    gw = null;
  }

  const runsByOutcome = group(`SELECT coalesce(outcome, 'running') AS k, count(*) AS n FROM agent_runs WHERE ${runWin} GROUP BY k`, ...win);
  const runsByTrigger = group(`SELECT trigger AS k, count(*) AS n FROM agent_runs WHERE ${runWin} GROUP BY k`, ...win);
  const jobsByOutcome = group(`SELECT coalesce(outcome, 'running') AS k, count(*) AS n FROM job_runs WHERE ${runWin} GROUP BY k`, ...win);
  const appRefusalsBySource = group(`SELECT source AS k, count(*) AS n FROM agent_events WHERE type = 'refusal' AND ${evWin} GROUP BY k`, ...win);
  const appRefusalsByReason = group(`SELECT reason AS k, count(*) AS n FROM agent_events WHERE type = 'refusal' AND ${evWin} GROUP BY k`, ...win);
  const runErrors = group(`SELECT error_kind AS k, count(*) AS n FROM agent_runs WHERE outcome = 'error' AND ${runWin} GROUP BY k`, ...win);
  const jobErrors = group(`SELECT job || ':' || coalesce(detail, 'error') AS k, count(*) AS n FROM job_runs WHERE outcome = 'error' AND ${runWin} GROUP BY k`, ...win);
  const totals = db
    .prepare(
      `SELECT coalesce(sum(tokens_in), 0) AS i, coalesce(sum(tokens_out), 0) AS o, coalesce(sum(cache_read), 0) AS cr,
              coalesce(sum(cache_write), 0) AS cw, coalesce(sum(cost_usd), 0) AS c FROM agent_runs WHERE ${runWin}`,
    )
    .get(...win) as { i: number; o: number; cr: number; cw: number; c: number };

  const byReason: Record<string, number> = {};
  addInto(byReason, appRefusalsByReason);
  if (gw) addInto(byReason, gw.refusalsByReason);
  const bySource: Record<string, number> = { ...appRefusalsBySource };
  if (gw) bySource.gateway = sum(gw.refusalsByReason);
  const errors: Record<string, number> = {};
  addInto(errors, runErrors, "run:");
  addInto(errors, jobErrors, "job:");
  if (gw) addInto(errors, Object.fromEntries(Object.entries(gw.byOutcome).filter(([k]) => k !== "ok")), "tool:");

  const bucketRuns = db.prepare(`SELECT count(*) AS n FROM agent_runs WHERE ${runWin}`);
  const bucketRefusals = db.prepare(`SELECT count(*) AS n FROM agent_events WHERE type = 'refusal' AND ${evWin}`);
  const buckets = w.edges.slice(0, -1).map((start, i) => {
    const end = w.edges[i + 1]!;
    const g = gw?.buckets?.[i];
    return {
      start,
      runs: (bucketRuns.get(start, end) as { n: number }).n,
      toolCalls: g?.toolCalls ?? 0,
      refusals: (bucketRefusals.get(start, end) as { n: number }).n + (g?.refusals ?? 0),
    };
  });

  const summary: AuditSummary = {
    window: { since: w.since, until: w.until, bucket: w.bucket },
    runs: { total: sum(runsByOutcome), byOutcome: runsByOutcome, byTrigger: runsByTrigger },
    jobs: { total: sum(jobsByOutcome), byOutcome: jobsByOutcome },
    toolCalls: { total: gw?.byKind.tool_call ?? 0, byDecision: gw?.byDecision ?? {} },
    refusals: { total: sum(bySource), bySource, byReason },
    errors: { total: sum(errors), byKind: errors },
    tokens: { in: totals.i, out: totals.o, cacheRead: totals.cr, cacheWrite: totals.cw },
    costUsd: totals.c,
    taintedSessions: gw?.taintedSessions ?? 0,
    buckets,
  };
  if (!gw) Object.assign(summary, { partial: true, reason: "gateway_unreachable" });
  return summary;
}

/** Tracks what a live feed has sent and returns what is new since, including runs and jobs that closed. */
export function createTail(db: DB, gateway: GatewayClient) {
  const max = (table: string) => (db.prepare(`SELECT coalesce(max(seq), 0) AS n FROM ${table}`).get() as { n: number }).n;
  const openSeqs = (table: string) =>
    new Set((db.prepare(`SELECT seq FROM ${table} WHERE ended_at IS NULL`).all() as { seq: number }[]).map((r) => r.seq));
  let gwAfter: number | null = null;
  let run = max("agent_runs");
  let ev = max("agent_events");
  let job = max("job_runs");
  // Runs and jobs that were open when last seen; they are sent again once they close.
  const openRuns = openSeqs("agent_runs");
  const openJobs = openSeqs("job_runs");

  /** New rows after `after`, plus previously open rows that have closed since. */
  const fresh = <R extends { seq: number; ended_at: string | null }>(table: string, after: number, open: Set<number>): R[] => {
    const ids = [...open];
    const rows = db
      .prepare(
        `SELECT * FROM ${table} WHERE seq > ?${ids.length ? ` OR (ended_at IS NOT NULL AND seq IN (${ids.map(() => "?").join(",")}))` : ""} ORDER BY seq`,
      )
      .all(after, ...ids) as R[];
    for (const r of rows) {
      if (r.ended_at === null) open.add(r.seq);
      else open.delete(r.seq);
    }
    return rows;
  };

  return {
    async init(): Promise<void> {
      try {
        const page = await gateway.audit<GatewayPage>("events", { limit: 1 });
        gwAfter = page.events[0]?.id ?? 0;
      } catch {
        gwAfter = null;
      }
    },
    /** New and updated events since the last call, oldest first. Updated runs/jobs reuse their ID. */
    async poll(): Promise<AuditEvent[]> {
      const out: Keyed[] = [];
      if (gwAfter === null) await this.init();
      if (gwAfter !== null) {
        try {
          const page = await gateway.audit<GatewayPage>("events", { after: gwAfter, limit: 200 });
          for (const r of page.events) out.push({ ts: r.ts, key: `~gw:${String(r.id).padStart(12, "0")}`, event: fromGateway(r) });
          gwAfter = page.events.at(-1)?.id ?? gwAfter;
        } catch {
          // gateway down: app events still flow
        }
      }
      const runs = fresh<RunRow>("agent_runs", run, openRuns);
      for (const r of runs) out.push({ ts: r.started_at, key: appKey("run", r.seq), event: fromRun(r) });
      const evs = db.prepare("SELECT * FROM agent_events WHERE seq > ? ORDER BY seq").all(ev) as EventRow[];
      for (const r of evs) out.push({ ts: r.ts, key: appKey("ev", r.seq), event: fromEvent(r) });
      const jobs = fresh<JobRow>("job_runs", job, openJobs);
      for (const r of jobs) out.push({ ts: r.started_at, key: appKey("job", r.seq), event: fromJob(r) });
      run = Math.max(run, ...runs.map((r) => r.seq));
      ev = Math.max(ev, ...evs.map((r) => r.seq));
      job = Math.max(job, ...jobs.map((r) => r.seq));
      return out.sort(newestFirst).reverse().map((k) => k.event);
    },
  };
}
