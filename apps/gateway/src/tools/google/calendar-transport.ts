import { calendar_v3 } from "@googleapis/calendar";
import { gateCalendarRequest } from "@steward/policy";
import type { OAuth2Client } from "google-auth-library";
import { gatedFetch } from "./guarded-fetch.js";

// The only module that builds a Calendar client. Every request it makes goes through the proved
// calendar guard (@steward/policy calendar-guard) first; see design D6 of add-task-management.
// src/guard-paths.test.ts fails the build if a Calendar client is built anywhere else.

export const CALENDAR_GUARD_DENIED = "calendar_guard_denied";

export interface CalendarGuardOptions {
  /** Events steward created: the only ones it may change or delete. Read on every request. */
  blockEventIds: () => string[];
  /** Called once per refused request, before it throws. */
  onDenied: (method: string, reason: string) => void;
  fetch?: typeof fetch;
}

/** The Calendar client, with every request routed through the guard. Token refreshes use the auth client's own transport. */
export function calendarClient(auth: OAuth2Client, { blockEventIds, onDenied, fetch }: CalendarGuardOptions): calendar_v3.Calendar {
  const fetchImplementation = gatedFetch({
    gate: (method, url) => gateCalendarRequest(method, url, blockEventIds()).reason,
    category: CALENDAR_GUARD_DENIED,
    message: "steward's calendar guard refused this Google Calendar request; nothing was changed.",
    onDenied,
    fetch,
  });
  return new calendar_v3.Calendar({ auth, fetchImplementation, retryConfig: { noResponseRetries: 0 } });
}
