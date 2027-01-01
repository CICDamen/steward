import { parseConfig } from "@steward/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ATLAS_OPERATION_REFUSED, type AtlasClient, createAtlasClient, refusalDetail } from "../atlas/client.js";
import { AtlasCredentials, type AtlasSecret } from "../atlas/credential.js";
import { ATLAS_TASKS, type FakeAtlas, startFakeAtlas } from "../atlas/fixtures.js";
import { signInToAtlas } from "../atlas/sign-in.js";
import { type DB, auditRows, openDb } from "../db.js";
import { type ToolDef, ToolError, ToolRegistry, agentTools } from "../registry.js";
import { atlasTools } from "./atlas.js";
import { buildTools } from "./index.js";

const ctx = { sessionId: "s1" };
const PERSONAL = ATLAS_TASKS[0]!;
const BOARD = ATLAS_TASKS[1]!;

describe("Atlas tools", () => {
  let atlas: FakeAtlas;
  let db: DB;
  let secret: AtlasSecret;
  let client: AtlasClient;
  let tools: Record<string, ToolDef>;

  const run = async (name: string, args: unknown) => {
    const t = tools[name]!;
    return t.handler(t.input.parse(args), ctx);
  };
  const failure = async (p: Promise<unknown>): Promise<ToolError> => {
    const e = await p.then(
      () => undefined,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(ToolError);
    return e as ToolError;
  };
  const atlasCalls = () => atlas.calls.map((c) => c.name);

  beforeEach(async () => {
    atlas = await startFakeAtlas();
    db = openDb(":memory:");
    secret = await signInToAtlas({ atlasUrl: atlas.mcpUrl, port: 0, openUrl: async (u) => void (await fetch(u)) });
    client = createAtlasClient({ url: atlas.mcpUrl, credentials: new AtlasCredentials(db, secret), db });
    tools = Object.fromEntries(atlasTools(client).map((t) => [t.name, t]));
  });
  afterEach(async () => atlas.close());

  it("declares the five tools of design D2, all app-only", () => {
    const decl = new ToolRegistry(Object.values(tools)).policyRegistry();
    expect(decl).toEqual([
      { name: "atlas_my_tasks", actionClass: "read", untrusted: true, outboundCapable: false },
      { name: "atlas_task", actionClass: "read", untrusted: true, outboundCapable: false },
      { name: "atlas_projects", actionClass: "read", untrusted: true, outboundCapable: false },
      { name: "atlas_personal_task_update", actionClass: "write_internal", untrusted: false, outboundCapable: false },
      { name: "atlas_board_task_write", actionClass: "send", untrusted: false, outboundCapable: false },
    ]);
    expect(agentTools(Object.values(tools))).toEqual([]);
  });

  it("reads my tasks and keeps only the fields sync uses", async () => {
    const r = (await run("atlas_my_tasks", {})) as { tasks: Record<string, unknown>[] };
    expect(r.tasks).toHaveLength(2);
    expect(r.tasks[1]).toEqual({
      id: BOARD.id,
      projectId: "proj-acme",
      projectName: "Invented project",
      externalId: null,
      title: "Invented board task",
      status: "c-review",
      statusName: "Client review",
      priority: null,
      dueDate: null,
      labels: ["Design"],
      assignees: ["Me"],
    });
    const out = JSON.stringify(r);
    expect(out).not.toContain("Invented meeting title");
    expect(out).not.toContain("notice");
  });

  it("reads one task with its notes, and a project with its columns, priorities and team", async () => {
    const t = (await run("atlas_task", { id: BOARD.id, projectId: "proj-acme" })) as { task: Record<string, unknown> };
    expect(t.task).toMatchObject({ id: BOARD.id, notes: "Invented notes", projectName: null });
    expect(await run("atlas_projects", {})).toEqual({ projects: [{ id: "proj-acme", name: "Invented project", accountName: "Invented account" }] });
    const p = (await run("atlas_projects", { projectId: "proj-acme" })) as { project: Record<string, unknown> };
    expect(p.project).toEqual({
      id: "proj-acme",
      name: "Invented project",
      columns: [
        { key: "todo", name: "To do", category: "todo" },
        { key: "c-review", name: "Client review", category: "in_progress" },
        { key: "done", name: "Done", category: "done" },
      ],
      priorities: ["Low", "Medium", "High", "Urgent"],
      labels: ["Design"],
      team: [
        { peopleId: "p-me", name: "Me", email: "me@example.com" },
        { peopleId: "p-sam", name: "Sam", email: "sam@example.com" },
      ],
    });
  });

  it("updates a Personal Task without ever naming a project", async () => {
    expect(await run("atlas_personal_task_update", { id: PERSONAL.id, done: true, dueDate: null })).toEqual({ id: PERSONAL.id, created: false });
    expect(atlas.calls.at(-1)).toEqual({ name: "update_tasks", args: { tasks: [{ id: PERSONAL.id, done: true, due_date: null }] } });
    expect(() => tools.atlas_personal_task_update!.input.parse({ id: PERSONAL.id, projectId: "proj-acme", done: true })).toThrow();
    expect(() => tools.atlas_personal_task_update!.input.parse({ id: PERSONAL.id })).toThrow();
    await run("atlas_personal_task_update", { id: PERSONAL.id, priority: "Urgent" });
    expect(atlas.calls.at(-1)).toEqual({ name: "update_tasks", args: { tasks: [{ id: PERSONAL.id, priority: "Urgent" }] } });
  });

  it("creates a board task with steward's id as external_id, and updates one by its Atlas id", async () => {
    const created = await run("atlas_board_task_write", {
      projectId: "proj-acme",
      externalId: "steward-task-1",
      title: "Invented shared task",
      notes: "Invented notes",
      priority: "High",
      labels: [{ name: "Design", color: "blue" }],
      assigneePeopleIds: ["p-me"],
    });
    expect(created).toMatchObject({ created: true });
    expect(atlas.calls.at(-1)).toEqual({
      name: "create_tasks",
      args: {
        tasks: [
          {
            project_id: "proj-acme",
            external_id: "steward-task-1",
            title: "Invented shared task",
            description: "Invented notes",
            priority: "High",
            labels: [{ name: "Design", color: "blue" }],
            assignee_people_ids: ["p-me"],
          },
        ],
      },
    });
    await run("atlas_board_task_write", { projectId: "proj-acme", externalId: "steward-task-1", id: BOARD.id, done: true });
    expect(atlas.calls.at(-1)).toEqual({ name: "update_tasks", args: { tasks: [{ id: BOARD.id, project_id: "proj-acme", done: true }] } });
    expect(() => tools.atlas_board_task_write!.input.parse({ projectId: "proj-acme", externalId: "x" })).toThrow(/title/);
  });

  it("refuses an Atlas operation outside the fixed list without making a request, and audits it", async () => {
    const e = await failure(client.call("get_meeting_transcript", {}, z.unknown()));
    expect(e.category).toBe("operation_refused");
    expect(atlasCalls()).toEqual([]);
    expect(auditRows(db)).toEqual([
      expect.objectContaining({ kind: "egress_refused", decision: "reject", reason: ATLAS_OPERATION_REFUSED, detail: "atlas get_meeting_transcript" }),
    ]);
  });

  it("answers auth_expired once Atlas no longer accepts the sign-in, and then stops asking Atlas", async () => {
    await run("atlas_my_tasks", {});
    atlas.revokeRefreshTokens();
    atlas.clock.now += 3600_000; // the access token expired too
    const lost = await failure(run("atlas_my_tasks", {}));
    expect(lost.category).toBe("auth_expired");
    expect(lost.detail).toBe("refresh refused: 400 invalid_grant (refresh token revoked)");
    expect(lost.message).not.toContain("revoked");
    const callsBefore = atlas.calls.length;
    const grantsBefore = atlas.refreshGrants;
    const later = await failure(run("atlas_task", { id: PERSONAL.id }));
    expect(later.category).toBe("auth_expired");
    expect(later.detail).toBeUndefined();
    expect(atlas.calls.length).toBe(callsBefore);
    expect(atlas.refreshGrants).toBe(grantsBefore);
  });

  it("keeps only the error code and a short description of a refused refresh, with nothing token-shaped", () => {
    const token = "rt_4f9a2b7c1d8e3f6a0b5c9d2e7f1a4b8c";
    expect(refusalDetail(400, { error: "invalid_grant", error_description: `refresh token ${token} expired` })).toBe(
      "refresh refused: 400 invalid_grant (refresh token [removed] expired)",
    );
    expect(refusalDetail(401, { error: `bad ${token}` })).toBe("refresh refused: 401 unknown_error");
    expect(refusalDetail(503, undefined)).toBe("refresh refused: 503 unknown_error");
    expect(refusalDetail(400, { error: "invalid_grant", error_description: "x ".repeat(300) }).length).toBeLessThanOrEqual(240);
  });

  it("without a Secret, the Atlas tools answer auth_expired and Atlas is never contacted", async () => {
    const offline = atlasTools(createAtlasClient({ url: atlas.mcpUrl, credentials: new AtlasCredentials(openDb(":memory:"), undefined), db }));
    const e = await failure(offline[0]!.handler({}, ctx));
    expect(e.category).toBe("auth_expired");
    expect(atlas.calls).toEqual([]);
  });

  it("reports a refused edit as not_allowed and points to Atlas's setting, without Atlas's text", async () => {
    atlas.refuseWrites = "AI tools may not edit this person's Project Tasks. They can allow it in Settings, Connected apps. Invented detail.";
    const e = await failure(run("atlas_board_task_write", { projectId: "proj-acme", externalId: "t1", id: BOARD.id, done: true }));
    expect(e.category).toBe("not_allowed");
    expect(e.message).toMatch(/Settings, Connected apps/);
    expect(e.message).not.toContain("Invented detail");
    atlas.refuseWrites = "Invented reason Atlas gives.";
    expect((await failure(run("atlas_personal_task_update", { id: PERSONAL.id, done: true }))).category).toBe("rejected");
  });

  it("reads a refusal Atlas gives as an object with a message", async () => {
    atlas.refuseWrites = { code: "forbidden", message: "AI tools may not edit this person's Project Tasks. Invented detail." };
    expect((await failure(run("atlas_board_task_write", { projectId: "proj-acme", externalId: "t1", id: BOARD.id, done: true }))).category).toBe("not_allowed");
  });

  it("maps Atlas's not-found answers to not_found", async () => {
    expect((await failure(run("atlas_task", { id: "00000000-0000-0000-0000-000000000000" }))).category).toBe("not_found");
    expect((await failure(run("atlas_projects", { projectId: "no-such-project" }))).category).toBe("not_found");
  });

  it("fails on an answer in an unknown shape, without passing any of it on", async () => {
    atlas.myTasksBody = { tasks: [{ ...BOARD, title: 42 }] };
    const e = await failure(run("atlas_my_tasks", {}));
    expect(e.category).toBe("unexpected_result");
    expect(e.message).not.toContain("Invented");
  });
});

describe("buildTools with Atlas", () => {
  const base = { gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } };
  const google = { googleClientId: "id", googleClientSecret: "secret", googleRefreshToken: "token" };
  const names = (atlas: object, secrets: object = google) =>
    buildTools(parseConfig({ ...base, atlas }), secrets, openDb(":memory:")).map((t) => t.name).filter((n) => n.startsWith("atlas_"));

  it("offers the Atlas tools only while Atlas sync is enabled, never to the agent, and even without Google", () => {
    expect(names({})).toEqual([]);
    const on = { enabled: true, url: "https://atlas.example.com/v1/mcp" };
    expect(names(on)).toEqual(["atlas_my_tasks", "atlas_task", "atlas_projects", "atlas_personal_task_update", "atlas_board_task_write"]);
    expect(names(on, {})).toHaveLength(5);
    const all = buildTools(parseConfig({ ...base, atlas: on }), google, openDb(":memory:"));
    expect(agentTools(all).map((t) => t.name).filter((n) => n.startsWith("atlas_"))).toEqual([]);
  });
});
