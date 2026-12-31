import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { MIGRATIONS, migrate, openDb } from "./db.js";
import { runRetention } from "./retention.js";
import { createTaskStore } from "./tasks.js";

const NOW = Date.parse("2027-01-04T09:00:00+01:00");
const DAY = 86_400_000;

function setup() {
  let clock = NOW;
  const db = openDb(":memory:");
  return { db, tasks: createTaskStore(db, () => clock), tick: (ms = 1000) => (clock += ms) };
}

describe("task tables", () => {
  it("are added to an existing database, whose audit trail survives and stays append-only", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    const before = MIGRATIONS.findIndex((m) => m.includes("CREATE TABLE tasks"));
    MIGRATIONS.slice(0, before).forEach((sql, i) => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations VALUES (?, 'x')").run(i + 1);
    });
    const run = "INSERT INTO agent_runs (id, trigger, session_id, model, started_at) VALUES (?, ?, 's', 'm', 't')";
    const job = "INSERT INTO job_runs (id, job, started_at) VALUES (?, ?, 't')";
    db.prepare(run).run("r1", "style");
    db.prepare(job).run("j1", "drafts");
    migrate(db);
    db.prepare(run).run("r2", "capture");
    db.prepare(job).run("j2", "time_blocks");
    db.prepare(job).run("j3", "atlas_sync");
    expect(db.prepare("SELECT seq, id, trigger FROM agent_runs").all()).toEqual([
      { seq: 1, id: "r1", trigger: "style" },
      { seq: 2, id: "r2", trigger: "capture" },
    ]);
    expect(db.prepare("SELECT seq, id FROM job_runs").all()).toEqual([
      { seq: 1, id: "j1" },
      { seq: 2, id: "j2" },
      { seq: 3, id: "j3" },
    ]);
    expect(() => db.prepare(run).run("r3", "other")).toThrow(/CHECK/);
    expect(() => db.prepare("DELETE FROM agent_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM job_runs").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE agent_runs SET trigger = 'chat'").run()).toThrow(/append-only/);
    expect(() => db.prepare("UPDATE job_runs SET job = 'brief'").run()).toThrow(/append-only/);
    expect(createTaskStore(db).add({ title: "Call the notary" }).status).toBe("todo");
  });
});

describe("tasks", () => {
  it("needs only a title", () => {
    const { tasks } = setup();
    expect(tasks.add({ title: "  Call   the notary " })).toMatchObject({
      title: "Call the notary",
      notes: "",
      status: "todo",
      projectId: null,
      labelIds: [],
      dueDate: null,
      priority: null,
      estimateMinutes: null,
      doneAt: null,
    });
  });

  it("refuses an empty title, an unknown project and an unknown label, and stores nothing", () => {
    const { tasks } = setup();
    expect(() => tasks.add({ title: "   " })).toThrow(/empty_title/);
    expect(() => tasks.add({ title: "a", projectId: 9 })).toThrow(/unknown_project/);
    expect(() => tasks.add({ title: "a", labelIds: [9] })).toThrow(/unknown_label/);
    expect(() => tasks.addAll([{ title: "ok" }, { title: "" }])).toThrow(/empty_title/);
    expect(tasks.list()).toEqual([]);
  });

  it("edits one field and keeps the others", () => {
    const { tasks, tick } = setup();
    const project = tasks.addProject("House").id;
    const label = tasks.addLabel("waiting", "blue").id;
    const t = tasks.add({ title: "Paint", projectId: project, labelIds: [label], dueDate: "2027-01-10", priority: "high", estimateMinutes: 90 });
    tick();
    expect(tasks.update(t.id, { notes: "white" })).toEqual({ ...t, notes: "white", updatedAt: NOW + 1000 });
    expect(tasks.update(t.id, { projectId: null, labelIds: [], dueDate: null })).toMatchObject({ projectId: null, labelIds: [], dueDate: null, priority: "high" });
    expect(() => tasks.update("nope", { notes: "" })).toThrow(/not_found/);
  });

  it("finishes, reopens and deletes", () => {
    const { tasks, tick } = setup();
    const t = tasks.add({ title: "a", status: "in_progress" });
    tick();
    expect(tasks.update(t.id, { status: "done" }).doneAt).toBe(NOW + 1000);
    expect(tasks.list()).toEqual([]);
    expect(tasks.list({ status: "done" }).map((x) => x.id)).toEqual([t.id]);
    expect(tasks.update(t.id, { status: "in_progress" })).toMatchObject({ status: "in_progress", doneAt: null });
    expect(tasks.remove(t.id)).toBe(true);
    expect(tasks.remove(t.id)).toBe(false);
  });

  it("orders by due date, then priority, then age", () => {
    const { tasks, tick } = setup();
    const add = (title: string, dueDate: string | null, priority: "low" | "urgent" | null) => (tick(), tasks.add({ title, dueDate, priority }));
    add("no date, old", null, null);
    add("no date, urgent", null, "urgent");
    add("later", "2027-01-09", "urgent");
    add("soon, low", "2027-01-05", "low");
    add("soon, urgent", "2027-01-05", "urgent");
    add("soon, low, newer", "2027-01-05", "low");
    expect(tasks.list().map((t) => t.title)).toEqual(["soon, urgent", "soon, low", "soon, low, newer", "later", "no date, urgent", "no date, old"]);
  });

  it("are left alone by the retention run", () => {
    const { db, tasks } = setup();
    const label = tasks.addLabel("home", "gray").id;
    const t = tasks.add({ title: "Old", projectId: tasks.addProject("House").id, labelIds: [label] });
    runRetention(db, mkdtempSync(join(tmpdir(), "claude-cfg-")), { chatDays: 90, transcriptDays: 14 }, NOW + 400 * DAY);
    expect(tasks.get(t.id)).toEqual(t);
  });
});

describe("projects", () => {
  it("have unique names, ignoring case and spacing, also outside ASCII", () => {
    const { tasks } = setup();
    const p = tasks.addProject("Élan  Vital");
    expect(p.name).toBe("Élan Vital");
    expect(() => tasks.addProject("élan vital")).toThrow(/name_taken/);
    expect(() => tasks.addProject(" ")).toThrow(/empty_name/);
    const other = tasks.addProject("House");
    expect(() => tasks.updateProject(other.id, { name: "ÉLAN VITAL" })).toThrow(/name_taken/);
    expect(tasks.updateProject(p.id, { name: "élan vital" }).name).toBe("élan vital");
    expect(tasks.projects()).toHaveLength(2);
  });

  it("hide with their tasks when archived, and come back when restored", () => {
    const { tasks } = setup();
    const p = tasks.addProject("House");
    const t = tasks.add({ title: "Paint", projectId: p.id });
    tasks.add({ title: "Loose" });
    tasks.updateProject(p.id, { archived: true });
    expect(tasks.list().map((x) => x.title)).toEqual(["Loose"]);
    expect(tasks.list({ project: p.id }).map((x) => x.id)).toEqual([t.id]);
    tasks.updateProject(p.id, { archived: false });
    expect(tasks.list()).toHaveLength(2);
  });
});

describe("labels", () => {
  it("filter across projects, and leave their tasks when deleted", () => {
    const { tasks } = setup();
    const waiting = tasks.addLabel("waiting", "orange");
    expect(() => tasks.addLabel("Waiting", "blue")).toThrow(/name_taken/);
    const ids = ["A", "B"].map((n) => tasks.add({ title: `in ${n}`, projectId: tasks.addProject(n).id, labelIds: [waiting.id, waiting.id] }).id);
    tasks.add({ title: "unlabelled" });
    expect(tasks.list({ label: waiting.id }).map((t) => t.id)).toEqual(ids);
    expect(tasks.updateLabel(waiting.id, { color: "red" })).toEqual({ ...waiting, color: "red" });
    expect(tasks.removeLabel(waiting.id)).toBe(true);
    expect(tasks.list()).toHaveLength(3);
    expect(tasks.list().every((t) => t.labelIds.length === 0)).toBe(true);
  });
});
