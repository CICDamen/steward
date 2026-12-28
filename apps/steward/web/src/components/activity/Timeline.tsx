import { useCallback, useEffect, useState } from "react";
import { api } from "../../api.js";
import {
  type AuditEvent,
  type AuditEventType,
  type Decision,
  DEFAULT_TYPES,
  type Filters,
  TYPE_LABELS,
  apiQuery,
  appendPage,
  filtersFromSearch,
  filtersToSearch,
  matches,
  upsertLive,
} from "../../audit.js";
import { navigate } from "../../links.js";
import { EventRow, useAuditStream } from "./parts.js";

const DECISIONS: [Decision, string][] = [
  ["allow", "Allowed"],
  ["deny", "Denied"],
  ["needs_approval", "Needs approval"],
  ["reject", "Rejected"],
];
const WINDOWS: [Filters["window"], string][] = [
  ["all", "All time"],
  ["today", "Today"],
  ["7d", "7 days"],
  ["30d", "30 days"],
];

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

/** Count of filters that narrow the list, for the collapsed "Filters" button. */
export function activeCount(f: Filters): number {
  return f.types.length + f.decision.length + (f.tool ? 1 : 0) + (f.session ? 1 : 0) + (f.refusal ? 1 : 0) + (f.window !== "all" ? 1 : 0);
}

export function FilterBar({ filters, onChange }: { filters: Filters; onChange: (f: Filters) => void }) {
  const [open, setOpen] = useState(false);
  const n = activeCount(filters);
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  return (
    <div className="filterbar">
      <button type="button" className="secondary filter-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Filters{n > 0 ? ` (${n})` : ""}
      </button>
      <div className={`filter-panel${open ? " open" : ""}`}>
        <div className="chips" role="group" aria-label="Time">
          {WINDOWS.map(([w, label]) => (
            <button key={w} type="button" className="chip-btn" aria-pressed={filters.window === w} onClick={() => set({ window: w })}>
              {label}
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Refusals">
          <button type="button" className="chip-btn warn" aria-pressed={filters.refusal} onClick={() => set({ refusal: !filters.refusal })}>
            Refusals only
          </button>
          {DECISIONS.map(([d, label]) => (
            <button
              key={d}
              type="button"
              className="chip-btn"
              aria-pressed={filters.decision.includes(d)}
              onClick={() => set({ decision: toggle(filters.decision, d) })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Event types">
          {[...DEFAULT_TYPES, "push" as AuditEventType].map((t) => (
            <button key={t} type="button" className="chip-btn" aria-pressed={filters.types.includes(t)} onClick={() => set({ types: toggle(filters.types, t) })}>
              {TYPE_LABELS[t]}
            </button>
          ))}
        </div>
        {(filters.session || filters.tool || n > 0) && (
          <div className="chips">
            {filters.session && (
              <button type="button" className="chip-btn removable" onClick={() => set({ session: null })} aria-label="Remove session filter">
                session <code>{filters.session}</code> ×
              </button>
            )}
            {filters.tool && (
              <button type="button" className="chip-btn removable" onClick={() => set({ tool: null })} aria-label="Remove tool filter">
                tool <code>{filters.tool}</code> ×
              </button>
            )}
            {n > 0 && (
              <button type="button" className="link" onClick={() => onChange({ types: [], decision: [], tool: null, session: null, refusal: false, window: "all" })}>
                Clear all
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function TimelineList({ events, withDate }: { events: AuditEvent[]; withDate: boolean }) {
  return (
    <ul className="events">
      {events.map((e) => (
        <EventRow key={e.id} e={e} withDate={withDate} />
      ))}
    </ul>
  );
}

export function Timeline({ search }: { search: string }) {
  const filters = filtersFromSearch(search);
  const key = filtersToSearch(filters);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [partial, setPartial] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const query = useCallback((extra: Record<string, string> = {}) => apiQuery(filtersFromSearch(key), Date.now(), extra), [key]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setEvents([]);
    api
      .auditEvents(query({ limit: "50" }))
      .then((p) => {
        if (!live) return;
        setEvents(p.events);
        setNext(p.next);
        setPartial(!!p.partial);
        setProblem(null);
      })
      .catch((e: Error) => live && setProblem(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [query]);

  const more = () => {
    if (!next) return;
    setLoading(true);
    api
      .auditEvents(query({ limit: "50", cursor: next }))
      .then((p) => {
        setEvents((list) => appendPage(list, p.events));
        setNext(p.next);
      })
      .catch((e: Error) => setProblem(e.message))
      .finally(() => setLoading(false));
  };

  useAuditStream((e) => {
    if (matches(e, filtersFromSearch(key), Date.now())) setEvents((list) => upsertLive(list, e));
  });

  const change = (f: Filters) => navigate(`/activity/timeline${filtersToSearch(f)}`, true);
  return (
    <>
      <div className="toolbar">
        <FilterBar filters={filters} onChange={change} />
        <a className="button secondary" href={api.auditExportUrl(query())} download>
          Export JSONL
        </a>
      </div>
      {partial && <p className="notice">The gateway couldn't be reached. Showing only what the steward app recorded.</p>}
      {problem && <p className="notice">Activity couldn't be loaded: {problem}</p>}
      {!loading && events.length === 0 && !problem ? (
        <p className="quiet">Nothing matches these filters.</p>
      ) : (
        <TimelineList events={events} withDate={filters.window !== "today"} />
      )}
      {next && (
        <button type="button" className="secondary wide" disabled={loading} onClick={more}>
          {loading ? "Loading…" : "Load more"}
        </button>
      )}
      {loading && events.length === 0 && <p className="muted">Loading…</p>}
    </>
  );
}
