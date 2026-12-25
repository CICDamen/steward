import type { StewardConfig } from "@steward/config";
import { localDate } from "@steward/shared";
import { Cron } from "croner";

/** Cron pattern for a daily "HH:MM". */
export function dailyPattern(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${m} ${h} * * *`;
}

export interface Jobs {
  brief: (date: string) => Promise<unknown>;
  conflicts: () => Promise<unknown>;
  retention: () => unknown;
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
  if (jobs.startup) void safe("startup", jobs.startup)();
  return crons;
}
