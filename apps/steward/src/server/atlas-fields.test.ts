import { describe, expect, it } from "vitest";
import { compareFields, priorityFromAtlas, priorityToAtlas, statusCategory, statusWrite, type SyncValues } from "./atlas-fields.js";
import { openDb } from "./db.js";

const base: SyncValues = { title: "Draft the plan", notes: "", status: "todo", dueDate: "2027-01-08", priority: "medium" };

describe("compareFields (design D4)", () => {
  it("does nothing when neither side changed", () => {
    const c = compareFields(base, { ...base }, { ...base });
    expect(Object.values(c.outcomes)).toEqual(["none", "none", "none", "none", "none"]);
    expect(c.task).toEqual(base);
    expect(c.synced).toEqual(base);
    expect(c.send).toEqual({});
    expect(c.replaced).toEqual({});
  });

  it("takes Atlas's value when only Atlas changed", () => {
    const c = compareFields(base, { ...base, dueDate: "2027-01-15" }, { ...base });
    expect(c.outcomes.dueDate).toBe("take_atlas");
    expect(c.task.dueDate).toBe("2027-01-15");
    expect(c.synced.dueDate).toBe("2027-01-15");
    expect(c.send).toEqual({});
  });

  it("keeps mine and sends it when only mine changed", () => {
    const c = compareFields(base, { ...base }, { ...base, title: "Draft the Q1 plan" });
    expect(c.outcomes.title).toBe("keep_mine");
    expect(c.task.title).toBe("Draft the Q1 plan");
    expect(c.synced.title).toBe("Draft the plan");
    expect(c.send).toEqual({ title: "Draft the Q1 plan" });
  });

  it("takes Atlas's value and keeps mine as replaced when both changed", () => {
    const c = compareFields(base, { ...base, title: "Plan v2" }, { ...base, title: "Draft the Q1 plan" });
    expect(c.outcomes.title).toBe("replace_mine");
    expect(c.task.title).toBe("Plan v2");
    expect(c.synced.title).toBe("Plan v2");
    expect(c.replaced).toEqual({ title: "Draft the Q1 plan" });
    expect(c.send).toEqual({});
  });

  it("treats the same change on both sides as agreed", () => {
    const c = compareFields(base, { ...base, status: "done" }, { ...base, status: "done" });
    expect(c.outcomes.status).toBe("none");
    expect(c.synced.status).toBe("done");
    expect(c.replaced).toEqual({});
  });

  it("decides each field on its own", () => {
    const c = compareFields(base, { ...base, dueDate: "2027-01-15" }, { ...base, priority: "high" });
    expect(c.outcomes).toMatchObject({ dueDate: "take_atlas", priority: "keep_mine", title: "none" });
    expect(c.task).toEqual({ ...base, dueDate: "2027-01-15", priority: "high" });
    expect(c.send).toEqual({ priority: "high" });
  });

  it("counts a field Atlas didn't report as unchanged there", () => {
    const { notes: _, ...withoutNotes } = base;
    const c = compareFields(base, withoutNotes, { ...base, notes: "Ask Sam" });
    expect(c.outcomes.notes).toBe("keep_mine");
    expect(c.send).toEqual({ notes: "Ask Sam" });
  });
});

describe("status by category", () => {
  const columns = [
    { key: "backlog", name: "Backlog", category: "todo" as const },
    { key: "doing", name: "Doing", category: "in_progress" as const },
    { key: "review", name: "In review", category: "in_progress" as const },
    { key: "done", name: "Done", category: "done" as const },
  ];

  it("reads a custom column as its category, so moving between columns of one category isn't a change", () => {
    expect(statusCategory("review", columns)).toBe("in_progress");
    expect(statusCategory("In review", columns)).toBe("in_progress");
    const synced = { ...base, status: statusCategory("doing", columns)! };
    const c = compareFields(synced, { ...synced, status: statusCategory("review", columns)! }, { ...synced, dueDate: "2027-02-01" });
    expect(c.outcomes.status).toBe("none");
    expect(c.send).toEqual({ dueDate: "2027-02-01" });
  });

  it("reads a category for a task without columns and nothing for an unknown status", () => {
    expect(statusCategory("in_progress", [])).toBe("in_progress");
    expect(statusCategory("blocked", columns)).toBeUndefined();
  });

  it("sends nothing for an unchanged category, so a custom column survives", () => {
    expect(statusWrite("in_progress", "in_progress", columns)).toBeUndefined();
  });

  it("closes a task with done and picks the board's first column of the category otherwise", () => {
    expect(statusWrite("in_progress", "done", columns)).toEqual({ done: true });
    expect(statusWrite("todo", "in_progress", columns)).toEqual({ status: "doing" });
    expect(statusWrite("done", "todo", columns)).toEqual({ status: "backlog" });
  });

  it("reopens with done: false when the board has no column for the category", () => {
    expect(statusWrite("done", "todo", [])).toEqual({ done: false });
    expect(statusWrite("todo", "in_progress", [])).toBeUndefined();
  });
});

describe("priority by name", () => {
  it("maps names either way, ignoring case", () => {
    expect(priorityFromAtlas("High")).toBe("high");
    expect(priorityFromAtlas(null)).toBeNull();
    expect(priorityToAtlas("urgent", ["Low", "Medium", "High", "Urgent"])).toBe("Urgent");
    expect(priorityToAtlas(null, ["Low"])).toBeNull();
  });

  it("leaves out a level the board doesn't have", () => {
    expect(priorityToAtlas("urgent", ["Low", "Medium", "High"])).toBeUndefined();
  });

  it("leaves out an Atlas level steward doesn't have, so steward's priority isn't touched", () => {
    expect(priorityFromAtlas("Critical")).toBeUndefined();
    const c = compareFields(base, { title: base.title }, { ...base });
    expect(c.outcomes.priority).toBe("none");
    expect(c.task.priority).toBe("medium");
  });
});

describe("atlas_links", () => {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO tasks (id, title, status, created_at, updated_at) VALUES ('t1', 'A', 'todo', 0, 0), ('t2', 'B', 'todo', 0, 0)").run();
  const link = db.prepare("INSERT INTO atlas_links (task_id, atlas_task_id, atlas_project_id, synced, state) VALUES (?, ?, ?, '{}', ?)");

  it("links a task to one Atlas task, and allows shares that aren't created yet", () => {
    link.run("t1", "a1", "p1", "synced");
    expect(() => link.run("t2", "a1", "p1", "synced")).toThrow(/UNIQUE/);
    link.run("t2", null, "p1", "not_synced");
  });

  it("refuses an unknown state and a task that doesn't exist", () => {
    expect(() => db.prepare("UPDATE atlas_links SET state = 'other' WHERE task_id = 't1'").run()).toThrow(/CHECK/);
    expect(() => link.run("missing", "a9", null, "synced")).toThrow(/FOREIGN KEY/);
  });
});
