import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./calendar.js";
import { type Plan, type PlanBlock, type PlanSettings, type PlanTask, planBlocks, splitMinutes, workWindows } from "./planner.js";
import { formatInZone } from "./time.js";

const TZ = "Europe/Amsterdam";
const settings: PlanSettings = { timezone: TZ, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:30", horizonDays: 10, maxBlockMinutes: 120 };
// Monday
const at = (day: number, hhmm: string) => Date.parse(`2027-01-${String(day).padStart(2, "0")}T${hhmm}:00+01:00`);
const NOW = at(4, "08:00");
const show = (ms: number) => formatInZone(ms, TZ).slice(8, 16).replace("T", " ");

const event = (id: string, start: number, end: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, calendarId: "primary", title: id, start: formatInZone(start, TZ), end: formatInZone(end, TZ), allDay: false, location: "",
  myResponse: "accepted", declined: false, free: false, videoCall: false, description: "", link: null, ...extra,
});
const task = (id: string, extra: Partial<PlanTask> = {}): PlanTask => ({ id, dueDate: null, priority: null, createdAt: 1, estimateMinutes: 60, ...extra });
const block = (id: string, taskId: string, start: number, end: number, pinned = false): PlanBlock => ({ id, taskId, start, end, pinned });
const run = (tasks: PlanTask[], events: CalendarEvent[] = [], blocks: PlanBlock[] = [], now = NOW) => planBlocks({ now, settings, tasks, events, blocks });
const created = (p: Plan) => p.create.map((b) => `${b.taskId} ${show(b.start)}-${show(b.end).slice(3)}`);
const unchanged: Plan = { move: [], create: [], remove: [], notes: {} };

/** The blocks after a plan is carried out. */
const carryOut = (blocks: PlanBlock[], p: Plan): PlanBlock[] => [
  ...blocks.filter((b) => !p.remove.includes(b.id)).map((b) => p.move.find((m) => m.id === b.id) ?? b),
  ...p.create.map((b, i) => ({ ...b, id: `new${i}-${b.start}` })),
];

describe("splitMinutes", () => {
  it.each([[60, [60]], [120, [120]], [240, [120, 120]], [130, [100, 30]], [250, [120, 100, 30]], [20, [20]], [0, []]])("%i", (n, out) => {
    expect(splitMinutes(n, 120)).toEqual(out);
  });
});

describe("planBlocks", () => {
  it("places a task around meetings, on a quarter hour", () => {
    expect(created(run([task("a")], [event("m", at(4, "09:00"), at(4, "14:00")), event("n", at(4, "15:00"), at(4, "17:30"))]))).toEqual(["a 04 14:00-15:00"]);
    expect(created(run([task("a")], [event("m", at(4, "09:00"), at(4, "10:20"))]))).toEqual(["a 04 10:30-11:30"]);
  });

  it("starts at least 15 minutes from now", () => {
    expect(created(run([task("a")], [], [], at(4, "10:01")))).toEqual(["a 04 10:30-11:30"]);
  });

  it("skips weekends and busy all-day events, but uses declined and free time", () => {
    const off = event("off", 0, 0, { allDay: true, start: "2027-01-08", end: "2027-01-09" });
    expect(created(run([task("a")], [off], [], at(8, "08:00")))).toEqual(["a 11 09:00-10:00"]);
    expect(created(run([task("a")], [{ ...off, free: true }, event("d", at(8, "09:00"), at(8, "17:30"), { declined: true })], [], at(8, "08:00")))).toEqual(["a 08 09:00-10:00"]);
  });

  it("orders by due date, then priority, then age", () => {
    const p = run([task("old"), task("new", { createdAt: 2 }), task("high", { priority: "high", createdAt: 3 }), task("due", { dueDate: "2027-01-06", createdAt: 4 })]);
    expect(p.create.map((b) => b.taskId)).toEqual(["due", "high", "old", "new"]);
  });

  it("goes past the due date only when nothing earlier is free, and says so", () => {
    const full = event("m", at(4, "09:00"), at(5, "17:30"));
    const p = run([task("a", { dueDate: "2027-01-05" })], [full]);
    expect(created(p)).toEqual(["a 06 09:00-10:00"]);
    expect(p.notes).toEqual({ a: "late" });
    expect(run([task("a", { dueDate: "2027-01-01" })]).notes).toEqual({});
  });

  it("says when there is no slot at all", () => {
    const p = run([task("a")], [event("m", at(4, "00:00"), at(31, "00:00"))]);
    expect(p).toEqual({ ...unchanged, notes: { a: "no_slot" } });
  });

  it("splits a long task into blocks that add up", () => {
    const p = run([task("a", { estimateMinutes: 240 })], [event("lunch", at(4, "12:00"), at(4, "13:00"))]);
    expect(created(p)).toEqual(["a 04 09:00-11:00", "a 04 13:00-15:00"]);
  });

  it("moves only the block a meeting lands on", () => {
    const blocks = [block("1", "a", at(5, "09:00"), at(5, "10:00")), block("2", "b", at(5, "10:00"), at(5, "11:00"))];
    const p = run([task("a"), task("b")], [event("m", at(5, "09:30"), at(5, "10:00"))], blocks);
    expect(p).toEqual({ ...unchanged, move: [{ ...blocks[0], start: at(4, "09:00"), end: at(4, "10:00") }] });
  });

  it("leaves a block alone that starts within 15 minutes, has started, or doesn't have to move for a new urgent task", () => {
    const b = block("1", "a", at(4, "09:00"), at(4, "10:00"));
    const clash = event("m", at(4, "09:00"), at(4, "10:00"));
    expect(run([task("a")], [clash], [b], at(4, "08:50"))).toEqual(unchanged);
    expect(run([task("a")], [clash], [b], at(4, "09:30"))).toEqual(unchanged);
    const p = run([task("a"), task("u", { priority: "urgent", dueDate: "2027-01-04" })], [], [b]);
    expect(p.move).toEqual([]);
    expect(created(p)).toEqual(["u 04 10:00-11:00"]);
  });

  it("keeps a time I chose, in the evening or after the due date", () => {
    const evening = block("1", "a", at(4, "19:00"), at(4, "20:00"), true);
    const after = block("2", "b", at(7, "10:00"), at(7, "11:00"), true);
    expect(run([task("a"), task("b", { dueDate: "2027-01-05" })], [], [evening, after])).toEqual(unchanged);
  });

  it("brings a block forward when the due date moves before it", () => {
    const p = run([task("a", { dueDate: "2027-01-05" })], [], [block("1", "a", at(7, "10:00"), at(7, "11:00"))]);
    expect(p.move.map((b) => show(b.start))).toEqual(["04 09:00"]);
  });

  it("follows a changed estimate", () => {
    const b = [block("1", "a", at(5, "09:00"), at(5, "10:00")), block("2", "a", at(5, "13:00"), at(5, "14:00"))];
    expect(run([task("a", { estimateMinutes: 60 })], [], b)).toEqual({ ...unchanged, remove: ["2"] });
    expect(run([task("a", { estimateMinutes: 90 })], [], b).move).toEqual([{ ...b[1], end: at(5, "13:30") }]);
    expect(run([task("a", { estimateMinutes: 135 })], [], b).move).toEqual([{ ...b[1], end: at(5, "14:15") }]);
    expect(created(run([task("a", { estimateMinutes: 180 })], [], b))).toEqual(["a 04 09:00-10:00"]);
  });

  it("removes the future blocks of a task that is gone, not the past or running ones", () => {
    const blocks = [block("past", "x", at(4, "09:00"), at(4, "10:00")), block("running", "x", at(4, "11:00"), at(4, "12:00")), block("next", "x", at(4, "15:00"), at(4, "16:00"))];
    expect(run([], [], blocks, at(4, "11:30"))).toEqual({ ...unchanged, remove: ["next"] });
  });

  it("books no more time once the estimate has passed", () => {
    const b = [block("1", "a", at(4, "09:00"), at(4, "10:00"))];
    expect(run([task("a")], [], b, at(4, "10:30"))).toEqual({ ...unchanged, notes: { a: "used_up" } });
    expect(run([task("a")], [], b, at(4, "09:30"))).toEqual(unchanged);
    expect(created(run([task("a", { estimateMinutes: 90 })], [], b, at(4, "10:30")))).toEqual(["a 04 10:45-11:15"]);
  });

  it("keeps working hours local across a clock change", () => {
    const friday = Date.parse("2027-03-26T18:00:00+01:00");
    expect(workWindows(friday, { ...settings, horizonDays: 2 }).map((w) => formatInZone(w.start, TZ))).toEqual(["2027-03-26T09:00:00+01:00", "2027-03-29T09:00:00+02:00"]);
  });

  it("never overlaps anything, stays in working hours, matches the estimate and is stable", () => {
    const QUARTER = 15 * 60_000;
    const slot = fc.tuple(fc.integer({ min: 0, max: 4 * 14 * 24 }), fc.integer({ min: 1, max: 40 }));
    const arbEvents = fc.array(slot, { maxLength: 25 }).map((xs) => xs.map(([s, n], i) => event(`e${i}`, at(4, "00:00") + s * QUARTER, at(4, "00:00") + (s + n) * QUARTER)));
    const arbTasks = fc.array(
      fc.record({ estimateMinutes: fc.integer({ min: 1, max: 400 }), dueDate: fc.option(fc.constantFrom("2027-01-04", "2027-01-06", "2027-01-20")), priority: fc.option(fc.constantFrom("low" as const, "urgent" as const)), createdAt: fc.nat(5) }),
      { maxLength: 5 },
    ).map((xs) => xs.map((x, i) => ({ id: `t${i}`, ...x })));
    fc.assert(
      fc.property(arbEvents, arbEvents, arbTasks, (before, after, tasks) => {
        const first = carryOut([], run(tasks, before));
        const p = run(tasks, after, first);
        const blocks = carryOut(first, p);
        const windows = workWindows(NOW, settings);
        for (const [i, b] of blocks.entries()) {
          expect(windows.some((w) => w.start <= b.start && b.end <= w.end)).toBe(true);
          for (const e of after) expect(Date.parse(e.start) < b.end && b.start < Date.parse(e.end)).toBe(false);
          for (const o of blocks.slice(i + 1)) expect(o.start < b.end && b.start < o.end).toBe(false);
        }
        for (const t of tasks) {
          const planned = blocks.filter((b) => b.taskId === t.id).reduce((n, b) => n + (b.end - b.start) / 60_000, 0);
          if (p.notes[t.id] === "no_slot") expect(planned).toBeLessThan(t.estimateMinutes);
          else expect(planned).toBe(t.estimateMinutes);
        }
        const again = run(tasks, after, blocks);
        expect(again.move).toEqual([]);
        expect(again.remove).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });
});
