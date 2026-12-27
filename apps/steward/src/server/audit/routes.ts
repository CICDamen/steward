import type { StewardConfig } from "@steward/config";
import { Hono } from "hono";
import { stream, streamSSE } from "hono/streaming";
import { z } from "zod";
import type { DB } from "../db.js";
import type { GatewayClient } from "../gateway.js";
import type { Store } from "../store.js";
import { AUDIT_EVENT_TYPES, type AuditEventType } from "./events.js";
import { type AuditFilter, auditPage, auditSummary, createTail, decodeCursor, sessionTrace, windowEdges } from "./query.js";

export interface AuditRouteDeps {
  db: DB;
  store: Store;
  config: StewardConfig;
  gateway: GatewayClient;
  now?: () => number;
  /** Live feed timing; shorter in tests. */
  pollMs?: number;
  heartbeatMs?: number;
}

const csv = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .string()
    .max(1024)
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(item).max(32));
const iso = z.iso.datetime({ offset: true });

const FilterQuery = z.strictObject({
  since: iso.optional(),
  until: iso.optional(),
  type: csv(z.enum(AUDIT_EVENT_TYPES as [AuditEventType, ...AuditEventType[]])).optional(),
  decision: csv(z.enum(["allow", "deny", "needs_approval", "reject"])).optional(),
  tool: csv(z.string().regex(/^[A-Za-z0-9_:.-]{1,128}$/)).optional(),
  session: z.string().regex(/^[A-Za-z0-9:._-]{1,128}$/).optional(),
  refusal: z.literal("1").optional(),
  cursor: z.string().max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const toFilter = (q: z.output<typeof FilterQuery>): AuditFilter => ({
  since: q.since,
  until: q.until,
  types: q.type,
  decision: q.decision,
  tool: q.tool,
  session: q.session,
  refusal: q.refusal === "1",
});

const LAST_SEEN = "audit.last_seen";
export const EXPORT_CAP = 50_000;

/** Read-only audit trail for the UI (mounted under /api/audit). Shows codes and figures, never content. */
export function auditRoutes(deps: AuditRouteDeps): Hono {
  const { db, gateway } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono();

  app.get("/events", async (c) => {
    const q = FilterQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" }, 400);
    const cursor = decodeCursor(q.data.cursor);
    if (!cursor) return c.json({ error: "invalid_cursor" }, 400);
    return c.json(await auditPage(db, gateway, toFilter(q.data), cursor, q.data.limit));
  });

  app.get("/summary", async (c) => {
    const w = z.enum(["today", "7d", "30d"]).default("today").safeParse(c.req.query("window"));
    if (!w.success) return c.json({ error: "invalid_query" }, 400);
    return c.json(await auditSummary(db, gateway, windowEdges(w.data, now(), deps.config.timezone)));
  });

  app.get("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9:._-]{1,128}$/.test(id)) return c.json({ error: "invalid_session" }, 400);
    return c.json(await sessionTrace(db, gateway, id, (t) => deps.store.getThread(t)));
  });

  app.get("/verify", async (c) => {
    try {
      return c.json(await gateway.audit("verify"));
    } catch {
      return c.json({ ok: null, reason: "gateway_unreachable" });
    }
  });

  /** Refusals since I last opened Activity, for the badge in the header. */
  app.get("/unseen", (c) => {
    const row = db.prepare("SELECT value FROM preferences WHERE key = ?").get(LAST_SEEN) as { value: string } | undefined;
    const since = row?.value ?? new Date(0).toISOString();
    const n = (db.prepare("SELECT count(*) AS n FROM agent_events WHERE type = 'refusal' AND ts > ?").get(since) as { n: number }).n;
    return gateway
      .audit<{ refusalsByReason: Record<string, number> }>("summary", { since })
      .then((s) => c.json({ since, refusals: n + Object.values(s.refusalsByReason).reduce((a, b) => a + b, 0) }))
      .catch(() => c.json({ since, refusals: n, partial: true }));
  });
  app.post("/seen", (c) => {
    const ts = new Date(now()).toISOString();
    db.prepare(
      `INSERT INTO preferences (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(LAST_SEEN, ts, now());
    return c.json({ since: ts });
  });

  app.get("/stream", (c) =>
    streamSSE(c, async (sse) => {
      const tail = createTail(db, gateway);
      await tail.init();
      let open = true;
      sse.onAbort(() => {
        open = false;
      });
      const poll = deps.pollMs ?? 2000;
      const beatEvery = deps.heartbeatMs ?? 20_000;
      let sinceBeat = 0;
      while (open) {
        await sse.sleep(poll);
        if (!open) break;
        for (const e of await tail.poll()) await sse.writeSSE({ event: "audit", data: JSON.stringify(e) });
        sinceBeat += poll;
        if (sinceBeat >= beatEvery) {
          sinceBeat = 0;
          await sse.writeSSE({ event: "ping", data: "{}" });
        }
      }
    }),
  );

  app.get("/export", async (c) => {
    const q = FilterQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" }, 400);
    const f = toFilter(q.data);
    c.header("content-type", "application/x-ndjson");
    c.header("content-disposition", `attachment; filename="steward-audit-${new Date(now()).toISOString().slice(0, 10)}.jsonl"`);
    return stream(c, async (s) => {
      let cursor = decodeCursor(undefined)!;
      let written = 0;
      while (written < EXPORT_CAP) {
        const page = await auditPage(db, gateway, f, cursor, 200);
        for (const e of page.events) await s.write(`${JSON.stringify(e)}\n`);
        written += page.events.length;
        if (!page.next) break;
        cursor = decodeCursor(page.next)!;
      }
    });
  });

  return app;
}
