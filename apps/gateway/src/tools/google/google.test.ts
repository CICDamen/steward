import { parseConfig } from "@steward/config";
import { describe, expect, it, vi } from "vitest";
import { auditRows, openDb } from "../../db.js";
import { createExecutor } from "../../executor.js";
import { ToolError, ToolRegistry } from "../../registry.js";
import { type CalendarApi, type ChatApi, GMAIL_METADATA_HEADERS, type GmailApi, gmailApi } from "./adapters.js";
import { calendarTool } from "./calendar.js";
import { chatTool } from "./chat.js";
import { toToolError } from "./errors.js";
import * as fx from "./fixtures.js";
import { mailTool } from "./mail.js";

const base = { gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } };
const config = parseConfig({ ...base, google: { chat: { selfUserId: fx.SELF } } });
const ctx = { sessionId: "test" };
const now = () => fx.NOW;

const fakeCalendar = (): Pick<CalendarApi, "listEvents"> & { listEvents: ReturnType<typeof vi.fn> } => ({
  listEvents: vi.fn(async () => fx.events),
});
const fakeGmail = (): GmailApi =>
  ({
    searchIds: vi.fn(async () => Object.keys(fx.mail)),
    getMetadata: vi.fn(async (id: string) => fx.mail[id]!),
  }) as Partial<GmailApi> as GmailApi;
const fakeChat = (): ChatApi => ({
  listSpaces: vi.fn(async () => fx.spaces),
  listMessagesSince: vi.fn(async (space: string) => fx.chatMessages[space] ?? []),
  lastReadTime: vi.fn(async (space: string) => fx.readState[space] ?? null),
});

describe("calendar_events", () => {
  it("returns today's events in order, in Amsterdam time, with flags", async () => {
    const api = fakeCalendar();
    const r = (await calendarTool(config, api, now).handler({}, ctx)) as { start: string; end: string; events: Record<string, unknown>[] };
    expect(api.listEvents).toHaveBeenCalledWith("primary", "2026-12-24T23:00:00.000Z", "2026-12-25T23:00:00.000Z", "Europe/Amsterdam");
    expect(r.start).toBe("2026-12-25T00:00:00+01:00");
    expect(r.events.map((e) => e.id)).toEqual(["e0", "e1", "e2", "e3"]); // cancelled dropped
    expect(r.events[0]).toMatchObject({ allDay: true, start: "2026-12-25", end: "2026-12-26" });
    expect(r.events[1]).toMatchObject({ title: "Standup", start: "2026-12-25T09:30:00+01:00", videoCall: true, myResponse: "accepted", link: "https://www.google.com/calendar/event?eid=e1" });
    expect(r.events[2]!.link).toBeNull();
    expect((r.events[1]!.description as string).length).toBeLessThanOrEqual(500);
    expect(r.events[2]).toMatchObject({ title: "Vendor pitch", declined: true, location: "Room 4" });
    expect(r.events[3]).toMatchObject({ free: true, myResponse: "tentative" });
  });

  it("refuses a window over the maximum without calling Google", async () => {
    const api = fakeCalendar();
    const tool = calendarTool(config, api, now);
    await expect(tool.handler({ start: "2026-12-25", end: "2027-01-25" }, ctx)).rejects.toMatchObject({
      category: "window_too_large",
    });
    await expect(tool.handler({ start: "2026-12-25", end: "2026-12-24" }, ctx)).rejects.toMatchObject({
      category: "invalid_window",
    });
    expect(api.listEvents).not.toHaveBeenCalled();
  });

  it("maps Google failures to safe categories", async () => {
    const api: Pick<CalendarApi, "listEvents"> = { listEvents: async () => Promise.reject({ response: { status: 401, data: { error: "invalid_grant" } } }) };
    await expect(calendarTool(config, api, now).handler({}, ctx)).rejects.toMatchObject({ category: "auth_expired" });
  });
});

describe("gmail_recent_important", () => {
  it("returns unread important mail from the window, newest first, without bodies", async () => {
    const api = fakeGmail();
    const r = (await mailTool(config, api, now).handler({}, ctx)) as { items: Record<string, unknown>[] };
    expect(api.searchIds).toHaveBeenCalledWith("is:unread is:important in:inbox newer_than:1d", 15);
    expect(r.items).toEqual([
      { from: "Ana <ana@example.com>", subject: "Q1 plan review", receivedAt: "2026-12-25T07:00:00+01:00", snippet: "Can you review the Q1 plan before Friday?", ref: "t1", link: "https://mail.google.com/mail/u/0/#all/t1" },
      { from: "billing@vendor.example", subject: "Invoice December", receivedAt: "2026-12-25T03:00:00+01:00", snippet: "Your invoice is attached", ref: "", link: null },
    ]);
  });

  it("only ever requests metadata format and never modifies mail", async () => {
    const get = vi.fn(async () => ({ data: fx.mail.m1 }));
    const list = vi.fn(async () => ({ data: { messages: [{ id: "m1" }] } }));
    const modify = vi.fn();
    const fakeClient = { users: { messages: { get, list, modify, trash: modify, batchModify: modify } } };
    const api = gmailApi(fakeClient as never);
    await mailTool(config, api, now).handler({}, ctx);
    expect(get).toHaveBeenCalledWith({ userId: "me", id: "m1", format: "metadata", metadataHeaders: GMAIL_METADATA_HEADERS });
    for (const [args] of get.mock.calls as unknown as [{ format: string }][]) expect(["full", "raw"]).not.toContain(args.format);
    expect(modify).not.toHaveBeenCalled();
  });
});

describe("chat_recent_mentions", () => {
  it("returns unread DMs and mentions of me, and nothing else", async () => {
    const api = fakeChat();
    const r = (await chatTool(config, api, now).handler({}, ctx)) as { items: Record<string, unknown>[]; mentionDetection: string };
    expect(r.items).toEqual([
      { sender: "Jo", space: "Direct message", direct: true, time: "2026-12-25T07:30:00+01:00", text: "Are we still on for 10?", unread: true, mentionsMe: false, ref: "spaces/dm1/messages/a", link: "https://chat.google.com/dm/dm1" },
      { sender: "Lee", space: "Team", direct: false, time: "2026-12-25T07:00:00+01:00", text: "@Me can you check the deploy?", unread: false, mentionsMe: true, ref: expect.stringMatching(/^spaces\/team\/messages\//), link: "https://chat.google.com/room/team?cls=11" },
    ]);
    expect(r.mentionDetection).toBe("on");
    expect(api.listMessagesSince).not.toHaveBeenCalledWith("spaces/stale", expect.anything(), expect.anything());
  });

  it("reports when mention detection is off", async () => {
    const r = (await chatTool(parseConfig(base), fakeChat(), now).handler({}, ctx)) as { items: unknown[]; mentionDetection: string };
    expect(r.mentionDetection).toMatch(/^off/);
    // Without the self id, mentions can't be detected and my own DM replies can't be told apart.
    expect(r.items.map((i) => (i as { mentionsMe: boolean }).mentionsMe)).toEqual([false, false]);
  });
});

describe("Google error mapping", () => {
  it.each([
    [{ response: { status: 401 } }, "auth_expired"],
    [{ message: "invalid_grant: Token has been expired or revoked." }, "auth_expired"],
    [{ response: { status: 403, data: { error: { message: "Request had insufficient authentication scopes." } } } }, "permission_denied"],
    [{ response: { status: 403, data: { error: { message: "Rate Limit Exceeded" } } } }, "rate_limited"],
    [{ response: { status: 429 } }, "rate_limited"],
    [{ response: { status: 503 } }, "unavailable"],
    [new Error("ECONNRESET"), "unavailable"],
  ])("maps %o to %s without leaking details", (input, category) => {
    const e = toToolError({ ...input, config: { headers: { Authorization: "Bearer ya29.secret" } } });
    expect(e).toBeInstanceOf(ToolError);
    expect(e.category).toBe(category);
    expect(e.message).not.toMatch(/ya29|Bearer|secret/);
  });
});

describe("no caching of Workspace content", () => {
  it("leaves only an audit record (with a hash) after reads", async () => {
    const db = openDb(":memory:");
    const registry = new ToolRegistry([
      mailTool(config, fakeGmail(), now),
      chatTool(config, fakeChat(), now),
      calendarTool(config, fakeCalendar(), now),
    ]);
    const exec = createExecutor({ db, registry, now, log: () => {} });
    for (const tool of ["gmail_recent_important", "chat_recent_mentions", "calendar_events"]) {
      expect((await exec.execute(tool, {}, "brief:2026-12-25")).ok).toBe(true);
    }
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const dump = tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join("\n");
    for (const secret of ["Q1 plan", "ana@example.com", "deploy", "Standup", "Vendor pitch", "Are we still on"]) {
      expect(dump).not.toContain(secret);
    }
    expect(auditRows(db).filter((r) => r.kind === "tool_call").map((r) => r.tainted)).toEqual([1, 1, 1]);
  });
});
