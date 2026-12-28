// Steward calendar guard: the pure check on every request the gateway sends to Google Calendar.
// The gateway's token can change any event on calendars I own, so this check, not Google's scope,
// is what limits steward to its own time blocks. Contracts are LemmaScript annotations (//@)
// proved with Dafny; see README.md.
//
// Contracts repeat string literals and character ranges instead of calling the implementation's
// helpers, so a bug in a helper can't hide inside the spec.

export type CalendarRoute = "events_list" | "event_get" | "event_create" | "event_update" | "event_delete" | "unmatched";

export type CalendarGateReason = "allowed" | "method_not_allowed" | "not_on_allowlist" | "not_a_steward_block";

export interface CalendarGateDecision {
  verdict: "allow" | "deny";
  reason: CalendarGateReason;
  /** The allowlisted endpoint the request matched, or "unmatched" when denied. */
  route: CalendarRoute;
  /** The calendar ID as written in the URL for a list, the event ID for one event, or "" otherwise. */
  id: string;
}

/** Whether a UTF-16 code unit is allowed in the ID of a Google Calendar event: [a-v0-9]. */
export function isEventIdCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 97 && c <= 118);
}

/** Whether a code unit is allowed in a calendar ID as written in a URL: [A-Za-z0-9_.%-]. */
export function isCalendarIdCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 46 || c === 95 || c === 37;
}

/** The end of the run of event ID characters in `s` that starts at index i. */
export function eventIdRunEnd(s: string, i: number): number {
  //@ type i nat
  //@ requires i <= s.length
  //@ decreases s.length - i
  //@ ensures i <= \result && \result <= s.length
  //@ ensures forall(j: nat, i <= j && j < \result ==> ((s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) || (s.charCodeAt(j) >= 97 && s.charCodeAt(j) <= 118)))
  if (i >= s.length) return s.length;
  if (!isEventIdCode(s.charCodeAt(i))) return i;
  return eventIdRunEnd(s, i + 1);
}

/** The end of the run of calendar ID characters in `s` that starts at index i. */
export function calendarIdRunEnd(s: string, i: number): number {
  //@ type i nat
  //@ requires i <= s.length
  //@ decreases s.length - i
  //@ ensures i <= \result && \result <= s.length
  //@ ensures forall(j: nat, i <= j && j < \result ==> ((s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) || (s.charCodeAt(j) >= 65 && s.charCodeAt(j) <= 90) || (s.charCodeAt(j) >= 97 && s.charCodeAt(j) <= 122) || s.charCodeAt(j) === 45 || s.charCodeAt(j) === 46 || s.charCodeAt(j) === 95 || s.charCodeAt(j) === 37))
  if (i >= s.length) return s.length;
  if (!isCalendarIdCode(s.charCodeAt(i))) return i;
  return calendarIdRunEnd(s, i + 1);
}

/** The event ID `s` starts with, or "" when it starts with none. */
export function leadingEventId(s: string): string {
  //@ ensures forall(j: nat, j < \result.length ==> ((\result.charCodeAt(j) >= 48 && \result.charCodeAt(j) <= 57) || (\result.charCodeAt(j) >= 97 && \result.charCodeAt(j) <= 118)))
  const n = eventIdRunEnd(s, 0);
  if (n <= 0 || n > s.length) return "";
  return s.slice(0, n);
}

/** The calendar ID `s` starts with, or "" when it starts with none. */
export function leadingCalendarId(s: string): string {
  //@ ensures forall(j: nat, j < \result.length ==> ((\result.charCodeAt(j) >= 48 && \result.charCodeAt(j) <= 57) || (\result.charCodeAt(j) >= 65 && \result.charCodeAt(j) <= 90) || (\result.charCodeAt(j) >= 97 && \result.charCodeAt(j) <= 122) || \result.charCodeAt(j) === 45 || \result.charCodeAt(j) === 46 || \result.charCodeAt(j) === 95 || \result.charCodeAt(j) === 37))
  const n = calendarIdRunEnd(s, 0);
  if (n <= 0 || n > s.length) return "";
  return s.slice(0, n);
}

/** Some entry of `ids` from index i on equals `id`. */
export function hasBlockIdFrom(ids: string[], id: string, i: number): boolean {
  //@ type i nat
  //@ decreases ids.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < ids.length && ids[j] === id)
  if (i >= ids.length) return false;
  if (ids[i] === id) return true;
  return hasBlockIdFrom(ids, id, i + 1);
}

function denyCalendar(reason: CalendarGateReason): CalendarGateDecision {
  return { verdict: "deny", reason: reason, route: "unmatched", id: "" };
}

function allowCalendar(route: CalendarRoute, id: string): CalendarGateDecision {
  return { verdict: "allow", reason: "allowed", route: route, id: id };
}

/** Whether a calendar ID could be read as a step in the path: ".", "..", or an encoded dot or slash. */
export function isPathTrick(id: string): boolean {
  return id === "." || id.includes("..") || id.includes("%2e") || id.includes("%2E") || id.includes("%2f") || id.includes("%2F");
}

/**
 * Checks one HTTP request to Google Calendar, given exactly as it will be sent: the method and the
 * full URL. `blockEventIds` are the events steward created, the only ones it may change or delete.
 */
export function gateCalendarRequest(method: string, url: string, blockEventIds: string[]): CalendarGateDecision {
  // C1: an allowed request matched one allowlisted route, and "allowed" is the reason of exactly those.
  //@ ensures \result.verdict === "allow" ==> \result.route !== "unmatched"
  //@ ensures \result.verdict === "allow" <==> \result.reason === "allowed"
  // C1: only GET, POST, PATCH and DELETE are ever allowed, and each has its own routes.
  //@ ensures \result.verdict === "allow" && method === "GET" ==> \result.route === "events_list" || \result.route === "event_get"
  //@ ensures \result.verdict === "allow" && method !== "GET" ==> (method === "POST" && \result.route === "event_create") || (method === "PATCH" && \result.route === "event_update") || (method === "DELETE" && \result.route === "event_delete")
  // C1: a list is GET on one calendar's events, optionally with a query string.
  //@ ensures \result.verdict === "allow" && \result.route === "events_list" ==> method === "GET" && (url === "https://www.googleapis.com/calendar/v3/calendars/" + \result.id + "/events" || url.startsWith("https://www.googleapis.com/calendar/v3/calendars/" + \result.id + "/events?"))
  // C1: the calendar ID is non-empty and only [A-Za-z0-9_.%-], with no dot segment and no encoded dot or slash.
  //@ ensures \result.verdict === "allow" && \result.route === "events_list" ==> \result.id.length > 0 && \result.id !== "." && !\result.id.includes("..") && !\result.id.includes("%2e") && !\result.id.includes("%2E") && !\result.id.includes("%2f") && !\result.id.includes("%2F")
  //@ ensures \result.verdict === "allow" && \result.route === "events_list" ==> forall(j: nat, j < \result.id.length ==> ((\result.id.charCodeAt(j) >= 48 && \result.id.charCodeAt(j) <= 57) || (\result.id.charCodeAt(j) >= 65 && \result.id.charCodeAt(j) <= 90) || (\result.id.charCodeAt(j) >= 97 && \result.id.charCodeAt(j) <= 122) || \result.id.charCodeAt(j) === 45 || \result.id.charCodeAt(j) === 46 || \result.id.charCodeAt(j) === 95 || \result.id.charCodeAt(j) === 37))
  // C1: one event is read only from my primary calendar, with no query string.
  //@ ensures \result.verdict === "allow" && \result.route === "event_get" ==> method === "GET" && url === "https://www.googleapis.com/calendar/v3/calendars/primary/events/" + \result.id
  // C1: an event ID is non-empty and only [a-v0-9], so it can't carry "/", "%", ".", "?" or "#".
  //@ ensures \result.verdict === "allow" && (\result.route === "event_get" || \result.route === "event_update" || \result.route === "event_delete") ==> \result.id.length > 0 && forall(j: nat, j < \result.id.length ==> ((\result.id.charCodeAt(j) >= 48 && \result.id.charCodeAt(j) <= 57) || (\result.id.charCodeAt(j) >= 97 && \result.id.charCodeAt(j) <= 118)))
  // C2: every allowed write is on my primary calendar's events.
  //@ ensures \result.verdict === "allow" && method !== "GET" ==> url.startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events")
  // C2 and C4: a create is exactly this address.
  //@ ensures \result.verdict === "allow" && method === "POST" ==> url === "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none"
  // C3 and C4: a change or delete is exactly the address of an event steward created, and the ID reported is that event's.
  //@ ensures \result.verdict === "allow" && (method === "PATCH" || method === "DELETE") ==> exists(k: nat, k < blockEventIds.length && blockEventIds[k] === \result.id) && url === "https://www.googleapis.com/calendar/v3/calendars/primary/events/" + \result.id + "?sendUpdates=none"
  if (method === "POST") {
    if (url === "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none") return allowCalendar("event_create", "");
    return denyCalendar("not_on_allowlist");
  }
  const eventPrefix = "https://www.googleapis.com/calendar/v3/calendars/primary/events/";
  const eventRest = url.startsWith(eventPrefix) ? url.slice(eventPrefix.length) : "";
  const eventId = leadingEventId(eventRest);
  if (method === "PATCH" || method === "DELETE") {
    if (eventId === "" || url !== eventPrefix + eventId + "?sendUpdates=none") return denyCalendar("not_on_allowlist");
    if (!hasBlockIdFrom(blockEventIds, eventId, 0)) return denyCalendar("not_a_steward_block");
    return allowCalendar(method === "PATCH" ? "event_update" : "event_delete", eventId);
  }
  if (method === "GET") {
    if (eventId !== "" && url === eventPrefix + eventId) return allowCalendar("event_get", eventId);
    const calendarPrefix = "https://www.googleapis.com/calendar/v3/calendars/";
    const calendarRest = url.startsWith(calendarPrefix) ? url.slice(calendarPrefix.length) : "";
    const calendarId = leadingCalendarId(calendarRest);
    if (calendarId === "" || isPathTrick(calendarId)) return denyCalendar("not_on_allowlist");
    if (url === calendarPrefix + calendarId + "/events" || url.startsWith(calendarPrefix + calendarId + "/events?")) {
      return allowCalendar("events_list", calendarId);
    }
    return denyCalendar("not_on_allowlist");
  }
  return denyCalendar("method_not_allowed");
}
