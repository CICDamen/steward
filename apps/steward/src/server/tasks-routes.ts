import type { StewardConfig } from "@steward/config";
import { type CalendarEvent, addDays, formatInZone, freeSlots, localDate } from "@steward/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { briefTasks } from "./brief-tasks.js";
import { CAPTURE_LIMITS, type CaptureInput, type CaptureResult, isRealDate, sniffImage } from "./capture.js";
import type { GatewayClient } from "./gateway.js";
import { turnErrorText } from "./chat.js";
import type { TimeBlocks } from "./time-blocks.js";
import { type AtlasSync, type AtlasSyncOutcome, LinkError } from "./atlas-sync.js";
import { userAction } from "./user-action.js";
import { ESTIMATE_MAX, LABEL_COLORS, NAME_MAX, NOTES_MAX, PRIORITIES, STATUSES, TITLE_MAX, TaskError, type TaskInput, type TaskStore } from "./tasks.js";

export interface TaskRouteDeps {
  config: StewardConfig;
  tasks: TaskStore;
  gateway: GatewayClient;
  capture: (input: CaptureInput, abort: AbortController) => Promise<CaptureResult>;
  /** Absent while time blocking is off. */
  timeBlocks?: { blocks: TimeBlocks; /** Runs a check now. */ sync: () => Promise<unknown>; /** Runs one shortly after the last change. */ changed: () => void } | undefined;
  /** Absent while Atlas sync is off. */
  atlas?: AtlasSync | undefined;
  /** Runs a sync as a recorded job; defaults to an unrecorded `atlas.sync`. */
  atlasJob?: (() => Promise<AtlasSyncOutcome>) | undefined;
  now?: () => number;
}

const fields = {
  notes: z.string().max(NOTES_MAX).optional(),
  status: z.enum(STATUSES).optional(),
  projectId: z.number().int().positive().nullable().optional(),
  labelIds: z.array(z.number().int().positive()).max(20).optional(),
  dueDate: z.string().refine(isRealDate).nullable().optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  estimateMinutes: z.number().int().min(1).max(ESTIMATE_MAX).nullable().optional(),
  blockTime: z.boolean().optional(),
};
const NewTask = z.strictObject({ title: z.string().max(TITLE_MAX), ...fields });
/** "Share to Atlas board": only for a task in a linked project, and a shared task stays shared. */
const share = z.boolean().optional();
const SavedTask = NewTask.extend({ share });
const TaskPatch = z.strictObject({ title: z.string().max(TITLE_MAX).optional(), ...fields, share });
const Batch = z.strictObject({ tasks: z.array(NewTask).min(1).max(CAPTURE_LIMITS.drafts) });
const Name = z.string().max(NAME_MAX);
const NewProject = z.strictObject({ name: Name });
const ProjectPatch = z.strictObject({ name: Name.optional(), archived: z.boolean().optional() });
const NewLabel = z.strictObject({ name: Name, color: z.enum(LABEL_COLORS).default("gray") });
const LabelPatch = z.strictObject({ name: Name.optional(), color: z.enum(LABEL_COLORS).optional() });
const rowId = z.coerce.number().int().positive();
const Filter = z.object({
  project: z.union([z.literal("none"), rowId]).optional(),
  label: rowId.optional(),
  status: z.enum(["open", "gone", ...STATUSES]).optional(),
});
const SlotQuery = z.object({ minutes: z.coerce.number().int().min(5).max(480) });
const AtlasSyncBody = z.strictObject({ ifOlderThanMinutes: z.number().int().min(1).max(60).optional() });
const AtlasProjectLink = z.strictObject({ atlasProjectId: z.string().min(1).max(100) });
const SLOTS_OFFERED = 4;

const CaptureBody = z.strictObject({ text: z.string().default(""), images: z.array(z.string()).default([]) });

/** Base64 images plus JSON around them. */
const MAX_BODY = Math.ceil((CAPTURE_LIMITS.images * CAPTURE_LIMITS.imageBytes * 4) / 3) + 256 * 1024;

const STATUS: Record<TaskError["code"], 400 | 404 | 409> = {
  empty_title: 400,
  empty_name: 400,
  name_taken: 409,
  not_found: 404,
  unknown_project: 400,
  unknown_label: 400,
};

/** Checks a capture against the limits; an error names the limit that was hit. */
export function captureInput(body: z.output<typeof CaptureBody>): CaptureInput | { error: string } {
  const text = body.text.trim();
  if (text.length > CAPTURE_LIMITS.textChars) return { error: "text_too_long" };
  if (body.images.length > CAPTURE_LIMITS.images) return { error: "too_many_images" };
  if (!text && body.images.length === 0) return { error: "empty" };
  const images: CaptureInput["images"] = [];
  for (const base64 of body.images) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { error: "unsupported_image" };
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > CAPTURE_LIMITS.imageBytes) return { error: "image_too_large" };
    const type = sniffImage(bytes);
    if (!type) return { error: "unsupported_image" };
    images.push({ type, base64 });
  }
  return { text, images };
}

/** Tasks, projects, labels and capture (mounted under /api). */
export function taskRoutes(deps: TaskRouteDeps): Hono {
  const { tasks } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof TaskError) return c.json({ error: e.code }, STATUS[e.code]);
    if (e instanceof LinkError) return c.json({ error: e.code }, e.code === "not_found" ? 404 : 409);
    throw e;
  });

  app.use("*", async (c, next) => {
    await next();
    // Tasks and projects decide what gets calendar time.
    if (c.req.method !== "GET" && c.res.ok && /\/(tasks|projects)(\/|$)/.test(c.req.path) && !c.req.path.endsWith("/capture")) deps.timeBlocks?.changed();
  });

  /** Parses the body, runs `fn` on it and answers with its result; 400 when the body doesn't fit the schema. */
  const withBody = async <S extends z.ZodType>(c: Context, schema: S, status: 200 | 201, fn: (b: z.output<S>) => unknown) => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? c.json(fn(parsed.data) as object, status) : c.json({ error: "invalid" }, 400);
  };
  /** Only a task in a project linked to Atlas has a board to be shared to. */
  const shareable = (projectId: number | null) => projectId !== null && !!deps.atlas?.atlasProjectOf(projectId);
  const id = (c: Context) => {
    const parsed = rowId.safeParse(c.req.param("id"));
    if (!parsed.success) throw new TaskError("not_found");
    return parsed.data;
  };

  /** Today's brief shows my tasks as they are now; the same choice as the brief stored at 07:00. Read-only. */
  app.get("/briefs/today/tasks", (c) => {
    const date = localDate(now(), deps.config.timezone);
    return c.json({ date, ...briefTasks(tasks, date, deps.config.timezone) });
  });

  app.get("/tasks", (c) => {
    const f = Filter.safeParse(c.req.query());
    if (!f.success) return c.json({ error: "invalid" }, 400);
    const { atlas } = deps;
    return c.json({
      today: localDate(now(), deps.config.timezone),
      tasks: atlas ? tasks.list(f.data).map((t) => ({ ...t, atlas: atlas.view(t.id) })) : tasks.list(f.data),
      timeBlocks: deps.timeBlocks?.blocks.status() ?? null,
      atlas: atlas?.status() ?? null,
    });
  });
  /** The task with its Atlas link, as the page shows it. */
  const view = (id: string) => {
    const task = tasks.get(id)!;
    return deps.atlas ? { ...task, atlas: deps.atlas.view(id) } : task;
  };

  app.post("/tasks", async (c) => {
    const parsed = SavedTask.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const { share: wantShare, ...input } = parsed.data;
    if (wantShare && !shareable(input.projectId ?? null)) return c.json({ error: "not_shareable" }, 400);
    const task = tasks.add(input as TaskInput);
    if (wantShare) await deps.atlas!.share(task.id, userAction(c));
    return c.json(view(task.id), 201);
  });
  app.post("/tasks/batch", (c) => withBody(c, Batch, 201, (b) => ({ tasks: tasks.addAll(b.tasks as TaskInput[]) })));
  app.post("/tasks/capture", bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.json({ error: "image_too_large" }, 413) }), async (c) => {
    const parsed = CaptureBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const input = captureInput(parsed.data);
    if ("error" in input) return c.json(input, 400);
    const abort = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => abort.abort(), { once: true });
    const r = await deps.capture(input, abort);
    if (r.ok) return c.json({ drafts: r.drafts });
    const message = r.kind === "failed" ? "Steward could not turn this into tasks." : turnErrorText(r.kind, deps.config.model.auth);
    return c.json({ error: r.kind, message }, 502);
  });
  /** Free times in my working hours, for booking a task. Computed here; the model is never involved. */
  app.get("/tasks/slots", async (c) => {
    const q = SlotQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid" }, 400);
    const { timezone, brief, google } = deps.config;
    // One day inside the gateway's window limit, which counts hours and so notices a clock change.
    const days = Math.max(1, Math.min(14, google.calendarMaxWindowDays - 1));
    const start = localDate(now(), timezone);
    const r = await deps.gateway.callTool("ui:tasks", "calendar_events", { start, end: addDays(start, days) });
    const events = r.ok ? (r.data as { events?: CalendarEvent[] } | null)?.events : undefined;
    if (!Array.isArray(events)) return c.json({ error: "calendar_unavailable" }, 502);
    const slots = freeSlots(events, {
      now: now(),
      timezone,
      workdayStart: brief.workdayStart,
      workdayEnd: brief.workdayEnd,
      days,
      minutes: q.data.minutes,
      max: SLOTS_OFFERED,
    });
    return c.json({ slots: slots.map((s) => ({ start: formatInZone(s.start, timezone), end: formatInZone(s.end, timezone) })) });
  });
  app.get("/tasks/:id", (c) => (tasks.get(c.req.param("id")) ? c.json(view(c.req.param("id"))) : c.json({ error: "not_found" }, 404)));
  app.patch("/tasks/:id", async (c) => {
    const parsed = TaskPatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const { share: wantShare, ...patch } = parsed.data;
    const taskId = c.req.param("id");
    const old = tasks.get(taskId);
    if (!old) return c.json({ error: "not_found" }, 404);
    const link = deps.atlas?.link(taskId) ?? null;
    const onBoard = !!link?.atlasProjectId;
    // Atlas can't move a task between projects or delete it, so a board task stays where it is.
    if (onBoard && (wantShare === false || (patch.projectId !== undefined && patch.projectId !== old.projectId))) return c.json({ error: "shared" }, 409);
    if (wantShare && !link && !shareable(patch.projectId === undefined ? old.projectId : patch.projectId)) return c.json({ error: "not_shareable" }, 400);
    tasks.update(taskId, patch as Partial<TaskInput>);
    if (deps.atlas) {
      if (wantShare && !link) await deps.atlas.share(taskId, userAction(c));
      else if (link) await deps.atlas.push(taskId, userAction(c));
    }
    return c.json(view(taskId));
  });
  /** Sends a linked task's unsynced changes again. A board change is only ever repeated from here. */
  app.post("/tasks/:id/atlas/retry", async (c) => {
    if (!deps.atlas?.link(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    const r = await deps.atlas.push(c.req.param("id"), userAction(c));
    return c.json(view(c.req.param("id")), r.ok ? 200 : 502);
  });
  app.delete("/tasks/:id", (c) => {
    // Atlas doesn't let tools delete tasks, and the task would come back at the next sync.
    if (deps.atlas?.link(c.req.param("id"))) return c.json({ error: "linked" }, 409);
    return tasks.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  app.get("/time-blocks", (c) => c.json({ enabled: !!deps.timeBlocks, upcoming: deps.timeBlocks?.blocks.upcoming() ?? 0 }));
  /** Takes every future block out of my calendar and switches "Block time" off for their tasks. */
  app.delete("/time-blocks", async (c) => {
    if (!deps.timeBlocks) return c.json({ error: "not_found" }, 404);
    deps.timeBlocks.blocks.switchAllOff();
    await deps.timeBlocks.sync();
    const upcoming = deps.timeBlocks.blocks.upcoming();
    return upcoming === 0 ? c.body(null, 204) : c.json({ error: "calendar_unavailable" }, 502);
  });

  /** Syncs with Atlas now; with ifOlderThanMinutes only when the last good sync is older, as when I open the page. */
  app.post("/atlas/sync", async (c) => {
    if (!deps.atlas) return c.json({ error: "not_found" }, 404);
    const body = AtlasSyncBody.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: "invalid" }, 400);
    const last = deps.atlas.lastSuccessAt();
    const minutes = body.data.ifOlderThanMinutes;
    const fresh = minutes !== undefined && last !== null && now() - last < minutes * 60_000;
    if (!fresh) await (deps.atlasJob ?? deps.atlas.sync)();
    return c.json(deps.atlas.status());
  });
  app.get("/atlas/projects", async (c) => {
    if (!deps.atlas) return c.json({ error: "not_found" }, 404);
    const r = await deps.atlas.atlasProjects();
    return r.ok ? c.json({ projects: r.projects }) : c.json({ error: r.error }, 502);
  });
  app.put("/projects/:id/atlas", (c) => {
    if (!deps.atlas) return c.json({ error: "not_found" }, 404);
    return withBody(c, AtlasProjectLink, 200, (b) => (deps.atlas!.linkProject(id(c), b.atlasProjectId), deps.atlas!.status()));
  });

  app.get("/projects", (c) => c.json({ projects: tasks.projects() }));
  app.post("/projects", (c) => withBody(c, NewProject, 201, (b) => tasks.addProject(b.name)));
  app.patch("/projects/:id", (c) => withBody(c, ProjectPatch, 200, (b) => tasks.updateProject(id(c), b)));

  app.get("/labels", (c) => c.json({ labels: tasks.labels() }));
  app.post("/labels", (c) => withBody(c, NewLabel, 201, (b) => tasks.addLabel(b.name, b.color)));
  app.patch("/labels/:id", (c) => withBody(c, LabelPatch, 200, (b) => tasks.updateLabel(id(c), b)));
  app.delete("/labels/:id", (c) => (tasks.removeLabel(id(c)) ? c.body(null, 204) : c.json({ error: "not_found" }, 404)));

  return app;
}
