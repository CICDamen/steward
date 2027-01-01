import type { StewardConfig } from "@steward/config";
import type { AuditLog } from "./audit/log.js";
import { recordJob } from "./audit/record.js";
import { type CalendarFailure, withReason } from "./calendar-failure.js";
import { CONFLICT_SESSION, type ConflictCheck, checkConflicts } from "./conflicts.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import { createSigninAlert } from "./signin-alert.js";
import { BLOCKS_SESSION, type BlocksOutcome, type createTimeBlocks } from "./time-blocks.js";

const ALERTED = "google_signin_alerted";

/** How a scheduled calendar read went. */
export type CalendarRead = { ok: true } | { ok: false; reason: CalendarFailure | null };

export interface GoogleSigninAlert {
  /** Pushes `google_signin` once when Google access has expired, and arms again after a read that works. */
  observe(read: CalendarRead): Promise<void>;
}

/** The Google sign-in alert: a calendar read that finds access expired counts as a lost sign-in. */
export function createGoogleSigninAlert(deps: { db: DB; gateway: GatewayClient; log?: (m: string) => void; now?: () => number }): GoogleSigninAlert {
  const alert = createSigninAlert({ ...deps, key: ALERTED, template: "google_signin", name: "google sign-in" });
  return {
    observe: (read) => alert.observe(read.ok ? "ok" : read.reason === "auth_expired" ? "expired" : "other"),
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
