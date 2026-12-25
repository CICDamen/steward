import { describe, expect, it } from "vitest";
import { addDays, formatInZone, localDate, localTime, startOfLocalDate, zonedTimeToUtc } from "./time.js";

const AMS = "Europe/Amsterdam";

describe("time helpers", () => {
  it("finds local midnight in winter and summer", () => {
    expect(new Date(startOfLocalDate("2026-12-25", AMS)).toISOString()).toBe("2026-12-24T23:00:00.000Z");
    expect(new Date(startOfLocalDate("2026-07-01", AMS)).toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });

  it("handles DST transition days", () => {
    // 2026-03-29: clocks go 02:00 → 03:00 in Amsterdam; 07:00 local is 05:00Z.
    expect(new Date(zonedTimeToUtc(2026, 3, 29, 7, 0, AMS)).toISOString()).toBe("2026-03-29T05:00:00.000Z");
    // 2026-10-25: clocks go 03:00 → 02:00; 07:00 local is 06:00Z.
    expect(new Date(zonedTimeToUtc(2026, 10, 25, 7, 0, AMS)).toISOString()).toBe("2026-10-25T06:00:00.000Z");
    expect(new Date(startOfLocalDate("2026-03-29", AMS)).toISOString()).toBe("2026-03-28T23:00:00.000Z");
  });

  it("formats with the zone offset", () => {
    const ms = Date.parse("2026-12-25T08:30:00Z");
    expect(formatInZone(ms, AMS)).toBe("2026-12-25T09:30:00+01:00");
    expect(localDate(ms, AMS)).toBe("2026-12-25");
    expect(localTime(ms, AMS)).toBe("09:30");
    expect(formatInZone(Date.parse("2026-07-01T08:30:00Z"), AMS)).toBe("2026-07-01T10:30:00+02:00");
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
