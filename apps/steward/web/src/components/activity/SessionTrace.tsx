import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { type SessionTrace as Trace, durationText, formatCost, formatCount, formatTime, groupByRun } from "../../audit.js";
import { reasonText } from "../../audit-reasons.js";
import { link } from "../../links.js";
import { EventRow, StatusChip, useAuditStream } from "./parts.js";

export function SessionTraceView({ trace }: { trace: Trace }) {
  const groups = groupByRun(trace.events);
  const tainted = trace.taintedAt !== null;
  const t = trace.thread;
  return (
    <>
      <div className="trace-head">
        <h2>
          Session <code>{trace.sessionId}</code>
        </h2>
        <p className="row muted">
          {t === null ? (
            <span>Not a chat thread</span>
          ) : t.exists ? (
            <a href={`/t/${t.id}`} onClick={link}>
              Open conversation{t.title ? `: ${t.title}` : ""} →
            </a>
          ) : (
            <span>Thread expired (removed by chat retention)</span>
          )}
          <span className={`chip ${tainted ? "warn" : "quiet"}`}>{tainted ? "tainted" : "clean"}</span>
        </p>
      </div>
      {trace.partial && <p className="notice">The gateway couldn't be reached. Tool decisions are missing from this trace.</p>}
      {trace.truncated && <p className="notice">This session has more events than can be shown; the newest are listed.</p>}
      {trace.events.length === 0 ? (
        <p className="quiet">Nothing was recorded for this session.</p>
      ) : (
        <ol className="rail">
          {groups.map((g, i) => {
            const r = g.run?.run;
            return (
              <li key={g.run?.id ?? `loose-${i}`} className="rail-group">
                {g.run && r ? (
                  <div className="run-head">
                    <div className="run-title">
                      <time dateTime={g.run.ts}>{formatTime(g.run.ts)}</time>
                      <strong>{r.trigger.replace("_", " ")}</strong>
                      <span className="muted">{r.model}</span>
                      <StatusChip e={g.run} />
                    </div>
                    <div className="run-figures muted">
                      {[
                        durationText(g.run.ts, r.endedAt),
                        r.tokensIn !== null ? `${formatCount(r.tokensIn + (r.tokensOut ?? 0))} tokens` : null,
                        r.costUsd !== null ? formatCost(r.costUsd) : null,
                        r.toolCalls !== null ? `${r.toolCalls} tool call${r.toolCalls === 1 ? "" : "s"}` : null,
                        r.errorKind ? reasonText(r.errorKind) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                ) : (
                  <div className="run-head muted">Outside an agent run</div>
                )}
                <ul className="events">
                  {g.events.map((e) => (
                    <EventRow key={e.id} e={e} showSession={false} taintMark={e.id === trace.taintedAt} />
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

export function SessionTrace({ id }: { id: string }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .auditSession(id)
      .then((t) => live && setTrace(t))
      .catch((e: Error) => live && setProblem(e.message));
    return () => {
      live = false;
    };
  }, [id]);
  useAuditStream((e) => {
    if (e.sessionId !== id) return;
    setTrace((t) => {
      if (!t) return t;
      const exists = t.events.some((x) => x.id === e.id);
      const events = exists ? t.events.map((x) => (x.id === e.id ? e : x)) : [...t.events, e].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
      const taintedAt = t.taintedAt ?? (e.type === "tool_call" && e.tainted ? e.id : null);
      return { ...t, events, taintedAt };
    });
  });
  if (problem) return <p className="notice">This session couldn't be loaded: {problem}</p>;
  return trace ? <SessionTraceView trace={trace} /> : <p className="muted">Loading…</p>;
}
