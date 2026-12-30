// The five Atlas tools of design D2. All are app-only: the agent never sees them. Results keep only
// the fields sync uses, parsed strictly; anything else Atlas returns (activity, meetings, emails of
// people other than the team) is dropped here.
import { z } from "zod";
import type { AtlasClient } from "../atlas/client.js";
import { atlasError, classifyAtlasError } from "../atlas/client.js";
import { type ToolDef, defineTool } from "../registry.js";

const nullableString = z.string().nullable();
const day = z.iso.date();

/** Label names. Task lists give names only; a label object is reduced to its name. */
const labelNames = z.array(z.union([z.string(), z.object({ name: z.string() }).transform((l) => l.name)]));

const rawTask = z.object({
  id: z.string().min(1),
  projectId: nullableString,
  projectName: nullableString.optional(),
  externalId: nullableString,
  title: z.string(),
  status: z.string().min(1),
  statusName: z.string(),
  priority: nullableString,
  dueDate: day.nullable(),
  labels: labelNames,
  assignees: z.array(z.string()),
});

const toTask = (t: z.output<typeof rawTask>) => ({
  id: t.id,
  projectId: t.projectId,
  projectName: t.projectName ?? null,
  externalId: t.externalId,
  title: t.title,
  status: t.status,
  statusName: t.statusName,
  priority: t.priority,
  dueDate: t.dueDate,
  labels: t.labels,
  assignees: t.assignees,
});

export type AtlasTask = ReturnType<typeof toTask>;

const myTasksResult = z.object({ tasks: z.array(rawTask) });
const taskResult = z.object({ task: rawTask.extend({ description: nullableString }) });
const projectsResult = z.object({ projects: z.array(z.object({ id: z.string().min(1), name: z.string(), accountName: nullableString.optional() })) });
const projectResult = z.object({
  project: z.object({
    id: z.string().min(1),
    name: z.string(),
    team: z.array(z.object({ peopleId: z.string().min(1), name: nullableString.optional(), email: nullableString.optional() })),
    columns: z.array(z.object({ key: z.string().min(1), name: z.string(), category: z.enum(["todo", "in_progress", "done"]) })),
    priorities: z.array(z.string()),
    labels: labelNames,
  }),
});

/** The reason Atlas gives for refusing one task of a write: a sentence, or an object carrying one. */
const writeRefusal = z.union([z.string(), z.object({ message: z.string().optional(), code: z.string().optional() }).transform((e) => e.message ?? e.code ?? "")]);

/** Each task in a write answers on its own, in order, with the task as written; steward writes one at a time. */
const writeResult = z.object({
  results: z
    .array(
      z.union([
        z.object({ ok: z.literal(true), task: z.object({ id: z.string().min(1) }), created: z.boolean().optional() }),
        z.object({ ok: z.literal(false), error: writeRefusal }),
      ]),
    )
    .length(1),
});

const LABEL_COLORS = ["gray", "blue", "purple", "green", "red", "orange", "yellow", "teal", "indigo", "pink", "navy", "magenta"] as const;
const atlasId = z.uuid();
const editable = {
  title: z.string().min(1).max(200).optional(),
  notes: z.string().max(100_000).nullable().optional(),
  dueDate: day.nullable().optional(),
  /** A column key or name of the task's board. */
  status: z.string().min(1).max(50).optional(),
  /** true closes the task into Done, false reopens it. */
  done: z.boolean().optional(),
  /** A priority level's name; Personal Tasks share the default levels. null clears it. */
  priority: z.string().min(1).max(30).nullable().optional(),
};

/** Maps steward's field names to Atlas's, leaving out fields that weren't given. */
function atlasFields(a: {
  title?: string | undefined;
  notes?: string | null | undefined;
  dueDate?: string | null | undefined;
  status?: string | undefined;
  done?: boolean | undefined;
  priority?: string | null | undefined;
  labels?: { name: string; color: string }[] | undefined;
  assigneePeopleIds?: string[] | undefined;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (a.title !== undefined) out.title = a.title;
  if (a.notes !== undefined) out.description = a.notes;
  if (a.dueDate !== undefined) out.due_date = a.dueDate;
  if (a.status !== undefined) out.status = a.status;
  if (a.done !== undefined) out.done = a.done;
  if (a.priority !== undefined) out.priority = a.priority;
  if (a.labels !== undefined) out.labels = a.labels;
  if (a.assigneePeopleIds !== undefined) out.assignee_people_ids = a.assigneePeopleIds;
  return out;
}

/**
 * The single result of a one-task write, or the safe error category Atlas's refusal maps to.
 * `created` defaults to whether the write was a create, for answers that don't say.
 */
function written(r: z.output<typeof writeResult>, create: boolean): { id: string; created: boolean } {
  const only = r.results[0]!;
  if (!only.ok) throw atlasError(classifyAtlasError(only.error));
  return { id: only.task.id, created: only.created ?? create };
}

export function atlasTools(atlas: AtlasClient): ToolDef[] {
  const myTasks = defineTool({
    name: "atlas_my_tasks",
    description: "My Atlas Personal Tasks and the project tasks assigned to me, open and recently done.",
    actionClass: "read",
    untrusted: true,
    audience: "app",
    input: z.strictObject({}),
    handler: async (_args, ctx) => {
      const r = await atlas.call("list_my_tasks", {}, myTasksResult, ctx.signal);
      return { tasks: r.tasks.map(toTask) };
    },
  });

  const task = defineTool({
    name: "atlas_task",
    description: "One Atlas task with its notes. projectId for a project task; omit it for a Personal Task.",
    actionClass: "read",
    untrusted: true,
    audience: "app",
    input: z.strictObject({ id: atlasId, projectId: z.string().min(1).max(100).optional() }),
    handler: async ({ id, projectId }, ctx) => {
      const r = await atlas.call("get_task", { id, ...(projectId ? { project_id: projectId } : {}) }, taskResult, ctx.signal);
      return { task: { ...toTask(r.task), notes: r.task.description } };
    },
  });

  const projects = defineTool({
    name: "atlas_projects",
    description: "My Atlas projects; with projectId, that project's columns, priorities, labels and team.",
    actionClass: "read",
    untrusted: true,
    audience: "app",
    input: z.strictObject({ projectId: z.string().min(1).max(100).optional() }),
    handler: async ({ projectId }, ctx) => {
      if (!projectId) {
        const r = await atlas.call("list_projects", {}, projectsResult, ctx.signal);
        return { projects: r.projects.map((p) => ({ id: p.id, name: p.name, accountName: p.accountName ?? null })) };
      }
      const { project: p } = await atlas.call("get_project", { project_id: projectId }, projectResult, ctx.signal);
      return {
        project: {
          id: p.id,
          name: p.name,
          columns: p.columns,
          priorities: p.priorities,
          labels: p.labels,
          // A task names its assignees by name, so the name is what finds mine.
          team: p.team.map((m) => ({ peopleId: m.peopleId, name: m.name ?? null, email: m.email ?? null })),
        },
      };
    },
  });

  const personalUpdate = defineTool({
    name: "atlas_personal_task_update",
    description: "Change fields of one of my Atlas Personal Tasks. It can't reach a project board: no project is ever sent.",
    actionClass: "write_internal",
    untrusted: false,
    audience: "app",
    input: z
      .strictObject({ id: atlasId, ...editable })
      .refine((a) => Object.keys(a).length > 1, { message: "give at least one field to change" }),
    handler: async ({ id, ...fields }, ctx) => {
      const r = await atlas.call("update_tasks", { tasks: [{ id, ...atlasFields(fields) }] }, writeResult, ctx.signal);
      return written(r, false);
    },
  });

  const boardWrite = defineTool({
    name: "atlas_board_task_write",
    description:
      "Create or change one task on an Atlas project board, which the project team sees. Without id it creates the task; externalId (steward's task id) makes a repeated create an update.",
    actionClass: "send",
    untrusted: false,
    audience: "app",
    input: z
      .strictObject({
        projectId: z.string().min(1).max(100),
        externalId: z.string().min(1).max(200),
        id: atlasId.optional(),
        ...editable,
        labels: z.array(z.strictObject({ name: z.string().min(1).max(40), color: z.enum(LABEL_COLORS) })).max(10).optional(),
        assigneePeopleIds: z.array(z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)).max(20).optional(),
      })
      .refine((a) => a.id !== undefined || a.title !== undefined, { message: "a new task needs a title" }),
    handler: async ({ projectId, externalId, id, ...fields }, ctx) => {
      const r = id
        ? await atlas.call("update_tasks", { tasks: [{ id, project_id: projectId, ...atlasFields(fields) }] }, writeResult, ctx.signal)
        : await atlas.call("create_tasks", { tasks: [{ project_id: projectId, external_id: externalId, ...atlasFields(fields) }] }, writeResult, ctx.signal);
      return written(r, !id);
    },
  });

  return [myTasks, task, projects, personalUpdate, boardWrite];
}
