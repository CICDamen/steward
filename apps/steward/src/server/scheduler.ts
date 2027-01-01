import type { StewardConfig } from "@steward/config";
import { localDate } from "@steward/shared";
import { Cron } from "croner";

/** Cron pattern for a daily "HH:MM". */
export function dailyPattern(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${m} ${h} * * *`;
}

/** Cron pattern for "HH:MM" on weekdays (Monday to Friday). */
export function weekdayPattern(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${m} ${h} * * 1-5`;
}

/** Cron pattern for every 15 minutes in the working hours of `timeBlocks`. */
export function workingHoursPattern({ start, end, days }: StewardConfig["timeBlocks"]): string {
  const hour = (hhmm: string) => Number(hhmm.slice(0, 2));
  return `*/15 ${hour(start)}-${hour(end)} * * ${days.map((d) => d % 7).join(",")}`;
}

/** When the next scheduled drafting run starts, in ms, or null while drafting is off. */
export function nextDraftRun(config: StewardConfig, from: Date = new Date()): number | null {
  if (!config.drafts.enabled) return null;
  const next = config.drafts.times
    .map((t) => new Cron(weekdayPattern(t), { timezone: config.timezone, paused: true }).nextRun(from)?.getTime())
    .filter((n): n is number => n !== undefined);
  return next.length > 0 ? Math.min(...next) : null;
}

export interface Jobs {
  brief: (date: string) => Promise<unknown>;
  conflicts: () => Promise<unknown>;
  retention: () => unknown;
  /** A reply drafting run. Scheduled only while `drafts.enabled` is on. */
  drafts?: () => Promise<unknown>;
  /** Checks the calendar time planned for tasks. Scheduled only while `timeBlocks.enabled` is on. */
  timeBlocks?: () => Promise<unknown>;
  /** Reads my Atlas tasks. Scheduled only while `atlas.enabled` is on. */
  atlasSync?: () => Promise<unknown>;
  /** Runs once at startup (brief catch-up). */
  startup?: () => Promise<unknown>;
}

/**
 * Starts the app's schedules in the configured time zone. croner follows DST, so 07:00 stays
 * 07:00 local on transition days. `protect` skips a tick while the previous run is still going.
 */
export function startScheduler(config: StewardConfig, jobs: Jobs, log: (m: string) => void = console.error): Cron[] {
  const tz = config.timezone;
  const safe = (name: string, fn: () => unknown) => async () => {
    try {
      await fn();
    } catch (e) {
      log(`${name} job failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const crons = [
    new Cron(dailyPattern(config.brief.time), { timezone: tz, protect: true, name: "brief" }, safe("brief", () => jobs.brief(localDate(Date.now(), tz)))),
    new Cron(config.conflicts.schedule, { timezone: tz, protect: true, name: "conflicts" }, safe("conflicts", jobs.conflicts)),
    new Cron("15 3 * * *", { timezone: tz, protect: true, name: "retention" }, safe("retention", jobs.retention)),
  ];
  if (config.drafts.enabled && jobs.drafts) {
    const drafts = jobs.drafts;
    // No catch-up: croner only fires at future times, so a run missed while the app was down is skipped.
    for (const t of config.drafts.times) {
      crons.push(new Cron(weekdayPattern(t), { timezone: tz, protect: true, name: `drafts ${t}` }, safe("drafts", drafts)));
    }
  }
  if (config.timeBlocks.enabled && jobs.timeBlocks) {
    crons.push(new Cron(workingHoursPattern(config.timeBlocks), { timezone: tz, protect: true, name: "time blocks" }, safe("time blocks", jobs.timeBlocks)));
    void safe("time blocks", jobs.timeBlocks)();
  }
  if (config.atlas.enabled && jobs.atlasSync) {
    const atlasSync = jobs.atlasSync;
    for (const t of config.atlas.syncTimes) {
      crons.push(new Cron(weekdayPattern(t), { timezone: tz, protect: true, name: `atlas sync ${t}` }, safe("atlas sync", atlasSync)));
    }
    void safe("atlas sync", jobs.atlasSync)();
  }
  if (jobs.startup) void safe("startup", jobs.startup)();
  return crons;
}
