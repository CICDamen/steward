/** One audit trail entry as the UI sees it: gateway records and app records in a single shape. */
export interface AuditEvent {
  /** `gw:<id>`, `app:run:<seq>`, `app:ev:<seq>` or `app:job:<seq>`. */
  id: string;
  ts: string;
  source: "gateway" | "app";
  type: AuditEventType;
  sessionId: string | null;
  runId: string | null;
  tool: string | null;
  decision: "allow" | "deny" | "needs_approval" | "reject" | null;
  /** A fixed code; the UI turns it into words. */
  reason: string | null;
  /** `ok`, `error:<category>`, `error`, or `aborted`. */
  outcome: string | null;
  tainted: boolean | null;
  argsHash: string | null;
  /** Non-sensitive detail, e.g. a refused egress target or a refusal source. */
  detail: string | null;
  refusal: boolean;
  run?: RunDetails;
  job?: JobDetails;
}

export type AuditEventType =
  | "run"
  | "job"
  | "tool_use"
  | "tool_call"
  | "tool_outcome"
  | "refusal"
  | "request_rejected"
  | "egress_refused"
  | "approval"
  | "push";

export const AUDIT_EVENT_TYPES: readonly AuditEventType[] = [
  "run",
  "job",
  "tool_use",
  "tool_call",
  "tool_outcome",
  "refusal",
  "request_rejected",
  "egress_refused",
  "approval",
  "push",
];

export interface RunDetails {
  trigger: string;
  threadId: string | null;
  model: string;
  endedAt: string | null;
  errorKind: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  costUsd: number | null;
  turns: number | null;
  toolCalls: number | null;
}

export interface JobDetails {
  job: string;
  endedAt: string | null;
}

/** A gateway `audit_log` row as the gateway API returns it. */
export interface GatewayRow {
  id: number;
  ts: string;
  kind: string;
  session_id: string | null;
  tool: string | null;
  args_hash: string | null;
  decision: string | null;
  reason: string | null;
  tainted: number | null;
  outcome: string | null;
  detail: string | null;
}

export interface RunRow {
  seq: number;
  id: string;
  trigger: string;
  session_id: string;
  thread_id: string | null;
  model: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  error_kind: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  cache_read: number | null;
  cache_write: number | null;
  cost_usd: number | null;
  turns: number | null;
  tool_calls: number | null;
}

export interface EventRow {
  seq: number;
  ts: string;
  type: "tool_use" | "refusal";
  run_id: string;
  session_id: string;
  tool: string;
  source: string | null;
  reason: string | null;
}

export interface JobRow {
  seq: number;
  id: string;
  job: string;
  session_id: string | null;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  detail: string | null;
}

/** The single definition of a refusal, shared by summaries, filters and the UI. */
export function isRefusal(e: Pick<AuditEvent, "source" | "type" | "decision">): boolean {
  if (e.source === "app") return e.type === "refusal";
  if (e.type === "tool_call") return e.decision !== null && e.decision !== "allow";
  return e.type === "request_rejected" || e.type === "egress_refused";
}

const DECISIONS = new Set(["allow", "deny", "needs_approval", "reject"]);
const GATEWAY_TYPES: Record<string, AuditEventType> = {
  tool_call: "tool_call",
  tool_outcome: "tool_outcome",
  request_rejected: "request_rejected",
  egress_refused: "egress_refused",
  approval_created: "approval",
};

/** Gateway kinds behind a UI type (push covers every push_* kind). */
export function gatewayKinds(type: AuditEventType): string[] {
  if (type === "push") return ["push_subscribed", "push_unsubscribed", "push_sent"];
  return Object.entries(GATEWAY_TYPES)
    .filter(([, t]) => t === type)
    .map(([k]) => k);
}

function withRefusal(e: Omit<AuditEvent, "refusal">): AuditEvent {
  return { ...e, refusal: isRefusal(e) };
}

export function fromGateway(r: GatewayRow): AuditEvent {
  return withRefusal({
    id: `gw:${r.id}`,
    ts: r.ts,
    source: "gateway",
    type: GATEWAY_TYPES[r.kind] ?? "push",
    sessionId: r.session_id,
    runId: null,
    tool: r.tool,
    decision: r.decision && DECISIONS.has(r.decision) ? (r.decision as AuditEvent["decision"]) : null,
    reason: r.reason,
    outcome: r.outcome,
    tainted: r.tainted === null ? null : r.tainted === 1,
    argsHash: r.args_hash,
    detail: r.kind.startsWith("push_") ? `${r.kind.slice(5)}${r.detail ? `: ${r.detail}` : ""}` : r.detail,
  });
}

export function fromRun(r: RunRow): AuditEvent {
  return withRefusal({
    id: `app:run:${r.seq}`,
    ts: r.started_at,
    source: "app",
    type: "run",
    sessionId: r.session_id,
    runId: r.id,
    tool: null,
    decision: null,
    reason: r.error_kind,
    outcome: r.outcome,
    tainted: null,
    argsHash: null,
    detail: r.trigger,
    run: {
      trigger: r.trigger,
      threadId: r.thread_id,
      model: r.model,
      endedAt: r.ended_at,
      errorKind: r.error_kind,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      cacheRead: r.cache_read,
      cacheWrite: r.cache_write,
      costUsd: r.cost_usd,
      turns: r.turns,
      toolCalls: r.tool_calls,
    },
  });
}

export function fromEvent(r: EventRow): AuditEvent {
  return withRefusal({
    id: `app:ev:${r.seq}`,
    ts: r.ts,
    source: "app",
    type: r.type,
    sessionId: r.session_id,
    runId: r.run_id,
    tool: r.tool,
    decision: null,
    reason: r.reason,
    outcome: null,
    tainted: null,
    argsHash: null,
    detail: r.source,
  });
}

export function fromJob(r: JobRow): AuditEvent {
  return withRefusal({
    id: `app:job:${r.seq}`,
    ts: r.started_at,
    source: "app",
    type: "job",
    sessionId: r.session_id,
    runId: null,
    tool: null,
    decision: null,
    reason: r.detail,
    outcome: r.outcome,
    tainted: null,
    argsHash: null,
    detail: r.job,
    job: { job: r.job, endedAt: r.ended_at },
  });
}
