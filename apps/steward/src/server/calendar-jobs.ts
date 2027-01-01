import type { StewardConfig } from "@steward/config";
import type { AuditLog } from "./audit/log.js";
import { recordJob } from "./audit/record.js";
import { type CalendarFailure, withReason } from "./calendar-failure.js";
import { CONFLICT_SESSION, type ConflictCheck, checkConflicts } from "./conflicts.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import { BLOCKS_SESSION, type BlocksOutcome, type createTimeBlocks } from "./time-blocks.js";

const ALERTED = "google_signin_alerted";

/** How a scheduled calendar read went. */
export type CalendarRead = { ok: true } | { ok: false; reason: CalendarFailure | null };

export interface GoogleSigninAlert {
  /** Pushes `google_signin` once when Google access has expired, and arms again after a read that works. */
  observe(read: CalendarRead): Promise<void>;
}

/**
 * The Google sign-in alert. Plain code, no model. The row in `preferences` is claimed before the push
 * is sent, so two jobs failing together push once; a push that can't be sent gives the row back.
 */
export function createGoogleSigninAlert(deps: { db: DB; gateway: GatewayClient; log?: (m: string) => void; now?: () => number }): GoogleSigninAlert {
  const { db, gateway } = deps;
  const log = deps.log ?? console.error;
  const now = deps.now ?? Date.now;
  const claim = db.prepare("INSERT INTO preferences (key, value, updated_at) VALUES (?, 'sent', ?) ON CONFLICT (key) DO NOTHING");
  const release = db.prepare("DELETE FROM preferences WHERE key = ?");
  return {
    async observe(read) {
      if (read.ok) {
        release.run(ALERTED);
        return;
      }
      if (read.reason !== "auth_expired") return;
      if (claim.run(ALERTED, now()).changes === 0) return;
      if (await gateway.sendPush("google_signin")) {
        log("google sign-in: expired, notification sent");
      } else {
        release.run(ALERTED);
        log("google sign-in: expired, notification failed; trying again at the next check");
      }
    },
  };
}

interface JobDeps {
  audit: AuditLog;
  alert: GoogleSigninAlert;
  log: (m: string) => void;
}

/** The conflict check as a recorded job. A failed read's reason goes in the detail, the log and the sign-in alert. */
export async function conflictCheckJob(deps: JobDeps & { db: DB; gateway: GatewayClient; config: StewardConfig }): Promise<ConflictCheck> {
  const { audit, alert, log } = deps;
  const r = await recordJob(audit, "conflict_check", CONFLICT_SESSION, () => checkConflicts(deps), (r) => ({
    outcome: r.status === "ok" ? "ok" : "error",
    detail: r.status === "ok" ? (r.pushed ? "pushed" : null) : withReason(r.status, r.reason),
  }), log);
  if (r.status !== "ok") log(`conflict check: ${withReason(r.status, r.reason)}`);
  await alert.observe(r.status === "ok" ? { ok: true } : { ok: false, reason: r.reason });
  return r;
}

/** One time-block check as a recorded job. A `write_error` still means the calendar could be read. */
export async function timeBlocksJob(deps: JobDeps & { blocks: Pick<ReturnType<typeof createTimeBlocks>, "sync" | "lastReason"> }): Promise<BlocksOutcome> {
  const { audit, alert, log, blocks } = deps;
  const r = await recordJob(audit, "time_blocks", BLOCKS_SESSION, blocks.sync, (r) => ({
    outcome: r === "ok" ? "ok" : "error",
    detail: r === "ok" ? null : withReason(r, blocks.lastReason()),
  }), log);
  if (r !== "ok") log(`time blocks: ${withReason(r, blocks.lastReason())}`);
  await alert.observe(r === "calendar_error" ? { ok: false, reason: blocks.lastReason() } : { ok: true });
  return r;
}
