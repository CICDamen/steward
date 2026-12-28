/** Event shape returned by the gateway's `calendar_events` tool. */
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
  /** Opens the event in Google Calendar; null when Google gives none. */
  link: string | null;
}

export interface Conflict {
  /** Stable key for deduplication: the two event ids, sorted, joined by "|". */
  pairKey: string;
  a: CalendarEvent;
  b: CalendarEvent;
}

export interface FreeBlock {
  start: number;
  end: number;
  minutes: number;
}

/** Events that occupy time: timed, not declined, not marked free. */
export function blocksTime(e: CalendarEvent): boolean {
  return !e.allDay && !e.declined && !e.free;
}

function span(e: CalendarEvent): [number, number] {
  return [Date.parse(e.start), Date.parse(e.end)];
}

/**
 * Pairs of time-blocking events that overlap. Touching events (one ends when the next starts)
 * do not conflict. The same event listed by two calendars is counted once.
 */
export function findConflicts(events: readonly CalendarEvent[]): Conflict[] {
  const seen = new Set<string>();
  const busy = events
    .filter(blocksTime)
    .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
    .map((e) => ({ e, s: span(e) }))
    .filter(({ s }) => s[1] > s[0])
    .sort((x, y) => x.s[0] - y.s[0] || x.s[1] - y.s[1] || (x.e.id < y.e.id ? -1 : 1));
  const out: Conflict[] = [];
  for (let i = 0; i < busy.length; i++) {
    for (let j = i + 1; j < busy.length && busy[j]!.s[0] < busy[i]!.s[1]; j++) {
      const [a, b] = [busy[i]!.e, busy[j]!.e];
      out.push({ pairKey: [a.id, b.id].sort().join("|"), a, b });
    }
  }
  return out;
}

/**
 * The first gap of at least `minMinutes` between `from` and `to` (epoch ms) that no
 * time-blocking event covers, or null if there is none.
 */
export function firstFreeBlock(
  events: readonly CalendarEvent[],
  from: number,
  to: number,
  minMinutes: number,
): FreeBlock | null {
  const need = minMinutes * 60_000;
  const busy = events
    .filter(blocksTime)
    .map(span)
    .filter(([s, e]) => e > s && e > from && s < to)
    .sort((x, y) => x[0] - y[0]);
  let cursor = from;
  for (const [s, e] of busy) {
    const gapEnd = Math.min(s, to);
    if (gapEnd - cursor >= need) return { start: cursor, end: gapEnd, minutes: Math.floor((gapEnd - cursor) / 60_000) };
    cursor = Math.max(cursor, e);
  }
  return to - cursor >= need ? { start: cursor, end: to, minutes: Math.floor((to - cursor) / 60_000) } : null;
}
