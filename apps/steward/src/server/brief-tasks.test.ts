import { describe, expect, it } from "vitest";
import { briefTasks } from "./brief-tasks.js";
import { openDb } from "./db.js";
import { type TaskInput, createTaskStore } from "./tasks.js";

const TZ = "Europe/Amsterdam";
const TODAY = "2027-01-04";
const at = (iso: string) => Date.parse(iso);

function setup() {
  let clock = at("2027-01-04T07:00:00+01:00");
  const db = openDb(":memory:");
  const tasks = createTaskStore(db, () => clock);
  return {
    db,
    tasks,
    /** Adds a task a second after the previous one, so age orders them. */
    add: (title: string, extra: Omit<TaskInput, "title"> = {}) => {
      clock += 1000;
      return tasks.add({ title, ...extra });
    },
    setClock: (t: number) => (clock = t),
  };
}

const titles = (r: ReturnType<typeof briefTasks>) => r.items.map((t) => (t.done ? `${t.title} (done)` : t.title));

describe("briefTasks", () => {
  it("lists overdue, then due today, then high or urgent, and leaves out the rest", () => {
    const { tasks, add } = setup();
    add("Low tomorrow", { dueDate: "2027-01-05", priority: "low" });
    add("Urgent next week", { dueDate: "2027-01-11", priority: "urgent" });
    add("Today A", { dueDate: TODAY });
    add("Overdue", { dueDate: "2027-01-01" });
    add("Today B", { dueDate: TODAY, priority: "high" });
    add("High, no date", { priority: "high" });
    add("Medium, no date", { priority: "medium" });
    const r = briefTasks(tasks, TODAY, TZ);
    expect(titles(r)).toEqual(["Overdue", "Today B", "Today A", "Urgent next week", "High, no date"]);
    expect(r.more).toBe(0);
    expect(r.items[0]).toEqual({ id: expect.any(String), title: "Overdue", dueDate: "2027-01-01", priority: null, done: false });
  });

  it("keeps 10 and counts the rest", () => {
    const { tasks, add } = setup();
    for (let i = 0; i < 14; i++) add(`Task ${i}`, { dueDate: TODAY });
    const r = briefTasks(tasks, TODAY, TZ);
    expect(r.items).toHaveLength(10);
    expect(r.items[0]!.title).toBe("Task 0");
    expect(r.more).toBe(4);
  });

  it("keeps a task finished today, marked done and after the open ones; drops one finished yesterday", () => {
    const { tasks, add, setClock } = setup();
    const yesterday = add("Finished yesterday", { dueDate: "2027-01-03" });
    setClock(at("2027-01-03T18:00:00+01:00"));
    tasks.update(yesterday.id, { status: "done" });
    setClock(at("2027-01-04T07:00:00+01:00"));
    const finished = add("Finished today", { dueDate: TODAY });
    add("Still open", { dueDate: TODAY });
    add("Done, was never due", { status: "done" });
    setClock(at("2027-01-04T10:00:00+01:00"));
    tasks.update(finished.id, { status: "done" });
    expect(titles(briefTasks(tasks, TODAY, TZ))).toEqual(["Still open", "Finished today (done)"]);
  });

  it("leaves out tasks that are no longer mine in Atlas", () => {
    const { db, tasks, add } = setup();
    const gone = add("Gone from Atlas", { dueDate: TODAY });
    const goneDone = add("Gone, finished", { dueDate: TODAY, status: "done" });
    add("Mine", { dueDate: TODAY });
    const link = db.prepare("INSERT INTO atlas_links (task_id, atlas_task_id, atlas_project_id, synced, state) VALUES (?, ?, NULL, '{}', 'gone')");
    link.run(gone.id, "a1");
    link.run(goneDone.id, "a2");
    expect(titles(briefTasks(tasks, TODAY, TZ))).toEqual(["Mine"]);
  });
});
