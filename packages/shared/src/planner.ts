import { type CalendarEvent, blocksTime } from "./calendar.js";
import { addDays, localDate, parseDate, startOfLocalDate, zonedTimeToUtc } from "./time.js";

const MINUTE = 60_000;
const QUARTER = 15 * MINUTE;
/** The shortest piece a long task is split into. */
const MIN_PIECE = 30;

export interface PlanTask {
  id: string;
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: "low" | "medium" | "high" | "urgent" | null;
  createdAt: number;
  estimateMinutes: number;
}

/** A block of time for a task, in epoch ms. */
export interface PlanBlock {
  id: string;
  taskId: string;
  start: number;
  end: number;
  /** I chose this time myself, so it stays even outside working hours or after the due date. */
  pinned: boolean;
}

export interface PlanSettings {
  timezone: string;
  /** Working days, 1 (Monday) to 7 (Sunday). */
  days: readonly number[];
  /** Working hours, HH:MM. */
  start: string;
  end: string;
  /** Working days to look ahead, today included. */
  horizonDays: number;
  maxBlockMinutes: number;
}

export type PlanNote =
  /** Its time ends after the due date, because nothing earlier is free. */
  | "late"
  /** Some or all of its time found no slot. */
  | "no_slot"
  /** Every planned minute has passed and it's still open. */
  | "used_up";

export interface Plan {
  /** Blocks with a new time. */
  move: PlanBlock[];
  create: Omit<PlanBlock, "id">[];
  /** IDs of blocks to take out of the calendar. */
  remove: string[];
  notes: Record<string, PlanNote>;
}

type Span = readonly [start: number, end: number];

/** Splits minutes into pieces of at most `max` and, when there is more than one, at least 30. */
export function splitMinutes(minutes: number, max: number): number[] {
  const out: number[] = [];
  let left = minutes;
  while (left > max) {
    const piece = left - max < MIN_PIECE ? left - MIN_PIECE : max;
    out.push(piece);
    left -= piece;
  }
  if (left > 0) out.push(left);
  return out;
}

/** The working hours of the next `horizonDays` working days, today included. */
export function workWindows(now: number, s: PlanSettings): { date: string; start: number; end: number }[] {
  const at = (date: string, hhmm: string) => {
    const { year, month, day } = parseDate(date);
    const [h, m] = hhmm.split(":").map(Number) as [number, number];
    return zonedTimeToUtc(year, month, day, h, m, s.timezone);
  };
  const out: { date: string; start: number; end: number }[] = [];
  for (let date = localDate(now, s.timezone); out.length < s.horizonDays && s.days.length > 0; date = addDays(date, 1)) {
    if (s.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay() || 7)) out.push({ date, start: at(date, s.start), end: at(date, s.end) });
  }
  return out;
}

const RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
const byUrgency = (a: PlanTask, b: PlanTask) =>
  (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
  (a.priority ? RANK[a.priority] : 4) - (b.priority ? RANK[b.priority] : 4) ||
  a.createdAt - b.createdAt ||
  a.id.localeCompare(b.id);

/**
 * Plans calendar time for tasks: earliest slots in order of due date, priority and age. A block that still
 * fits stays where it is, so running it again on its own result changes nothing. Blocks that have started or
 * start within 15 minutes are never touched. `blocks` holds past ones too, whose time counts as used.
 */
export function planBlocks(input: { now: number; settings: PlanSettings; events: readonly CalendarEvent[]; blocks: readonly PlanBlock[]; tasks: readonly PlanTask[] }): Plan {
  const { now, settings, events, blocks } = input;
  const soon = now + QUARTER;
  const tasks = [...input.tasks].sort(byUrgency);
  const plan: Plan = { move: [], create: [], remove: [], notes: {} };
  const minutes = (b: { start: number; end: number }) => Math.round((b.end - b.start) / MINUTE);

  const taken: Span[] = [];
  for (const e of events) {
    if (e.timeBlock) continue;
    if (e.allDay) {
      if (!e.declined && !e.free) taken.push([startOfLocalDate(e.start, settings.timezone), startOfLocalDate(e.end, settings.timezone)]);
    } else if (blocksTime(e)) taken.push([Date.parse(e.start), Date.parse(e.end)]);
  }
  const isFree = (start: number, end: number) => !taken.some(([s, e]) => s < end && start < e);
  const windows = workWindows(now, settings);
  const deadline = (t: PlanTask) => (t.dueDate === null ? Infinity : startOfLocalDate(addDays(t.dueDate, 1), settings.timezone));

  /** The earliest free slot that ends by `until`. */
  const findSlot = (length: number, until: number): number | null => {
    const need = length * MINUTE;
    for (const w of windows) {
      let start = Math.ceil(Math.max(w.start, soon) / QUARTER) * QUARTER;
      while (start + need <= Math.min(w.end, until)) {
        const clash = taken.filter(([s, e]) => s < start + need && start < e);
        if (clash.length === 0) return start;
        start = Math.ceil(Math.max(...clash.map(([, e]) => e)) / QUARTER) * QUARTER;
      }
    }
    return null;
  };

  // Blocks of tasks that are done, gone or switched off.
  const known = new Set(tasks.map((t) => t.id));
  for (const b of blocks) if (!known.has(b.taskId) && b.start > now) plan.remove.push(b.id);

  // What each task still needs: its blocks cut to the estimate, and the length of any new ones.
  const wanted = tasks.map((task) => {
    const mine = blocks.filter((b) => b.taskId === task.id).sort((a, b) => a.start - b.start);
    const fixed = mine.filter((b) => b.start < soon);
    taken.push(...fixed.filter((b) => b.end > now).map((b): Span => [b.start, b.end]));
    let left = task.estimateMinutes - fixed.reduce((n, b) => n + minutes(b), 0);
    if (left <= 0 && !fixed.some((b) => b.end > now)) plan.notes[task.id] = "used_up";
    const movable: { block: PlanBlock; length: number }[] = [];
    for (const block of mine.filter((b) => b.start >= soon)) {
      const length = Math.min(minutes(block), left);
      if (length <= 0) plan.remove.push(block.id);
      else {
        movable.push({ block, length });
        left -= length;
      }
    }
    // A few extra minutes lengthen the last block instead of making a tiny one.
    const last = movable.at(-1);
    if (last && left > 0 && left < MIN_PIECE && last.length + left <= settings.maxBlockMinutes) {
      last.length += left;
      left = 0;
    }
    return { task, movable, pieces: splitMinutes(left, settings.maxBlockMinutes) };
  });

  // Blocks that can stay are reserved before anything is placed. Times I chose go first.
  const homeless = new Map<PlanBlock, { task: PlanTask; length: number }>();
  const late = new Map<PlanBlock, { task: PlanTask; length: number }>();
  for (const pinned of [true, false]) {
    for (const { task, movable } of wanted) {
      for (const { block, length } of movable.filter((m) => m.block.pinned === pinned)) {
        const end = block.start + length * MINUTE;
        if (!isFree(block.start, end)) {
          homeless.set(block, { task, length });
          continue;
        }
        taken.push([block.start, end]);
        if (end !== block.end) plan.move.push({ ...block, end });
        if (!pinned && end > deadline(task)) late.set(block, { task, length });
      }
    }
  }

  const today = localDate(now, settings.timezone);
  const place = (task: PlanTask, length: number, id: PlanBlock | null) => {
    const inTime = findSlot(length, deadline(task));
    const start = inTime ?? findSlot(length, Infinity);
    if (start === null) {
      plan.notes[task.id] = "no_slot";
      if (id) plan.remove.push(id.id);
      return;
    }
    // An overdue task is marked as such already.
    if (inTime === null && task.dueDate! >= today) plan.notes[task.id] ??= "late";
    const end = start + length * MINUTE;
    taken.push([start, end]);
    if (id) plan.move.push({ ...id, start, end, pinned: false });
    else plan.create.push({ taskId: task.id, start, end, pinned: false });
  };
  for (const { task, movable, pieces } of wanted) {
    for (const { block } of movable) {
      const was = late.get(block);
      if (was) {
        const start = findSlot(was.length, deadline(task));
        if (start === null) {
          if (task.dueDate! >= today) plan.notes[task.id] ??= "late";
        } else {
          const end = start + was.length * MINUTE;
          const i = taken.findIndex(([s]) => s === block.start);
          taken.splice(i, 1, [start, end]);
          plan.move = [...plan.move.filter((m) => m.id !== block.id), { ...block, start, end }];
        }
      }
      const lost = homeless.get(block);
      if (lost) place(task, lost.length, block);
    }
    for (const length of pieces) place(task, length, null);
  }
  return plan;
}
