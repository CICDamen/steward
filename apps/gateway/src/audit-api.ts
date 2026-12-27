import { Hono } from "hono";
import { z } from "zod";
import { bearerMatches } from "./auth.js";
import { type AuditRow, type DB, verifyChain } from "./db.js";

const csv = z
  .string()
  .max(512)
  .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const iso = z.iso.datetime({ offset: true });

export const EventsQuery = z.strictObject({
  since: iso.optional(),
  until: iso.optional(),
  kind: csv.optional(),
  decision: csv.optional(),
  tool: csv.optional(),
  session: z.string().max(128).optional(),
  /** `1`: only refusals (non-allow tool calls, rejected requests, refused egress). */
  refusal: z.literal("1").optional(),
  before: z.coerce.number().int().positive().optional(),
  after: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type EventsQuery = z.output<typeof EventsQuery>;

export const SummaryQuery = z.strictObject({
  since: iso.optional(),
  until: iso.optional(),
  /** Ascending bucket boundaries (ISO times) for per-bucket counts; n edges give n-1 buckets. */
  edges: z
    .string()
    .max(4096)
    .transform((s) => s.split(","))
    .pipe(z.array(iso).min(2).max(100))
    .optional(),
});

const REFUSAL_SQL = "((kind = 'tool_call' AND decision <> 'allow') OR kind IN ('request_rejected', 'egress_refused'))";

/** Normalises ISO times to the stored UTC form so string comparison on `ts` is correct. */
const utc = (s: string) => new Date(s).toISOString();

function where(q: { since?: string | undefined; until?: string | undefined } & Partial<EventsQuery>) {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const inList = (col: string, values: string[] | undefined) => {
    if (!values?.length) return;
    clauses.push(`${col} IN (${values.map(() => "?").join(",")})`);
    params.push(...values);
  };
  if (q.since) {
    clauses.push("ts >= ?");
    params.push(utc(q.since));
  }
  if (q.until) {
    clauses.push("ts < ?");
    params.push(utc(q.until));
  }
  inList("kind", q.kind);
  inList("decision", q.decision);
  inList("tool", q.tool);
  if (q.session) {
    clauses.push("session_id = ?");
    params.push(q.session);
  }
  if (q.refusal) clauses.push(REFUSAL_SQL);
  if (q.before) {
    clauses.push("id < ?");
    params.push(q.before);
  }
  if (q.after !== undefined) {
    clauses.push("id > ?");
    params.push(q.after);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

/**
 * Newest first, paged by record ID (`before`). With `after`, returns records newer than that ID,
 * oldest first, for tailing.
 */
export function queryEvents(db: DB, q: EventsQuery): { events: AuditRow[]; nextBefore: number | null } {
  const w = where(q);
  const order = q.after !== undefined ? "ASC" : "DESC";
  const rows = db
    .prepare(`SELECT * FROM audit_log ${w.sql} ORDER BY id ${order} LIMIT ?`)
    .all(...w.params, q.limit + 1) as AuditRow[];
  const more = rows.length > q.limit;
  const events = rows.slice(0, q.limit);
  return { events, nextBefore: more && order === "DESC" ? events[events.length - 1]!.id : null };
}

export interface AuditSummary {
  total: number;
  byKind: Record<string, number>;
  /** Tool-call decisions. */
  byDecision: Record<string, number>;
  /** Refusals (non-allow tool calls, rejected requests, refused egress) by reason. */
  refusalsByReason: Record<string, number>;
  /** Tool outcomes by `ok` or error category. */
  byOutcome: Record<string, number>;
  /** Distinct sessions that were tainted after a tool call in the window. */
  taintedSessions: number;
  lastId: number | null;
  /** Per bucket between consecutive `edges`: tool calls and refusals. */
  buckets?: { start: string; toolCalls: number; refusals: number }[];
}

export function summarize(
  db: DB,
  q: { since?: string | undefined; until?: string | undefined; edges?: string[] | undefined },
): AuditSummary {
  const w = where(q);
  const and = w.sql ? `${w.sql} AND` : "WHERE";
  const group = (sql: string): Record<string, number> =>
    Object.fromEntries((db.prepare(sql).all(...w.params) as { k: string; n: number }[]).map((r) => [r.k, r.n]));
  const one = <T>(sql: string) => db.prepare(sql).get(...w.params) as T;
  const bucket = db.prepare(
    `SELECT count(CASE WHEN kind = 'tool_call' THEN 1 END) AS toolCalls, count(CASE WHEN ${REFUSAL_SQL} THEN 1 END) AS refusals
     FROM audit_log WHERE ts >= ? AND ts < ?`,
  );
  const edges = q.edges?.map(utc);
  return {
    ...(edges
      ? {
          buckets: edges.slice(0, -1).map((start, i) => ({
            start,
            ...(bucket.get(start, edges[i + 1]) as { toolCalls: number; refusals: number }),
          })),
        }
      : {}),
    total: one<{ n: number }>(`SELECT count(*) AS n FROM audit_log ${w.sql}`).n,
    byKind: group(`SELECT kind AS k, count(*) AS n FROM audit_log ${w.sql} GROUP BY kind`),
    byDecision: group(`SELECT decision AS k, count(*) AS n FROM audit_log ${and} kind = 'tool_call' GROUP BY decision`),
    refusalsByReason: group(
      `SELECT coalesce(reason, 'unknown') AS k, count(*) AS n FROM audit_log ${and} ${REFUSAL_SQL} GROUP BY k`,
    ),
    byOutcome: group(
      `SELECT CASE WHEN outcome = 'ok' THEN 'ok' ELSE substr(outcome, 7) END AS k, count(*) AS n
       FROM audit_log ${and} kind = 'tool_outcome' GROUP BY k`,
    ),
    taintedSessions: one<{ n: number }>(
      `SELECT count(DISTINCT session_id) AS n FROM audit_log ${and} kind = 'tool_call' AND tainted = 1`,
    ).n,
    lastId: one<{ id: number | null }>(`SELECT max(id) AS id FROM audit_log ${w.sql}`).id,
  };
}

/** Read-only audit API for the steward pod. Not an MCP tool: the agent cannot reach it. */
export function auditRoutes(deps: { db: DB; callerToken: string }): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (!bearerMatches(c.req.header("authorization"), deps.callerToken)) return c.json({ error: "unauthorized" }, 401);
    if (c.req.method !== "GET") return c.json({ error: "method not allowed (read-only)" }, 405);
    await next();
  });
  app.get("/events", (c) => {
    const q = EventsQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" }, 400);
    return c.json(queryEvents(deps.db, q.data));
  });
  app.get("/summary", (c) => {
    const q = SummaryQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" }, 400);
    return c.json(summarize(deps.db, q.data));
  });
  app.get("/verify", (c) => c.json(verifyChain(deps.db)));
  app.all("*", (c) => c.json({ error: "not_found" }, 404));
  return app;
}
