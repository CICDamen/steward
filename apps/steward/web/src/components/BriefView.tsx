import type { ReactNode } from "react";
import { CalendarIcon, ChatIcon, ChevronDownIcon, MailIcon, SunIcon, type Tone } from "../icons.js";
import { link } from "../links.js";
import { useWide } from "../ui-prefs.js";
import type { Brief, BriefEvent } from "../types.js";
import { LargeTitle } from "../topbar.js";

/** "2026-12-28T09:30:00+01:00" → "09:30" (times are already in steward's zone). */
export const hhmm = (iso: string) => iso.slice(11, 16);

/** 45 → "45 min", 60 → "1 h", 90 → "1 h 30 min". */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** "2026-12-28" → "Monday 28 December". */
export function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    Date.UTC(y, m - 1, d),
  );
}

const localDay = (ms: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(ms);

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

/** The day view in Google Calendar for "2026-12-28". */
export const calendarDayUrl = (date: string) => `https://calendar.google.com/calendar/r/day/${date.replaceAll("-", "/")}`;

/** Text that opens something in Gmail, Google Calendar or Google Chat, or plain text without a link. */
export function AppLink({ href, app, children }: { href: string | null | undefined; app: string; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <a className="app-link" href={href} target="_blank" rel="noopener noreferrer" title={`Open in ${app}`}>
      {children}
    </a>
  );
}

/** A section's count; a zero fades back, so an empty section doesn't draw the eye. */
export const Count = ({ n }: { n: number }) => <span className={n === 0 ? "brief-count zero" : "brief-count"}>{n}</span>;

export const EventTitle = ({ e }: { e: { title: string; link?: string | null } }) => (
  <AppLink href={e.link} app="Google Calendar">
    {e.title}
  </AppLink>
);

type Row =
  | { kind: "event"; e: BriefEvent; at: number }
  | { kind: "free"; start: string; end: string; minutes: number; at: number }
  | { kind: "now"; at: number };

/** Timed events in start order, with the free block and (on the brief's own day) a now marker slotted in. */
export function agendaRows(brief: Brief, now: number): Row[] {
  const rows: Row[] = brief.events
    .filter((e) => !e.allDay)
    .map((e) => ({ kind: "event" as const, e, at: Date.parse(e.start) }));
  const f = brief.firstFreeBlock;
  if (f) rows.push({ kind: "free", ...f, at: Date.parse(f.start) });
  rows.sort((a, b) => a.at - b.at || (a.kind === "free" ? 1 : -1));
  const first = rows.find((r) => r.kind === "event");
  const today = localDay(now, brief.timezone) === brief.date;
  if (today && first && first.at < now && rows.some((r) => r.at > now)) {
    rows.splice(
      rows.findIndex((r) => r.at > now),
      0,
      { kind: "now", at: now },
    );
  }
  return rows;
}

function EventRow({ e, date, past, today }: { e: BriefEvent; date: string; past: boolean; today: boolean }) {
  const startsEarlier = e.start.slice(0, 10) < date;
  const endsLater = e.end.slice(0, 10) > date;
  const state = e.declined ? "declined" : past ? "past" : e.conflict ? "conflict" : e.free ? "free" : undefined;
  const meta = [duration(minutesBetween(e.start, e.end)), e.location].filter(Boolean).join(" · ");
  return (
    <li className="agenda-item" data-state={state}>
      <div className="agenda-time">
        <time className="start" dateTime={e.start}>
          {startsEarlier ? "earlier" : hhmm(e.start)}
        </time>
        <span className="sr-only"> to </span>
        <time className="end" dateTime={e.end}>
          {endsLater ? "tomorrow" : hhmm(e.end)}
        </time>
      </div>
      <div className="agenda-body">
        <span className="agenda-title">
          <EventTitle e={e} />
        </span>
        <span className="agenda-meta">
          {meta}
          {/* The conflicts page always shows today, so an older brief has nothing to link to. */}
          {e.conflict &&
            (today ? (
              <a className="badge" href="/conflicts" onClick={link} title="See today's conflicts">
                conflict
              </a>
            ) : (
              <span className="badge">conflict</span>
            ))}
          {e.declined && <span className="badge soft">declined</span>}
          {e.free && !e.declined && <span className="badge soft">free</span>}
        </span>
      </div>
    </li>
  );
}

const SOURCE_NAMES = { calendar: "Calendar", mail: "Gmail", chat: "Google Chat" } as const;

function Unavailable({ source }: { source: keyof typeof SOURCE_NAMES }) {
  return <p className="brief-empty failed">{SOURCE_NAMES[source]} could not be read.</p>;
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

function Person({ name, sub, gist, link, app }: { name: string; sub?: string; gist: string; link: string | null | undefined; app: string }) {
  return (
    <li>
      <span className="avatar" aria-hidden="true">
        {initial(name)}
      </span>
      <div>
        <span className="who">
          <strong>
            <AppLink href={link} app={app}>
              {name}
            </AppLink>
          </strong>
          {sub && <span className="muted"> in {sub}</span>}
        </span>
        <p className="gist">{gist}</p>
      </div>
    </li>
  );
}

/**
 * Calendar, mail or chat as one row of a folded card: closed, it previews what's there; a tap lists it.
 * It starts open when asked (on wide windows, where there is room). An empty or unreadable source
 * stays a dimmed row that doesn't open, so the page keeps its shape.
 */
function SourceFold({ icon, tone, title, app, href, failed, empty, count, preview, open, children }: {
  icon: ReactNode;
  tone: Tone;
  title: string;
  app: string;
  href: string;
  failed: ReactNode;
  empty: string;
  count: number;
  preview: string;
  open: boolean;
  children: ReactNode;
}) {
  const head = (extra: ReactNode) => (
    <h3>
      <span className="brief-section-icon" data-tone={tone}>
        {icon}
      </span>
      {title}
      {extra}
    </h3>
  );
  if (failed || count === 0) {
    return (
      <section className="brief-section fold-static" data-state={failed ? "failed" : "empty"}>
        {head(failed || <p className="brief-empty">{empty}</p>)}
      </section>
    );
  }
  return (
    <details className="brief-section fold-section" open={open}>
      <summary>
        {head(
          <>
            <span className="fold-preview">{preview}</span>
            <span className="brief-count">{count}</span>
            <span className="fold-chevron" aria-hidden="true">
              <ChevronDownIcon />
            </span>
          </>,
        )}
      </summary>
      {children}
      <p className="fold-open-app">
        <AppLink href={href} app={app}>
          Open in {app}
        </AppLink>
      </p>
    </details>
  );
}

/**
 * What the folded calendar row says: the event under way or next to come, else the free block, else the all-day events.
 * On an older brief nothing has passed yet, so its first event leads.
 */
export function calendarPreview(brief: Brief, now: number): string {
  const today = localDay(now, brief.timezone) === brief.date;
  const next = brief.events
    .filter((e) => !e.allDay && !e.declined && !(today && Date.parse(e.end) <= now))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (next) {
    if (today && Date.parse(next.start) <= now) return `Now ${next.title}`;
    // An event carried over from the night before has no start time on this day.
    return next.start.slice(0, 10) < brief.date ? `Next ${next.title}` : `Next ${hhmm(next.start)} ${next.title}`;
  }
  const f = brief.firstFreeBlock;
  if (f) return `Free until ${hhmm(f.end)}`;
  const allDay = brief.events.filter((e) => e.allDay);
  const accepted = allDay.filter((e) => !e.declined);
  return (accepted.length > 0 ? accepted : allDay).map((e) => e.title).join(" · ");
}

/** All-day events fold into one line, so the timed agenda leads; a tap lists them all. */
function AllDay({ events }: { events: Brief["events"] }) {
  const accepted = events.filter((e) => !e.declined);
  const preview = (accepted.length > 0 ? accepted : events).map((e) => e.title).join(" · ");
  return (
    <details className="all-day">
      <summary>
        <span className="all-day-count">{events.length}</span>
        <span className="all-day-label">All day</span>
        <span className="all-day-preview">{preview}</span>
        <span className="fold-chevron" aria-hidden="true">
          <ChevronDownIcon />
        </span>
      </summary>
      <ul aria-label="All day">
        {events.map((e) => (
          <li key={e.id} data-state={e.declined ? "declined" : undefined}>
            <EventTitle e={e} />
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The morning brief. On a phone its sources start folded, so the day fits on one screen; on a wide
 * window they start open, since there is room and the brief is read through once. `wide` overrides the window.
 */
export function BriefView({ brief, now = Date.now(), wide }: { brief: Brief; now?: number; wide?: boolean }) {
  const wideWindow = useWide();
  const open = wide ?? wideWindow;
  const failed = new Set(brief.sourceErrors);
  const allDay = brief.events.filter((e) => e.allDay);
  const rows = agendaRows(brief, now);
  const today = localDay(now, brief.timezone) === brief.date;
  return (
    <article className="brief" aria-label={`Morning brief for ${longDate(brief.date)}`}>
      <header className="brief-head">
        <p className="eyebrow">
          <SunIcon /> Morning brief
        </p>
        <LargeTitle>{longDate(brief.date)}</LargeTitle>
        <p className="brief-generated">Ready at {hhmm(brief.generatedAt)}</p>
      </header>

      <section className="brief-callout">
        <h3>Pick up first</h3>
        <p>{brief.suggestion}</p>
      </section>

      <div className="fold-group">
        <SourceFold
          icon={<CalendarIcon />}
          tone="blue"
          title="Today"
          app="Google Calendar"
          href={calendarDayUrl(brief.date)}
          failed={failed.has("calendar") && <Unavailable source="calendar" />}
          empty="Nothing on the calendar today."
          count={brief.events.length}
          preview={calendarPreview(brief, now)}
          open={open}
        >
          {allDay.length > 0 && <AllDay events={allDay} />}
          {rows.length > 0 && (
            <ol className="agenda">
              {rows.map((r) =>
                r.kind === "event" ? (
                  <EventRow key={r.e.id} e={r.e} date={brief.date} past={today && Date.parse(r.e.end) <= now} today={today} />
                ) : r.kind === "free" ? (
                  <li key="free" className="agenda-item" data-state="open">
                    <div className="agenda-time">
                      <time className="start" dateTime={r.start}>
                        {hhmm(r.start)}
                      </time>
                    </div>
                    <div className="agenda-body">
                      <span className="agenda-title">Free until {hhmm(r.end)}</span>
                      <span className="agenda-meta">{duration(r.minutes)} · your first free block</span>
                    </div>
                  </li>
                ) : (
                  <li key="now" className="agenda-now">
                    <span className="sr-only">Now</span>
                  </li>
                ),
              )}
            </ol>
          )}
          {!brief.firstFreeBlock && <p className="brief-empty">No free block of an hour today.</p>}
        </SourceFold>
        <SourceFold
          icon={<MailIcon />}
          tone="red"
          title="Mail"
          app="Gmail"
          href="https://mail.google.com/mail/u/0/#inbox"
          failed={failed.has("mail") && <Unavailable source="mail" />}
          empty="Nothing important."
          count={brief.mail.length}
          preview={[...new Set(brief.mail.map((m) => m.sender))].join(", ")}
          open={open}
        >
          <ul className="people">
            {brief.mail.map((m, i) => (
              <Person key={i} name={m.sender} gist={m.gist} link={m.link} app="Gmail" />
            ))}
          </ul>
        </SourceFold>
        <SourceFold
          icon={<ChatIcon />}
          tone="green"
          title="Chat"
          app="Google Chat"
          href="https://chat.google.com/"
          failed={failed.has("chat") && <Unavailable source="chat" />}
          empty="Nothing waiting."
          count={brief.chat.length}
          preview={[...new Set(brief.chat.map((m) => m.sender))].join(", ")}
          open={open}
        >
          <ul className="people">
            {brief.chat.map((m, i) => (
              <Person key={i} name={m.sender} sub={m.space} gist={m.gist} link={m.link} app="Google Chat" />
            ))}
          </ul>
        </SourceFold>
      </div>
    </article>
  );
}
