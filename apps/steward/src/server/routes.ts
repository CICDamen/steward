import type { StewardConfig } from "@steward/config";
import { findConflicts, localDate, zonedParts } from "@steward/shared";
import { Hono } from "hono";
import { briefStatus, clearFailedBrief, listBriefs } from "./brief.js";
import { todaysEvents } from "./conflicts.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";

export interface RouteDeps {
  db: DB;
  config: StewardConfig;
  gateway: GatewayClient;
  /** Runs the brief job for a date, as the scheduler does. */
  briefJob: (date: string) => Promise<unknown>;
  now?: () => number;
}

export type PartOfDay = "morning" | "afternoon" | "evening" | "night";

/** Part of day at instant `ms` in `tz`: morning 05–12, afternoon 12–18, evening 18–23, night otherwise. */
export function partOfDay(ms: number, tz: string): PartOfDay {
  const { hour } = zonedParts(ms, tz);
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 23) return "evening";
  return "night";
}

/** Brief, conflict and notification routes for the UI (mounted under /api). */
export function appRoutes(deps: RouteDeps): Hono {
  const now = deps.now ?? Date.now;
  const tz = deps.config.timezone;
  const app = new Hono();

  const todaysBrief = () => {
    const date = localDate(now(), tz);
    return { date, ...(briefStatus(deps.db, date) ?? { status: "pending" as const, threadId: null }) };
  };

  app.get("/briefs", (c) => c.json({ briefs: listBriefs(deps.db) }));
  app.get("/briefs/today", (c) => c.json(todaysBrief()));

  /** Context for the scripted intro chat: no model call, no workspace reads. */
  app.get("/home", (c) => {
    const { date: _date, ...brief } = todaysBrief();
    return c.json({
      partOfDay: partOfDay(now(), tz),
      firstName: deps.config.owner.name?.trim().split(/\s+/)[0] ?? null,
      brief,
    });
  });

  /** Runs today's brief again after it failed; the client polls /briefs/today for the result. */
  app.post("/briefs/today/retry", (c) => {
    const date = localDate(now(), tz);
    if (!clearFailedBrief(deps.db, date)) return c.json({ error: "today's brief has not failed" }, 409);
    void deps.briefJob(date);
    return c.json({ date, status: "pending", threadId: null }, 202);
  });

  app.get("/conflicts/today", async (c) => {
    const r = await todaysEvents(deps.gateway, "ui:conflicts");
    if (!r.ok) return c.json({ error: "calendar_unavailable" }, 502);
    const pick = (e: { id: string; title: string; start: string; end: string }) => ({ id: e.id, title: e.title, start: e.start, end: e.end });
    return c.json({
      date: localDate(now(), tz),
      conflicts: findConflicts(r.events).map((x) => ({ pairKey: x.pairKey, a: pick(x.a), b: pick(x.b) })),
    });
  });

  // Push: thin pass-through to the gateway, which validates strictly and holds the VAPID key.
  const relay = async (method: string, path: string, body?: unknown) => {
    try {
      const res = await deps.gateway.pushRequest(method, path, body);
      return new Response(res.status === 204 ? null : await res.text(), {
        status: res.status,
        headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
      });
    } catch {
      return Response.json({ error: "gateway_unreachable" }, { status: 502 });
    }
  };
  app.get("/push/vapid-public-key", () => relay("GET", "/push/vapid-public-key"));
  app.get("/push/devices", () => relay("GET", "/push/subscriptions"));
  app.post("/push/devices", async (c) => relay("POST", "/push/subscriptions", await c.req.json().catch(() => null)));
  app.delete("/push/devices/:id", (c) => relay("DELETE", `/push/subscriptions/${encodeURIComponent(c.req.param("id"))}`));
  app.post("/push/test", () => relay("POST", "/push/send", { template: "test" }));
  return app;
}
