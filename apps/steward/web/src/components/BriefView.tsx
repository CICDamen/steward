import type { Brief, BriefEvent } from "../types.js";

/** "2026-12-28T09:30:00+01:00" → "09:30" (times are already in steward's zone). */
export const hhmm = (iso: string) => iso.slice(11, 16);

function eventTime(e: BriefEvent) {
  return e.allDay ? "all day" : `${hhmm(e.start)}–${hhmm(e.end)}`;
}

const SOURCE_NAMES = { calendar: "Calendar", mail: "Gmail", chat: "Google Chat" } as const;

function Unavailable({ source }: { source: keyof typeof SOURCE_NAMES }) {
  return <p className="muted">{SOURCE_NAMES[source]} could not be read.</p>;
}

export function BriefView({ brief }: { brief: Brief }) {
  const failed = new Set(brief.sourceErrors);
  return (
    <article className="brief" aria-label={`Morning brief for ${brief.date}`}>
      <h2>Morning brief · {brief.date}</h2>

      <section>
        <h3>Today</h3>
        {failed.has("calendar") ? (
          <Unavailable source="calendar" />
        ) : brief.events.length === 0 ? (
          <p className="muted">Nothing on the calendar today.</p>
        ) : (
          <ul className="events">
            {brief.events.map((e) => (
              <li key={e.id} className={[e.conflict && "conflict", (e.declined || e.free) && "dim"].filter(Boolean).join(" ")}>
                <span className="time">{eventTime(e)}</span> <span className="title">{e.title}</span>
                {e.conflict && <span className="badge">conflict</span>}
                {e.declined && <span className="badge quiet">declined</span>}
              </li>
            ))}
          </ul>
        )}
        {!failed.has("calendar") && (
          <p>
            {brief.firstFreeBlock
              ? `First free block: ${hhmm(brief.firstFreeBlock.start)}–${hhmm(brief.firstFreeBlock.end)} (${brief.firstFreeBlock.minutes} min)`
              : "No free block of an hour today."}
          </p>
        )}
      </section>

      <section>
        <h3>Mail</h3>
        {failed.has("mail") ? (
          <Unavailable source="mail" />
        ) : brief.mail.length === 0 ? (
          <p className="muted">Nothing important.</p>
        ) : (
          <ul>
            {brief.mail.map((m, i) => (
              <li key={i}>
                <strong>{m.sender}</strong>: {m.gist}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Chat</h3>
        {failed.has("chat") ? (
          <Unavailable source="chat" />
        ) : brief.chat.length === 0 ? (
          <p className="muted">Nothing waiting.</p>
        ) : (
          <ul>
            {brief.chat.map((m, i) => (
              <li key={i}>
                <strong>{m.sender}</strong> in {m.space}: {m.gist}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>Pick up first</h3>
        <p>{brief.suggestion}</p>
      </section>
    </article>
  );
}
