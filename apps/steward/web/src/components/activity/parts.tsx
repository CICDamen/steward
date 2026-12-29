import { useEffect, useState } from "react";
import { link } from "../../links.js";
import {
  type AuditEvent,
  type AuditSummary,
  TYPE_LABELS,
  type Verification,
  durationText,
  formatCost,
  formatCount,
  formatTime,
} from "../../audit.js";
import { reasonText } from "../../audit-reasons.js";

export function ActivityTabs({ path }: { path: string }) {
  const tabs = [
    ["/activity", "Overview"],
    ["/activity/timeline", "Timeline"],
    ["/activity/refusals", "Refusals"],
  ] as const;
  return (
    <nav className="tabs" aria-label="Activity">
      {tabs.map(([href, label]) => (
        <a key={href} href={href} onClick={link} aria-current={path === href ? "page" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}

export function StatTile({ label, value, sub, warn, href }: { label: string; value: string; sub?: string | undefined; warn?: boolean; href?: string }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </>
  );
  const cls = `stat${warn ? " warn" : ""}`;
  return href ? (
    <a className={cls} href={href} onClick={link}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Bars for runs plus tool calls per bucket, with a tick above each bucket that had refusals. */
export function ActivityStrip({ summary }: { summary: AuditSummary }) {
  const b = summary.buckets;
  if (b.length === 0) return null;
  const W = 10;
  const H = 44;
  const peak = Math.max(1, ...b.map((x) => x.runs + x.toolCalls));
  const hourly = summary.window.bucket === "hour";
  const label = (iso: string) =>
    hourly
      ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false })
      : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const busiest = b.reduce((m, x) => (x.runs + x.toolCalls > m.runs + m.toolCalls ? x : m), b[0]!);
  const total = b.reduce((n, x) => n + x.runs + x.toolCalls, 0);
  return (
    <figure className="strip">
      <svg
        viewBox={`0 0 ${b.length * W} ${H + 8}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={
          total === 0
            ? "No activity in this window"
            : `Activity per ${hourly ? "hour" : "day"}; busiest at ${label(busiest.start)} with ${busiest.runs + busiest.toolCalls} runs and tool calls`
        }
      >
        {b.map((x, i) => {
          const h = ((x.runs + x.toolCalls) / peak) * H;
          return (
            <g key={x.start}>
              <title>{`${label(x.start)}: ${x.runs} runs, ${x.toolCalls} tool calls, ${x.refusals} refusals`}</title>
              <rect className="strip-slot" x={i * W + 1} y={8} width={W - 2} height={H} rx={1.5} />
              {h > 0 && <rect className="strip-bar" x={i * W + 1} y={8 + H - Math.max(h, 1.5)} width={W - 2} height={Math.max(h, 1.5)} rx={1.5} />}
              {x.refusals > 0 && <rect className="strip-refusal" x={i * W + 1} y={0} width={W - 2} height={4} rx={1} />}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span>{label(b[0]!.start)}</span>
        <span>{label(b[Math.floor(b.length / 2)]!.start)}</span>
        <span>{label(b.at(-1)!.start)}</span>
      </figcaption>
    </figure>
  );
}

export function IntegrityBadge({ v }: { v: Verification | null }) {
  if (!v) return <span className="integrity muted">Checking log…</span>;
  if (v.ok === null) return <span className="integrity muted">Log check unavailable (gateway unreachable)</span>;
  if (v.ok) return <span className="integrity ok">✓ Log verified · {formatCount(v.count)} records</span>;
  return (
    <span className="integrity bad" role="alert">
      ⚠ Log chain broken at record {v.firstBadId}
    </span>
  );
}

const DECISION_TEXT: Record<string, string> = { allow: "allowed", deny: "denied", needs_approval: "needs approval", reject: "rejected" };

/** The status chip for an event: decision, outcome or refusal, coloured by severity. */
export function StatusChip({ e }: { e: AuditEvent }) {
  let text: string;
  let tone: "quiet" | "warn" | "accent" | "ok";
  if (e.decision) {
    text = DECISION_TEXT[e.decision] ?? e.decision;
    tone = e.decision === "allow" ? "quiet" : e.decision === "needs_approval" ? "accent" : "warn";
  } else if (e.type === "refusal") {
    text = "refused";
    tone = "warn";
  } else if (e.type === "approval") {
    text = "approved";
    tone = "accent";
  } else if (e.type === "run" || e.type === "job") {
    const end = e.run?.endedAt ?? e.job?.endedAt;
    text = e.outcome ?? (end ? "ended" : "running");
    tone = e.outcome === "ok" ? "quiet" : e.outcome ? "warn" : "accent";
  } else if (e.outcome) {
    text = e.outcome === "ok" ? "ok" : e.outcome.replace(/^error:/, "error: ");
    tone = e.outcome === "ok" ? "quiet" : "warn";
  } else {
    text = e.type === "tool_use" ? "started" : "logged";
    tone = "quiet";
  }
  return <span className={`chip ${tone}`}>{text}</span>;
}

function subject(e: AuditEvent): string {
  if (e.type === "run") return `${e.run?.trigger.replace("_", " ") ?? "run"} · ${e.run?.model ?? ""}`;
  if (e.type === "job") return (e.job?.job ?? e.detail ?? "job").replace("_", " ");
  if (e.type === "egress_refused") return e.detail ?? "egress";
  if (e.type === "push") return e.detail ?? "push";
  return e.tool ?? "—";
}

/** One audit event: a compact row that expands to all of its fields. Never shows arguments or content. */
export function EventRow({
  e,
  withDate = false,
  showSession = true,
  taintMark = false,
}: {
  e: AuditEvent;
  withDate?: boolean;
  showSession?: boolean;
  taintMark?: boolean;
}) {
  const reason = reasonText(e.reason);
  const r = e.run;
  const dur = durationText(e.ts, r?.endedAt ?? e.job?.endedAt);
  return (
    <li className={`event${e.refusal ? " refusal" : ""}${taintMark ? " taint-point" : ""}`}>
      {taintMark && <div className="taint-banner">Session became tainted here: nothing can leave steward without approval from now on</div>}
      <details>
        <summary>
          <time dateTime={e.ts}>{formatTime(e.ts, withDate)}</time>
          <span className={`type t-${e.type}`}>{TYPE_LABELS[e.type]}</span>
          <span className="subject">{subject(e)}</span>
          <span className={`taint-dot${e.tainted ? "" : " off"}`} title={e.tainted ? "Session tainted" : undefined} aria-label={e.tainted ? "tainted" : undefined} />
          <StatusChip e={e} />
        </summary>
        <dl className="fields">
          {reason && (
            <>
              <dt>Reason</dt>
              <dd>
                {reason} <code>{e.reason}</code>
              </dd>
            </>
          )}
          {e.outcome && e.type !== "run" && e.type !== "job" && (
            <>
              <dt>Outcome</dt>
              <dd>
                <code>{e.outcome}</code>
                {e.outcome.startsWith("error:") && <> · {reasonText(e.outcome.slice(6))}</>}
              </dd>
            </>
          )}
          {e.type === "refusal" && e.detail && (
            <>
              <dt>Refused by</dt>
              <dd>{e.detail === "guard" ? "steward's tool guard" : "the agent's permission check"}</dd>
            </>
          )}
          {(e.type === "egress_refused" || e.type === "push") && e.detail && (
            <>
              <dt>Detail</dt>
              <dd>
                <code>{e.detail}</code>
              </dd>
            </>
          )}
          {e.tainted !== null && (
            <>
              <dt>Session state</dt>
              <dd>{e.tainted ? "Tainted (has read third-party content)" : "Clean"}</dd>
            </>
          )}
          {e.argsHash && (
            <>
              <dt>Arguments</dt>
              <dd>
                <code className="hash" title={e.argsHash}>
                  sha256 {e.argsHash.slice(0, 16)}…
                </code>{" "}
                <span className="muted">(values are never stored)</span>
              </dd>
            </>
          )}
          {r && (
            <>
              <dt>Model</dt>
              <dd>{r.model}</dd>
              <dt>Result</dt>
              <dd>
                {e.outcome ?? "running"}
                {r.errorKind && <> · {reasonText(r.errorKind)}</>}
                {dur && <> · {dur}</>}
              </dd>
              {r.tokensIn !== null && (
                <>
                  <dt>Usage</dt>
                  <dd>
                    {formatCount(r.tokensIn)} in · {formatCount(r.tokensOut ?? 0)} out · {formatCount(r.cacheRead ?? 0)} cached ·{" "}
                    {r.turns ?? 0} turns · {r.toolCalls ?? 0} tool calls · {formatCost(r.costUsd ?? 0)}
                  </dd>
                </>
              )}
            </>
          )}
          {e.job && dur && (
            <>
              <dt>Duration</dt>
              <dd>{dur}</dd>
            </>
          )}
          {showSession && e.sessionId && (
            <>
              <dt>Session</dt>
              <dd>
                <a href={`/activity/session/${encodeURIComponent(e.sessionId)}`} onClick={link}>
                  <code>{e.sessionId}</code>
                </a>
              </dd>
            </>
          )}
          <dt>Recorded by</dt>
          <dd>
            {e.source === "gateway" ? "gateway" : "steward app"} <code>{e.id}</code>
          </dd>
        </dl>
      </details>
    </li>
  );
}

/** Calls `onEvent` for each live audit event while mounted. */
export function useAuditStream(onEvent: (e: AuditEvent) => void, enabled = true): void {
  const [handler] = useState(() => ({ current: onEvent }));
  handler.current = onEvent;
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const es = new EventSource("/api/audit/stream");
    es.addEventListener("audit", (m) => handler.current(JSON.parse((m as MessageEvent<string>).data) as AuditEvent));
    return () => es.close();
  }, [enabled, handler]);
}
