import { localDate } from "@steward/shared";
import type { Priority, Task, TaskStore } from "./tasks.js";

/** At most this many tasks in a brief; the rest are counted. */
export const BRIEF_TASKS_MAX = 10;

/** A task as the brief shows it: no notes, nothing from Atlas. */
export interface BriefTask {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: Priority | null;
  done: boolean;
}

export interface BriefTasks {
  items: BriefTask[];
  /** Qualifying open tasks left out by the cap. */
  more: number;
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
const rank = (t: Task) => (t.priority ? PRIORITY_RANK[t.priority] : 4);

/** Overdue, due today, or high or urgent priority. */
const qualifies = (t: Task, today: string) => (t.dueDate !== null && t.dueDate <= today) || t.priority === "urgent" || t.priority === "high";

/** 0 overdue, 1 due today, 2 there for its priority alone. */
const bucket = (t: Task, today: string) => (t.dueDate !== null && t.dueDate < today ? 0 : t.dueDate === today ? 1 : 2);

/**
 * Overdue first, then due today, then by priority. Dated buckets follow the Tasks page (due date, priority, age);
 * the priority bucket puts urgent before high, then the nearest due date.
 */
function compare(today: string) {
  return (a: Task, b: Task) =>
    bucket(a, today) - bucket(b, today) ||
    (bucket(a, today) === 2 ? rank(a) - rank(b) : 0) ||
    (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
    rank(a) - rank(b) ||
    a.createdAt - b.createdAt;
}

/**
 * The tasks that need attention on `today`, with the full task for callers that need more than the brief shows
 * (the prompt's estimate). Open tasks come first; tasks finished on `today` that would qualify follow, marked done,
 * so a task I finish during the day stays on today's brief. Tasks no longer mine in Atlas never count.
 */
export function chooseBriefTasks(store: TaskStore, today: string, tz: string): { tasks: Task[]; more: number } {
  const order = compare(today);
  const open = store.list().filter((t) => qualifies(t, today)).sort(order);
  const gone = new Set(store.list({ status: "gone" }).map((t) => t.id));
  const doneToday: Task[] = [];
  // Newest first, so stop at the first task finished before today.
  for (const t of store.list({ status: "done" })) {
    if (t.doneAt === null || localDate(t.doneAt, tz) !== today) break;
    if (!gone.has(t.id) && qualifies(t, today)) doneToday.push(t);
  }
  doneToday.sort(order);
  const tasks = [...open, ...doneToday].slice(0, BRIEF_TASKS_MAX);
  return { tasks, more: Math.max(0, open.length - BRIEF_TASKS_MAX) };
}

export const toBriefTask = (t: Task): BriefTask => ({ id: t.id, title: t.title, dueDate: t.dueDate, priority: t.priority, done: t.status === "done" });

export function briefTasks(store: TaskStore, today: string, tz: string): BriefTasks {
  const { tasks, more } = chooseBriefTasks(store, today, tz);
  return { items: tasks.map(toBriefTask), more };
}
