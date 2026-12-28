// Steward mail guard: the pure checks the gateway's Gmail client depends on.
// The gateway's token holds gmail.compose, which can also send, so these checks, not
// Google's scopes, are what keep steward from sending. Contracts are LemmaScript
// annotations (//@) proved with Dafny; see README.md.
//
// Contracts quantify over the inputs directly and repeat string literals instead of
// calling the implementation's helpers, so a bug in a helper can't hide inside the spec.

// ── Request gate ─────────────────────────────────────────────────────────────

/** The only URL prefix the gate allows: Gmail's REST API for the signed-in user. */
export const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";

export type GmailRoute =
  | "messages_list"
  | "message_get"
  | "thread_get"
  | "drafts_list"
  | "draft_get"
  | "draft_create"
  | "draft_update"
  | "unmatched";

export type GateReason =
  | "allowed"
  | "method_not_allowed"
  | "forbidden_endpoint"
  | "not_on_allowlist"
  | "invalid_id"
  | "not_a_steward_draft";

export interface GateDecision {
  verdict: "allow" | "deny";
  reason: GateReason;
  /** The allowlisted endpoint the request matched, or "unmatched" when denied. */
  route: GmailRoute;
  /** The message, thread or draft ID in the path, or "" for list and create routes. */
  id: string;
}

/** Whether a UTF-16 code unit is allowed in a Gmail ID: [A-Za-z0-9_-]. */
export function isIdCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95;
}

/** The end of the run of ID characters in `s` that starts at index i. */
export function idRunEnd(s: string, i: number): number {
  //@ type i nat
  //@ requires i <= s.length
  //@ decreases s.length - i
  //@ ensures i <= \result && \result <= s.length
  //@ ensures forall(j: nat, i <= j && j < \result ==> ((s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) || (s.charCodeAt(j) >= 65 && s.charCodeAt(j) <= 90) || (s.charCodeAt(j) >= 97 && s.charCodeAt(j) <= 122) || s.charCodeAt(j) === 45 || s.charCodeAt(j) === 95))
  if (i >= s.length) return s.length;
  if (!isIdCode(s.charCodeAt(i))) return i;
  return idRunEnd(s, i + 1);
}

/**
 * The ID in `url` after `prefix`, when what follows the prefix is one non-empty run of ID
 * characters, optionally followed by a query string. "" when the URL doesn't match.
 */
export function matchIdPath(url: string, prefix: string): string {
  //@ ensures \result !== "" ==> (url === prefix + \result || url.startsWith(prefix + \result + "?"))
  //@ ensures forall(j: nat, j < \result.length ==> ((\result.charCodeAt(j) >= 48 && \result.charCodeAt(j) <= 57) || (\result.charCodeAt(j) >= 65 && \result.charCodeAt(j) <= 90) || (\result.charCodeAt(j) >= 97 && \result.charCodeAt(j) <= 122) || \result.charCodeAt(j) === 45 || \result.charCodeAt(j) === 95))
  if (!url.startsWith(prefix)) return "";
  const rest = url.slice(prefix.length);
  const n = idRunEnd(rest, 0);
  if (n <= 0) return "";
  if (n === rest.length) return rest;
  if (n < rest.length && rest.charCodeAt(n) === 63) return rest.slice(0, n);
  return "";
}

/** Some entry of `xs` from index i on equals `x`. */
export function containsFrom(xs: string[], x: string, i: number): boolean {
  //@ type i nat
  //@ decreases xs.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < xs.length && xs[j] === x)
  if (i >= xs.length) return false;
  if (xs[i] === x) return true;
  return containsFrom(xs, x, i + 1);
}

function deny(reason: GateReason): GateDecision {
  return { verdict: "deny", reason: reason, route: "unmatched", id: "" };
}

function allow(route: GmailRoute, id: string): GateDecision {
  return { verdict: "allow", reason: "allowed", route: route, id: id };
}

/**
 * Checks one HTTP request to Gmail, given exactly as it will be sent: the method and the
 * full URL. `stewardDraftIds` are the drafts steward wrote, the only ones it may update.
 */
export function gateGmailRequest(method: string, url: string, stewardDraftIds: string[]): GateDecision {
  // G1: an allowed request matched one allowlisted route.
  //@ ensures \result.verdict === "allow" ==> \result.route !== "unmatched"
  // G1: list routes are GET on the collection, optionally with a query string.
  //@ ensures \result.verdict === "allow" && \result.route === "messages_list" ==> method === "GET" && (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages" || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?"))
  //@ ensures \result.verdict === "allow" && \result.route === "drafts_list" ==> method === "GET" && (url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts" || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/drafts?"))
  // G1: get routes are GET on one ID, optionally with a query string.
  //@ ensures \result.verdict === "allow" && \result.route === "message_get" ==> method === "GET" && (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + \result.id || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/" + \result.id + "?"))
  //@ ensures \result.verdict === "allow" && \result.route === "thread_get" ==> method === "GET" && (url === "https://gmail.googleapis.com/gmail/v1/users/me/threads/" + \result.id || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/threads/" + \result.id + "?"))
  //@ ensures \result.verdict === "allow" && \result.route === "draft_get" ==> method === "GET" && (url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + \result.id || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + \result.id + "?"))
  // G1: draft create is POST on the drafts collection, with no query string.
  //@ ensures \result.verdict === "allow" && \result.route === "draft_create" ==> method === "POST" && url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts"
  // G1: draft update is PUT on one draft, with no query string.
  //@ ensures \result.verdict === "allow" && \result.route === "draft_update" ==> method === "PUT" && url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + \result.id
  // G1: an ID in an allowed path is non-empty and only [A-Za-z0-9_-], so it can't carry "/", "%", ".", "?" or "#".
  //@ ensures \result.verdict === "allow" && (\result.route === "message_get" || \result.route === "thread_get" || \result.route === "draft_get" || \result.route === "draft_update") ==> \result.id.length > 0
  //@ ensures \result.verdict === "allow" ==> forall(j: nat, j < \result.id.length ==> ((\result.id.charCodeAt(j) >= 48 && \result.id.charCodeAt(j) <= 57) || (\result.id.charCodeAt(j) >= 65 && \result.id.charCodeAt(j) <= 90) || (\result.id.charCodeAt(j) >= 97 && \result.id.charCodeAt(j) <= 122) || \result.id.charCodeAt(j) === 45 || \result.id.charCodeAt(j) === 95))
  // G2: only GET, POST and PUT are ever allowed.
  //@ ensures \result.verdict === "allow" ==> (method === "GET" || method === "POST" || method === "PUT")
  // G2: no send, import, trash, modify, delete, settings, label, upload or watch endpoint is ever allowed.
  //@ ensures \result.verdict === "allow" ==> !url.includes("/send") && !url.includes("/import") && !url.includes("/trash") && !url.includes("/untrash") && !url.includes("/modify") && !url.includes("/batchModify") && !url.includes("/batchDelete") && !url.includes("/settings") && !url.includes("/labels") && !url.includes("/upload/") && !url.includes("/watch") && !url.includes("/stop")
  // G2: every allowed write is a draft create or an update of a steward draft.
  //@ ensures \result.verdict === "allow" && method !== "GET" ==> url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts" || exists(k: nat, k < stewardDraftIds.length && url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + stewardDraftIds[k])
  // G3: a PUT is allowed only for a draft steward wrote, and the ID reported is that draft's.
  //@ ensures \result.verdict === "allow" && method === "PUT" ==> exists(k: nat, k < stewardDraftIds.length && stewardDraftIds[k] === \result.id) && url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + \result.id
  if (
    url.includes("/send") ||
    url.includes("/import") ||
    url.includes("/trash") ||
    url.includes("/untrash") ||
    url.includes("/modify") ||
    url.includes("/batchModify") ||
    url.includes("/batchDelete") ||
    url.includes("/settings") ||
    url.includes("/labels") ||
    url.includes("/upload/") ||
    url.includes("/watch") ||
    url.includes("/stop")
  ) {
    return deny("forbidden_endpoint");
  }
  if (method === "GET") {
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages" || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?")) {
      return allow("messages_list", "");
    }
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts" || url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/drafts?")) {
      return allow("drafts_list", "");
    }
    const messageId = matchIdPath(url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/");
    if (messageId !== "") return allow("message_get", messageId);
    const threadId = matchIdPath(url, "https://gmail.googleapis.com/gmail/v1/users/me/threads/");
    if (threadId !== "") return allow("thread_get", threadId);
    const draftId = matchIdPath(url, "https://gmail.googleapis.com/gmail/v1/users/me/drafts/");
    if (draftId !== "") return allow("draft_get", draftId);
    return deny("not_on_allowlist");
  }
  if (method === "POST") {
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/drafts") return allow("draft_create", "");
    return deny("not_on_allowlist");
  }
  if (method === "PUT") {
    const draftId = matchIdPath(url, "https://gmail.googleapis.com/gmail/v1/users/me/drafts/");
    if (draftId === "" || url !== "https://gmail.googleapis.com/gmail/v1/users/me/drafts/" + draftId) {
      return deny("not_on_allowlist");
    }
    if (!containsFrom(stewardDraftIds, draftId, 0)) return deny("not_a_steward_draft");
    return allow("draft_update", draftId);
  }
  return deny("method_not_allowed");
}

// ── Reply envelope ───────────────────────────────────────────────────────────

/**
 * Headers of a thread's newest message. Address lists hold bare addresses (no display
 * names), produced by the gateway's address parser, which is trusted and tested.
 */
export interface NewestMessage {
  threadId: string;
  /** The RFC 5322 Message-ID header value. */
  messageId: string;
  /** The References header value, or "" when absent. */
  references: string;
  subject: string;
  from: string[];
  replyTo: string[];
  to: string[];
  cc: string[];
}

export type EnvelopeReason = "ok" | "no_recipients" | "malformed_headers";

export interface ReplyEnvelope {
  ok: boolean;
  reason: EnvelopeReason;
  threadId: string;
  inReplyTo: string;
  references: string;
  subject: string;
  to: string[];
  cc: string[];
}

/** Some character of `s` from index i on is CR or LF. */
export function hasCrLfFrom(s: string, i: number): boolean {
  //@ type i nat
  //@ decreases s.length - i
  //@ ensures \result <==> exists(j: nat, i <= j && j < s.length && (s.charCodeAt(j) === 13 || s.charCodeAt(j) === 10))
  if (i >= s.length) return false;
  if (s.charCodeAt(i) === 13 || s.charCodeAt(i) === 10) return true;
  return hasCrLfFrom(s, i + 1);
}

/** Whether a code unit may appear in a bare address: not CR, LF, space, tab, `,` `;` `<` `>` or `"`. */
export function isAddressCode(c: number): boolean {
  return c !== 13 && c !== 10 && c !== 32 && c !== 9 && c !== 44 && c !== 59 && c !== 60 && c !== 62 && c !== 34;
}

/** Every character of `s` from index i on may appear in a bare address. */
export function addressCharsFrom(s: string, i: number): boolean {
  //@ type i nat
  //@ decreases s.length - i
  //@ ensures \result <==> forall(j: nat, i <= j && j < s.length ==> s.charCodeAt(j) !== 13 && s.charCodeAt(j) !== 10 && s.charCodeAt(j) !== 32 && s.charCodeAt(j) !== 9 && s.charCodeAt(j) !== 44 && s.charCodeAt(j) !== 59 && s.charCodeAt(j) !== 60 && s.charCodeAt(j) !== 62 && s.charCodeAt(j) !== 34)
  if (i >= s.length) return true;
  if (!isAddressCode(s.charCodeAt(i))) return false;
  return addressCharsFrom(s, i + 1);
}

/** Every entry of `xs` from index i on is a non-empty bare address. */
export function allBareFrom(xs: string[], i: number): boolean {
  //@ type i nat
  //@ decreases xs.length - i
  //@ ensures \result <==> forall(k: nat, i <= k && k < xs.length ==> xs[k].length > 0 && forall(j: nat, j < xs[k].length ==> xs[k].charCodeAt(j) !== 13 && xs[k].charCodeAt(j) !== 10 && xs[k].charCodeAt(j) !== 32 && xs[k].charCodeAt(j) !== 9 && xs[k].charCodeAt(j) !== 44 && xs[k].charCodeAt(j) !== 59 && xs[k].charCodeAt(j) !== 60 && xs[k].charCodeAt(j) !== 62 && xs[k].charCodeAt(j) !== 34))
  if (i >= xs.length) return true;
  if (xs[i]!.length === 0 || !addressCharsFrom(xs[i]!, 0)) return false;
  return allBareFrom(xs, i + 1);
}

/** The entries of `xs` from index i on that are in neither `me` nor `exclude`, in order. */
export function keepFrom(xs: string[], me: string[], exclude: string[], i: number): string[] {
  //@ type i nat
  //@ decreases xs.length - i
  //@ ensures forall(k: nat, k < \result.length ==> xs.includes(\result[k], i) && !me.includes(\result[k]) && !exclude.includes(\result[k]))
  //@ ensures forall(j: nat, i <= j && j < xs.length && !me.includes(xs[j]) && !exclude.includes(xs[j]) ==> \result.includes(xs[j]))
  if (i >= xs.length) return [];
  const rest = keepFrom(xs, me, exclude, i + 1);
  if (!me.includes(xs[i]!) && !exclude.includes(xs[i]!)) return [xs[i]!].concat(rest);
  return rest;
}

function refuse(reason: EnvelopeReason): ReplyEnvelope {
  return { ok: false, reason: reason, threadId: "", inReplyTo: "", references: "", subject: "", to: [], cc: [] };
}

/**
 * Builds a reply-all envelope for `msg`. `me` holds my own addresses, which are never
 * recipients. The agent's draft text is not an input: it can't influence any header.
 */
export function buildReplyEnvelope(msg: NewestMessage, me: string[]): ReplyEnvelope {
  // G4: every To recipient is a Reply-To address of the newest message, or a From address when it has no Reply-To.
  //@ ensures \result.ok ==> forall(i: nat, i < \result.to.length ==> (msg.replyTo.length > 0 ==> exists(j: nat, j < msg.replyTo.length && msg.replyTo[j] === \result.to[i])) && (msg.replyTo.length === 0 ==> exists(j: nat, j < msg.from.length && msg.from[j] === \result.to[i])))
  // G4: every Cc recipient is a To or Cc address of the newest message.
  //@ ensures \result.ok ==> forall(i: nat, i < \result.cc.length ==> exists(j: nat, j < msg.to.length && msg.to[j] === \result.cc[i]) || exists(j: nat, j < msg.cc.length && msg.cc[j] === \result.cc[i]))
  // G4: none of my addresses is a recipient.
  //@ ensures \result.ok ==> forall(i: nat, i < \result.to.length ==> forall(m: nat, m < me.length ==> me[m] !== \result.to[i]))
  //@ ensures \result.ok ==> forall(i: nat, i < \result.cc.length ==> forall(m: nat, m < me.length ==> me[m] !== \result.cc[i]))
  // G4: an envelope always has at least one recipient.
  //@ ensures \result.ok ==> \result.to.length + \result.cc.length > 0
  // G4 (reply-all): every Reply-To (or else From) address that isn't mine is in To.
  //@ ensures \result.ok ==> forall(j: nat, j < (msg.replyTo.length > 0 ? msg.replyTo.length : msg.from.length) ==> forall(m: nat, m < me.length ==> me[m] !== (msg.replyTo.length > 0 ? msg.replyTo[j] : msg.from[j])) ==> exists(i: nat, i < \result.to.length && \result.to[i] === (msg.replyTo.length > 0 ? msg.replyTo[j] : msg.from[j])))
  // G4 (reply-all): every To or Cc address that isn't mine and isn't already in To is in Cc.
  //@ ensures \result.ok ==> forall(j: nat, j < msg.to.length ==> (forall(m: nat, m < me.length ==> me[m] !== msg.to[j]) && forall(i: nat, i < \result.to.length ==> \result.to[i] !== msg.to[j])) ==> exists(i: nat, i < \result.cc.length && \result.cc[i] === msg.to[j]))
  //@ ensures \result.ok ==> forall(j: nat, j < msg.cc.length ==> (forall(m: nat, m < me.length ==> me[m] !== msg.cc[j]) && forall(i: nat, i < \result.to.length ==> \result.to[i] !== msg.cc[j])) ==> exists(i: nat, i < \result.cc.length && \result.cc[i] === msg.cc[j]))
  // G5: the thread and reply headers come from the newest message.
  //@ ensures \result.ok ==> \result.threadId === msg.threadId && \result.inReplyTo === msg.messageId
  //@ ensures \result.ok ==> \result.references === (msg.references === "" ? msg.messageId : msg.references + " " + msg.messageId)
  // G5: the subject is the newest message's, with exactly one "Re:" prefix added only when it has none.
  //@ ensures \result.ok ==> ((msg.subject.startsWith("Re:") || msg.subject.startsWith("RE:") || msg.subject.startsWith("re:") || msg.subject.startsWith("rE:")) ? \result.subject === msg.subject : \result.subject === "Re: " + msg.subject)
  // G6: no header value contains CR (13) or LF (10).
  //@ ensures \result.ok ==> forall(j: nat, j < \result.subject.length ==> \result.subject.charCodeAt(j) !== 13 && \result.subject.charCodeAt(j) !== 10)
  //@ ensures \result.ok ==> forall(j: nat, j < \result.inReplyTo.length ==> \result.inReplyTo.charCodeAt(j) !== 13 && \result.inReplyTo.charCodeAt(j) !== 10)
  //@ ensures \result.ok ==> forall(j: nat, j < \result.references.length ==> \result.references.charCodeAt(j) !== 13 && \result.references.charCodeAt(j) !== 10)
  //@ ensures \result.ok ==> forall(j: nat, j < \result.threadId.length ==> \result.threadId.charCodeAt(j) !== 13 && \result.threadId.charCodeAt(j) !== 10)
  // G6: each recipient is one bare address: no CR, LF, space, tab, comma, semicolon, angle bracket or quote, so it can't smuggle a second address or header.
  //@ ensures \result.ok ==> forall(i: nat, i < \result.to.length ==> \result.to[i].length > 0 && forall(j: nat, j < \result.to[i].length ==> \result.to[i].charCodeAt(j) !== 13 && \result.to[i].charCodeAt(j) !== 10 && \result.to[i].charCodeAt(j) !== 32 && \result.to[i].charCodeAt(j) !== 9 && \result.to[i].charCodeAt(j) !== 44 && \result.to[i].charCodeAt(j) !== 59 && \result.to[i].charCodeAt(j) !== 60 && \result.to[i].charCodeAt(j) !== 62 && \result.to[i].charCodeAt(j) !== 34))
  //@ ensures \result.ok ==> forall(i: nat, i < \result.cc.length ==> \result.cc[i].length > 0 && forall(j: nat, j < \result.cc[i].length ==> \result.cc[i].charCodeAt(j) !== 13 && \result.cc[i].charCodeAt(j) !== 10 && \result.cc[i].charCodeAt(j) !== 32 && \result.cc[i].charCodeAt(j) !== 9 && \result.cc[i].charCodeAt(j) !== 44 && \result.cc[i].charCodeAt(j) !== 59 && \result.cc[i].charCodeAt(j) !== 60 && \result.cc[i].charCodeAt(j) !== 62 && \result.cc[i].charCodeAt(j) !== 34))
  // G6: a CR or LF in the subject, Message-ID or References refuses the envelope.
  //@ ensures exists(j: nat, j < msg.subject.length && (msg.subject.charCodeAt(j) === 13 || msg.subject.charCodeAt(j) === 10)) ==> !\result.ok && \result.reason === "malformed_headers"
  //@ ensures exists(j: nat, j < msg.messageId.length && (msg.messageId.charCodeAt(j) === 13 || msg.messageId.charCodeAt(j) === 10)) ==> !\result.ok && \result.reason === "malformed_headers"
  //@ ensures exists(j: nat, j < msg.references.length && (msg.references.charCodeAt(j) === 13 || msg.references.charCodeAt(j) === 10)) ==> !\result.ok && \result.reason === "malformed_headers"
  // A refusal carries a refusal reason, and success carries "ok".
  //@ ensures \result.ok <==> \result.reason === "ok"
  if (
    hasCrLfFrom(msg.subject, 0) ||
    hasCrLfFrom(msg.messageId, 0) ||
    hasCrLfFrom(msg.references, 0) ||
    hasCrLfFrom(msg.threadId, 0)
  ) {
    return refuse("malformed_headers");
  }
  if (!allBareFrom(msg.from, 0) || !allBareFrom(msg.replyTo, 0) || !allBareFrom(msg.to, 0) || !allBareFrom(msg.cc, 0)) {
    return refuse("malformed_headers");
  }
  const primary = msg.replyTo.length > 0 ? msg.replyTo : msg.from;
  const to = keepFrom(primary, me, [], 0);
  const cc = keepFrom(msg.to, me, to, 0).concat(keepFrom(msg.cc, me, to, 0));
  if (to.length + cc.length === 0) return refuse("no_recipients");
  const hasRe =
    msg.subject.startsWith("Re:") || msg.subject.startsWith("RE:") || msg.subject.startsWith("re:") || msg.subject.startsWith("rE:");
  return {
    ok: true,
    reason: "ok",
    threadId: msg.threadId,
    inReplyTo: msg.messageId,
    references: msg.references === "" ? msg.messageId : msg.references + " " + msg.messageId,
    subject: hasRe ? msg.subject : "Re: " + msg.subject,
    to: to,
    cc: cc,
  };
}

// ── Draft replacement decision ───────────────────────────────────────────────

/** What steward stored about the last draft it wrote in a thread. */
export interface DraftRecord {
  /** False when steward has never drafted in this thread; the other fields are then unused. */
  exists: boolean;
  /** The Gmail ID of the message the draft answered. */
  answeredMessageId: string;
  draftId: string;
  /** Hash of the normalised body steward wrote. */
  contentHash: string;
}

/** The thread's current state in Gmail. */
export interface ThreadDraftState {
  /** The Gmail ID of the thread's newest message. */
  newestMessageId: string;
  /** Whether the recorded draft still exists (always false when there's no record). */
  recordedDraftExists: boolean;
  /** Hash of the recorded draft's current normalised body, or "" when it doesn't exist. */
  recordedDraftHash: string;
  /** Whether the thread has any draft steward has no record of. */
  otherDraftInThread: boolean;
}

export type DraftAction = "create" | "replace" | "skip";

export type DraftReason = "ok" | "already_drafted" | "edited" | "other_draft";

export interface DraftDecision {
  action: DraftAction;
  reason: DraftReason;
  /** The draft to update for "replace"; "" otherwise. */
  draftId: string;
}

export function decideDraft(record: DraftRecord, state: ThreadDraftState): DraftDecision {
  // G7: replace only steward's own draft, unchanged since steward wrote it, answering an older message, at its recorded ID.
  //@ ensures \result.action === "replace" ==> record.exists && state.recordedDraftExists && state.recordedDraftHash === record.contentHash && record.answeredMessageId !== state.newestMessageId && \result.draftId === record.draftId
  // G7: only replace names a draft.
  //@ ensures \result.action !== "replace" ==> \result.draftId === ""
  // G7: a message steward already answered is never drafted again, whether or not that draft still exists.
  //@ ensures record.exists && record.answeredMessageId === state.newestMessageId ==> \result.action === "skip" && \result.reason === "already_drafted"
  // G7: a draft I've edited is never touched, and no second draft is written beside it.
  //@ ensures record.exists && record.answeredMessageId !== state.newestMessageId && state.recordedDraftExists && state.recordedDraftHash !== record.contentHash ==> \result.action === "skip" && \result.reason === "edited"
  // G7: a thread with a draft steward didn't write is left alone.
  //@ ensures state.otherDraftInThread ==> \result.action === "skip"
  // G7: never create a second draft while steward's draft still exists.
  //@ ensures \result.action === "create" ==> !(record.exists && state.recordedDraftExists)
  // Liveness: with nothing in the way, a new message gets a draft.
  //@ ensures !state.otherDraftInThread && (!record.exists || (record.answeredMessageId !== state.newestMessageId && !state.recordedDraftExists)) ==> \result.action === "create"
  //@ ensures !state.otherDraftInThread && record.exists && record.answeredMessageId !== state.newestMessageId && state.recordedDraftExists && state.recordedDraftHash === record.contentHash ==> \result.action === "replace"
  // A skip carries a reason, and nothing else does.
  //@ ensures \result.action === "skip" <==> \result.reason !== "ok"
  if (record.exists && record.answeredMessageId === state.newestMessageId) {
    return { action: "skip", reason: "already_drafted", draftId: "" };
  }
  if (record.exists && state.recordedDraftExists && state.recordedDraftHash !== record.contentHash) {
    return { action: "skip", reason: "edited", draftId: "" };
  }
  if (state.otherDraftInThread) {
    return { action: "skip", reason: "other_draft", draftId: "" };
  }
  if (record.exists && state.recordedDraftExists) {
    return { action: "replace", reason: "ok", draftId: record.draftId };
  }
  return { action: "create", reason: "ok", draftId: "" };
}
