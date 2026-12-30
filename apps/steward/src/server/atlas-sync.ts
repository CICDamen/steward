// Atlas sync: brings my Atlas tasks into steward through the gateway's app-only read tools. It never
// calls a write tool, so no project board changes without a save of mine (design D3). Everything is
// read before anything is stored: a failed read leaves every task as it was.
import { z } from "zod";
import { type AtlasColumn, type SyncValues, SYNC_FIELDS, compareFields, priorityFromAtlas, statusCategory } from "./atlas-fields.js";
import type { AuditLog } from "./audit/log.js";
import { recordJob } from "./audit/record.js";
import type { DB } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import { type Task, type TaskInput, type TaskStore, cleanLine, nameKey } from "./tasks.js";

export const ATLAS_SESSION = "scheduler:atlas_sync";

export const ATLAS_ERRORS = ["auth_expired", "not_found", "not_allowed", "rejected", "unexpected_result", "unavailable", "approval_required"] as const;
export type AtlasErrorCode = (typeof ATLAS_ERRORS)[number];

export type LinkState = "synced" | "not_synced" | "gone";

export type AtlasSyncOutcome = { ok: true; imported: number; updated: number; gone: number } | { ok: false; error: AtlasErrorCode };

/** The error category of a failed gateway call: the gateway's `<category>: <message>`, or unavailable. */
export function atlasErrorCode(message: string): AtlasErrorCode {
  const category = /^([a-z_]+):/.exec(message)?.[1];
  if (category && (ATLAS_ERRORS as readonly string[]).includes(category)) return category as AtlasErrorCode;
  if (message.startsWith("Approval required")) return "approval_required";
  return "unavailable";
}

const AtlasTask = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  externalId: z.string().nullable(),
  title: z.string(),
  status: z.string(),
  priority: z.string().nullable(),
  dueDate: z.string().nullable(),
  labels: z.array(z.string()),
  assignees: z.array(z.string()),
});
type AtlasTask = z.output<typeof AtlasTask>;
const MyTasks = z.object({ tasks: z.array(AtlasTask) });
const OneTask = z.object({ task: AtlasTask.extend({ notes: z.string().nullable() }) });
const Project = z.object({
  project: z.object({
    id: z.string().min(1),
    name: z.string(),
    columns: z.array(z.object({ key: z.string(), name: z.string(), category: z.enum(["todo", "in_progress", "done"]) })),
    priorities: z.array(z.string()),
    team: z.array(z.object({ peopleId: z.string(), email: z.string().nullable() })),
  }),
});
interface AtlasProject {
  id: string;
  name: string;
  columns: AtlasColumn[];
  priorities: string[];
  /** My people ID on this project, from owner.emails; null when none of my addresses is on the team. */
  me: string | null;
}

interface LinkRow {
  task_id: string;
  atlas_task_id: string | null;
  atlas_project_id: string | null;
  synced: string;
  state: LinkState;
  error: AtlasErrorCode | null;
  replaced: string | null;
}

export interface AtlasLink {
  taskId: string;
  atlasTaskId: string | null;
  atlasProjectId: string | null;
  synced: SyncValues;
  state: LinkState;
  error: AtlasErrorCode | null;
  replaced: Partial<SyncValues>;
}

const toLink = (r: LinkRow): AtlasLink => ({
  taskId: r.task_id,
  atlasTaskId: r.atlas_task_id,
  atlasProjectId: r.atlas_project_id,
  synced: JSON.parse(r.synced) as SyncValues,
  state: r.state,
  error: r.error,
  replaced: r.replaced ? (JSON.parse(r.replaced) as Partial<SyncValues>) : {},
});

class ReadFailed extends Error {
  constructor(readonly code: AtlasErrorCode) {
    super(code);
  }
}

export class LinkError extends Error {
  constructor(readonly code: "not_found" | "already_linked") {
    super(code);
  }
}

const valuesOf = (t: Task): SyncValues => ({ title: t.title, notes: t.notes, status: t.status, dueDate: t.dueDate, priority: t.priority });

export interface AtlasSyncDeps {
  db: DB;
  tasks: TaskStore;
  gateway: GatewayClient;
  /** My addresses, to find my people ID on a project team. */
  ownerEmails: readonly string[];
}

export function createAtlasSync(deps: AtlasSyncDeps) {
  const { db, tasks, gateway } = deps;
  const myEmails = new Set(deps.ownerEmails.map((e) => e.toLowerCase()));
  let running: Promise<AtlasSyncOutcome> | null = null;

  const links = () => (db.prepare("SELECT * FROM atlas_links").all() as LinkRow[]).map(toLink);
  const getLink = (taskId: string) => {
    const r = db.prepare("SELECT * FROM atlas_links WHERE task_id = ?").get(taskId) as LinkRow | undefined;
    return r ? toLink(r) : null;
  };
  const saveLink = (l: AtlasLink) =>
    db
      .prepare(
        `INSERT INTO atlas_links (task_id, atlas_task_id, atlas_project_id, synced, state, error, replaced)
         VALUES (@taskId, @atlasTaskId, @atlasProjectId, @synced, @state, @error, @replaced)
         ON CONFLICT (task_id) DO UPDATE SET atlas_task_id = @atlasTaskId, atlas_project_id = @atlasProjectId,
           synced = @synced, state = @state, error = @error, replaced = @replaced`,
      )
      .run({
        ...l,
        synced: JSON.stringify(l.synced),
        replaced: Object.keys(l.replaced).length ? JSON.stringify(l.replaced) : null,
      });

  async function read<S extends z.ZodType>(tool: string, args: Record<string, unknown>, schema: S): Promise<z.output<S>> {
    const r = await gateway.callAppTool(ATLAS_SESSION, tool, args);
    if (!r.ok) throw new ReadFailed(atlasErrorCode(r.message));
    const parsed = schema.safeParse(r.data);
    if (!parsed.success) throw new ReadFailed("unexpected_result");
    return parsed.data;
  }

  async function readProject(id: string): Promise<AtlasProject> {
    const { project: p } = await read("atlas_projects", { projectId: id }, Project);
    const me = p.team.find((m) => m.email && myEmails.has(m.email.toLowerCase()))?.peopleId ?? null;
    return { id: p.id, name: p.name, columns: p.columns, priorities: p.priorities, me };
  }

  /** Atlas's values in steward's terms. A status or priority steward can't place is left out. */
  function atlasValues(t: AtlasTask, project: AtlasProject | null, notes?: string | null): Partial<SyncValues> {
    const out: Partial<SyncValues> = { title: cleanLine(t.title), dueDate: t.dueDate };
    const status = statusCategory(t.status, project?.columns ?? []);
    if (status) out.status = status;
    const priority = priorityFromAtlas(t.priority);
    if (priority !== undefined) out.priority = priority;
    if (notes !== undefined) out.notes = (notes ?? "").trim();
    return out;
  }

  const mine = (t: AtlasTask, project: AtlasProject | null) => !project?.me || !t.projectId || t.assignees.includes(project.me);

  /** A free project name for a new Atlas project: its own name, or with "(Atlas)" when that is taken. */
  function projectName(name: string): string {
    const taken = new Set(tasks.projects().map((p) => nameKey(p.name)));
    const base = cleanLine(name) || "Atlas project";
    for (let i = 1; ; i++) {
      const candidate = i === 1 ? base : i === 2 ? `${base} (Atlas)` : `${base} (Atlas ${i - 1})`;
      if (!taken.has(nameKey(candidate))) return candidate;
    }
  }

  function labelIds(names: readonly string[]): number[] {
    const existing = new Map(tasks.labels().map((l) => [nameKey(l.name), l.id]));
    return names.flatMap((raw) => {
      const name = cleanLine(raw);
      if (!name) return [];
      const id = existing.get(nameKey(name)) ?? tasks.addLabel(name, "gray").id;
      existing.set(nameKey(name), id);
      return [id];
    });
  }

  function stewardProject(atlasProject: AtlasProject): number {
    const row = db.prepare("SELECT id FROM projects WHERE atlas_project_id = ?").get(atlasProject.id) as { id: number } | undefined;
    if (row) return row.id;
    const p = tasks.addProject(projectName(atlasProject.name));
    db.prepare("UPDATE projects SET atlas_project_id = ? WHERE id = ?").run(atlasProject.id, p.id);
    return p.id;
  }

  async function run(): Promise<AtlasSyncOutcome> {
    // Read everything first.
    const { tasks: listed } = await read("atlas_my_tasks", {}, MyTasks);
    const known = links();
    const byAtlasId = new Map(known.flatMap((l) => (l.atlasTaskId ? [[l.atlasTaskId, l] as const] : [])));
    // A share whose create answer was lost has no Atlas ID yet; its external ID is the task's.
    const unconfirmed = new Map(known.flatMap((l) => (!l.atlasTaskId ? [[l.taskId, l] as const] : [])));
    const linkOf = (t: AtlasTask) => byAtlasId.get(t.id) ?? (t.externalId ? unconfirmed.get(t.externalId) : undefined);

    const projects = new Map<string, AtlasProject>();
    const project = async (id: string | null) => {
      if (!id) return null;
      if (!projects.has(id)) projects.set(id, await readProject(id));
      return projects.get(id)!;
    };
    const listedIds = new Set(listed.map((t) => t.id));
    for (const t of listed) await project(t.projectId);
    const missing = known.filter((l) => {
      if (!l.atlasTaskId || listedIds.has(l.atlasTaskId) || l.state === "gone") return false;
      return tasks.get(l.taskId)?.status !== "done";
    });
    for (const l of missing) await project(l.atlasProjectId);

    const fresh: { t: AtlasTask; notes: string | null }[] = [];
    for (const t of listed) {
      const p = await project(t.projectId);
      if (linkOf(t) || !mine(t, p) || statusCategory(t.status, p?.columns ?? []) === "done") continue;
      const { task } = await read("atlas_task", { id: t.id, ...(t.projectId ? { projectId: t.projectId } : {}) }, OneTask);
      fresh.push({ t, notes: task.notes });
    }

    const left: { link: AtlasLink; found: AtlasTask | null }[] = [];
    for (const l of missing) {
      const r = await gateway.callAppTool(ATLAS_SESSION, "atlas_task", { id: l.atlasTaskId, ...(l.atlasProjectId ? { projectId: l.atlasProjectId } : {}) });
      if (!r.ok) {
        const code = atlasErrorCode(r.message);
        if (code !== "not_found") throw new ReadFailed(code);
        left.push({ link: l, found: null });
        continue;
      }
      const parsed = OneTask.safeParse(r.data);
      if (!parsed.success) throw new ReadFailed("unexpected_result");
      left.push({ link: l, found: parsed.data.task });
    }

    // Then store it in one transaction.
    return db.transaction((): AtlasSyncOutcome => {
      let imported = 0;
      let updated = 0;
      let gone = 0;

      for (const { t, notes } of fresh) {
        const p = projects.get(t.projectId ?? "") ?? null;
        const values = { status: "todo" as const, notes: "", priority: null, ...atlasValues(t, p, notes) } as SyncValues;
        const input: TaskInput = {
          title: values.title || "Untitled Atlas task",
          notes: values.notes,
          status: values.status,
          dueDate: values.dueDate,
          priority: values.priority,
          labelIds: labelIds(t.labels),
          projectId: p ? stewardProject(p) : null,
        };
        const task = tasks.add(input);
        db.prepare("UPDATE tasks SET origin = 'atlas' WHERE id = ?").run(task.id);
        saveLink({ taskId: task.id, atlasTaskId: t.id, atlasProjectId: t.projectId, synced: valuesOf(task), state: "synced", error: null, replaced: {} });
        imported++;
      }

      for (const t of listed) {
        const link = linkOf(t);
        const task = link && tasks.get(link.taskId);
        if (!link || !task) continue;
        const p = projects.get(t.projectId ?? "") ?? null;
        if (!mine(t, p)) continue;
        const c = compareFields(link.synced, atlasValues(t, p), valuesOf(task));
        const patch = Object.fromEntries(SYNC_FIELDS.filter((f) => c.task[f] !== task[f]).map((f) => [f, c.task[f]])) as Partial<TaskInput>;
        if (Object.keys(patch).length) {
          tasks.update(task.id, patch);
          updated++;
        }
        const replaced = { ...link.replaced, ...c.replaced };
        for (const f of SYNC_FIELDS) if (c.outcomes[f] === "keep_mine") delete replaced[f];
        const state: LinkState = Object.keys(c.send).length ? "not_synced" : link.state === "gone" || link.state === "not_synced" ? "synced" : link.state;
        const next: AtlasLink = { ...link, atlasTaskId: t.id, synced: c.synced, state, error: state === "synced" ? null : link.error, replaced };
        if (JSON.stringify(next) !== JSON.stringify(link)) saveLink(next);
      }

      for (const { link, found } of left) {
        const p = projects.get(link.atlasProjectId ?? "") ?? null;
        const doneInAtlas = found && statusCategory(found.status, p?.columns ?? []) === "done";
        if (doneInAtlas) {
          tasks.update(link.taskId, { status: "done" });
          saveLink({ ...link, synced: { ...link.synced, status: "done" } });
          updated++;
        } else if (!found || !mine(found, p)) {
          // Not deleted: it stays findable, and loses its future calendar time.
          tasks.update(link.taskId, { blockTime: false });
          saveLink({ ...link, state: "gone" });
          gone++;
        }
      }
      return { ok: true, imported, updated, gone };
    })();
  }

  return {
    /** Reads Atlas and brings its changes in. One sync runs at a time; a call during one joins it. */
    async sync(): Promise<AtlasSyncOutcome> {
      running ??= run()
        .catch((e: unknown): AtlasSyncOutcome => {
          if (e instanceof ReadFailed) return { ok: false, error: e.code };
          throw e;
        })
        .finally(() => {
          running = null;
        });
      return running;
    },
    link: getLink,
    links,
    /** When the last sync that read Atlas finished, from the job log; null before the first. */
    lastSuccessAt(): number | null {
      const r = db.prepare("SELECT max(ended_at) AS at FROM job_runs WHERE job = 'atlas_sync' AND outcome = 'ok'").get() as { at: string | null };
      return r.at ? Date.parse(r.at) : null;
    },
    /** Links a steward project to an Atlas project. Its tasks stay unshared; new imports from that project land in it. */
    linkProject(projectId: number, atlasProjectId: string): void {
      db.transaction(() => {
        const row = db.prepare("SELECT atlas_project_id FROM projects WHERE id = ?").get(projectId) as { atlas_project_id: string | null } | undefined;
        if (!row) throw new LinkError("not_found");
        if (row.atlas_project_id === atlasProjectId) return;
        if (row.atlas_project_id || db.prepare("SELECT 1 FROM projects WHERE atlas_project_id = ?").get(atlasProjectId)) throw new LinkError("already_linked");
        db.prepare("UPDATE projects SET atlas_project_id = ? WHERE id = ?").run(atlasProjectId, projectId);
      })();
    },
  };
}

export type AtlasSync = ReturnType<typeof createAtlasSync>;

/** One sync recorded as an `atlas_sync` job; a failed read is an error with its category as detail. */
export const atlasSyncJob = (audit: AuditLog, atlas: AtlasSync, log?: (m: string) => void) => () =>
  recordJob(audit, "atlas_sync", ATLAS_SESSION, atlas.sync, (r) => ({ outcome: r.ok ? "ok" : "error", detail: r.ok ? null : r.error }), log);
