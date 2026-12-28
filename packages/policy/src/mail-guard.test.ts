import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DraftRecord,
  type NewestMessage,
  type ThreadDraftState,
  GMAIL_BASE,
  buildReplyEnvelope,
  decideDraft,
  gateGmailRequest,
} from "./index.js";

const B = GMAIL_BASE;
const UPLOAD = "https://gmail.googleapis.com/upload/gmail/v1/users/me/";

describe("mail-guard: request gate", () => {
  it("allows a draft create", () => {
    expect(gateGmailRequest("POST", `${B}drafts`, [])).toEqual({
      verdict: "allow",
      reason: "allowed",
      route: "draft_create",
      id: "",
    });
  });

  it.each([
    ["GET", `${B}messages?q=is%3Aunread&maxResults=15`, "messages_list", ""],
    ["GET", `${B}messages/18c2ab9f?format=metadata&metadataHeaders=From`, "message_get", "18c2ab9f"],
    ["GET", `${B}threads/18c2ab9f`, "thread_get", "18c2ab9f"],
    ["GET", `${B}drafts`, "drafts_list", ""],
    ["GET", `${B}drafts/r-123_x?format=full`, "draft_get", "r-123_x"],
  ])("allows the read %s %s", (method, url, route, id) => {
    expect(gateGmailRequest(method, url, [])).toMatchObject({ verdict: "allow", route, id });
  });

  it("allows updating a draft steward wrote", () => {
    expect(gateGmailRequest("PUT", `${B}drafts/r-123`, ["r-9", "r-123"])).toMatchObject({
      verdict: "allow",
      route: "draft_update",
      id: "r-123",
    });
  });

  it.each([
    ["POST", `${B}messages/send`],
    ["POST", `${UPLOAD}messages/send`],
    ["POST", `${UPLOAD}messages/send?uploadType=multipart`],
    ["POST", `${B}drafts/send`],
    ["POST", `${UPLOAD}drafts/send`],
  ])("denies the send endpoint %s %s", (method, url) => {
    expect(gateGmailRequest(method, url, ["send"]).verdict).toBe("deny");
  });

  it.each([
    ["POST", `${B}messages`],
    ["POST", `${UPLOAD}messages`],
    ["POST", `${B}messages/import`],
    ["POST", `${B}messages/abc/modify`],
    ["POST", `${B}messages/batchModify`],
    ["POST", `${B}messages/abc/trash`],
    ["DELETE", `${B}messages/abc`],
    ["POST", `${B}messages/batchDelete`],
    ["DELETE", `${B}drafts/r-1`],
    ["POST", `${B}labels`],
    ["POST", `${B}threads/abc/modify`],
    ["POST", `${B}settings/forwardingAddresses`],
    ["PUT", `${B}settings/autoForwarding`],
    ["PATCH", `${B}settings/sendAs/me@example.com`],
    ["POST", `${B}watch`],
  ])("denies the other write %s %s", (method, url) => {
    expect(gateGmailRequest(method, url, ["r-1"]).verdict).toBe("deny");
  });

  it("denies updating a draft steward didn't write", () => {
    expect(gateGmailRequest("PUT", `${B}drafts/r-999`, ["r-123"])).toMatchObject({
      verdict: "deny",
      reason: "not_a_steward_draft",
    });
  });

  it.each([
    ["encoded separator", "GET", `${B}messages/abc%2Fsend`],
    ["dot segments", "GET", `${B}messages/../drafts/send`],
    ["encoded dots", "GET", `${B}messages/%2E%2E`],
    ["another user", "GET", "https://gmail.googleapis.com/gmail/v1/users/someone@example.com/messages"],
    ["user id instead of me", "GET", "https://gmail.googleapis.com/gmail/v1/users/123/messages"],
    ["trailing segment", "GET", `${B}messages/abc/attachments/xyz`],
    ["trailing slash", "GET", `${B}threads/abc/`],
    ["empty ID", "GET", `${B}threads/`],
    ["other host", "GET", "https://gmail.evil.example/gmail/v1/users/me/messages"],
    ["plain http", "GET", "http://gmail.googleapis.com/gmail/v1/users/me/messages"],
    ["uppercase host", "GET", "https://GMAIL.googleapis.com/gmail/v1/users/me/messages"],
    ["query on a create", "POST", `${B}drafts?uploadType=media`],
    ["query on an update", "PUT", `${B}drafts/r-1?x=1`],
    ["fragment in a path", "GET", `${B}messages/abc#x`],
    ["lowercase method", "post", `${B}drafts`],
  ])("denies a path trick: %s", (_name, method, url) => {
    expect(gateGmailRequest(method, url, ["r-1"]).verdict).toBe("deny");
  });
});

function message(over: Partial<NewestMessage> = {}): NewestMessage {
  return {
    threadId: "t-1",
    messageId: "<m1@mail.example>",
    references: "",
    subject: "Planning",
    from: ["a@example.com"],
    replyTo: [],
    to: ["me@example.com", "b@example.com"],
    cc: ["c@example.com"],
    ...over,
  };
}

const ME = ["me@example.com", "me@alias.example"];

describe("mail-guard: reply envelope", () => {
  it("builds reply-all recipients without me", () => {
    const e = buildReplyEnvelope(message(), ME);
    expect(e).toEqual({
      ok: true,
      reason: "ok",
      threadId: "t-1",
      inReplyTo: "<m1@mail.example>",
      references: "<m1@mail.example>",
      subject: "Re: Planning",
      to: ["a@example.com"],
      cc: ["b@example.com", "c@example.com"],
    });
  });

  it("honours Reply-To", () => {
    const e = buildReplyEnvelope(message({ replyTo: ["r@example.com"] }), ME);
    expect(e.to).toEqual(["r@example.com"]);
    expect(e.cc).toEqual(["b@example.com", "c@example.com"]);
  });

  it("drops my aliases from every list", () => {
    const e = buildReplyEnvelope(message({ to: ["me@alias.example"], cc: ["me@example.com", "c@example.com"] }), ME);
    expect(e.to).toEqual(["a@example.com"]);
    expect(e.cc).toEqual(["c@example.com"]);
  });

  it("doesn't Cc someone who is already in To", () => {
    const e = buildReplyEnvelope(message({ to: ["a@example.com"], cc: [] }), ME);
    expect(e.to).toEqual(["a@example.com"]);
    expect(e.cc).toEqual([]);
  });

  it("refuses when no one is left to reply to", () => {
    const e = buildReplyEnvelope(message({ from: ["me@example.com"], to: ["me@alias.example"], cc: [] }), ME);
    expect(e).toMatchObject({ ok: false, reason: "no_recipients" });
  });

  it("keeps an existing Re: prefix and extends References", () => {
    const e = buildReplyEnvelope(message({ subject: "RE: Planning", references: "<m0@mail.example>" }), ME);
    expect(e.subject).toBe("RE: Planning");
    expect(e.references).toBe("<m0@mail.example> <m1@mail.example>");
  });

  it.each([
    ["subject", { subject: "Hi\r\nBcc: x@example.com" }],
    ["subject with a bare LF", { subject: "Hi\nBcc: x@example.com" }],
    ["Message-ID", { messageId: "<m1@x>\r\nBcc: x@example.com" }],
    ["References", { references: "<m0@x>\nBcc: x@example.com" }],
    ["thread ID", { threadId: "t-1\r\n" }],
  ])("refuses a crafted %s", (_name, over) => {
    expect(buildReplyEnvelope(message(over), ME)).toMatchObject({ ok: false, reason: "malformed_headers" });
  });

  it.each([
    ["two addresses in one", { cc: ["c@example.com, x@evil.example"] }],
    ["display-name syntax", { from: ["A <a@example.com>"] }],
    ["an empty address", { to: [""] }],
    ["a quoted local part", { replyTo: ['"x"@example.com'] }],
  ])("refuses a malformed address: %s", (_name, over) => {
    expect(buildReplyEnvelope(message(over), ME)).toMatchObject({ ok: false, reason: "malformed_headers" });
  });
});

function record(over: Partial<DraftRecord> = {}): DraftRecord {
  return { exists: true, answeredMessageId: "m1", draftId: "r-1", contentHash: "h1", ...over };
}

function state(over: Partial<ThreadDraftState> = {}): ThreadDraftState {
  return { newestMessageId: "m2", recordedDraftExists: true, recordedDraftHash: "h1", otherDraftInThread: false, ...over };
}

const NO_RECORD: DraftRecord = { exists: false, answeredMessageId: "", draftId: "", contentHash: "" };

describe("mail-guard: draft replacement decision", () => {
  it("creates a draft for a thread steward never drafted in", () => {
    expect(decideDraft(NO_RECORD, state({ recordedDraftExists: false, recordedDraftHash: "" }))).toEqual({
      action: "create",
      reason: "ok",
      draftId: "",
    });
  });

  it("replaces an untouched draft when a new message arrives", () => {
    expect(decideDraft(record(), state())).toEqual({ action: "replace", reason: "ok", draftId: "r-1" });
  });

  it("skips a draft I've edited", () => {
    expect(decideDraft(record(), state({ recordedDraftHash: "h-edited" }))).toEqual({
      action: "skip",
      reason: "edited",
      draftId: "",
    });
  });

  it("skips a thread with a draft steward has no record of", () => {
    expect(decideDraft(NO_RECORD, state({ recordedDraftExists: false, otherDraftInThread: true }))).toMatchObject({
      action: "skip",
      reason: "other_draft",
    });
  });

  it("doesn't redraft a message it already answered, even after I deleted the draft", () => {
    const answered = record({ answeredMessageId: "m2" });
    expect(decideDraft(answered, state()).reason).toBe("already_drafted");
    expect(decideDraft(answered, state({ recordedDraftExists: false, recordedDraftHash: "" })).reason).toBe(
      "already_drafted",
    );
  });

  it("creates a new draft after I deleted the old one and a newer message arrived", () => {
    expect(decideDraft(record(), state({ recordedDraftExists: false, recordedDraftHash: "" })).action).toBe("create");
  });
});

// Property tests mirroring the proved invariants G1–G7.

const idChar = fc.constantFrom(..."abcXYZ019-_".split(""));
const anyChar = fc.constantFrom(..."aZ9-_/.%?#:@ \r\n".split(""));
const arbId = fc.string({ unit: idChar, minLength: 1, maxLength: 6 });
const arbSuffix = fc.oneof(
  fc.constantFrom("messages", "drafts", "threads", "messages/send", "drafts/send", "labels", "settings/filters"),
  fc.tuple(fc.constantFrom("messages/", "threads/", "drafts/"), arbId).map(([a, b]) => a + b),
  fc.string({ unit: anyChar, maxLength: 12 }),
);
const arbUrl = fc.oneof(
  fc.tuple(arbSuffix, fc.option(fc.constantFrom("?q=a", "?format=raw", "?x=/send"), { nil: "" })).map(
    ([s, q]) => B + s + q,
  ),
  fc.tuple(fc.constantFrom(UPLOAD, "https://gmail.googleapis.com/gmail/v1/users/x/", "http://x/"), arbSuffix).map(
    ([p, s]) => p + s,
  ),
);
const arbMethod = fc.constantFrom("GET", "POST", "PUT", "PATCH", "DELETE", "get");
const arbIds = fc.array(arbId, { maxLength: 3 });
const FORBIDDEN = ["/send", "/import", "/trash", "/untrash", "/modify", "/batchModify", "/batchDelete", "/settings", "/labels", "/upload/", "/watch", "/stop"];

describe("mail-guard: request gate properties", () => {
  it("G1: an allowed request is an allowlisted route on Gmail for user me, with a well-formed ID", () => {
    fc.assert(
      fc.property(arbMethod, arbUrl, arbIds, (method, url, ids) => {
        const d = gateGmailRequest(method, url, ids);
        if (d.verdict !== "allow") return;
        expect(d.route).not.toBe("unmatched");
        expect(url.startsWith(B)).toBe(true);
        expect(d.id).toMatch(/^[A-Za-z0-9_-]*$/);
        const path = url.slice(B.length).split("?")[0];
        const expected: Record<string, string> = {
          messages_list: "messages",
          drafts_list: "drafts",
          message_get: `messages/${d.id}`,
          thread_get: `threads/${d.id}`,
          draft_get: `drafts/${d.id}`,
          draft_create: "drafts",
          draft_update: `drafts/${d.id}`,
        };
        expect(path).toBe(expected[d.route]);
      }),
    );
  });

  it("G2: no forbidden endpoint, method or non-draft write is ever allowed", () => {
    fc.assert(
      fc.property(arbMethod, arbUrl, arbIds, (method, url, ids) => {
        const d = gateGmailRequest(method, url, ids);
        if (d.verdict !== "allow") return;
        expect(["GET", "POST", "PUT"]).toContain(method);
        for (const f of FORBIDDEN) expect(url.includes(f)).toBe(false);
        if (method !== "GET") {
          expect(url === `${B}drafts` || ids.some((id) => url === `${B}drafts/${id}`)).toBe(true);
        }
      }),
    );
  });

  it("G3: a PUT is allowed only for a steward draft ID", () => {
    fc.assert(
      fc.property(arbUrl, arbIds, (url, ids) => {
        const d = gateGmailRequest("PUT", url, ids);
        if (d.verdict === "allow") expect(ids).toContain(d.id);
      }),
    );
  });
});

const addr = fc.constantFrom("a@x.com", "b@x.com", "c@x.com", "me@x.com", "me@alias.x", "bad addr", "e@x.com,f@x.com");
const arbMsg = fc.record({
  threadId: fc.constantFrom("t-1", "t\r\n"),
  messageId: fc.constantFrom("<m@x>", "<m@x>\n"),
  references: fc.constantFrom("", "<r@x>"),
  subject: fc.constantFrom("Hello", "Re: Hello", "RE: x", "re:", "Hi\r\nBcc: x", ""),
  from: fc.array(addr, { maxLength: 2 }),
  replyTo: fc.array(addr, { maxLength: 2 }),
  to: fc.array(addr, { maxLength: 3 }),
  cc: fc.array(addr, { maxLength: 3 }),
});
const MY = ["me@x.com", "me@alias.x"];

describe("mail-guard: reply envelope properties", () => {
  it("G4: recipients are participants of the newest message, never me, and at least one", () => {
    fc.assert(
      fc.property(arbMsg, (msg) => {
        const e = buildReplyEnvelope(msg, MY);
        if (!e.ok) return;
        const primary = msg.replyTo.length > 0 ? msg.replyTo : msg.from;
        for (const r of e.to) expect(primary).toContain(r);
        for (const r of e.cc) expect([...msg.to, ...msg.cc]).toContain(r);
        for (const r of [...e.to, ...e.cc]) expect(MY).not.toContain(r);
        expect(e.to.length + e.cc.length).toBeGreaterThan(0);
      }),
    );
  });

  it("G5: thread and reply headers come from the newest message", () => {
    fc.assert(
      fc.property(arbMsg, (msg) => {
        const e = buildReplyEnvelope(msg, MY);
        if (!e.ok) return;
        expect(e.threadId).toBe(msg.threadId);
        expect(e.inReplyTo).toBe(msg.messageId);
        expect(e.references).toBe(msg.references === "" ? msg.messageId : `${msg.references} ${msg.messageId}`);
        expect(e.subject).toBe(/^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`);
      }),
    );
  });

  it("G6: no header value has CR or LF, and every recipient is one bare address", () => {
    fc.assert(
      fc.property(arbMsg, (msg) => {
        const e = buildReplyEnvelope(msg, MY);
        if (/[\r\n]/.test(msg.subject + msg.messageId + msg.references)) expect(e.reason).toBe("malformed_headers");
        if (!e.ok) return;
        for (const v of [e.threadId, e.inReplyTo, e.references, e.subject]) expect(v).not.toMatch(/[\r\n]/);
        for (const r of [...e.to, ...e.cc]) expect(r).toMatch(/^[^\r\n \t,;<>"]+$/);
      }),
    );
  });
});

const arbRecord = fc.record({
  exists: fc.boolean(),
  answeredMessageId: fc.constantFrom("m1", "m2"),
  draftId: fc.constantFrom("r-1", "r-2"),
  contentHash: fc.constantFrom("h1", "h2"),
});
const arbState = fc.record({
  newestMessageId: fc.constantFrom("m1", "m2"),
  recordedDraftExists: fc.boolean(),
  recordedDraftHash: fc.constantFrom("h1", "h2", ""),
  otherDraftInThread: fc.boolean(),
});

describe("mail-guard: draft decision properties", () => {
  it("G7: replace only an unchanged steward draft answering an older message, at its recorded ID", () => {
    fc.assert(
      fc.property(arbRecord, arbState, (r, s) => {
        const d = decideDraft(r, s);
        if (d.action === "replace") {
          expect(r.exists && s.recordedDraftExists && s.recordedDraftHash === r.contentHash).toBe(true);
          expect(r.answeredMessageId).not.toBe(s.newestMessageId);
          expect(d.draftId).toBe(r.draftId);
        } else {
          expect(d.draftId).toBe("");
        }
        if (s.otherDraftInThread) expect(d.action).toBe("skip");
        if (d.action === "create") expect(r.exists && s.recordedDraftExists).toBe(false);
        expect(d.action === "skip").toBe(d.reason !== "ok");
      }),
    );
  });
});
