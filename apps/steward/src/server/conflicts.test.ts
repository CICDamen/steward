import { parseConfig } from "@steward/config";
import type { CalendarEvent } from "@steward/shared";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import { CONFLICT_SESSION, checkConflicts } from "./conflicts.js";
import { openDb } from "./db.js";
import { createGatewayClient } from "./gateway.js";

const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
const NOW = Date.parse("2026-12-28T08:00:00+01:00");
const ev = (id: string, s: string, e: string): CalendarEvent => ({
  id, calendarId: "primary", title: `Secret meeting ${id}`, start: `2026-12-28T${s}:00+01:00`, end: `2026-12-28T${e}:00+01:00`,
  allDay: false, location: "", myResponse: "accepted", declined: false, free: false, videoCall: false, description: "", link: null,
});

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

/** fetch that refuses everything but the fake gateway, standing in for an unreachable model API. */
function gatewayOnlyFetch(gatewayUrl: string, refused: string[]): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(gatewayUrl)) {
      refused.push(url);
      return Promise.reject(new TypeError("fetch failed"));
    }
    return fetch(input, init);
  };
}

describe("conflict job", () => {
  it("pushes exactly once for a new pair across runs, and again for a newly added pair", async () => {
    let events = [ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30"), ev("c", "11:00", "12:00")];
    gw = await startFakeGateway({ calendar_events: () => ({ events }) });
    const refused: string[] = [];
    const deps = {
      db: openDb(":memory:"),
      config,
      now: () => NOW,
      gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN, fetch: gatewayOnlyFetch(gw.url, refused) }),
    };
    const first = await checkConflicts(deps);
    expect(first).toMatchObject({ status: "ok", newPairs: ["a|b"], pushed: true });
    const second = await checkConflicts(deps);
    expect(second).toMatchObject({ status: "ok", newPairs: [], pushed: false });
    expect(gw.pushes).toEqual(["calendar_conflict"]);

    events = [...events, ev("d", "11:30", "12:30")];
    expect((await checkConflicts(deps)).newPairs).toEqual(["c|d"]);
    expect(gw.pushes).toEqual(["calendar_conflict", "calendar_conflict"]);

    expect(gw.calls.every((c) => c.session === CONFLICT_SESSION && c.tool === "calendar_events")).toBe(true);
    expect(refused).toEqual([]); // nothing but the gateway was contacted: no model involved
  });

  it("notifies again on a new day", async () => {
    gw = await startFakeGateway({ calendar_events: () => ({ events: [ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30")] }) });
    let now = NOW;
    const deps = { db: openDb(":memory:"), config, now: () => now, gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }) };
    await checkConflicts(deps);
    now += 86_400_000;
    expect((await checkConflicts(deps)).pushed).toBe(true);
  });

  it("retries the push at the next check when sending failed", async () => {
    gw = await startFakeGateway({ calendar_events: () => ({ events: [ev("a", "09:00", "10:00"), ev("b", "09:30", "10:30")] }) });
    gw.pushStatus = 503;
    const deps = { db: openDb(":memory:"), config, now: () => NOW, gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }) };
    expect((await checkConflicts(deps)).pushed).toBe(false);
    gw.pushStatus = 200;
    expect((await checkConflicts(deps)).pushed).toBe(true);
  });

  it("reports a calendar error without pushing", async () => {
    gw = await startFakeGateway({
      calendar_events: () => {
        throw "auth_expired: Google access has expired or was revoked; it needs to be re-authorized.";
      },
    });
    const deps = { db: openDb(":memory:"), config, now: () => NOW, gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }) };
    expect(await checkConflicts(deps)).toMatchObject({ status: "calendar_error", reason: "auth_expired", pushed: false });
    expect(gw.pushes).toEqual([]);
  });

  it("treats an unreachable gateway as a calendar error", async () => {
    const deps = {
      db: openDb(":memory:"),
      config,
      now: () => NOW,
      gateway: createGatewayClient({ url: "http://127.0.0.1:1", callerToken: FAKE_TOKEN, timeoutMs: 2000 }),
    };
    expect(await checkConflicts(deps)).toMatchObject({ status: "calendar_error", reason: "gateway_unreachable" });
  });

  it("has no reason for a calendar result in an unexpected shape", async () => {
    gw = await startFakeGateway({ calendar_events: () => ({ nothing: true }) });
    const deps = { db: openDb(":memory:"), config, now: () => NOW, gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }) };
    expect(await checkConflicts(deps)).toMatchObject({ status: "calendar_error", reason: null });
  });
});
