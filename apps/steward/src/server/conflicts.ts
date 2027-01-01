import type { StewardConfig } from "@steward/config";
import { type CalendarEvent, type Conflict, findConflicts, localDate } from "@steward/shared";
import { type CalendarFailure, calendarFailure } from "./calendar-failure.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";

export const CONFLICT_SESSION = "scheduler:conflicts";

export interface ConflictCheck {
  status: "ok" | "calendar_error";
  /** Why the calendar couldn't be read, when steward could tell. */
  reason: CalendarFailure | null;
  conflicts: Conflict[];
  newPairs: string[];
  pushed: boolean;
}

/** Today's events from the gateway, without the model. */
export async function todaysEvents(
  gateway: GatewayClient,
  session: string,
): Promise<{ ok: true; events: CalendarEvent[] } | { ok: false; message: string }> {
  const r = await gateway.callTool(session, "calendar_events", {});
  if (!r.ok) return r;
  const events = (r.data as { events?: CalendarEvent[] } | null)?.events;
  return Array.isArray(events) ? { ok: true, events } : { ok: false, message: "unexpected calendar result" };
}

/**
 * One conflict check: read today's calendar, find overlaps, record pairs not yet notified today,
 * and push `calendar_conflict` once if there are any. The model is never involved.
 */
export async function checkConflicts(deps: {
  db: DB;
  gateway: GatewayClient;
  config: StewardConfig;
  now?: () => number;
}): Promise<ConflictCheck> {
  const now = deps.now ?? Date.now;
  const r = await todaysEvents(deps.gateway, CONFLICT_SESSION);
  if (!r.ok) return { status: "calendar_error", reason: calendarFailure(r.message), conflicts: [], newPairs: [], pushed: false };
  const date = localDate(now(), deps.config.timezone);
  const conflicts = findConflicts(r.events);
  const insert = deps.db.prepare(
    "INSERT OR IGNORE INTO conflict_notifications (local_date, pair_key, notified_at) VALUES (?, ?, ?)",
  );
  const newPairs = deps.db.transaction(() =>
    conflicts.filter((c) => insert.run(date, c.pairKey, now()).changes > 0).map((c) => c.pairKey),
  )();
  let pushed = false;
  if (newPairs.length > 0) {
    pushed = await deps.gateway.sendPush("calendar_conflict");
    if (!pushed) {
      // Let the next check retry rather than silently dropping the alert.
      const del = deps.db.prepare("DELETE FROM conflict_notifications WHERE local_date = ? AND pair_key = ?");
      for (const p of newPairs) del.run(date, p);
    }
  }
  return { status: "ok", reason: null, conflicts, newPairs, pushed };
}
