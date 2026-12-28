import type { calendar_v3 } from "@googleapis/calendar";
import { parseConfig } from "@steward/config";
import { OAuth2Client } from "google-auth-library";
import { describe, expect, it } from "vitest";
import { audit, auditRows, openDb } from "../../db.js";
import type { ToolDef } from "../../registry.js";
import { type RawEvent, calendarApi } from "./adapters.js";
import { CALENDAR_GUARD_DENIED, calendarClient } from "./calendar-transport.js";
import { calendarTool } from "./calendar.js";
import { toToolError } from "./errors.js";
import { BLOCK_MARKER, createBlockStore, eventIdOf, timeBlockTools } from "./time-blocks.js";

const BLOCK = "0b5f1c52-6a1e-4c1f-9d3a-2f6e7a8b9c0d";
const TASK = "7d1f0c3a-1111-4222-8333-944455556666";
const EVENT = eventIdOf(BLOCK);
const base = { blockId: BLOCK, taskId: TASK, title: "Write the offer", start: "2026-12-29T14:00:00+01:00", end: "2026-12-29T15:00:00+01:00" };
const P = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** Google Calendar's event endpoints in memory, behind the real client and the real guard. */
function setup(opts: { failOnce?: "after_create"; status?: number } = {}) {
  const db = openDb(":memory:");
  const events = new Map<string, RawEvent>();
  const sent: string[] = [];
  let cut = opts.failOnce === "after_create";
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const network = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(u));
    const method = init?.method ?? "GET";
    sent.push(`${method} ${String(u)}`);
    if (opts.status && method !== "GET") return json({ error: { message: "insufficient scopes" } }, opts.status);
    const id = url.pathname.split("/events/")[1];
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as RawEvent) : undefined;
    if (method === "POST") {
      if (events.has(body!.id!)) return json({ error: { message: "duplicate" } }, 409);
      events.set(body!.id!, { status: "confirmed", ...body });
      if (cut) {
        cut = false;
        return json({ error: { message: "backend" } }, 500);
      }
      return json(events.get(body!.id!));
    }
    if (!id) return json({ items: [...events.values()] });
    const e = events.get(id);
    if (!e) return json({ error: { message: "Not Found" } }, 404);
    if (method === "PATCH") events.set(id, { ...e, ...body });
    if (method === "DELETE") {
      events.set(id, { ...e, status: "cancelled" });
      return new Response(null, { status: 204 });
    }
    return json(events.get(id));
  }) as typeof fetch;
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: "t", expiry_date: Date.now() + 3_600_000 });
  const store = createBlockStore(db);
  const client = calendarClient(auth, {
    blockEventIds: store.eventIds,
    onDenied: (m, reason) => audit(db, { kind: "egress_refused", decision: "reject", reason: CALENDAR_GUARD_DENIED, detail: `calendar ${m} ${reason}` }),
    fetch: network,
  });
  const config = parseConfig({
    gateway: { url: "http://g", proxyUrl: "http://p" },
    publicUrl: "https://steward.example.com/",
    timeBlocks: { enabled: true },
  });
  const api = calendarApi(client);
  const tools = Object.fromEntries(timeBlockTools(config, api, store).map((t) => [t.name, t])) as Record<string, ToolDef>;
  const run = (name: string, args: object) => tools[name]!.handler(tools[name]!.input.parse(args), { sessionId: "s" });
  return { db, events, sent, store, client, api, config, tools, run };
}

describe("time block tools", () => {
  it("creates a private, busy event without guests, notifying nobody", async () => {
    const s = setup();
    expect(await s.run("time_block_put", base)).toEqual({ outcome: "placed" });
    expect(s.sent).toEqual([`POST ${P}?sendUpdates=none`]);
    expect(s.events.get(EVENT)).toEqual({
      status: "confirmed",
      id: EVENT,
      summary: "Write the offer",
      start: { dateTime: base.start },
      end: { dateTime: base.end },
      visibility: "private",
      transparency: "opaque",
      description: `Planned by steward.\nhttps://steward.example.com/tasks?task=${TASK}`,
      extendedProperties: { private: { [BLOCK_MARKER]: BLOCK } },
    });
  });

  it("takes no other event field, and no empty or reversed time", () => {
    const { input } = setup().tools.time_block_put!;
    for (const extra of [{ guests: ["x@example.com"] }, { attendees: [] }, { recurrence: ["RRULE:FREQ=DAILY"] }, { start: base.end, end: base.start }, { end: base.start }, { title: " " }]) {
      expect(input.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });

  it("moves and renames a block, and leaves an unchanged one alone", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    s.sent.length = 0;
    await s.run("time_block_put", base);
    expect(s.sent).toEqual([`GET ${P}/${EVENT}`]);
    await s.run("time_block_put", { ...base, title: "Send the offer", start: "2026-12-29T16:00:00+01:00", end: "2026-12-29T17:00:00+01:00" });
    expect(s.sent.at(-1)).toBe(`PATCH ${P}/${EVENT}?sendUpdates=none`);
    expect(s.events.get(EVENT)).toMatchObject({ summary: "Send the offer", start: { dateTime: "2026-12-29T16:00:00+01:00" }, visibility: "private" });
  });

  it("makes one event when a create was cut off and repeated", async () => {
    const s = setup({ failOnce: "after_create" });
    await expect(s.run("time_block_put", base)).rejects.toMatchObject({ category: "unavailable" });
    expect(await s.run("time_block_put", base)).toEqual({ outcome: "placed" });
    expect(s.events.size).toBe(1);
  });

  it("removes a block once, and answers the same when asked again", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    expect(await s.run("time_block_remove", { blockId: BLOCK })).toEqual({ outcome: "removed" });
    expect(s.sent.at(-1)).toBe(`DELETE ${P}/${EVENT}?sendUpdates=none`);
    expect(s.store.eventIds()).toEqual([]);
    expect(await s.run("time_block_remove", { blockId: BLOCK })).toEqual({ outcome: "removed" });
    expect(s.sent.filter((r) => r.startsWith("DELETE"))).toHaveLength(1);
  });

  it("leaves a block with guests alone, and gives it up when asked to remove it", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    s.events.set(EVENT, { ...s.events.get(EVENT)!, attendees: [{ email: "colleague@example.com" }] });
    s.sent.length = 0;
    expect(await s.run("time_block_put", { ...base, title: "Other" })).toEqual({ outcome: "not_steward" });
    expect(await s.run("time_block_remove", { blockId: BLOCK })).toEqual({ outcome: "not_steward" });
    expect(s.sent.every((r) => r.startsWith("GET"))).toBe(true);
    expect(s.store.eventIds()).toEqual([]);
  });

  it("reports a block I deleted, without making it again", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    s.events.set(EVENT, { ...s.events.get(EVENT)!, status: "cancelled" });
    expect(await s.run("time_block_put", base)).toEqual({ outcome: "deleted" });
    s.events.delete(EVENT);
    expect(await s.run("time_block_put", base)).toEqual({ outcome: "deleted" });
  });

  it("reports each block's state and time", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    const other = "11111111-2222-4333-8444-555555555555";
    expect(await s.run("time_blocks_state", { blockIds: [BLOCK, other] })).toEqual({
      blocks: [
        { blockId: BLOCK, state: "active", start: base.start, end: base.end },
        { blockId: other, state: "absent" },
      ],
    });
    s.events.set(EVENT, { ...s.events.get(EVENT)!, status: "cancelled" });
    expect(await s.run("time_blocks_state", { blockIds: [BLOCK] })).toEqual({ blocks: [{ blockId: BLOCK, state: "deleted" }] });
  });

  it("names a grant without calendar write as a missing permission", async () => {
    await expect(setup({ status: 403 }).run("time_block_put", base)).rejects.toMatchObject({ category: "permission_denied" });
  });

  it("marks steward's blocks in calendar_events, and only those", async () => {
    const s = setup();
    await s.run("time_block_put", base);
    s.events.set("meeting", { id: "meeting", summary: "Meeting", start: { dateTime: base.start }, end: { dateTime: base.end } });
    const r = (await calendarTool(s.config, s.api, () => Date.parse(base.start), s.store.blockOf).handler({}, { sessionId: "s" })) as { events: { id: string; timeBlock?: string }[] };
    expect(r.events.map((e) => [e.id, e.timeBlock])).toEqual(expect.arrayContaining([[EVENT, BLOCK], ["meeting", undefined]]));
  });
});

describe("guarded Calendar transport", () => {
  type Cal = calendar_v3.Calendar;
  it.each([
    ["deleting an event steward didn't create", (c: Cal) => c.events.delete({ calendarId: "primary", eventId: "meeting1", sendUpdates: "none" })],
    ["inviting people on a create", (c: Cal) => c.events.insert({ calendarId: "primary", sendUpdates: "all", requestBody: {} })],
    ["creating on another calendar", (c: Cal) => c.events.insert({ calendarId: "boss@example.com", sendUpdates: "none", requestBody: {} })],
    ["moving an event", (c: Cal) => c.events.move({ calendarId: "primary", eventId: EVENT, destination: "x" })],
    ["sharing the calendar", (c: Cal) => c.acl.insert({ calendarId: "primary", requestBody: {} })],
    ["clearing the calendar", (c: Cal) => c.calendars.clear({ calendarId: "primary" })],
  ])("refuses %s with no network call, audited once", async (_n, call) => {
    const s = setup();
    s.store.add(BLOCK);
    const err: unknown = await call(s.client).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(toToolError(err).category).toBe(CALENDAR_GUARD_DENIED);
    expect(s.sent).toEqual([]);
    const rows = auditRows(s.db).filter((r) => r.reason === CALENDAR_GUARD_DENIED);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.detail).not.toMatch(/googleapis|meeting1|example/);
  });

  it("lets a list of another calendar through", async () => {
    const s = setup();
    await s.api.listEvents("en.dutch#holiday@group.v.calendar.google.com", "2026-12-29T00:00:00Z", "2026-12-30T00:00:00Z", "Europe/Amsterdam");
    expect(s.sent[0]).toMatch(/^GET https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/en\.dutch%23holiday%40group\.v\.calendar\.google\.com\/events\?/);
  });
});
