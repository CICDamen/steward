import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import { type AuditEvent, type AuditSummary, type Verification, type WindowName, formatCost, formatCount } from "../../audit.js";
import { reasonText } from "../../audit-reasons.js";
import { link } from "../../links.js";
import { ActivityStrip, EventRow, IntegrityBadge, StatTile, useAuditStream } from "./parts.js";

const WINDOW_TEXT: Record<WindowName, string> = { today: "Today", "7d": "7 days", "30d": "30 days" };

export function WindowPicker({ value, onChange }: { value: WindowName; onChange: (w: WindowName) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Time window">
      {(Object.keys(WINDOW_TEXT) as WindowName[]).map((w) => (
        <button key={w} type="button" aria-pressed={w === value} onClick={() => onChange(w)}>
          {WINDOW_TEXT[w]}
        </button>
      ))}
    </div>
  );
}

export function OverviewView({
  window,
  summary,
  verify,
  latestRefusals,
}: {
  window: WindowName;
  summary: AuditSummary;
  verify: Verification | null;
  latestRefusals: AuditEvent[];
}) {
  const s = summary;
  const quiet = s.runs.total + s.toolCalls.total + s.refusals.total + s.jobs.total === 0;
  const errorsSub = Object.entries(s.errors.byKind)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 1)
    .map(([k, n]) => `${n}× ${reasonText(k.slice(k.indexOf(":") + 1)) ?? k}`)[0];
  const tokens = s.tokens.in + s.tokens.out;
  const since = window === "today" ? "today" : window === "7d" ? "in the last 7 days" : "in the last 30 days";
  const refusalHref = `/activity/refusals?window=${window}`;
  return (
    <>
      {s.partial && <p className="notice">The gateway couldn't be reached. Showing only what the steward app recorded.</p>}
      <div className="integrity-row">
        <IntegrityBadge v={verify} />
        {s.taintedSessions > 0 && (
          <span className="muted">
            {s.taintedSessions} tainted session{s.taintedSessions === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {quiet ? (
        <p className="quiet">No agent activity {since}. Nothing was called, refused or sent.</p>
      ) : (
        <>
          <div className="stats">
            <StatTile label="Runs" value={formatCount(s.runs.total)} sub={runSub(s)} href={`/activity/timeline?type=run&window=${window}`} />
            <StatTile
              label="Tool calls"
              value={formatCount(s.toolCalls.total)}
              sub={s.toolCalls.byDecision.allow !== undefined ? `${s.toolCalls.byDecision.allow} allowed` : undefined}
              href={`/activity/timeline?type=tool_call&window=${window}`}
            />
            <StatTile
              label="Refusals"
              value={formatCount(s.refusals.total)}
              sub={s.refusals.total > 0 ? sourceSub(s.refusals.bySource) : "none"}
              warn={s.refusals.total > 0}
              href={refusalHref}
            />
            <StatTile label="Errors" value={formatCount(s.errors.total)} sub={errorsSub} warn={s.errors.total > 0} />
            <StatTile
              label="Usage"
              value={formatCost(s.costUsd)}
              sub={`${formatCount(tokens)} tokens · SDK estimate`}
            />
          </div>
          <ActivityStrip summary={s} />
        </>
      )}
      <section>
        <h3>Latest refusals</h3>
        {latestRefusals.length === 0 ? (
          <p className="muted">No refusals {since}.</p>
        ) : (
          <>
            <ul className="events">
              {latestRefusals.map((e) => (
                <EventRow key={e.id} e={e} withDate={window !== "today"} />
              ))}
            </ul>
            <a href={refusalHref} onClick={link}>
              All refusals →
            </a>
          </>
        )}
      </section>
    </>
  );
}

function runSub(s: AuditSummary): string | undefined {
  const parts = Object.entries(s.runs.byTrigger).map(([t, n]) => `${n} ${t.replace("_", " ")}`);
  return parts.length ? parts.join(" · ") : undefined;
}

function sourceSub(bySource: Record<string, number>): string {
  const names: Record<string, string> = { gateway: "gateway", guard: "guard", sdk_permission: "agent" };
  return Object.entries(bySource)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${names[k] ?? k}`)
    .join(" · ");
}

export function Overview() {
  const [window, setWindow] = useState<WindowName>("today");
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [verify, setVerify] = useState<Verification | null>(null);
  const [refusals, setRefusals] = useState<AuditEvent[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    api
      .auditSummary(window)
      .then((s) => {
        setSummary(s);
        setProblem(null);
        return api.auditEvents(new URLSearchParams({ refusal: "1", limit: "5", since: s.window.since }).toString());
      })
      .then((p) => setRefusals(p.events))
      .catch((e: Error) => setProblem(e.message));
  }, [window]);

  useEffect(() => {
    load();
    void api.auditVerify().then(setVerify).catch(() => setVerify({ ok: null, reason: "unavailable" }));
  }, [load]);
  useEffect(() => () => void (pending.current && clearTimeout(pending.current)), []);
  // New activity refreshes the counts, at most every 2 s.
  useAuditStream(() => {
    if (pending.current) return;
    pending.current = setTimeout(() => {
      pending.current = null;
      load();
    }, 2000);
  });

  return (
    <>
      <div className="toolbar">
        <WindowPicker value={window} onChange={setWindow} />
      </div>
      {problem ? (
        <p className="notice">Activity couldn't be loaded: {problem}</p>
      ) : summary ? (
        <OverviewView window={window} summary={summary} verify={verify} latestRefusals={refusals} />
      ) : (
        <p className="muted">Loading…</p>
      )}
    </>
  );
}
