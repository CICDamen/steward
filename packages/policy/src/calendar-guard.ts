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

/**
 * Checks one HTTP request to Google Calendar, given exactly as it will be sent: the method and the
 * full URL. `blockEventIds` are the events steward created, the only ones it may change or delete.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the gate denies everything while its contracts are in review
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
  return { verdict: "deny", reason: "not_on_allowlist", route: "unmatched", id: "" };
}
