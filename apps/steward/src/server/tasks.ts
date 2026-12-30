import { randomUUID } from "node:crypto";
import type { DB } from "./db.js";

export const STATUSES = ["todo", "in_progress", "done"] as const;
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const LABEL_COLORS = ["gray", "blue", "purple", "green", "red", "orange", "yellow", "teal", "indigo", "pink", "navy", "magenta"] as const;
export type TaskStatus = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type LabelColor = (typeof LABEL_COLORS)[number];

export const TITLE_MAX = 200;
export const NOTES_MAX = 10_000;
export const NAME_MAX = 80;
export const ESTIMATE_MAX = 2400;

export interface Project {
  id: number;
  name: string;
  archived: boolean;
}
export interface Label {
  id: number;
  name: string;
  color: LabelColor;
}
export interface Task {
  id: string;
  title: string;
  notes: string;
  status: TaskStatus;
  projectId: number | null;
  labelIds: number[];
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: Priority | null;
  estimateMinutes: number | null;
  /** steward plans calendar time for it. */
  blockTime: boolean;
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
}
export type TaskInput = { title: string } & Partial<Omit<Task, "id" | "title" | "createdAt" | "updatedAt" | "doneAt">>;

export interface TaskFilter {
  /** A project ID, or "none" for tasks without a project. */
  project?: number | "none" | undefined;
  label?: number | undefined;
  /** Default: every open task. "gone": tasks that are no longer mine in Atlas, which leave the open list. */
  status?: TaskStatus | "open" | "gone" | undefined;
}

export class TaskError extends Error {
  constructor(readonly code: "empty_title" | "empty_name" | "name_taken" | "not_found" | "unknown_project" | "unknown_label") {
    super(code);
  }
}

export const cleanLine = (s: string) => s.replace(/\s+/g, " ").trim();
export const nameKey = (name: string) => cleanLine(name).normalize("NFC").toLowerCase();

interface TaskRow {
  id: string;
  title: string;
  notes: string;
  status: TaskStatus;
  project_id: number | null;
  label_ids: string;
  due_date: string | null;
  priority: Priority | null;
  estimate_min: number | null;
  block_time: number;
  created_at: number;
  updated_at: number;
  done_at: number | null;
}

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  notes: r.notes,
  status: r.status,
  projectId: r.project_id,
  labelIds: JSON.parse(r.label_ids) as number[],
  dueDate: r.due_date,
  priority: r.priority,
  estimateMinutes: r.estimate_min,
  blockTime: r.block_time === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  doneAt: r.done_at,
});

const SELECT = `SELECT t.*, (SELECT json_group_array(label_id) FROM (SELECT label_id FROM task_labels WHERE task_id = t.id ORDER BY label_id)) AS label_ids
  FROM tasks t LEFT JOIN projects p ON p.id = t.project_id`;

/** Data access for tasks, projects and labels. Kept until I delete them: retention never touches these tables. */
export function createTaskStore(db: DB, now: () => number = Date.now) {
  const getProject = (id: number) => {
    const r = db.prepare("SELECT id, name, archived FROM projects WHERE id = ?").get(id) as { id: number; name: string; archived: number } | undefined;
    return r ? { ...r, archived: r.archived === 1 } : null;
  };
  const getLabel = (id: number) => (db.prepare("SELECT id, name, color FROM labels WHERE id = ?").get(id) as Label | undefined) ?? null;
  const get = (id: string) => {
    const r = db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as TaskRow | undefined;
    return r ? toTask(r) : null;
  };
  /** A cleaned name that no other row in `table` uses. */
  const freeName = (table: "projects" | "labels", raw: string, exceptId = 0) => {
    const name = cleanLine(raw);
    if (!name) throw new TaskError("empty_name");
    if (db.prepare(`SELECT 1 FROM ${table} WHERE name_key = ? AND id <> ?`).get(nameKey(name), exceptId)) throw new TaskError("name_taken");
    return name;
  };
  const save = (t: Task, isNew: boolean): Task => {
    const title = cleanLine(t.title);
    if (!title) throw new TaskError("empty_title");
    if (t.projectId !== null && !getProject(t.projectId)) throw new TaskError("unknown_project");
    const labels = [...new Set(t.labelIds)];
    if (labels.some((l) => !getLabel(l))) throw new TaskError("unknown_label");
    const row = {
      id: t.id,
      title,
      notes: t.notes.trim(),
      status: t.status,
      project: t.projectId,
      due: t.dueDate,
      priority: t.priority,
      // Calendar time needs a length.
      estimate: t.estimateMinutes ?? (t.blockTime ? 30 : null),
      blockTime: t.blockTime ? 1 : 0,
      created: t.createdAt,
      updated: t.updatedAt,
      done: t.doneAt,
    };
    db.prepare(
      isNew
        ? `INSERT INTO tasks (id, title, notes, status, project_id, due_date, priority, estimate_min, block_time, created_at, updated_at, done_at)
           VALUES (@id, @title, @notes, @status, @project, @due, @priority, @estimate, @blockTime, @created, @updated, @done)`
        : `UPDATE tasks SET title = @title, notes = @notes, status = @status, project_id = @project, due_date = @due, priority = @priority,
           estimate_min = @estimate, block_time = @blockTime, created_at = @created, updated_at = @updated, done_at = @done WHERE id = @id`,
    ).run(row);
    db.prepare("DELETE FROM task_labels WHERE task_id = ?").run(t.id);
    for (const l of labels) db.prepare("INSERT INTO task_labels (task_id, label_id) VALUES (?, ?)").run(t.id, l);
    return get(t.id)!;
  };
  const add = (input: TaskInput): Task => {
    const t = now();
    const status = input.status ?? "todo";
    return save(
      {
        notes: "",
        projectId: null,
        labelIds: [],
        dueDate: null,
        priority: null,
        estimateMinutes: null,
        blockTime: false,
        ...input,
        id: randomUUID(),
        status,
        createdAt: t,
        updatedAt: t,
        doneAt: status === "done" ? t : null,
      },
      true,
    );
  };

  return {
    get,
    /** Ordered by due date (none last), priority, then age. Tasks of archived projects only show when that project is asked for. */
    list(f: TaskFilter = {}): Task[] {
      const where: string[] = [];
      const args: (string | number)[] = [];
      const status = f.status ?? "open";
      const gone = "t.id IN (SELECT task_id FROM atlas_links WHERE state = 'gone')";
      if (status === "open") where.push("t.status <> 'done'", `NOT ${gone}`);
      else if (status === "gone") where.push(gone);
      else {
        where.push("t.status = ?");
        args.push(status);
      }
      if (f.project === "none") where.push("t.project_id IS NULL");
      else if (f.project !== undefined) {
        where.push("t.project_id = ?");
        args.push(f.project);
      } else where.push("coalesce(p.archived, 0) = 0");
      if (f.label !== undefined) {
        where.push("t.id IN (SELECT task_id FROM task_labels WHERE label_id = ?)");
        args.push(f.label);
      }
      const order =
        status === "done"
          ? "t.done_at DESC, t.rowid DESC"
          : `t.due_date IS NULL, t.due_date,
             CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, t.created_at, t.rowid`;
      return (db.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order}`).all(...args) as TaskRow[]).map(toTask);
    },
    add: (input: TaskInput): Task => db.transaction(add)(input),
    /** Saves several tasks, or none if any of them is invalid. */
    addAll: (inputs: TaskInput[]): Task[] => db.transaction(() => inputs.map(add))(),
    update: (id: string, patch: Partial<TaskInput>): Task =>
      db.transaction(() => {
        const old = get(id);
        if (!old) throw new TaskError("not_found");
        const t = now();
        const status = patch.status ?? old.status;
        const doneAt = status !== "done" ? null : (old.doneAt ?? t);
        return save({ ...old, ...patch, status, updatedAt: t, doneAt }, false);
      })(),
    remove(id: string): boolean {
      return db.prepare("DELETE FROM tasks WHERE id = ?").run(id).changes > 0;
    },

    projects(): Project[] {
      return (db.prepare("SELECT id, name, archived FROM projects ORDER BY name_key").all() as { id: number; name: string; archived: number }[]).map((r) => ({
        ...r,
        archived: r.archived === 1,
      }));
    },
    addProject(raw: string): Project {
      const name = freeName("projects", raw);
      const r = db.prepare("INSERT INTO projects (name, name_key, created_at) VALUES (?, ?, ?)").run(name, nameKey(name), now());
      return getProject(Number(r.lastInsertRowid))!;
    },
    updateProject(id: number, patch: { name?: string | undefined; archived?: boolean | undefined }): Project {
      const old = getProject(id);
      if (!old) throw new TaskError("not_found");
      const name = patch.name === undefined ? old.name : freeName("projects", patch.name, id);
      const archived = patch.archived ?? old.archived;
      db.prepare("UPDATE projects SET name = ?, name_key = ?, archived = ? WHERE id = ?").run(name, nameKey(name), archived ? 1 : 0, id);
      return getProject(id)!;
    },

    labels(): Label[] {
      return db.prepare("SELECT id, name, color FROM labels ORDER BY name_key").all() as Label[];
    },
    addLabel(raw: string, color: LabelColor): Label {
      const name = freeName("labels", raw);
      const r = db.prepare("INSERT INTO labels (name, name_key, color, created_at) VALUES (?, ?, ?, ?)").run(name, nameKey(name), color, now());
      return getLabel(Number(r.lastInsertRowid))!;
    },
    updateLabel(id: number, patch: { name?: string | undefined; color?: LabelColor | undefined }): Label {
      const old = getLabel(id);
      if (!old) throw new TaskError("not_found");
      const name = patch.name === undefined ? old.name : freeName("labels", patch.name, id);
      db.prepare("UPDATE labels SET name = ?, name_key = ?, color = ? WHERE id = ?").run(name, nameKey(name), patch.color ?? old.color, id);
      return getLabel(id)!;
    },
    /** Deletes a label; its tasks stay, without it. */
    removeLabel(id: number): boolean {
      return db.prepare("DELETE FROM labels WHERE id = ?").run(id).changes > 0;
    },
  };
}

export type TaskStore = ReturnType<typeof createTaskStore>;
