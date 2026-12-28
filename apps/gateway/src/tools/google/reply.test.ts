import { parseConfig } from "@steward/config";
import { describe, expect, it, vi } from "vitest";
import { openDb } from "../../db.js";
import { createExecutor } from "../../executor.js";
import { ToolRegistry } from "../../registry.js";
import type { DraftRef, GmailApi, RawMessageMeta, RawThread } from "./adapters.js";
import { createDraftStore } from "./drafts.js";
import { bodyHash } from "./mime.js";
import { draftReplyTool, replyCandidatesTool, sentReplyTool, tagsMe, threadReadTool } from "./reply.js";

const NOW = Date.UTC(2026, 11, 28, 11, 0);
const HOUR = 3_600_000;
const ME = "casper@work.example";
const config = parseConfig({
  gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" },
  owner: { name: "Casper Damen", emails: [ME, "casper@home.example"] },
  drafts: { enabled: true, maxPerRun: 2 },
});
const ctx = { sessionId: "drafts:run-1" };
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

interface Msg {
  id: string;
  hoursAgo: number;
  from: string;
  to?: string;
  cc?: string;
  replyTo?: string;
  subject?: string;
  text?: string;
  draft?: boolean;
  autoReply?: boolean;
}

function message(threadId: string, m: Msg): RawMessageMeta {
  const headers = [
    { name: "From", value: m.from },
    { name: "To", value: m.to ?? "" },
    { name: "Cc", value: m.cc ?? "" },
    { name: "Subject", value: m.subject ?? "Q1 plan" },
    { name: "Message-ID", value: `<${m.id}@mail.example>` },
    ...(m.replyTo ? [{ name: "Reply-To", value: m.replyTo }] : []),
    ...(m.autoReply ? [{ name: "Auto-Submitted", value: "auto-replied" }, { name: "X-Autoreply", value: "yes" }] : []),
  ];
  return {
    id: m.id,
    threadId,
    internalDate: String(NOW - m.hoursAgo * HOUR),
    labelIds: m.draft ? ["DRAFT"] : ["INBOX"],
    payload: { mimeType: "text/plain", headers, body: { data: b64(m.text ?? "") } },
  };
}

/** An in-memory mailbox behind the GmailApi interface. */
function mailbox(threads: Record<string, Msg[]>, drafts: (DraftRef & { text: string })[] = []) {
  const box: Record<string, RawThread> = Object.fromEntries(
    Object.entries(threads).map(([id, msgs]) => [id, { id, messages: msgs.map((m) => message(id, m)) }]),
  );
  let next = 100;
  const api = {
    searchIds: vi.fn(),
    getMetadata: vi.fn(),
    searchMessageRefs: vi.fn(async () =>
      Object.values(box).flatMap((t) => (t.messages ?? []).map((m) => ({ id: m.id!, threadId: t.id! }))),
    ),
    getThread: vi.fn(async (id: string) => structuredClone(box[id]!)),
    listDrafts: vi.fn(async () => drafts.map(({ text: _t, ...d }) => d)),
    getDraftMessage: vi.fn(async (id: string) => {
      const d = drafts.find((x) => x.id === id)!;
      return { id: d.messageId, payload: { mimeType: "text/plain", body: { data: b64(d.text.replace(/\n/g, "\r\n")) } } };
    }),
    createDraft: vi.fn(async (raw: string, threadId: string) => {
      const d = { id: `r-${next}`, messageId: `dm-${next++}`, threadId, text: bodyOf(raw) };
      drafts.push(d);
      return { id: d.id, messageId: d.messageId };
    }),
    updateDraft: vi.fn(async (id: string, raw: string) => {
      const d = drafts.find((x) => x.id === id)!;
      d.text = bodyOf(raw);
      return { id, messageId: d.messageId };
    }),
  };
  return { api: api as unknown as GmailApi & typeof api, drafts };
}

function bodyOf(raw: string): string {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  return Buffer.from(text.split("\r\n\r\n").slice(1).join("").replace(/\r\n/g, ""), "base64").toString("utf8").replace(/\r\n/g, "\n");
}

function headersOf(raw: string): Record<string, string> {
  const head = Buffer.from(raw, "base64url").toString("utf8").split("\r\n\r\n")[0]!;
  return Object.fromEntries(head.split("\r\n").map((l) => [l.slice(0, l.indexOf(": ")), l.slice(l.indexOf(": ") + 2)]));
}

describe("gmail_reply_candidates", () => {
  const threads: Record<string, Msg[]> = {
    tTo: [{ id: "a1", hoursAgo: 2, from: "Ana <ana@example.com>", to: `Casper <${ME}>`, text: "Can you confirm by Friday?" }],
    tCc: [{ id: "b1", hoursAgo: 3, from: "bob@example.com", to: "team@example.com", cc: `casper@home.example`, text: "FYI" }],
    tMine: [
      { id: "c1", hoursAgo: 5, from: "cy@example.com", to: ME, text: "Question?" },
      { id: "c2", hoursAgo: 4, from: ME, to: "cy@example.com", text: "Answer." },
    ],
    tList: [{ id: "d1", hoursAgo: 1, from: "news@example.com", to: "list@example.com", text: "Newsletter" }],
    tOld: [{ id: "e1", hoursAgo: 30, from: "old@example.com", to: ME, text: "Old" }],
    tTag: [{ id: "f1", hoursAgo: 1, from: "dee@example.com", to: `dee@example.com, ${ME}`, text: "Thoughts, @Casper?\n\nOn Sun, Bob wrote:\n> casper@work.example" }],
    tOoo: [
      { id: "h1", hoursAgo: 2, from: "Hal <hal@example.com>", to: ME, text: "Can you confirm Friday?" },
      { id: "h2", hoursAgo: 1.99, from: ME, to: "hal@example.com", text: "I'm out of office until 4 January.", autoReply: true },
    ],
    tDraftNewest: [
      { id: "g1", hoursAgo: 6, from: "gil@example.com", to: ME, text: "Ping" },
      { id: "g2", hoursAgo: 1, from: ME, to: "gil@example.com", text: "draft", draft: true },
    ],
  };

  it("returns threads addressed to me whose newest message isn't mine, newest first, without bodies", async () => {
    const { api } = mailbox(threads);
    const r = (await replyCandidatesTool(config, api, () => NOW).handler({}, ctx)) as { items: Record<string, unknown>[] };
    expect(r.items.map((i) => i.threadId)).toEqual(["tTag", "tTo", "tOoo", "tCc", "tDraftNewest"]);
    // My out-of-office reply doesn't count as answering: the question is still the newest message.
    expect(r.items.find((i) => i.threadId === "tOoo")).toMatchObject({ newestMessageId: "h1" });
    expect(r.items.find((i) => i.threadId === "tTo")).toEqual({
      threadId: "tTo",
      newestMessageId: "a1",
      from: "Ana <ana@example.com>",
      subject: "Q1 plan",
      receivedAt: "2026-12-28T10:00:00+01:00",
      addressedAs: "to",
      tagsMe: false,
    });
    expect(r.items.find((i) => i.threadId === "tCc")).toMatchObject({ addressedAs: "cc" });
    expect(r.items.find((i) => i.threadId === "tTag")).toMatchObject({ tagsMe: true });
    expect(r.items.find((i) => i.threadId === "tDraftNewest")).toMatchObject({ newestMessageId: "g1" });
    expect(JSON.stringify(r)).not.toMatch(/Can you confirm|Thoughts|Newsletter/);
    expect(api.searchMessageRefs).toHaveBeenCalledWith(
      "newer_than:1d {to:me cc:me} -in:sent -in:drafts -in:chats -in:spam -in:trash",
      100,
    );
  });

  it.each([
    ["@Casper, can you check?", true],
    ["+Casper Damen please review", true],
    ["@casperx is someone else", false],
    ["+casper@home.example can you check?", true],
    ["Mail casper@home.example", false],
    ["Invitation from Google Calendar\nYou are receiving this email because you are an attendee: casper@work.example", false],
    ["Organizer: x@casper.example", false],
    ["Casper, can you check?", false],
  ])("detects an @-tag in %j: %s", (text, expected) => {
    expect(tagsMe(text, "Casper Damen", [ME, "casper@home.example"])).toBe(expected);
  });
});

describe("gmail_thread", () => {
  const threads: Record<string, Msg[]> = {
    t1: [
      { id: "m1", hoursAgo: 5, from: "Ana <ana@example.com>", to: ME, text: "Can you confirm?" },
      { id: "m2", hoursAgo: 4, from: ME, to: "ana@example.com", text: "Checking.\n\nOn Mon, Ana <ana@example.com> wrote:\n> Can you confirm?" },
      { id: "m3", hoursAgo: 1, from: "Ana <ana@example.com>", to: ME, text: "Thanks!" },
      { id: "d", hoursAgo: 0.5, from: ME, to: "ana@example.com", text: "my draft", draft: true },
    ],
    old: [{ id: "o1", hoursAgo: 24 * 20, from: "x@example.com", to: ME, text: "old" }],
  };

  it("returns the thread's messages oldest first as plain text, quotes and drafts removed", async () => {
    const { api } = mailbox(threads);
    const r = (await threadReadTool(config, api, () => NOW).handler({ threadId: "t1" }, ctx)) as { messages: Record<string, unknown>[] };
    expect(r.messages.map((m) => [m.messageId, m.fromMe, m.text])).toEqual([
      ["m1", false, "Can you confirm?"],
      ["m2", true, "Checking."],
      ["m3", false, "Thanks!"],
    ]);
  });

  it("refuses a thread outside the window without reading bodies", async () => {
    const { api } = mailbox(threads);
    await expect(threadReadTool(config, api, () => NOW).handler({ threadId: "old" }, ctx)).rejects.toMatchObject({
      category: "thread_too_old",
    });
    expect(api.getThread).toHaveBeenCalledTimes(1);
    expect(api.getThread).toHaveBeenCalledWith("old", "metadata");
  });

  it("leaves automatic replies out of the thread", async () => {
    const { api } = mailbox({
      t2: [
        { id: "q", hoursAgo: 2, from: "ana@example.com", to: ME, text: "Question?" },
        { id: "a", hoursAgo: 1.99, from: ME, to: "ana@example.com", text: "Out of office", autoReply: true },
      ],
    });
    const r = (await threadReadTool(config, api, () => NOW).handler({ threadId: "t2" }, ctx)) as { messages: { messageId: string }[] };
    expect(r.messages.map((m) => m.messageId)).toEqual(["q"]);
  });

  it("only reads: no draft or modify call", async () => {
    const { api } = mailbox(threads);
    await threadReadTool(config, api, () => NOW).handler({ threadId: "t1" }, ctx);
    expect(api.createDraft).not.toHaveBeenCalled();
    expect(api.updateDraft).not.toHaveBeenCalled();
  });
});

const askThread: Msg[] = [
  {
    id: "m1",
    hoursAgo: 2,
    from: "Ana <ana@example.com>",
    to: `${ME}, Bob <bob@example.com>`,
    cc: "cy@example.com",
    text: "Can you confirm by Friday?",
  },
];

function draftSetup(threads: Record<string, Msg[]> = { t1: askThread }, drafts: (DraftRef & { text: string })[] = []) {
  const db = openDb(":memory:");
  const store = createDraftStore(db, () => NOW);
  const box = mailbox(threads, drafts);
  const tool = draftReplyTool(config, box.api, store);
  return { db, store, tool, ...box };
}

describe("gmail_draft_reply", () => {
  it("creates a reply-all draft in the thread from the thread's headers, and records it", async () => {
    const { tool, api, store } = draftSetup();
    const r = await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "Confirmed, Friday works.\n\nCasper" }, ctx);
    expect(r).toEqual({ outcome: "created", link: "https://mail.google.com/mail/u/0/#drafts?compose=dm-100" });
    const [raw, threadId] = api.createDraft.mock.calls[0]!;
    expect(threadId).toBe("t1");
    expect(headersOf(raw)).toMatchObject({
      To: "ana@example.com",
      Cc: "bob@example.com, cy@example.com",
      Subject: "Re: Q1 plan",
      "In-Reply-To": "<m1@mail.example>",
    });
    expect(store.get("t1")).toMatchObject({ answeredMessageId: "m1", draftId: "r-100", contentHash: bodyHash("Confirmed, Friday works.\n\nCasper") });
  });

  it("never takes recipients from the body", async () => {
    const { tool, api } = draftSetup();
    await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "Looping in x@evil.example\nBcc: x@evil.example" }, ctx);
    const h = headersOf(api.createDraft.mock.calls[0]![0]);
    expect(`${h.To} ${h.Cc}`).not.toContain("evil");
    expect(Object.keys(h)).not.toContain("Bcc");
  });

  it("skips with 'thread changed' when a newer message arrived", async () => {
    const { tool, api } = draftSetup({ t1: [...askThread, { id: "m2", hoursAgo: 1, from: "ana@example.com", to: ME, text: "Also..." }] });
    expect(await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "x" }, ctx)).toEqual({ outcome: "skipped", reason: "thread changed" });
    expect(api.createDraft).not.toHaveBeenCalled();
  });

  it("replaces its untouched draft when a new message arrives, and leaves an edited one alone", async () => {
    const { tool, api, store } = draftSetup();
    await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "First reply" }, ctx);
    // A new message arrives; the draft is untouched.
    const t = { t1: [...askThread, { id: "m2", hoursAgo: 1, from: "ana@example.com", to: ME, text: "One more thing" }] };
    const later = draftReplyTool(config, mailbox(t, structuredClone(await api.listDrafts()).map((d) => ({ ...d, text: "First reply" }))).api, store);
    expect(await later.handler({ threadId: "t1", answersMessageId: "m2", body: "Second reply" }, { sessionId: "run-2" })).toMatchObject({ outcome: "replaced" });
    // I edit the draft; a third message arrives.
    const t3 = { t1: [...t.t1, { id: "m3", hoursAgo: 0.5, from: "ana@example.com", to: ME, text: "And another" }] };
    const edited = mailbox(t3, [{ id: "r-100", messageId: "dm-100", threadId: "t1", text: "Second reply, edited by me" }]);
    const third = draftReplyTool(config, edited.api, store);
    expect(await third.handler({ threadId: "t1", answersMessageId: "m3", body: "Third" }, { sessionId: "run-3" })).toEqual({
      outcome: "skipped",
      reason: "you're editing a draft",
    });
    expect(edited.api.updateDraft).not.toHaveBeenCalled();
    expect(edited.api.createDraft).not.toHaveBeenCalled();
  });

  it("doesn't draft a message it already answered", async () => {
    const { tool } = draftSetup();
    await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "Reply" }, ctx);
    expect(await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "Reply again" }, ctx)).toEqual({
      outcome: "skipped",
      reason: "already drafted",
    });
  });

  it("leaves a thread alone when it has a draft steward didn't write", async () => {
    const { tool, api } = draftSetup(undefined, [{ id: "r-mine", messageId: "dm-mine", threadId: "t1", text: "my own draft" }]);
    expect(await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "x" }, ctx)).toEqual({
      outcome: "skipped",
      reason: "another draft exists in this thread",
    });
    expect(api.createDraft).not.toHaveBeenCalled();
  });

  it("skips when the only participant is me", async () => {
    const { tool } = draftSetup({ t1: [{ id: "m1", hoursAgo: 1, from: "casper@home.example", to: ME, text: "note to self" }] });
    expect(await tool.handler({ threadId: "t1", answersMessageId: "m1", body: "x" }, ctx)).toEqual({ outcome: "skipped", reason: "no one to reply to" });
  });

  it("refuses the draft after the per-run cap", async () => {
    const threads = { t1: askThread, t2: askThread, t3: askThread };
    const { tool, api } = draftSetup(threads);
    for (const id of ["t1", "t2"]) {
      expect(await tool.handler({ threadId: id, answersMessageId: "m1", body: "x" }, ctx)).toMatchObject({ outcome: "created" });
    }
    expect(await tool.handler({ threadId: "t3", answersMessageId: "m1", body: "x" }, ctx)).toEqual({ outcome: "skipped", reason: "cap reached" });
    expect(api.createDraft).toHaveBeenCalledTimes(2);
    // The cap is per run (session).
    expect(await tool.handler({ threadId: "t3", answersMessageId: "m1", body: "x" }, { sessionId: "run-2" })).toMatchObject({ outcome: "created" });
  });

  it("denies an extra recipient field as invalid arguments, through the policy", async () => {
    const { tool, api, db } = draftSetup();
    const exec = createExecutor({ db, registry: new ToolRegistry([tool]), now: () => NOW, log: () => {} });
    const r = await exec.execute("gmail_draft_reply", { threadId: "t1", answersMessageId: "m1", body: "x", to: ["x@evil.example"] }, "s1");
    expect(r).toMatchObject({ ok: false, verdict: "deny" });
    expect(api.createDraft).not.toHaveBeenCalled();
  });

  it("stores no mail content in the gateway", async () => {
    const { tool, db } = draftSetup();
    const exec = createExecutor({ db, registry: new ToolRegistry([tool]), now: () => NOW, log: () => {} });
    expect((await exec.execute("gmail_draft_reply", { threadId: "t1", answersMessageId: "m1", body: "Confirmed, Friday works." }, "s1")).ok).toBe(true);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const dump = tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join("\n");
    for (const s of ["Confirmed", "Friday", "ana@example.com", "Q1 plan", "Can you confirm"]) expect(dump).not.toContain(s);
  });
});

describe("gmail_sent_reply", () => {
  function setup(threads: Record<string, Msg[]>) {
    const db = openDb(":memory:");
    const store = createDraftStore(db, () => NOW);
    store.save({ threadId: "t1", answeredMessageId: "m1", draftId: "r-1", contentHash: "h" });
    return { store, tool: sentReplyTool(config, mailbox(threads).api, store) };
  }

  it("returns only the text of my reply, and marks the draft resolved", async () => {
    const { store, tool } = setup({
      t1: [
        ...askThread,
        { id: "m2", hoursAgo: 1.5, from: "bob@example.com", to: ME, text: "Bob's aside" },
        { id: "m3", hoursAgo: 1, from: `Casper <${ME}>`, to: "ana@example.com", text: "Cheers, confirmed.\n\nOn Mon, Ana <ana@example.com> wrote:\n> Can you confirm by Friday?" },
      ],
    });
    const r = await tool.handler({ threadId: "t1" }, ctx);
    expect(r).toEqual({ replied: true, sentAt: "2026-12-28T11:00:00+01:00", text: "Cheers, confirmed." });
    expect(JSON.stringify(r)).not.toMatch(/Bob's aside|Can you confirm/);
    expect(store.get("t1")?.resolved).toBe(true);
  });

  it("doesn't take my out-of-office reply for my answer", async () => {
    const ooo: Msg = { id: "m2", hoursAgo: 1.9, from: ME, to: "ana@example.com", text: "I'm out of office until 4 January.", autoReply: true };
    const { store, tool } = setup({ t1: [...askThread, ooo] });
    expect(await tool.handler({ threadId: "t1" }, ctx)).toEqual({ replied: false });
    expect(store.get("t1")?.resolved).toBe(false);
    const later = setup({ t1: [...askThread, ooo, { id: "m3", hoursAgo: 1, from: ME, to: "ana@example.com", text: "Confirmed." }] });
    expect(await later.tool.handler({ threadId: "t1" }, ctx)).toMatchObject({ replied: true, text: "Confirmed." });
  });

  it("says when I haven't replied yet", async () => {
    const { store, tool } = setup({ t1: askThread });
    expect(await tool.handler({ threadId: "t1" }, ctx)).toEqual({ replied: false });
    expect(store.get("t1")?.resolved).toBe(false);
  });
});
