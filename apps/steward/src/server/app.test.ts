import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "@steward/config";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import type { QueryFn } from "./agent/runner.js";
import { createServer } from "./app.js";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import { createGatewayClient } from "./gateway.js";
import { createStore } from "./store.js";

const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
const runtime = { config, callerToken: FAKE_TOKEN, claudeConfigDir: "/tmp/claude", workDir: "/tmp/work", env: {} };
const NOW = Date.parse("2026-12-28T08:00:00+01:00");
const e = (id: string, s: string, en: string) => ({
  id, calendarId: "primary", title: `T${id}`, start: `2026-12-28T${s}:00+01:00`, end: `2026-12-28T${en}:00+01:00`,
  allDay: false, location: "Room 1", myResponse: "accepted", declined: false, free: false, videoCall: false, description: "secret notes",
  ...(id === "a" ? { link: "https://www.google.com/calendar/event?eid=a" } : {}),
});

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

async function setup(missing: string[] = [], uiDir?: string) {
  gw = await startFakeGateway({ calendar_events: () => ({ events: [e("a", "09:00", "10:00"), e("b", "09:30", "11:00")] }) });
  const db = openDb(":memory:");
  const briefRuns: string[] = [];
  const app = createServer({
    db,
    store: createStore(db),
    audit: createAuditLog(db),
    config,
    runtime,
    queryFn: (() => {
      throw new Error("model not used");
    }) as QueryFn,
    gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }),
    briefJob: async (date) => void briefRuns.push(date),
    now: () => NOW,
    log: () => {},
    readinessProblems: () => [...missing],
    uiDir,
  });
  return { app, db, gw, briefRuns };
}

describe("steward server", () => {
  it("reports readiness by setting name only", async () => {
    const { app } = await setup(["CLAUDE_CODE_OAUTH_TOKEN"]);
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ready: false, missing: ["CLAUDE_CODE_OAUTH_TOKEN"] });
  });

  it("lists today's conflicts with times, titles and calendar links only", async () => {
    const { app, gw } = await setup();
    const body = (await (await app.request("/api/conflicts/today")).json()) as { conflicts: { a: object }[] };
    expect(body).toEqual({
      date: "2026-12-28",
      conflicts: [
        {
          pairKey: "a|b",
          a: { id: "a", title: "Ta", start: "2026-12-28T09:00:00+01:00", end: "2026-12-28T10:00:00+01:00", link: "https://www.google.com/calendar/event?eid=a" },
          b: { id: "b", title: "Tb", start: "2026-12-28T09:30:00+01:00", end: "2026-12-28T11:00:00+01:00", link: null },
        },
      ],
    });
    expect(gw.calls[0]?.session).toBe("ui:conflicts");
  });

  it("reports today's brief as pending until it exists", async () => {
    const { app } = await setup();
    expect(await (await app.request("/api/briefs/today")).json()).toEqual({ date: "2026-12-28", status: "pending", threadId: null });
  });

  it("suggests free times for a task from the calendar, without the model", async () => {
    const { app, gw } = await setup();
    const res = await app.request("/api/tasks/slots?minutes=60");
    const { slots } = (await res.json()) as { slots: { start: string; end: string }[] };
    // The day is 08:00 to 18:00 and starts in 15 minutes; both meetings end at 11:00.
    expect(slots[0]).toEqual({ start: "2026-12-28T11:00:00+01:00", end: "2026-12-28T12:00:00+01:00" });
    expect(slots).toHaveLength(4);
    expect(gw.calls[0]).toMatchObject({ session: "ui:tasks", tool: "calendar_events", args: { start: "2026-12-28", end: "2027-01-10" } });
    for (const bad of ["", "?minutes=0", "?minutes=x"]) expect((await app.request(`/api/tasks/slots${bad}`)).status).toBe(400);
  });

  it("lists kept briefs newest first, apart from the chats", async () => {
    const { app, db } = await setup();
    const store = createStore(db);
    const chat = store.createThread("chat", "Am I free?");
    const add = (date: string, status: string, threadId: string | null) =>
      db.prepare("INSERT INTO briefs (local_date, thread_id, status, created_at) VALUES (?, ?, ?, ?)").run(date, threadId, status, NOW);
    const a = store.createThread("brief", "Morning brief 2026-12-26");
    const b = store.createThread("brief", "Morning brief 2026-12-27");
    add("2026-12-26", "ready", a.id);
    add("2026-12-27", "failed", b.id);
    add("2026-12-20", "ready", null);
    expect(await (await app.request("/api/briefs")).json()).toEqual({
      briefs: [
        { date: "2026-12-27", status: "failed", threadId: b.id },
        { date: "2026-12-26", status: "ready", threadId: a.id },
      ],
    });
    const { threads } = (await (await app.request("/api/threads")).json()) as { threads: { id: string }[] };
    expect(threads.map((t) => t.id)).toEqual([chat.id]);
  });

  it("reruns today's brief only after it failed", async () => {
    const { app, db, briefRuns } = await setup();
    const store = createStore(db);
    const retry = () => app.request("/api/briefs/today/retry", { method: "POST" });
    expect((await retry()).status).toBe(409);

    const note = store.createThread("brief", "Morning brief 2026-12-28");
    store.addMessage(note.id, "error", "Morning brief could not be generated (07:04).");
    db.prepare("INSERT INTO briefs (local_date, thread_id, status, created_at) VALUES ('2026-12-28', ?, 'failed', ?)").run(note.id, NOW);
    const res = await retry();
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ date: "2026-12-28", status: "pending", threadId: null });
    expect(briefRuns).toEqual(["2026-12-28"]);
    expect(store.getThread(note.id)).toBeFalsy();
    expect(await (await app.request("/api/briefs/today")).json()).toMatchObject({ status: "pending" });

    db.prepare("INSERT INTO briefs (local_date, thread_id, status, created_at) VALUES ('2026-12-28', NULL, 'ready', ?)").run(NOW);
    expect((await retry()).status).toBe(409);
    expect(briefRuns).toHaveLength(1);
  });

  it("relays the test push as a template id", async () => {
    const { app, gw } = await setup();
    expect((await app.request("/api/push/test", { method: "POST" })).status).toBe(200);
    expect(gw.pushes).toEqual(["test"]);
  });

  it("serves the UI shell for client routes but 404s unknown API paths", async () => {
    const ui = mkdtempSync(join(tmpdir(), "ui-"));
    writeFileSync(join(ui, "index.html"), "<!doctype html><title>steward</title>");
    writeFileSync(join(ui, "sw.js"), "self.addEventListener('push', () => {});");
    const { app } = await setup([], ui);
    expect(await (await app.request("/brief/today")).text()).toContain("<title>steward</title>");
    expect(await (await app.request("/tasks?project=2")).text()).toContain("<title>steward</title>");
    expect(await (await app.request("/activity/session/x")).text()).toContain("<title>steward</title>");
    expect(await (await app.request("/activity/timeline?decision=deny")).text()).toContain("<title>steward</title>");
    expect((await app.request("/sw.js")).headers.get("cache-control")).toBe("no-cache");
    expect((await app.request("/api/nope")).status).toBe(404);
    expect((await app.request("/api/audit/nope")).status).toBe(404);
  });
});
