import { parseConfig } from "@steward/config";
import { afterEach, describe, expect, it } from "vitest";
import type { Cron } from "croner";
import { startScheduler } from "./scheduler.js";

const base = { gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" }, atlas: { enabled: true, url: "https://atlas.example.com/v1/mcp" } };
const noop = async () => {};
const jobs = { brief: noop, conflicts: noop, retention: () => {}, atlasSync: noop };

describe("Atlas sync schedule", () => {
  let crons: Cron[] = [];
  afterEach(() => crons.forEach((c) => c.stop()));

  const atlasRuns = (from: string) =>
    crons
      .filter((c) => c.name?.startsWith("atlas sync"))
      .map((c) => c.nextRun(new Date(from))?.toISOString())
      .sort();

  it("syncs at 09:00, 13:00 and 17:00 on weekdays by default", () => {
    crons = startScheduler(parseConfig(base), jobs);
    expect(atlasRuns("2027-01-04T08:00:00+01:00")).toEqual(["2027-01-04T08:00:00.000Z", "2027-01-04T12:00:00.000Z", "2027-01-04T16:00:00.000Z"]);
  });

  it("skips the weekend", () => {
    crons = startScheduler(parseConfig(base), jobs);
    expect(atlasRuns("2027-01-01T18:00:00+01:00")[0]).toBe("2027-01-04T08:00:00.000Z"); // Friday evening → Monday 09:00
  });

  it("follows atlas.syncTimes", () => {
    crons = startScheduler(parseConfig({ ...base, atlas: { ...base.atlas, syncTimes: ["10:30"] } }), jobs);
    expect(atlasRuns("2027-01-04T08:00:00+01:00")).toEqual(["2027-01-04T09:30:00.000Z"]);
  });
});
