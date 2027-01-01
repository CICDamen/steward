import { randomUUID } from "node:crypto";
import type { StewardConfig } from "@steward/config";
import { type CalendarEvent, type PlanBlock, type PlanNote, type PlanTask, addDays, formatInZone, localDate, planBlocks, workWindows } from "@steward/shared";
import { z } from "zod";
import { type CalendarFailure, calendarFailure } from "./calendar-failure.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import type { TaskStore } from "./tasks.js";

export const BLOCKS_SESSION = "scheduler:time_blocks";
export const DEFAULT_ESTIMATE = 30;

/** How the last check went. `calendar_error` changed nothing; `write_error` left changes to repeat at the next check. */
export type BlocksOutcome = "ok" | "calendar_error" | "write_error";

interface BlockRow {
  id: string;
  task_id: string;
  start_at: number;
  end_at: number;
  title: string;
  pinned: number;
  /** `pending` still has to be written to the calendar, `removing` still has to be taken out. */
  state: "pending" | "placed" | "removing";
}

const Put = z.object({ outcome: z.enum(["placed", "deleted", "not_steward"]) });
const States = z.object({
  blocks: z.array(z.object({ blockId: z.string(), state: z.enum(["active", "deleted", "not_steward", "absent"]), start: z.string().optional(), end: z.string().optional() })),
});

export interface TaskBlocks {
  blocks: { start: string; end: string }[];
  note: PlanNote | null;
}

export interface TimeBlockDeps {
  db: DB;
  config: StewardConfig;
  tasks: TaskStore;
  gateway: GatewayClient;
  now?: () => number;
}

/**
 * Keeps private calendar events for the tasks with "Block time" on. Plain code, no model.
 *
 * Every change is stored before it is sent and sent again until the calendar confirms it, so a restart
 * halfway finishes the plan. The block's ID makes a repeated create the same event.
 */
export function createTimeBlocks(deps: TimeBlockDeps) {
  const { db, config, tasks, gateway } = deps;
  const now = deps.now ?? Date.now;
  const tz = config.timezone;
  const settings = { ...config.timeBlocks, timezone: tz };
  /** `reason` says why the last check failed, when steward could tell. */
  let last: { outcome: BlocksOutcome; reason: CalendarFailure | null; notes: Record<string, PlanNote> } = { outcome: "ok", reason: null, notes: {} };
  let running: Promise<BlocksOutcome> | null = null;
  let again = false;

  const rows = () => db.prepare("SELECT * FROM task_blocks ORDER BY start_at").all() as BlockRow[];
  const drop = (id: string) => db.prepare("DELETE FROM task_blocks WHERE id = ?").run(id);
  /** I deleted a block or made it something else, so steward stops planning that task. */
  const letGo = db.transaction((r: BlockRow) => {
    drop(r.id);
    if (tasks.get(r.task_id)) tasks.update(r.task_id, { blockTime: false });
  });
  /** I gave a block another time. The estimate follows its length, so steward neither cuts it back nor adds the rest elsewhere. */
  const takeOver = db.transaction((r: BlockRow, start: number, end: number) => {
    const task = tasks.get(r.task_id);
    const grown = Math.round((end - start - (r.end_at - r.start_at)) / 60_000);
    if (task?.estimateMinutes && grown !== 0) tasks.update(task.id, { estimateMinutes: Math.max(1, task.estimateMinutes + grown) });
    db.prepare("UPDATE task_blocks SET start_at = ?, end_at = ?, pinned = 1 WHERE id = ?").run(start, end, r.id);
  });

  /** Every event from today to the end of the planning horizon, or why a read failed. */
  async function readCalendar(): Promise<{ ok: true; events: CalendarEvent[] } | { ok: false; reason: CalendarFailure | null }> {
    const from = localDate(now(), tz);
    const until = addDays(workWindows(now(), settings).at(-1)?.date ?? from, 1);
    // One day inside the gateway's limit, which counts hours and so notices a clock change.
    const step = Math.max(1, config.google.calendarMaxWindowDays - 1);
    const events = new Map<string, CalendarEvent>();
    for (let start = from; start < until; start = addDays(start, step)) {
      const end = [addDays(start, step), until].sort()[0]!;
      const r = await gateway.callTool(BLOCKS_SESSION, "calendar_events", { start, end });
      const got = r.ok ? (r.data as { events?: CalendarEvent[] } | null)?.events : undefined;
      if (!Array.isArray(got)) return { ok: false, reason: r.ok ? null : calendarFailure(r.message) };
      for (const e of got) events.set(`${e.calendarId}|${e.id}`, e);
    }
    return { ok: true, events: [...events.values()] };
  }

  /** Takes over what I changed in Google Calendar. Not ok when the calendar couldn't say. */
  async function takeOverMyChanges(events: readonly CalendarEvent[]): Promise<{ ok: true } | { ok: false; reason: CalendarFailure | null }> {
    const seen = new Map(events.flatMap((e) => (e.timeBlock && !e.allDay ? [[e.timeBlock, e] as const] : [])));
    const settled = rows().filter((r) => r.state === "placed" && r.end_at > now());
    const compare = (r: BlockRow, e: { start: string; end: string }) => {
      const [start, end] = [Date.parse(e.start), Date.parse(e.end)];
      if (start !== r.start_at || end !== r.end_at) takeOver(r, start, end);
    };
    const missing: BlockRow[] = [];
    for (const r of settled) {
      const e = seen.get(r.id);
      if (e) compare(r, e);
      else missing.push(r);
    }
    for (let i = 0; i < missing.length; i += 100) {
      const part = missing.slice(i, i + 100);
      const r = await gateway.callAppTool(BLOCKS_SESSION, "time_blocks_state", { blockIds: part.map((b) => b.id) });
      const parsed = r.ok ? States.safeParse(r.data) : null;
      if (!parsed?.success) return { ok: false, reason: r.ok ? null : calendarFailure(r.message) };
      for (const s of parsed.data.blocks) {
        const row = part.find((b) => b.id === s.blockId);
        if (!row) continue;
        if (s.state === "active" && s.start && s.end) compare(row, { start: s.start, end: s.end });
        else if (s.state !== "active") letGo(row);
      }
    }
    return { ok: true };
  }

  const plannable = (): PlanTask[] => {
    const archived = new Set(tasks.projects().flatMap((p) => (p.archived ? [p.id] : [])));
    return tasks
      .list()
      .filter((t) => t.blockTime && !(t.projectId !== null && archived.has(t.projectId)))
      .map((t) => ({ id: t.id, dueDate: t.dueDate, priority: t.priority, createdAt: t.createdAt, estimateMinutes: t.estimateMinutes ?? DEFAULT_ESTIMATE }));
  };

  /** Stores the plan. Nothing has reached the calendar yet. */
  const storePlan = db.transaction((events: readonly CalendarEvent[]) => {
    // Past blocks count as time used, which only matters while their task exists.
    db.prepare("DELETE FROM task_blocks WHERE end_at <= ? AND task_id NOT IN (SELECT id FROM tasks)").run(now());
    const blocks = rows()
      .filter((r) => r.state !== "removing")
      .map((r): PlanBlock => ({ id: r.id, taskId: r.task_id, start: r.start_at, end: r.end_at, pinned: r.pinned === 1 }));
    const plan = planBlocks({ now: now(), settings, events, blocks, tasks: plannable() });
    for (const id of plan.remove) db.prepare("UPDATE task_blocks SET state = 'removing' WHERE id = ?").run(id);
    for (const b of plan.move) {
      db.prepare("UPDATE task_blocks SET start_at = ?, end_at = ?, pinned = ?, state = 'pending' WHERE id = ?").run(b.start, b.end, b.pinned ? 1 : 0, b.id);
    }
    const title = (taskId: string) => tasks.get(taskId)!.title;
    for (const b of plan.create) {
      db.prepare("INSERT INTO task_blocks (id, task_id, start_at, end_at, title, pinned, state) VALUES (?, ?, ?, ?, ?, 0, 'pending')").run(randomUUID(), b.taskId, b.start, b.end, title(b.taskId));
    }
    for (const r of rows()) {
      const t = tasks.get(r.task_id);
      if (t && r.state !== "removing" && r.start_at > now() && r.title !== t.title) {
        db.prepare("UPDATE task_blocks SET title = ?, state = 'pending' WHERE id = ?").run(t.title, r.id);
      }
    }
    return plan.notes;
  });

  /** Sends every stored change that the calendar hasn't confirmed. */
  async function send(): Promise<{ outcome: BlocksOutcome; reason: CalendarFailure | null }> {
    for (const r of rows()) {
      if (r.state === "removing") {
        const done = await gateway.callAppTool(BLOCKS_SESSION, "time_block_remove", { blockId: r.id });
        if (!done.ok) return { outcome: "write_error", reason: calendarFailure(done.message) };
        drop(r.id);
      } else if (r.state === "pending") {
        const put = await gateway.callAppTool(BLOCKS_SESSION, "time_block_put", {
          blockId: r.id,
          taskId: r.task_id,
          title: r.title,
          start: formatInZone(r.start_at, tz),
          end: formatInZone(r.end_at, tz),
        });
        const parsed = put.ok ? Put.safeParse(put.data) : null;
        if (!parsed?.success) return { outcome: "write_error", reason: put.ok ? null : calendarFailure(put.message) };
        if (parsed.data.outcome === "placed") db.prepare("UPDATE task_blocks SET state = 'placed' WHERE id = ?").run(r.id);
        else {
          letGo(r);
          again = true;
        }
      }
    }
    return { outcome: "ok", reason: null };
  }

  async function check(): Promise<BlocksOutcome> {
    const read = await readCalendar();
    const taken = read.ok ? await takeOverMyChanges(read.events) : read;
    if (!read.ok || !taken.ok) {
      last = { ...last, outcome: "calendar_error", reason: taken.ok ? null : taken.reason };
      return "calendar_error";
    }
    const notes = storePlan(read.events);
    const { outcome, reason } = await send();
    last = { outcome, reason, notes };
    return outcome;
  }

  return {
    /** Checks and updates the blocks. One check runs at a time; a call during one makes it run once more. */
    async sync(): Promise<BlocksOutcome> {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        let outcome: BlocksOutcome;
        let rounds = 0;
        do {
          again = false;
          outcome = await check();
        } while (again && outcome === "ok" && ++rounds < 5);
        return outcome;
      })();
      try {
        return await running;
      } finally {
        running = null;
      }
    },
    /** Switches "Block time" off everywhere. The next check takes the future blocks out of the calendar. */
    switchAllOff(): void {
      db.transaction(() => {
        for (const { id } of db.prepare("SELECT id FROM tasks WHERE block_time = 1").all() as { id: string }[]) tasks.update(id, { blockTime: false });
      })();
    },
    /** Why the last check failed, when steward could tell; null after a good check. */
    lastReason(): CalendarFailure | null {
      return last.reason;
    },
    /** What the Tasks page shows. */
    status(): { outcome: BlocksOutcome; reason: CalendarFailure | null; tasks: Record<string, TaskBlocks> } {
      const out: Record<string, TaskBlocks> = {};
      for (const r of rows()) {
        if (r.state === "removing" || r.end_at <= now()) continue;
        (out[r.task_id] ??= { blocks: [], note: null }).blocks.push({ start: formatInZone(r.start_at, tz), end: formatInZone(r.end_at, tz) });
      }
      for (const [id, note] of Object.entries(last.notes)) (out[id] ??= { blocks: [], note: null }).note = note;
      return { outcome: last.outcome, reason: last.reason, tasks: out };
    },
    /** Future blocks still in the calendar. */
    upcoming: (): number => rows().filter((r) => r.start_at > now()).length,
  };
}

export type TimeBlocks = ReturnType<typeof createTimeBlocks>;

/** Calls `run` once, `delayMs` after the last call. */
export function debounce(run: () => void, delayMs: number): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
    timer.unref();
  };
}
