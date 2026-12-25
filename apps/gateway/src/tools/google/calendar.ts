import type { StewardConfig } from "@steward/config";
import { addDays, formatInZone, localDate, startOfLocalDate } from "@steward/shared";
import { z } from "zod";
import { ToolError, defineTool } from "../../registry.js";
import type { CalendarApi, RawEvent } from "./adapters.js";
import { toToolError } from "./errors.js";
import { truncate } from "./text.js";

export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  /** ISO 8601 with offset for timed events; YYYY-MM-DD for all-day events. */
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  myResponse: "accepted" | "declined" | "tentative" | "needsAction";
  declined: boolean;
  /** Marked "free" (transparent) in Calendar: doesn't block time. */
  free: boolean;
  videoCall: boolean;
  description: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const when = z.string().refine((s) => DATE.test(s) || !Number.isNaN(Date.parse(s)), "expected YYYY-MM-DD or ISO 8601");

export const calendarInput = z
  .object({
    start: when.optional().describe("Window start: YYYY-MM-DD (local midnight) or ISO 8601 date-time. Default: start of today."),
    end: when.optional().describe("Window end (exclusive). Default: one day after start's date."),
  })
  .strict();

function toMs(s: string, tz: string): number {
  return DATE.test(s) ? startOfLocalDate(s, tz) : Date.parse(s);
}

const RESPONSES = new Set(["accepted", "declined", "tentative", "needsAction"]);

export function mapEvent(e: RawEvent, calendarId: string, tz: string, descMax: number): CalendarEvent | null {
  if (e.status === "cancelled") return null;
  const allDay = !!e.start?.date;
  const start = allDay ? e.start!.date! : e.start?.dateTime ? formatInZone(Date.parse(e.start.dateTime), tz) : null;
  const end = allDay ? (e.end?.date ?? e.start!.date!) : e.end?.dateTime ? formatInZone(Date.parse(e.end.dateTime), tz) : start;
  if (!start || !end) return null;
  const self = e.attendees?.find((a) => a.self);
  const resp = self?.responseStatus ?? "accepted"; // no attendee list: my own event
  const myResponse = (RESPONSES.has(resp) ? resp : "needsAction") as CalendarEvent["myResponse"];
  return {
    id: e.id ?? "",
    calendarId,
    title: e.summary ?? "(no title)",
    start,
    end,
    allDay,
    location: truncate(e.location, 200),
    myResponse,
    declined: myResponse === "declined",
    free: e.transparency === "transparent",
    videoCall: !!e.hangoutLink || !!e.conferenceData?.entryPoints?.some((p) => p.entryPointType === "video"),
    description: truncate(e.description, descMax),
  };
}

function sortKey(e: CalendarEvent, tz: string): number {
  return e.allDay ? startOfLocalDate(e.start, tz) : Date.parse(e.start);
}

export function calendarTool(config: StewardConfig, api: CalendarApi, now: () => number = Date.now) {
  const tz = config.timezone;
  const maxMs = config.google.calendarMaxWindowDays * 86_400_000;
  return defineTool({
    name: "calendar_events",
    description: `List my calendar events in a time window (default: today, ${tz}). Times are in ${tz}. Read-only.`,
    actionClass: "read",
    untrusted: true,
    input: calendarInput,
    handler: async (args) => {
      const startMs = args.start ? toMs(args.start, tz) : startOfLocalDate(localDate(now(), tz), tz);
      const endMs = args.end ? toMs(args.end, tz) : startOfLocalDate(addDays(localDate(startMs, tz), 1), tz);
      if (endMs <= startMs) throw new ToolError("invalid_window", "The window end must be after its start.");
      if (endMs - startMs > maxMs) {
        throw new ToolError(
          "window_too_large",
          `The window may span at most ${config.google.calendarMaxWindowDays} days.`,
        );
      }
      const timeMin = new Date(startMs).toISOString();
      const timeMax = new Date(endMs).toISOString();
      let events: CalendarEvent[] = [];
      try {
        for (const cal of config.google.calendars) {
          const raw = await api.listEvents(cal, timeMin, timeMax, tz);
          for (const e of raw) {
            const m = mapEvent(e, cal, tz, config.google.descriptionMaxChars);
            if (m) events.push(m);
          }
        }
      } catch (e) {
        throw toToolError(e);
      }
      events = events.sort((a, b) => sortKey(a, tz) - sortKey(b, tz));
      return { timezone: tz, start: formatInZone(startMs, tz), end: formatInZone(endMs, tz), events };
    },
  });
}
