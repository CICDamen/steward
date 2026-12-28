import { describe, expect, it } from "vitest";
import { type CalendarEvent, findConflicts, firstFreeBlock } from "./calendar.js";

const D = "2026-12-28";
const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  calendarId: "primary",
  title: id,
  start: `${D}T${start}:00+01:00`,
  end: `${D}T${end}:00+01:00`,
  allDay: false,
  location: "",
  myResponse: "accepted",
  declined: false,
  free: false,
  videoCall: false,
  description: "",
  link: null,
  ...extra,
});
const allDay = (id: string): CalendarEvent => ({ ...ev(id, "00:00", "00:00"), start: D, end: "2026-12-29", allDay: true });
const at = (hhmm: string) => Date.parse(`${D}T${hhmm}:00+01:00`);
const keys = (evs: CalendarEvent[]) => findConflicts(evs).map((c) => c.pairKey);

describe("findConflicts", () => {
  it("reports overlapping events once per pair with a sorted key", () => {
    expect(keys([ev("b", "09:00", "10:00"), ev("a", "09:30", "10:30")])).toEqual(["a|b"]);
  });
  it("does not treat adjacent events (end == start) as a conflict", () => {
    expect(keys([ev("a", "09:00", "10:00"), ev("b", "10:00", "11:00")])).toEqual([]);
  });
  it("ignores declined, free and all-day events", () => {
    const base = ev("a", "09:00", "10:00");
    expect(keys([base, ev("d", "09:15", "09:45", { declined: true, myResponse: "declined" })])).toEqual([]);
    expect(keys([base, ev("f", "09:15", "09:45", { free: true })])).toEqual([]);
    expect(keys([base, allDay("h")])).toEqual([]);
  });
  it("finds every pair among three mutually overlapping events, and a contained event", () => {
    expect(keys([ev("a", "09:00", "12:00"), ev("b", "10:00", "11:00"), ev("c", "10:30", "13:00")])).toEqual(["a|b", "a|c", "b|c"]);
  });
  it("counts an event shown by two calendars once", () => {
    const a = ev("a", "09:00", "10:00");
    expect(keys([a, { ...a, calendarId: "team" }])).toEqual([]);
  });
  it("is order-independent", () => {
    const evs = [ev("c", "14:00", "15:00"), ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30"), ev("d", "14:30", "14:45")];
    expect(keys(evs)).toEqual(keys([...evs].reverse()));
    expect(keys(evs)).toEqual(["a|b", "c|d"]);
  });
});

describe("firstFreeBlock", () => {
  const from = at("08:00");
  const to = at("18:00");
  it("returns the whole window on an empty day", () => {
    expect(firstFreeBlock([], from, to, 60)).toEqual({ start: from, end: to, minutes: 600 });
  });
  it("returns null on a full day", () => {
    expect(firstFreeBlock([ev("a", "07:00", "12:30"), ev("b", "12:15", "17:30")], from, to, 60)).toBeNull();
  });
  it("skips gaps shorter than the minimum and merges overlapping events", () => {
    const evs = [ev("a", "08:00", "09:00"), ev("b", "09:30", "11:00"), ev("c", "10:00", "11:30"), ev("d", "12:30", "13:00")];
    expect(firstFreeBlock(evs, from, to, 60)).toEqual({ start: at("11:30"), end: at("12:30"), minutes: 60 });
  });
  it("lets declined, free and all-day events not block time", () => {
    const evs = [ev("x", "08:00", "18:00", { declined: true }), ev("y", "08:00", "18:00", { free: true }), allDay("z")];
    expect(firstFreeBlock(evs, from, to, 60)?.minutes).toBe(600);
  });
  it("starts from `from` when an event is already running and ends at `to`", () => {
    expect(firstFreeBlock([ev("a", "07:30", "16:30")], from, to, 60)).toEqual({ start: at("16:30"), end: to, minutes: 90 });
    expect(firstFreeBlock([ev("a", "07:30", "17:30")], from, to, 60)).toBeNull();
  });
});
