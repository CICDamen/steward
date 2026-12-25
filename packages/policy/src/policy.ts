// Steward action policy: the pure decision function behind every gateway tool call.
// Specs and invariants are LemmaScript annotations (//@) proved with Dafny; see README.md.

export type ActionClass = "read" | "write_internal" | "send" | "delete" | "pay";

export interface ToolSpec {
  name: string;
  actionClass: ActionClass;
  /** Results contain third-party text (mail, chat, calendar descriptions). */
  untrusted: boolean;
  /** Only meaningful for write_internal: the write can cause something to leave steward. */
  outboundCapable: boolean;
}

export interface Call {
  tool: string;
  /** Arguments passed the tool's schema (checked by the gateway before decide). */
  argsValid: boolean;
  /** Hash of the canonical encoding of the arguments (computed by the gateway). */
  argsHash: string;
  sessionId: string;
}

export interface SessionState {
  tainted: boolean;
}

export interface Approval {
  id: string;
  sessionId: string;
  tool: string;
  argsHash: string;
  /** Epoch milliseconds; the approval is valid while now < expiresAt. */
  expiresAt: number;
  consumed: boolean;
}

export type Verdict = "allow" | "deny" | "needs_approval";

export type Reason =
  | "unknown_tool"
  | "invalid_arguments"
  | "allowed"
  | "approved"
  | "approval_required";

export interface Decision {
  verdict: Verdict;
  reason: Reason;
  session: SessionState;
  /** Id of the approval this decision consumes, or "" when none. */
  consumedApprovalId: string;
}

export function isOutboundClass(c: ActionClass): boolean {
  return c === "send" || c === "delete" || c === "pay";
}

/** Whether calling this tool in this session needs an approval. */
export function toolNeedsApproval(t: ToolSpec, tainted: boolean): boolean {
  return isOutboundClass(t.actionClass) || (t.actionClass === "write_internal" && t.outboundCapable && tainted);
}

// The scans below are written as index recursion, not closures, so every backend
// translates them faithfully (PDD Kit's Lean path refuses closures over parameters).

/** Some registry entry from index i on is named `tool`. */
export function knownFrom(registry: ToolSpec[], tool: string, i: number): boolean {
  //@ type i nat
  //@ decreases registry.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < registry.length && registry[j].name === tool)
  if (i >= registry.length) return false;
  if (registry[i]!.name === tool) return true;
  return knownFrom(registry, tool, i + 1);
}

/** Some entry from index i on, named `tool`, needs approval (conservative over duplicate names). */
export function needsApprovalFrom(registry: ToolSpec[], tool: string, tainted: boolean, i: number): boolean {
  //@ type i nat
  //@ decreases registry.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < registry.length && registry[j].name === tool && (registry[j].actionClass === "send" || registry[j].actionClass === "delete" || registry[j].actionClass === "pay" || (registry[j].actionClass === "write_internal" && registry[j].outboundCapable && tainted)))
  if (i >= registry.length) return false;
  if (registry[i]!.name === tool && toolNeedsApproval(registry[i]!, tainted)) return true;
  return needsApprovalFrom(registry, tool, tainted, i + 1);
}

/** Some entry from index i on, named `tool`, returns untrusted content. */
export function untrustedFrom(registry: ToolSpec[], tool: string, i: number): boolean {
  //@ type i nat
  //@ decreases registry.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < registry.length && registry[j].name === tool && registry[j].untrusted)
  if (i >= registry.length) return false;
  if (registry[i]!.name === tool && registry[i]!.untrusted) return true;
  return untrustedFrom(registry, tool, i + 1);
}

export function approvalMatches(a: Approval, call: Call, now: number): boolean {
  return (
    a.sessionId === call.sessionId &&
    a.tool === call.tool &&
    a.argsHash === call.argsHash &&
    // DELIBERATELY BROKEN (task 3.4): an approval can be reused.
    true &&
    now < a.expiresAt
  );
}

/** The first approval from index i on that matches the call, if any. */
export function findApproval(approvals: Approval[], call: Call, now: number, i: number): Approval | undefined {
  //@ type i nat
  //@ decreases approvals.length - i
  //@ ensures \result !== undefined ==> exists(k: nat, i <= k && k < approvals.length && approvals[k] === \result && approvals[k].sessionId === call.sessionId && approvals[k].tool === call.tool && approvals[k].argsHash === call.argsHash && !approvals[k].consumed && now < approvals[k].expiresAt)
  if (i >= approvals.length) return undefined;
  if (approvalMatches(approvals[i]!, call, now)) return approvals[i];
  return findApproval(approvals, call, now, i + 1);
}

export function decide(
  call: Call,
  registry: ToolSpec[],
  session: SessionState,
  approvals: Approval[],
  now: number,
): Decision {
  // I1: an unregistered tool is denied.
  //@ ensures (forall(j: nat, j < registry.length ==> registry[j].name !== call.tool)) ==> \result.verdict === "deny"
  // I1: arguments that failed the tool's schema are denied.
  //@ ensures !call.argsValid ==> \result.verdict === "deny"
  // I2: an outbound call is allowed only with an unconsumed, unexpired approval for this session, tool and arguments, and that approval is the one consumed.
  //@ ensures \result.verdict === "allow" && exists(j: nat, j < registry.length && registry[j].name === call.tool && (registry[j].actionClass === "send" || registry[j].actionClass === "delete" || registry[j].actionClass === "pay" || (registry[j].actionClass === "write_internal" && registry[j].outboundCapable && session.tainted))) ==> exists(k: nat, k < approvals.length && approvals[k].id === \result.consumedApprovalId && approvals[k].sessionId === call.sessionId && approvals[k].tool === call.tool && approvals[k].argsHash === call.argsHash && !approvals[k].consumed && now < approvals[k].expiresAt)
  // I3: a tainted session stays tainted.
  //@ ensures session.tainted ==> \result.session.tainted
  // I3: an allowed call to an untrusted tool taints the session.
  //@ ensures \result.verdict === "allow" && exists(j: nat, j < registry.length && registry[j].name === call.tool && registry[j].untrusted) ==> \result.session.tainted
  // I3: a call that is not allowed leaves the taint unchanged.
  //@ ensures \result.verdict !== "allow" ==> \result.session.tainted === session.tainted
  // I3: taint comes only from untrusted tools.
  //@ ensures !session.tainted && (forall(j: nat, j < registry.length && registry[j].name === call.tool ==> !registry[j].untrusted)) ==> !\result.session.tainted
  // I4: a known call with valid arguments that needs no approval is allowed and consumes nothing.
  //@ ensures exists(j: nat, j < registry.length && registry[j].name === call.tool) && call.argsValid && (forall(j: nat, j < registry.length && registry[j].name === call.tool ==> !(registry[j].actionClass === "send" || registry[j].actionClass === "delete" || registry[j].actionClass === "pay" || (registry[j].actionClass === "write_internal" && registry[j].outboundCapable && session.tainted)))) ==> \result.verdict === "allow" && \result.consumedApprovalId === ""
  // I4: only an allowed call can consume an approval.
  //@ ensures \result.verdict !== "allow" ==> \result.consumedApprovalId === ""
  // I5: a denial always carries a denial reason, and nothing else does.
  //@ ensures \result.verdict === "deny" <==> (\result.reason === "unknown_tool" || \result.reason === "invalid_arguments")
  if (!knownFrom(registry, call.tool, 0)) {
    return { verdict: "deny", reason: "unknown_tool", session: session, consumedApprovalId: "" };
  }
  if (!call.argsValid) {
    return { verdict: "deny", reason: "invalid_arguments", session: session, consumedApprovalId: "" };
  }
  const tainted = session.tainted || untrustedFrom(registry, call.tool, 0);
  if (needsApprovalFrom(registry, call.tool, session.tainted, 0)) {
    const match = findApproval(approvals, call, now, 0);
    if (match === undefined) {
      return { verdict: "needs_approval", reason: "approval_required", session: session, consumedApprovalId: "" };
    }
    return { verdict: "allow", reason: "approved", session: { tainted: tainted }, consumedApprovalId: match.id };
  }
  return { verdict: "allow", reason: "allowed", session: { tainted: tainted }, consumedApprovalId: "" };
}
