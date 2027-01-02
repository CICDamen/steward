import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import { openDb } from "./db.js";
import type { GatewayClient } from "./gateway.js";
import { appRoutes, partOfDay } from "./routes.js";
import { taskRoutes } from "./tasks-routes.js";
import { createTaskStore } from "./tasks.js";

const base = { gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } };
const AMS = "Europe/Amsterdam";
const at = (hhmm: string) => Date.parse(`2026-12-28T${hhmm}:00+01:00`);

function home(nowMs: number, owner: { name?: string } = {}) {
  const db = openDb(":memory:");
  const config = parseConfig({ ...base, owner });
  const app = appRoutes({ db, config, gateway: {} as GatewayClient, briefJob: async () => "ready", now: () => nowMs });
  return { db, get: async () => (await app.request("/home")).json() as Promise<Record<string, unknown>> };
}

describe("partOfDay", () => {
  it.each([
    ["04:59", "night"],
    ["05:00", "morning"],
    ["11:59", "morning"],
    ["12:00", "afternoon"],
    ["17:59", "afternoon"],
    ["18:00", "evening"],
    ["22:59", "evening"],
    ["23:00", "night"],
  ])("%s is %s", (hhmm, want) => {
    expect(partOfDay(at(hhmm), AMS)).toBe(want);
  });

  it("uses the configured zone, not UTC", () => {
    // 11:30Z is 12:30 in Amsterdam in winter.
    expect(partOfDay(Date.parse("2026-12-28T11:30:00Z"), AMS)).toBe("afternoon");
  });
});

describe("GET /home", () => {
  it("greets by first name with a pending brief", async () => {
    expect(await home(at("08:30"), { name: "Casper Damen" }).get()).toEqual({
      partOfDay: "morning",
      firstName: "Casper",
      brief: { status: "pending", threadId: null },
    });
  });

  it("returns a null name when no owner name is configured", async () => {
    expect((await home(at("19:00")).get()).firstName).toBeNull();
  });

  it("links today's brief when it is ready", async () => {
    const h = home(at("08:30"));
    h.db.prepare("INSERT INTO threads (id, kind, created_at, updated_at) VALUES ('b1', 'brief', 0, 0)").run();
    h.db.prepare("INSERT INTO briefs (local_date, thread_id, status, created_at) VALUES ('2026-12-28', 'b1', 'ready', 0)").run();
    expect((await h.get()).brief).toEqual({ status: "ready", threadId: "b1" });
  });
});

describe("GET /briefs/today/tasks", () => {
  it("returns today's date and the tasks as they are now, with a task finished today marked done", async () => {
    let clock = at("07:00");
    const db = openDb(":memory:");
    const tasks = createTaskStore(db, () => clock);
    const config = parseConfig(base);
    const app = taskRoutes({ config, tasks, gateway: {} as GatewayClient, capture: async () => ({ ok: false, kind: "failed" }), now: () => clock });
    const get = async () => (await app.request("/briefs/today/tasks")).json() as Promise<{ date: string; items: { title: string; done: boolean }[]; more: number }>;
    const report = tasks.add({ title: "Report", dueDate: "2026-12-28" });
    tasks.add({ title: "Later", dueDate: "2027-01-20" });
    expect(await get()).toEqual({ date: "2026-12-28", items: [expect.objectContaining({ title: "Report", done: false })], more: 0 });
    clock = at("10:00");
    tasks.update(report.id, { status: "done" });
    expect((await get()).items).toEqual([expect.objectContaining({ title: "Report", done: true })]);
    // After midnight it is a new day: yesterday's finished task is gone, and the date says so.
    clock = at("10:00") + 86_400_000;
    expect(await get()).toEqual({ date: "2026-12-29", items: [], more: 0 });
  });
});
