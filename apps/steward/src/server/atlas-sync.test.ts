import { beforeEach, describe, expect, it } from "vitest";
import { createAuditLog } from "./audit/log.js";
import { atlasErrorCode, atlasSyncJob, createAtlasSync } from "./atlas-sync.js";
import { type DB, openDb } from "./db.js";
import type { GatewayClient, ToolResult } from "./gateway.js";
import { type TaskStore, createTaskStore } from "./tasks.js";

const ME = "p-me";
const BOARD = "proj-1";

interface FakeTask {
  id: string;
  projectId: string | null;
  projectName: string | null;
  externalId: string | null;
  title: string;
  status: string;
  priority: string | null;
  dueDate: string | null;
  labels: string[];
  assignees: string[];
  notes: string | null;
}

const personal = (id: string, over: Partial<FakeTask> = {}): FakeTask => ({
  id,
  projectId: null,
  projectName: null,
  externalId: null,
  title: `Personal ${id}`,
  status: "todo",
  priority: null,
  dueDate: null,
  labels: [],
  assignees: [],
  notes: null,
  ...over,
});
const boardTask = (id: string, over: Partial<FakeTask> = {}): FakeTask => ({
  ...personal(id),
  projectId: BOARD,
  projectName: "Acme rollout",
  title: `Board ${id}`,
  status: "backlog",
  priority: "Medium",
  assignees: [ME],
  ...over,
});

/** A gateway that answers the three Atlas read tools from `atlas`, and records every call. */
function fakeGateway() {
  const atlas = {
    tasks: [] as FakeTask[],
    /** Tasks that left my list but still exist, by ID. */
    elsewhere: new Map<string, FakeTask>(),
    fail: {} as Record<string, string>,
    calls: [] as { name: string; args: Record<string, unknown> }[],
  };
  const project = {
    id: BOARD,
    name: "Acme rollout",
    columns: [
      { key: "backlog", name: "Backlog", category: "todo" },
      { key: "doing", name: "Doing", category: "in_progress" },
      { key: "c-review", name: "Client review", category: "in_progress" },
      { key: "done", name: "Done", category: "done" },
    ],
    priorities: ["Low", "Medium", "High"],
    labels: ["client"],
    team: [
      { peopleId: ME, email: "me@example.com" },
      { peopleId: "p-sam", email: "sam@example.com" },
    ],
  };
  const answer = (name: string, args: Record<string, unknown>): ToolResult => {
    if (atlas.fail[name]) return { ok: false, message: atlas.fail[name] };
    const strip = ({ notes: _, ...t }: FakeTask) => t;
    if (name === "atlas_my_tasks") return { ok: true, data: { tasks: atlas.tasks.map(strip) } };
    if (name === "atlas_projects") return args.projectId === BOARD ? { ok: true, data: { project } } : { ok: false, message: "not_found: no" };
    if (name === "atlas_task") {
      const t = atlas.tasks.find((x) => x.id === args.id) ?? atlas.elsewhere.get(args.id as string);
      return t ? { ok: true, data: { task: t } } : { ok: false, message: "not_found: Atlas has no such task or project, or I can't see it." };
    }
    return { ok: false, message: `unexpected tool ${name}` };
  };
  const gateway: GatewayClient = {
    callTool: () => Promise.reject(new Error("agent endpoint not used")),
    callAppTool: async (_s, name, args) => {
      atlas.calls.push({ name, args });
      return answer(name, args);
    },
    approve: () => Promise.reject(new Error("sync never approves")),
    pushRequest: () => Promise.reject(new Error("unused")),
    sendPush: async () => false,
    audit: () => Promise.reject(new Error("unused")),
  };
  return { atlas, gateway };
}

let db: DB;
let tasks: TaskStore;
let fake: ReturnType<typeof fakeGateway>;
let sync: ReturnType<typeof createAtlasSync>;
let clock: number;

beforeEach(() => {
  db = openDb(":memory:");
  clock = Date.parse("2027-01-04T09:00:00Z");
  tasks = createTaskStore(db, () => clock);
  fake = fakeGateway();
  sync = createAtlasSync({ db, tasks, gateway: fake.gateway, ownerEmails: ["Me@Example.com"] });
});

const snapshot = () => ({
  tasks: db.prepare("SELECT * FROM tasks ORDER BY id").all(),
  links: db.prepare("SELECT * FROM atlas_links ORDER BY task_id").all(),
  projects: db.prepare("SELECT * FROM projects ORDER BY id").all(),
  labels: db.prepare("SELECT * FROM labels ORDER BY id").all(),
});
const byTitle = (title: string) => tasks.list({ status: "open" }).concat(tasks.list({ status: "done" }), tasks.list({ status: "gone" })).find((t) => t.title === title)!;

describe("first sync", () => {
  it("imports my open Personal Tasks and assigned project tasks, not the done ones", async () => {
    fake.atlas.tasks = [
      personal("a1", { notes: "Bring the slides", dueDate: "2027-01-08", priority: "High", labels: ["admin"] }),
      personal("a2"),
      boardTask("b1", { labels: ["client"] }),
      ...Array.from({ length: 30 }, (_, i) => personal(`d${i}`, { status: "done" })),
    ];
    expect(await sync.sync()).toEqual({ ok: true, imported: 3, updated: 0, gone: 0 });
    const open = tasks.list();
    expect(open.map((t) => t.title).sort()).toEqual(["Board b1", "Personal a1", "Personal a2"]);
    expect(tasks.list({ status: "done" })).toEqual([]);
    const a1 = byTitle("Personal a1");
    expect(a1).toMatchObject({ notes: "Bring the slides", dueDate: "2027-01-08", priority: "high", status: "todo", projectId: null });
    expect(tasks.labels().map((l) => l.name).sort()).toEqual(["admin", "client"]);
    expect(db.prepare("SELECT origin FROM tasks WHERE id = ?").get(a1.id)).toEqual({ origin: "atlas" });
    expect(sync.link(a1.id)).toMatchObject({ atlasTaskId: "a1", atlasProjectId: null, state: "synced" });
  });

  it("leaves out a colleague's task on a board", async () => {
    fake.atlas.tasks = [boardTask("b1"), boardTask("b2", { assignees: ["p-sam"], title: "Sam's task" })];
    await sync.sync();
    expect(tasks.list().map((t) => t.title)).toEqual(["Board b1"]);
  });

  it("reads a custom column by its category", async () => {
    fake.atlas.tasks = [boardTask("b1", { status: "c-review" })];
    await sync.sync();
    expect(byTitle("Board b1").status).toBe("in_progress");
  });
});

describe("linked projects", () => {
  it("creates a linked project for an Atlas project steward doesn't know", async () => {
    fake.atlas.tasks = [boardTask("b1")];
    await sync.sync();
    const [p] = tasks.projects();
    expect(p!.name).toBe("Acme rollout");
    expect(db.prepare("SELECT atlas_project_id FROM projects WHERE id = ?").get(p!.id)).toEqual({ atlas_project_id: BOARD });
    expect(byTitle("Board b1").projectId).toBe(p!.id);
  });

  it("gives the new project another name when mine already uses it", async () => {
    tasks.addProject("Acme rollout");
    fake.atlas.tasks = [boardTask("b1")];
    await sync.sync();
    expect(tasks.projects().map((p) => p.name)).toEqual(["Acme rollout", "Acme rollout (Atlas)"]);
  });

  it("puts tasks of a linked Atlas project under my project, and doesn't share what was already there", async () => {
    const acme = tasks.addProject("Acme");
    const mineAlready = tasks.add({ title: "My own Acme note", projectId: acme.id });
    sync.linkProject(acme.id, BOARD);
    fake.atlas.tasks = [boardTask("b1")];
    await sync.sync();
    expect(byTitle("Board b1").projectId).toBe(acme.id);
    expect(tasks.projects()).toHaveLength(1);
    expect(sync.link(mineAlready.id)).toBeNull();
    expect(db.prepare("SELECT share FROM tasks WHERE id = ?").get(mineAlready.id)).toEqual({ share: 0 });
  });

  it("links a project to at most one Atlas project and the other way round", () => {
    const a = tasks.addProject("A");
    const b = tasks.addProject("B");
    sync.linkProject(a.id, BOARD);
    sync.linkProject(a.id, BOARD);
    expect(() => sync.linkProject(b.id, BOARD)).toThrow("already_linked");
    expect(() => sync.linkProject(a.id, "proj-2")).toThrow("already_linked");
    expect(() => sync.linkProject(999, "proj-3")).toThrow("not_found");
  });

  it("keeps my project choice for a Personal Task", async () => {
    fake.atlas.tasks = [personal("a1")];
    await sync.sync();
    const home = tasks.addProject("Home");
    tasks.update(byTitle("Personal a1").id, { projectId: home.id });
    fake.atlas.tasks[0]!.title = "Personal a1 renamed";
    await sync.sync();
    expect(byTitle("Personal a1 renamed").projectId).toBe(home.id);
  });
});

describe("running again", () => {
  it("changes nothing when nothing changed, and imports each task once", async () => {
    fake.atlas.tasks = [personal("a1", { labels: ["admin"] }), boardTask("b1", { labels: ["client"] })];
    await sync.sync();
    const before = snapshot();
    clock += 60_000;
    expect(await sync.sync()).toEqual({ ok: true, imported: 0, updated: 0, gone: 0 });
    expect(snapshot()).toEqual(before);
  });

  it("only reads: it never calls a write tool", async () => {
    fake.atlas.tasks = [personal("a1"), boardTask("b1")];
    await sync.sync();
    tasks.update(byTitle("Board b1").id, { title: "My new title" });
    fake.atlas.tasks = [personal("a1")];
    await sync.sync();
    const used = new Set(fake.atlas.calls.map((c) => c.name));
    expect([...used].sort()).toEqual(["atlas_my_tasks", "atlas_projects", "atlas_task"]);
    expect(used.has("atlas_board_task_write")).toBe(false);
  });

  it("joins a sync that is already running", async () => {
    fake.atlas.tasks = [personal("a1")];
    const [one, two] = await Promise.all([sync.sync(), sync.sync()]);
    expect(one).toBe(two);
    expect(fake.atlas.calls.filter((c) => c.name === "atlas_my_tasks")).toHaveLength(1);
  });
});

describe("Atlas changes come in", () => {
  beforeEach(async () => {
    fake.atlas.tasks = [boardTask("b1", { dueDate: "2027-01-08" })];
    await sync.sync();
  });

  it("takes a due date a colleague moved", async () => {
    fake.atlas.tasks[0]!.dueDate = "2027-01-15";
    expect(await sync.sync()).toMatchObject({ updated: 1 });
    expect(byTitle("Board b1").dueDate).toBe("2027-01-15");
  });

  it("takes the colleague's title over my unsynced one and keeps mine as replaced", async () => {
    const id = byTitle("Board b1").id;
    tasks.update(id, { title: "My title" });
    fake.atlas.tasks[0]!.title = "Colleague's title";
    await sync.sync();
    expect(tasks.get(id)!.title).toBe("Colleague's title");
    expect(sync.link(id)).toMatchObject({ state: "synced", replaced: { title: "My title" } });
  });

  it("keeps my unsynced change and marks it Not synced", async () => {
    const id = byTitle("Board b1").id;
    tasks.update(id, { priority: "high" });
    await sync.sync();
    expect(tasks.get(id)!.priority).toBe("high");
    expect(sync.link(id)).toMatchObject({ state: "not_synced", synced: { priority: "medium" } });
  });

  it("marks a linked task done when it is done in Atlas", async () => {
    fake.atlas.tasks[0]!.status = "done";
    await sync.sync();
    expect(byTitle("Board b1").status).toBe("done");
  });
});

describe("tasks that leave my list", () => {
  beforeEach(async () => {
    fake.atlas.tasks = [boardTask("b1"), personal("a1")];
    await sync.sync();
  });

  it("marks a task done that was finished in Atlas", async () => {
    fake.atlas.elsewhere.set("b1", { ...fake.atlas.tasks[0]!, status: "done" });
    fake.atlas.tasks = [personal("a1")];
    expect(await sync.sync()).toMatchObject({ updated: 1, gone: 0 });
    expect(byTitle("Board b1").status).toBe("done");
  });

  it("moves a reassigned task out of my open list, keeps it findable and drops its calendar time", async () => {
    const id = byTitle("Board b1").id;
    tasks.update(id, { blockTime: true });
    fake.atlas.elsewhere.set("b1", { ...fake.atlas.tasks[0]!, assignees: ["p-sam"] });
    fake.atlas.tasks = [personal("a1")];
    expect(await sync.sync()).toMatchObject({ gone: 1 });
    expect(tasks.list().map((t) => t.id)).not.toContain(id);
    expect(tasks.list({ status: "gone" }).map((t) => t.id)).toEqual([id]);
    expect(tasks.get(id)).toMatchObject({ blockTime: false, status: "todo" });
    expect(sync.link(id)!.state).toBe("gone");
  });

  it("treats a task Atlas can't find as no longer mine, without deleting it", async () => {
    fake.atlas.tasks = [boardTask("b1")];
    await sync.sync();
    const id = byTitle("Personal a1").id;
    expect(tasks.get(id)).not.toBeNull();
    expect(sync.link(id)!.state).toBe("gone");
    // Looked up once; a later sync leaves it alone.
    const lookups = () => fake.atlas.calls.filter((c) => c.name === "atlas_task" && c.args.id === "a1").length;
    const before = lookups();
    await sync.sync();
    expect(lookups()).toBe(before);
  });

  it("brings a task back when it is mine again", async () => {
    const id = byTitle("Board b1").id;
    fake.atlas.tasks = [personal("a1")];
    await sync.sync();
    fake.atlas.tasks = [boardTask("b1"), personal("a1")];
    await sync.sync();
    expect(sync.link(id)!.state).toBe("synced");
    expect(tasks.list().map((t) => t.id)).toContain(id);
  });
});

describe("when Atlas can't be read", () => {
  it("changes no task and reports the category", async () => {
    fake.atlas.tasks = [personal("a1")];
    await sync.sync();
    const before = snapshot();
    fake.atlas.tasks = [personal("a2")];
    fake.atlas.fail.atlas_task = "unavailable: Atlas could not be reached.";
    expect(await sync.sync()).toEqual({ ok: false, error: "unavailable" });
    expect(snapshot()).toEqual(before);
    fake.atlas.fail = { atlas_my_tasks: "auth_expired: Atlas needs a new sign-in." };
    expect(await sync.sync()).toEqual({ ok: false, error: "auth_expired" });
    expect(snapshot()).toEqual(before);
  });

  it("refuses a result of an unknown shape", async () => {
    fake.gateway.callAppTool = async () => ({ ok: true, data: { tasks: [{ id: 1 }] } });
    expect(await sync.sync()).toEqual({ ok: false, error: "unexpected_result" });
  });

  it("sorts gateway messages into categories", () => {
    expect(atlasErrorCode("not_allowed: Atlas didn't allow the change.")).toBe("not_allowed");
    expect(atlasErrorCode("Approval required: no unused approval matches this exact change.")).toBe("approval_required");
    expect(atlasErrorCode("gateway unreachable: fetch failed")).toBe("unavailable");
    expect(atlasErrorCode("internal: The tool failed unexpectedly.")).toBe("unavailable");
  });
});

describe("recording", () => {
  it("records each sync as an atlas_sync job, and the last good one as the last sync time", async () => {
    const job = atlasSyncJob(createAuditLog(db), sync, () => {});
    expect(sync.lastSuccessAt()).toBeNull();
    fake.atlas.tasks = [personal("a1")];
    await job();
    fake.atlas.fail = { atlas_my_tasks: "unavailable: Atlas could not be reached." };
    await job();
    const runs = db.prepare("SELECT job, session_id, outcome, detail FROM job_runs ORDER BY seq").all();
    expect(runs).toEqual([
      { job: "atlas_sync", session_id: "scheduler:atlas_sync", outcome: "ok", detail: null },
      { job: "atlas_sync", session_id: "scheduler:atlas_sync", outcome: "error", detail: "unavailable" },
    ]);
    expect(sync.lastSuccessAt()).toEqual(expect.any(Number));
  });
});

describe("a share whose create answer was lost", () => {
  it("is matched by its external ID instead of being imported again", async () => {
    const acme = tasks.addProject("Acme");
    sync.linkProject(acme.id, BOARD);
    const t = tasks.add({ title: "Shared draft", projectId: acme.id });
    db.prepare("INSERT INTO atlas_links (task_id, atlas_task_id, atlas_project_id, synced, state) VALUES (?, NULL, ?, ?, 'not_synced')").run(
      t.id,
      BOARD,
      JSON.stringify({ title: "Shared draft", notes: "", status: "todo", dueDate: null, priority: null }),
    );
    fake.atlas.tasks = [boardTask("b9", { title: "Shared draft", externalId: t.id, priority: null })];
    expect(await sync.sync()).toMatchObject({ imported: 0 });
    expect(sync.link(t.id)).toMatchObject({ atlasTaskId: "b9", state: "synced" });
    expect(tasks.list()).toHaveLength(1);
  });
});
