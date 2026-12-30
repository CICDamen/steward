import { parseConfig } from "@steward/config";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { BOARD, boardTask, fakeAtlas, personal } from "../test/atlas-fake.js";
import { createAtlasSync } from "./atlas-sync.js";
import { type DB, openDb } from "./db.js";
import { type TaskStore, createTaskStore } from "./tasks.js";
import { taskRoutes } from "./tasks-routes.js";

const config = parseConfig({ gateway: { url: "http://g", proxyUrl: "http://p" }, atlas: { enabled: true, url: "https://atlas.example/v1/mcp" } });

let db: DB;
let tasks: TaskStore;
let fake: ReturnType<typeof fakeAtlas>;
let sync: ReturnType<typeof createAtlasSync>;
let send: (method: string, path: string, body?: unknown) => Promise<Response>;

beforeEach(() => {
  db = openDb(":memory:");
  tasks = createTaskStore(db);
  fake = fakeAtlas();
  sync = createAtlasSync({ db, tasks, gateway: fake.gateway, ownerEmails: ["me@example.com"] });
  const app = new Hono().route(
    "/api",
    taskRoutes({ config, tasks, gateway: fake.gateway, capture: () => Promise.reject(new Error("no capture")), atlas: sync }),
  );
  send = (method, path, body) =>
    Promise.resolve(app.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) }));
});

const byTitle = (title: string) => [...tasks.list(), ...tasks.list({ status: "done" })].find((t) => t.title === title)!;
const atlasTask = (id: string) => fake.atlas.tasks.find((t) => t.id === id)!;

describe("my edits go back", () => {
  beforeEach(async () => {
    fake.atlas.tasks = [personal("a1", { dueDate: "2027-01-08", notes: "old" }), boardTask("b1", { status: "c-review", dueDate: "2027-01-08" })];
    await sync.sync();
    fake.atlas.calls.length = 0;
  });

  it("sends a Personal Task's changed fields only, without an approval", async () => {
    const id = byTitle("Personal a1").id;
    const r = await send("PATCH", `/api/tasks/${id}`, { dueDate: "2027-01-09", estimateMinutes: 45 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ dueDate: "2027-01-09", atlas: { state: "synced", error: null } });
    expect(fake.writes()).toEqual([{ session: "ui:atlas", name: "atlas_personal_task_update", args: { id: "a1", dueDate: "2027-01-09" } }]);
    expect(fake.atlas.approvals).toEqual([]);
    expect(atlasTask("a1").dueDate).toBe("2027-01-09");
  });

  it("closes a task in Atlas when I mark it done", async () => {
    const id = byTitle("Personal a1").id;
    await send("PATCH", `/api/tasks/${id}`, { status: "done" });
    expect(fake.writes().map((w) => w.args)).toEqual([{ id: "a1", done: true }]);
    expect(atlasTask("a1").status).toBe("done");
  });

  it("sends a board change with one approval for exactly that change", async () => {
    const id = byTitle("Board b1").id;
    await send("PATCH", `/api/tasks/${id}`, { title: "Board b1, revised" });
    const args = { projectId: BOARD, externalId: id, id: "b1", title: "Board b1, revised" };
    expect(fake.writes()).toEqual([{ session: "ui:atlas", name: "atlas_board_task_write", args }]);
    expect(fake.atlas.approvals).toHaveLength(1);
    expect(fake.atlas.approvals[0]).toMatchObject({ session: "ui:atlas", name: "atlas_board_task_write", used: true });
    expect(sync.link(id)).toMatchObject({ state: "synced", synced: { title: "Board b1, revised" } });
  });

  it("leaves a custom column alone when only the due date changes", async () => {
    const id = byTitle("Board b1").id;
    await send("PATCH", `/api/tasks/${id}`, { dueDate: "2027-02-01" });
    expect(fake.writes()[0]!.args).not.toHaveProperty("status");
    expect(fake.writes()[0]!.args).not.toHaveProperty("done");
    expect(atlasTask("b1").status).toBe("c-review");
  });

  it("keeps a priority the board doesn't have in steward", async () => {
    const id = byTitle("Board b1").id;
    await send("PATCH", `/api/tasks/${id}`, { priority: "urgent" });
    expect(fake.writes()).toEqual([]);
    expect(sync.link(id)).toMatchObject({ state: "synced", synced: { priority: "urgent" } });
    expect(tasks.get(id)!.priority).toBe("urgent");
  });

  it("reads notes again before sending mine, and keeps a colleague's newer notes", async () => {
    const id = byTitle("Personal a1").id;
    atlasTask("a1").notes = "theirs";
    await send("PATCH", `/api/tasks/${id}`, { notes: "mine", dueDate: "2027-01-10" });
    expect(fake.writes().map((w) => w.args)).toEqual([{ id: "a1", dueDate: "2027-01-10" }]);
    expect(tasks.get(id)!.notes).toBe("theirs");
    expect(sync.link(id)!.replaced).toEqual({ notes: "mine" });
  });

  it("sends nothing for fields that stay in steward", async () => {
    const id = byTitle("Personal a1").id;
    await send("PATCH", `/api/tasks/${id}`, { estimateMinutes: 30, blockTime: true });
    expect(fake.writes()).toEqual([]);
  });
});

describe("board changes need my action", () => {
  beforeEach(async () => {
    fake.atlas.tasks = [boardTask("b1"), personal("a1")];
    await sync.sync();
    fake.atlas.calls.length = 0;
  });

  it("marks a failed board write Not synced and doesn't repeat it, until I tap Retry", async () => {
    const id = byTitle("Board b1").id;
    fake.atlas.fail.atlas_board_task_write = "unavailable: Atlas could not be reached.";
    const r = await send("PATCH", `/api/tasks/${id}`, { status: "done" });
    expect(r.status).toBe(200);
    expect(tasks.get(id)!.status).toBe("done");
    expect(sync.link(id)).toMatchObject({ state: "not_synced", error: "unavailable" });

    delete fake.atlas.fail.atlas_board_task_write;
    await sync.sync();
    await sync.sync();
    expect(fake.writes().filter((w) => w.name === "atlas_board_task_write")).toHaveLength(1);
    expect(sync.link(id)!.state).toBe("not_synced");

    const retry = await send("POST", `/api/tasks/${id}/atlas/retry`);
    expect(retry.status).toBe(200);
    expect(sync.link(id)).toMatchObject({ state: "synced", error: null });
    expect(atlasTask("b1").status).toBe("done");
    expect(fake.atlas.approvals).toHaveLength(2);
  });

  it("sends a failed Personal Task change again at the next sync", async () => {
    const id = byTitle("Personal a1").id;
    fake.atlas.fail.atlas_personal_task_update = "unavailable: Atlas could not be reached.";
    await send("PATCH", `/api/tasks/${id}`, { title: "Renamed" });
    expect(sync.link(id)!.state).toBe("not_synced");
    delete fake.atlas.fail.atlas_personal_task_update;
    await sync.sync();
    expect(sync.link(id)!.state).toBe("synced");
    expect(atlasTask("a1").title).toBe("Renamed");
  });

  it("tells me when Atlas doesn't allow the change", async () => {
    const id = byTitle("Board b1").id;
    fake.atlas.fail.atlas_board_task_write = "not_allowed: Atlas didn't allow the change.";
    await send("PATCH", `/api/tasks/${id}`, { title: "x" });
    expect(sync.link(id)).toMatchObject({ state: "not_synced", error: "not_allowed" });
  });

  it("never writes to a board from the scheduled sync, even with a change waiting", async () => {
    const id = byTitle("Board b1").id;
    tasks.update(id, { title: "Changed without a save" });
    await sync.sync();
    expect(await sync.push(id)).toEqual({ ok: false, error: "approval_required" });
    expect(fake.writes()).toEqual([]);
    expect(fake.atlas.approvals).toEqual([]);
  });

  it("refuses to delete a linked task, and to move or unshare a board task", async () => {
    const id = byTitle("Board b1").id;
    expect((await send("DELETE", `/api/tasks/${id}`)).status).toBe(409);
    const other = tasks.addProject("Other");
    expect((await send("PATCH", `/api/tasks/${id}`, { projectId: other.id })).status).toBe(409);
    expect((await send("PATCH", `/api/tasks/${id}`, { share: false })).status).toBe(409);
    const personalId = byTitle("Personal a1").id;
    expect((await send("PATCH", `/api/tasks/${personalId}`, { projectId: other.id })).status).toBe(200);
  });
});

describe("share per task", () => {
  let acme: number;
  beforeEach(() => {
    acme = tasks.addProject("Acme").id;
    sync.linkProject(acme, BOARD);
    tasks.addLabel("client", "teal");
  });

  it("sends nothing for a new task in a linked project with the switch off", async () => {
    await send("POST", "/api/tasks", { title: "Local", projectId: acme });
    expect(fake.atlas.calls).toEqual([]);
  });

  it("creates the task on the board, assigned to me, with its fields and labels", async () => {
    const label = tasks.labels()[0]!.id;
    const r = await send("POST", "/api/tasks", {
      title: "Shared",
      projectId: acme,
      notes: "Agenda",
      status: "in_progress",
      dueDate: "2027-01-12",
      priority: "high",
      labelIds: [label],
      share: true,
    });
    expect(r.status).toBe(201);
    const body = (await r.json()) as { id: string; atlas: { state: string; board: boolean } };
    expect(body.atlas).toMatchObject({ state: "synced", board: true });
    expect(sync.link(body.id)!.atlasTaskId).toBe("new-1");
    expect(fake.writes()[0]!.args).toEqual({
      projectId: BOARD,
      externalId: body.id,
      title: "Shared",
      notes: "Agenda",
      dueDate: "2027-01-12",
      status: "doing",
      priority: "High",
      labels: [{ name: "client", color: "teal" }],
      assigneePeopleIds: ["p-me"],
    });
    expect(fake.atlas.tasks).toHaveLength(1);
    expect(db.prepare("SELECT share FROM tasks WHERE id = ?").get(body.id)).toEqual({ share: 1 });
  });

  it("makes one task on the board when the share has to be repeated", async () => {
    fake.atlas.fail.atlas_board_task_write = "unavailable: Atlas could not be reached.";
    const r = await send("POST", "/api/tasks", { title: "Shared", projectId: acme, share: true });
    const { id } = (await r.json()) as { id: string };
    expect(sync.link(id)).toMatchObject({ state: "not_synced", atlasTaskId: null });

    // The write reached Atlas but its answer was lost.
    delete fake.atlas.fail.atlas_board_task_write;
    const lost = fake.gateway.callAppTool;
    fake.gateway.callAppTool = async (s, n, a) => (await lost(s, n, a), n === "atlas_board_task_write" ? { ok: false, message: "gateway unreachable: timeout" } : lost(s, n, a));
    await send("POST", `/api/tasks/${id}/atlas/retry`);
    fake.gateway.callAppTool = lost;
    await send("PATCH", `/api/tasks/${id}`, { share: true });
    await send("POST", `/api/tasks/${id}/atlas/retry`);
    expect(fake.atlas.tasks.filter((t) => t.externalId === id)).toHaveLength(1);
    expect(sync.link(id)).toMatchObject({ state: "synced" });
  });

  it("shares an existing task when I switch it on", async () => {
    const t = tasks.add({ title: "Later", projectId: acme });
    await send("PATCH", `/api/tasks/${t.id}`, { share: true });
    expect(sync.link(t.id)).toMatchObject({ state: "synced", atlasProjectId: BOARD });
  });

  it("refuses to share a task without a project or in a project that isn't linked", async () => {
    const plain = tasks.addProject("Plain").id;
    expect((await send("POST", "/api/tasks", { title: "x", share: true })).status).toBe(400);
    expect((await send("POST", "/api/tasks", { title: "x", projectId: plain, share: true })).status).toBe(400);
    const t = tasks.add({ title: "y", projectId: plain });
    expect((await send("PATCH", `/api/tasks/${t.id}`, { share: true })).status).toBe(400);
    expect(fake.atlas.calls).toEqual([]);
    expect(tasks.list().map((x) => x.title)).toEqual(["y"]);
  });
});

describe("the page's Atlas routes", () => {
  it("lists each task with its link, and the sync state", async () => {
    fake.atlas.tasks = [personal("a1")];
    await sync.sync();
    tasks.add({ title: "Local" });
    const body = (await (await send("GET", "/api/tasks")).json()) as { tasks: { title: string; atlas: unknown }[]; atlas: { linkedProjects: number[] } };
    expect(body.tasks.map((t) => [t.title, t.atlas])).toEqual([
      ["Personal a1", { state: "synced", error: null, replaced: {}, board: false }],
      ["Local", null],
    ]);
    expect(body.atlas).toEqual({ lastSyncAt: null, problem: null, linkedProjects: [] });
  });

  it("syncs when I ask, and on opening the page only when the last good sync is old", async () => {
    let runs = 0;
    const app = new Hono().route(
      "/api",
      taskRoutes({
        config,
        tasks,
        gateway: fake.gateway,
        capture: () => Promise.reject(new Error("no capture")),
        atlas: sync,
        atlasJob: async () => {
          runs++;
          db.prepare("INSERT INTO job_runs (id, job, started_at, ended_at, outcome) VALUES (?, 'atlas_sync', ?, ?, 'ok')").run(`j${runs}`, new Date().toISOString(), new Date().toISOString());
          return { ok: true, imported: 0, updated: 0, gone: 0 };
        },
      }),
    );
    const post = (body: unknown) => app.request("/api/atlas/sync", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    expect((await post({ ifOlderThanMinutes: 2 })).status).toBe(200);
    await post({ ifOlderThanMinutes: 2 });
    expect(runs).toBe(1);
    await post({});
    expect(runs).toBe(2);
    expect(await (await post({})).json()).toMatchObject({ problem: null, lastSyncAt: expect.any(String) });
  });

  it("reports the latest failed sync's category", async () => {
    db.prepare("INSERT INTO job_runs (id, job, started_at, ended_at, outcome, detail) VALUES ('j1', 'atlas_sync', 't', 'u', 'error', 'auth_expired')").run();
    expect(sync.status().problem).toBe("auth_expired");
  });

  it("lists my Atlas projects and links one to a project", async () => {
    const acme = tasks.addProject("Acme");
    const listed = (await (await send("GET", "/api/atlas/projects")).json()) as { projects: unknown[] };
    expect(listed.projects).toEqual([
      { id: BOARD, name: "Acme rollout", linkedTo: null },
      { id: "proj-2", name: "Internal", linkedTo: null },
    ]);
    const r = await send("PUT", `/api/projects/${acme.id}/atlas`, { atlasProjectId: BOARD });
    expect(await r.json()).toMatchObject({ linkedProjects: [acme.id] });
    const other = tasks.addProject("Other");
    expect((await send("PUT", `/api/projects/${other.id}/atlas`, { atlasProjectId: BOARD })).status).toBe(409);
  });
});

describe("Personal Task statuses", () => {
  it("reads In Review, by key or name, as in progress, and leaves it there when other fields change", async () => {
    fake.atlas.tasks = [personal("a1", { status: "in_review" }), personal("a2", { status: "In Review" })];
    await sync.sync();
    expect([byTitle("Personal a1").status, byTitle("Personal a2").status]).toEqual(["in_progress", "in_progress"]);
    fake.atlas.calls.length = 0;
    await send("PATCH", `/api/tasks/${byTitle("Personal a1").id}`, { dueDate: "2027-01-20" });
    expect(fake.writes().map((w) => w.args)).toEqual([{ id: "a1", dueDate: "2027-01-20" }]);
    expect(atlasTask("a1").status).toBe("in_review");
  });

  it("closes an In Review task with done, and starts a to-do task as In progress", async () => {
    fake.atlas.tasks = [personal("a1", { status: "in_review" }), personal("a2")];
    await sync.sync();
    fake.atlas.calls.length = 0;
    await send("PATCH", `/api/tasks/${byTitle("Personal a1").id}`, { status: "done" });
    await send("PATCH", `/api/tasks/${byTitle("Personal a2").id}`, { status: "in_progress" });
    expect(fake.writes().map((w) => w.args)).toEqual([
      { id: "a1", done: true },
      { id: "a2", status: "in_progress" },
    ]);
  });
});
