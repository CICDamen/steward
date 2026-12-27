import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { type AuditEvent, type WindowName, appendPage, filtersFromSearch, upsertLive, windowSince } from "../../audit.js";
import { reasonText } from "../../audit-reasons.js";
import { navigate } from "../../links.js";
import { WindowPicker } from "./Overview.js";
import { EventRow, useAuditStream } from "./parts.js";

/** Refusals grouped by reason, largest group first. */
export function groupRefusals(events: AuditEvent[]): { reason: string; events: AuditEvent[] }[] {
  const groups = new Map<string, AuditEvent[]>();
  for (const e of events) {
    const k = e.reason ?? "unknown";
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return [...groups.entries()].map(([reason, list]) => ({ reason, events: list })).sort((a, b) => b.events.length - a.events.length);
}

const SOURCE: Record<string, string> = { gateway: "gateway policy", app: "steward app" };

export function RefusalsView({ events, withDate, capped }: { events: AuditEvent[]; withDate: boolean; capped: boolean }) {
  if (events.length === 0) return <p className="quiet">No refusals in this window. Everything the agent tried was allowed.</p>;
  const groups = groupRefusals(events);
  return (
    <>
      <ul className="reason-summary">
        {groups.map((g) => (
          <li key={g.reason}>
            <a href={`#r-${g.reason}`}>
              <span className="count">{g.events.length}</span>
              {reasonText(g.reason)}
            </a>
          </li>
        ))}
      </ul>
      {capped && <p className="muted">Showing the most recent {events.length} refusals.</p>}
      {groups.map((g) => (
        <section key={g.reason} id={`r-${g.reason}`} className="reason-group">
          <h3>
            {reasonText(g.reason)} <code>{g.reason}</code> <span className="count">{g.events.length}</span>
          </h3>
          <p className="muted small">Recorded by {[...new Set(g.events.map((e) => SOURCE[e.source]))].join(" and ")}</p>
          <ul className="events">
            {g.events.map((e) => (
              <EventRow key={e.id} e={e} withDate={withDate} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

const MAX_PAGES = 5;

export function Refusals({ search }: { search: string }) {
  const w = filtersFromSearch(search).window;
  const window: WindowName = w === "all" ? "7d" : w;
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [capped, setCapped] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setEvents(null);
    void (async () => {
      try {
        let list: AuditEvent[] = [];
        let cursor: string | null = null;
        for (let i = 0; i < MAX_PAGES; i++) {
          const q = new URLSearchParams({ refusal: "1", limit: "200", since: windowSince(window, Date.now())! });
          if (cursor) q.set("cursor", cursor);
          const p = await api.auditEvents(q.toString());
          list = appendPage(list, p.events);
          cursor = p.next;
          if (!cursor) break;
        }
        if (live) {
          setEvents(list);
          setCapped(cursor !== null);
        }
      } catch (e) {
        if (live) setProblem((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [window]);

  useAuditStream((e) => {
    if (e.refusal) setEvents((list) => (list ? upsertLive(list, e) : list));
  });

  return (
    <>
      <div className="toolbar">
        <WindowPicker value={window} onChange={(v) => navigate(`/activity/refusals?window=${v}`, true)} />
      </div>
      {problem ? (
        <p className="notice">Refusals couldn't be loaded: {problem}</p>
      ) : events === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <RefusalsView events={events} withDate={window !== "today"} capped={capped} />
      )}
    </>
  );
}
