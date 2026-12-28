import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gateCalendarRequest } from "./index.js";

const C = "https://www.googleapis.com/calendar/v3/calendars/";
const P = `${C}primary/events`;
const Q = "?sendUpdates=none";
const BLOCK = "b10c0a1b2c";

describe("calendar-guard: request gate", () => {
  it.each([
    ["GET", `${P}?timeMin=2026-12-29T00%3A00%3A00Z&singleEvents=true`, "events_list", "primary"],
    ["GET", `${C}me%40example.com/events`, "events_list", "me%40example.com"],
    ["GET", `${C}en.dutch%23holiday%40group.v.calendar.google.com/events?maxResults=250`, "events_list", "en.dutch%23holiday%40group.v.calendar.google.com"],
    ["GET", `${P}/${BLOCK}`, "event_get", BLOCK],
    ["POST", `${P}${Q}`, "event_create", ""],
    ["PATCH", `${P}/${BLOCK}${Q}`, "event_update", BLOCK],
    ["DELETE", `${P}/${BLOCK}${Q}`, "event_delete", BLOCK],
  ])("allows %s %s", (method, url, route, id) => {
    expect(gateCalendarRequest(method, url, ["other1", BLOCK])).toEqual({ verdict: "allow", reason: "allowed", route, id });
  });

  it.each(["PATCH", "DELETE"])("denies %s on an event steward didn't create", (method) => {
    expect(gateCalendarRequest(method, `${P}/abc123${Q}`, [BLOCK])).toMatchObject({ verdict: "deny", reason: "not_a_steward_block" });
    expect(gateCalendarRequest(method, `${P}/${BLOCK}${Q}`, []).verdict).toBe("deny");
  });

  it.each([
    ["create, everyone told", "POST", `${P}?sendUpdates=all`],
    ["create, no sendUpdates", "POST", P],
    ["create, extra parameter", "POST", `${P}${Q}&sendNotifications=true`],
    ["create, repeated parameter", "POST", `${P}${Q}&sendUpdates=all`],
    ["change, everyone told", "PATCH", `${P}/${BLOCK}?sendUpdates=all`],
    ["delete, no sendUpdates", "DELETE", `${P}/${BLOCK}`],
  ])("denies a write that could notify someone: %s", (_n, method, url) => {
    expect(gateCalendarRequest(method, url, [BLOCK]).verdict).toBe("deny");
  });

  it.each([
    ["move", "POST", `${P}/${BLOCK}/move?destination=x`],
    ["import", "POST", `${P}/import`],
    ["quick add", "POST", `${P}/quickAdd?text=x`],
    ["watch", "POST", `${P}/watch`],
    ["access rule", "POST", `${C}primary/acl`],
    ["access rules read", "GET", `${C}primary/acl`],
    ["calendar delete", "DELETE", `${C}primary`],
    ["calendar clear", "POST", `${C}primary/clear`],
    ["calendar create", "POST", "https://www.googleapis.com/calendar/v3/calendars"],
    ["calendar list change", "PATCH", "https://www.googleapis.com/calendar/v3/users/me/calendarList/x"],
    ["batch", "POST", "https://www.googleapis.com/batch/calendar/v3"],
    ["replace", "PUT", `${P}/${BLOCK}${Q}`],
    ["one event on another calendar", "GET", `${C}boss%40example.com/events/${BLOCK}`],
  ])("denies the other endpoint: %s", (_n, method, url) => {
    expect(gateCalendarRequest(method, url, [BLOCK]).verdict).toBe("deny");
  });

  it.each([
    ["another calendar", "POST", `${C}boss%40example.com/events${Q}`],
    ["my address instead of primary", "DELETE", `${C}me%40example.com/events/${BLOCK}${Q}`],
    ["encoded separator", "DELETE", `${P}/${BLOCK}%2Fx${Q}`],
    ["dot segments", "PATCH", `${P}/../../boss/events/${BLOCK}${Q}`],
    ["trailing segment", "DELETE", `${P}/${BLOCK}/${Q}`],
    ["empty ID", "DELETE", `${P}/${Q}`],
    ["fragment", "DELETE", `${P}/${BLOCK}${Q}#x`],
    ["uppercase ID", "DELETE", `${P}/${BLOCK.toUpperCase()}${Q}`],
    ["dots in a list", "GET", `${C}../events`],
    ["encoded dots in a list", "GET", `${C}%2e%2E/events`],
    ["encoded slash in a list", "GET", `${C}a%2Fb/events`],
    ["other host", "GET", "https://www.googleapis.com.evil.example/calendar/v3/calendars/primary/events"],
    ["plain http", "POST", `http://www.googleapis.com/calendar/v3/calendars/primary/events${Q}`],
    ["lowercase method", "delete", `${P}/${BLOCK}${Q}`],
  ])("denies a path trick: %s", (_n, method, url) => {
    expect(gateCalendarRequest(method, url, [BLOCK, BLOCK.toUpperCase(), "", "x"]).verdict).toBe("deny");
  });
});

describe("calendar-guard: properties", () => {
  const piece = fc.constantFrom(C, P, "/", "primary", "events", BLOCK, "abc", "..", "%2F", "%40", "?", Q, "sendUpdates=all", "&", "#", "acl", "Z");
  const url = fc.oneof(fc.array(piece, { maxLength: 6 }).map((p) => p.join("")), fc.array(piece, { maxLength: 4 }).map((p) => P + p.join("")));
  const method = fc.constantFrom("GET", "POST", "PATCH", "DELETE", "PUT", "get", "OPTIONS");

  it("C1 to C4: an allowed request survives URL parsing unchanged, and every write is on a steward block or a create", () => {
    fc.assert(
      fc.property(method, url, fc.subarray([BLOCK, "abc"]), (m, u, ids) => {
        const d = gateCalendarRequest(m, u, ids);
        if (d.verdict !== "allow") return;
        const parsed = new URL(u);
        expect(parsed.origin).toBe("https://www.googleapis.com");
        const path = parsed.pathname.slice("/calendar/v3/calendars/".length);
        expect(path).toBe(d.route === "events_list" ? `${d.id}/events` : d.route === "event_create" ? "primary/events" : `primary/events/${d.id}`);
        if (m === "GET") return;
        expect(parsed.search).toBe(Q);
        if (m !== "POST") expect(ids).toContain(d.id);
      }),
      { numRuns: 5000 },
    );
  });
});
