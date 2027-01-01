import { parseConfig } from "@steward/config";
import { type CalendarEvent, formatInZone } from "@steward/shared";
import { describe, expect, it } from "vitest";
import { createServer } from "./app.js";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import type { GatewayClient, ToolResult } from "./gateway.js";
import { workingHoursPattern } from "./scheduler.js";
import { createStore } from "./store.js";
import { createTaskStore } from "./tasks.js";
import { createTimeBlocks } from "./time-blocks.js";

const TZ = "Europe/Amsterdam";
const at = (day: number, hhmm: string) => Date.parse(`2027-01-${String(day).padStart(2, "0")}T${hhmm}:00+01:00`);
const iso = (ms: number) => formatInZone(ms, TZ);
const config = parseConfig({ gateway: { url: "http://g", proxyUrl: "http://p" }, timeBlocks: { enabled: true } });

/** A calendar behind the gateway's tools, in memory. */
function setup() {
  let clock = at(4, "08:00");
  const db = openDb(":memory:");
  const now = () => clock;
  const tasks = createTaskStore(db, now);
  const events = new Map<string, CalendarEvent>();
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const down = new Set<string>();
  /** A tool that fails with the gateway message given. */
  const failWith = new Map<string, string>();
  const outcome: { put?: string } = {};
  const add = (id: string, start: number, end: number, extra: Partial<CalendarEvent> = {}) =>
    events.set(id, {
      id, calendarId: "primary", title: id, start: iso(start), end: iso(end), allDay: false, location: "", myResponse: "accepted",
      declined: false, free: false, videoCall: false, description: "", link: null, ...extra,
    });
  const answer = (tool: string, args: Record<string, unknown>): ToolResult => {
    calls.push({ tool, args });
    if (down.has(tool)) return { ok: false, message: "down" };
    const failure = failWith.get(tool);
    if (failure) return { ok: false, message: failure };
    const id = args.blockId as string;
    if (tool === "calendar_events") {
      const [from, to] = [Date.parse(`${String(args.start)}T00:00:00+01:00`), Date.parse(`${String(args.end)}T00:00:00+01:00`)];
      return { ok: true, data: { events: [...events.values()].filter((e) => Date.parse(e.start) < to && Date.parse(e.end) > from) } };
    }
    if (tool === "time_block_put") {
      if (outcome.put) return { ok: true, data: { outcome: outcome.put } };
      add(id, Date.parse(args.start as string), Date.parse(args.end as string), { title: args.title as string, timeBlock: id });
      return { ok: true, data: { outcome: "placed" } };
    }
    if (tool === "time_block_remove") {
      events.delete(id);
      return { ok: true, data: { outcome: "removed" } };
    }
    if (tool === "time_blocks_state") {
      return {
        ok: true,
        data: {
          blocks: (args.blockIds as string[]).map((b) => {
            const e = events.get(b);
            return e ? { blockId: b, state: "active", start: e.start, end: e.end } : { blockId: b, state: "deleted" };
          }),
        },
      };
    }
    return { ok: false, message: "unknown tool" };
  };
  const gateway = {
    callTool: async (_s: string, t: string, a: Record<string, unknown>) => (t === "calendar_events" ? answer(t, a) : { ok: false, message: "Denied: unknown tool" }),
    callAppTool: async (_s: string, t: string, a: Record<string, unknown>) => answer(t, a),
  } as unknown as GatewayClient;
  const make = () => createTimeBlocks({ db, config, tasks, gateway, now });
  const mine = () => [...events.values()].filter((e) => e.timeBlock).map((e) => `${e.title} ${e.start.slice(8, 16).replace("T", " ")}-${e.end.slice(11, 16)}`).sort();
  const writes = () => calls.filter((c) => c.tool === "time_block_put" || c.tool === "time_block_remove").length;
  return { db, tasks, events, add, calls, down, failWith, outcome, gateway, blocks: make(), make, mine, writes, now, setClock: (ms: number) => (clock = ms) };
}
const offer = { title: "Write the offer", estimateMinutes: 60, blockTime: true };

describe("time blocks", () => {
  it("puts a block in the calendar only for a task that asks for it", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    s.tasks.add({ title: "Other", estimateMinutes: 60, dueDate: "2027-01-04" });
    s.add("meeting", at(4, "09:00"), at(4, "14:00"));
    expect(await s.blocks.sync()).toBe("ok");
    expect(s.mine()).toEqual(["Write the offer 04 14:00-15:00"]);
    expect(s.blocks.status()).toEqual({ outcome: "ok", reason: null, tasks: { [t.id]: { blocks: [{ start: "2027-01-04T14:00:00+01:00", end: "2027-01-04T15:00:00+01:00" }], note: null } } });
  });

  it("gives a task without an estimate 30 minutes", () => {
    expect(setup().tasks.add({ title: "Call", blockTime: true })).toMatchObject({ blockTime: true, estimateMinutes: 30 });
  });

  it("writes nothing when nothing changed", async () => {
    const s = setup();
    s.tasks.add(offer);
    await s.blocks.sync();
    const before = s.writes();
    await s.blocks.sync();
    expect(s.writes()).toBe(before);
  });

  it("moves a block when a meeting lands on it", async () => {
    const s = setup();
    s.tasks.add(offer);
    s.setClock(at(4, "08:01"));
    s.tasks.add({ ...offer, title: "Second" });
    await s.blocks.sync();
    s.add("meeting", at(4, "09:00"), at(4, "10:00"));
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Second 04 10:00-11:00", "Write the offer 04 11:00-12:00"]);
  });

  it("keeps a time and a length I chose in Google Calendar", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    await s.blocks.sync();
    const [id] = [...s.events.keys()];
    s.add(id!, at(4, "19:00"), at(4, "20:30"), { title: offer.title, timeBlock: id! });
    const before = s.writes();
    await s.blocks.sync();
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Write the offer 04 19:00-20:30"]);
    expect(s.tasks.get(t.id)!.estimateMinutes).toBe(90);
    expect(s.writes()).toBe(before);
  });

  it("follows a block I dragged past the planning horizon", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    await s.blocks.sync();
    const [id] = [...s.events.keys()];
    s.add(id!, at(29, "10:00"), at(29, "11:00"), { timeBlock: id! });
    await s.blocks.sync();
    expect(s.tasks.get(t.id)!.blockTime).toBe(true);
    expect(s.blocks.status().tasks[t.id]!.blocks).toEqual([{ start: "2027-01-29T10:00:00+01:00", end: "2027-01-29T11:00:00+01:00" }]);
  });

  it("stops planning a task whose block I deleted, and removes its other blocks", async () => {
    const s = setup();
    const t = s.tasks.add({ ...offer, estimateMinutes: 240 });
    await s.blocks.sync();
    expect(s.mine()).toHaveLength(2);
    s.events.delete([...s.events.keys()][0]!);
    await s.blocks.sync();
    expect(s.mine()).toEqual([]);
    expect(s.tasks.get(t.id)!.blockTime).toBe(false);
  });

  it("lets go of a block I turned into a meeting", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    s.outcome.put = "not_steward";
    expect(await s.blocks.sync()).toBe("ok");
    expect(s.tasks.get(t.id)!.blockTime).toBe(false);
    expect(s.blocks.upcoming()).toBe(0);
  });

  it.each([
    ["done", (s: ReturnType<typeof setup>, id: string) => void s.tasks.update(id, { status: "done" })],
    ["deleted", (s: ReturnType<typeof setup>, id: string) => void s.tasks.remove(id)],
    ["switched off", (s: ReturnType<typeof setup>, id: string) => void s.tasks.update(id, { blockTime: false })],
    ["in an archived project", (s: ReturnType<typeof setup>, id: string) => {
      const p = s.tasks.addProject("Old");
      s.tasks.update(id, { projectId: p.id });
      s.tasks.updateProject(p.id, { archived: true });
    }],
  ])("removes the future blocks of a task that is %s, and keeps the past one", async (_n, change) => {
    const s = setup();
    const t = s.tasks.add({ ...offer, estimateMinutes: 240 });
    await s.blocks.sync();
    s.setClock(at(4, "12:00"));
    expect(s.mine()).toEqual(["Write the offer 04 09:00-11:00", "Write the offer 04 11:00-13:00"]);
    s.setClock(at(4, "10:00"));
    change(s, t.id);
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Write the offer 04 09:00-11:00"]);
  });

  it("follows a new title", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    await s.blocks.sync();
    s.tasks.update(t.id, { title: "Send the offer" });
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Send the offer 04 09:00-10:00"]);
  });

  it("says when the planned time has passed, and books more only when I add time", async () => {
    const s = setup();
    const t = s.tasks.add(offer);
    await s.blocks.sync();
    s.setClock(at(4, "11:00"));
    await s.blocks.sync();
    expect(s.blocks.status().tasks[t.id]).toEqual({ blocks: [], note: "used_up" });
    s.tasks.update(t.id, { estimateMinutes: 90 });
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Write the offer 04 09:00-10:00", "Write the offer 04 11:15-11:45"]);
  });

  it.each(["calendar_events", "time_blocks_state"])("changes nothing when %s fails", async (tool) => {
    const s = setup();
    s.tasks.add(offer);
    await s.blocks.sync();
    s.events.clear();
    s.tasks.add({ ...offer, title: "New" });
    const before = s.writes();
    s.down.add(tool);
    expect(await s.blocks.sync()).toBe("calendar_error");
    expect(s.writes()).toBe(before);
    expect(s.blocks.status().outcome).toBe("calendar_error");
    expect(s.tasks.list().every((t) => t.blockTime)).toBe(true);
  });

  it("keeps the reason when Google access has expired, and clears it after a good check", async () => {
    const s = setup();
    s.tasks.add(offer);
    s.failWith.set("calendar_events", "auth_expired: Google access has expired or was revoked; it needs to be re-authorized.");
    expect(await s.blocks.sync()).toBe("calendar_error");
    expect(s.blocks.status()).toMatchObject({ outcome: "calendar_error", reason: "auth_expired" });
    expect(s.blocks.lastReason()).toBe("auth_expired");
    expect(s.writes()).toBe(0);
    s.failWith.clear();
    expect(await s.blocks.sync()).toBe("ok");
    expect(s.blocks.status()).toMatchObject({ outcome: "ok", reason: null });
  });

  it("says the app token is missing when the block states can't be asked", async () => {
    const s = setup();
    s.tasks.add(offer);
    await s.blocks.sync();
    s.events.clear();
    s.failWith.set("time_blocks_state", "STEWARD_APP_TOKEN is not set");
    expect(await s.blocks.sync()).toBe("calendar_error");
    expect(s.blocks.status().reason).toBe("app_token_missing");
  });

  it("keeps the reason of a failed write", async () => {
    const s = setup();
    s.tasks.add(offer);
    s.failWith.set("time_block_put", "auth_expired: Google access has expired or was revoked; it needs to be re-authorized.");
    expect(await s.blocks.sync()).toBe("write_error");
    expect(s.blocks.status()).toMatchObject({ outcome: "write_error", reason: "auth_expired" });
  });

  it("has no reason for a failure it doesn't recognise", async () => {
    const s = setup();
    s.down.add("calendar_events");
    expect(await s.blocks.sync()).toBe("calendar_error");
    expect(s.blocks.status().reason).toBeNull();
  });

  it("finishes a plan that was cut off, without a second event", async () => {
    const s = setup();
    s.tasks.add(offer);
    s.down.add("time_block_put");
    expect(await s.blocks.sync()).toBe("write_error");
    s.down.clear();
    expect(await s.make().sync()).toBe("ok");
    expect(s.mine()).toEqual(["Write the offer 04 09:00-10:00"]);
    expect(new Set(s.calls.filter((c) => c.tool === "time_block_put").map((c) => c.args.blockId)).size).toBe(1);
  });

  it("doesn't mistake its own unsent move for a change of mine", async () => {
    const s = setup();
    s.tasks.add(offer);
    await s.blocks.sync();
    s.add("meeting", at(4, "09:00"), at(4, "10:00"));
    s.down.add("time_block_put");
    await s.blocks.sync();
    s.down.clear();
    await s.blocks.sync();
    expect(s.mine()).toEqual(["Write the offer 04 10:00-11:00"]);
  });

  it("runs one check at a time, and once more for a change during it", async () => {
    const s = setup();
    s.tasks.add(offer);
    const first = s.blocks.sync();
    s.tasks.add({ ...offer, title: "Second" });
    await Promise.all([first, s.blocks.sync()]);
    expect(s.mine()).toHaveLength(2);
    expect(s.events.size).toBe(2);
  });

  it("is scheduled every 15 minutes in the working hours", () => {
    expect(workingHoursPattern(config.timeBlocks)).toBe("*/15 9-17 * * 1,2,3,4,5");
    expect(workingHoursPattern({ ...config.timeBlocks, days: [7] })).toBe("*/15 9-17 * * 0");
  });
});

describe("time block routes", () => {
  function server(on = true) {
    const s = setup();
    let changes = 0;
    const app = createServer({
      db: s.db, store: createStore(s.db), audit: createAuditLog(s.db), config, gateway: s.gateway, now: s.now, readinessProblems: () => [],
      runtime: { config, callerToken: "c", claudeConfigDir: "/tmp/c", workDir: "/tmp/w", env: {} },
      queryFn: (() => { throw new Error("no model"); }) as never,
      briefJob: async () => "ready" as never,
      ...(on ? { timeBlocks: { blocks: s.blocks, sync: s.blocks.sync, changed: () => void changes++ } } : {}),
    });
    const send = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
    return { ...s, send, changes: () => changes };
  }

  it("checks the plan after a task or project changed, not after a read or a refused change", async () => {
    const s = server();
    await s.send("GET", "/api/tasks");
    await s.send("POST", "/api/tasks", { title: "" });
    await s.send("POST", "/api/labels", { name: "x" });
    expect(s.changes()).toBe(0);
    const t = (await (await s.send("POST", "/api/tasks", offer)).json()) as { id: string };
    await s.send("PATCH", `/api/tasks/${t.id}`, { status: "done" });
    await s.send("POST", "/api/projects", { name: "House" });
    expect(s.changes()).toBe(3);
  });

  it("gives one task by ID, also when it is done, for the link in its event", async () => {
    const s = server();
    const t = s.tasks.add(offer);
    s.tasks.update(t.id, { status: "done" });
    expect(await (await s.send("GET", `/api/tasks/${t.id}`)).json()).toMatchObject({ id: t.id, status: "done" });
    expect((await s.send("GET", "/api/tasks/none")).status).toBe(404);
  });

  it("removes every future block, and nothing else", async () => {
    const s = server();
    s.tasks.add(offer);
    s.add("meeting", at(5, "09:00"), at(5, "10:00"));
    await s.blocks.sync();
    expect(await (await s.send("GET", "/api/time-blocks")).json()).toEqual({ enabled: true, upcoming: 1 });
    expect((await s.send("DELETE", "/api/time-blocks")).status).toBe(204);
    expect([...s.events.keys()]).toEqual(["meeting"]);
    expect(s.tasks.list().some((t) => t.blockTime)).toBe(false);
  });

  it("says so when the blocks could not be removed", async () => {
    const s = server();
    s.tasks.add(offer);
    await s.blocks.sync();
    s.down.add("time_block_remove");
    expect((await s.send("DELETE", "/api/time-blocks")).status).toBe(502);
  });

  it("offers nothing while time blocking is off", async () => {
    const s = server(false);
    expect(((await (await s.send("GET", "/api/tasks")).json()) as { timeBlocks: unknown }).timeBlocks).toBeNull();
    expect((await s.send("DELETE", "/api/time-blocks")).status).toBe(404);
  });
});
