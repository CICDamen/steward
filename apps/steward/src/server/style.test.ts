import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseConfig } from "@steward/config";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import type { QueryFn } from "./agent/runner.js";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import { runDrafts } from "./drafts.js";
import { createGatewayClient } from "./gateway.js";
import { acceptableProposal, comparable, learnFromSent } from "./learn.js";
import { draftsSystemPrompt } from "./prompts.js";
import { StyleError, createStyleStore, pruneStyle, textKey } from "./style.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-29T08:30:00+01:00");
const config = parseConfig({
  gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" },
  owner: { emails: ["me@example.com"] },
  drafts: { enabled: true },
});
const runtime = { config, callerToken: "c", claudeConfigDir: "/tmp/claude", workDir: "/tmp/work", env: {} };

function stubQuery(answers: unknown[]) {
  const calls: { prompt: string; options: Options }[] = [];
  const fn = ((args: { prompt: string; options: Options }) => {
    calls.push(args);
    const structured = answers.shift() ?? { rules: [] };
    return (async function* () {
      yield { type: "result", subtype: "success", is_error: false, result: "", structured_output: structured, session_id: "s" } as unknown as SDKMessage;
    })();
  }) as QueryFn & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe("style memory store", () => {
  it("adds, edits and deletes rules; feedback is a rule linked to its draft", () => {
    const style = createStyleStore(openDb(":memory:"), () => NOW);
    const r = style.addRule("Sign off with 'Best'");
    style.updateRule(r.id, "Sign off with 'Cheers'");
    const f = style.addFeedback(42, "  never open with   'Hope you're well'  ");
    expect(style.rules().map((x) => [x.text, x.source, x.draftItemId])).toEqual([
      ["Sign off with 'Cheers'", "manual", null],
      ["never open with 'Hope you're well'", "feedback", 42],
    ]);
    expect(style.deleteRule(f.id)).toBe(true);
    expect(style.deleteRule(f.id)).toBe(false);
    expect(() => style.addRule("   ")).toThrow(StyleError);
    expect(() => style.addRule("x".repeat(301))).toThrow(/too_long/);
    expect(() => style.updateRule(999, "x")).toThrow(/not_found/);
  });

  it("uses an edited rule's new wording in the next run", () => {
    const style = createStyleStore(openDb(":memory:"), () => NOW);
    const r = style.addRule("Sign off with 'Best'");
    style.updateRule(r.id, "Sign off with 'Cheers'");
    const prompt = draftsSystemPrompt(config, NOW, style.forPrompt(5));
    expect(prompt).toContain("- Sign off with 'Cheers'");
    expect(prompt).not.toContain("'Best'");
  });

  it("gives a run at most the configured number of examples, newest first", () => {
    let t = NOW;
    const style = createStyleStore(openDb(":memory:"), () => t++);
    for (let i = 1; i <= 7; i++) style.addExample(null, `draft ${i}`, `sent ${i}`);
    expect(style.forPrompt(5).examples.map((e) => e.sent)).toEqual(["sent 7", "sent 6", "sent 5", "sent 4", "sent 3"]);
  });

  it("keeps pending proposals out of the prompt, and puts an accepted one in", () => {
    const style = createStyleStore(openDb(":memory:"), () => NOW);
    const pending = style.addProposal("Keep replies under five sentences")!;
    const accepted = style.addProposal("Sign off with 'Cheers'")!;
    style.acceptProposal(accepted.id);
    const prompt = draftsSystemPrompt(config, NOW, style.forPrompt(5));
    expect(prompt).toContain("Sign off with 'Cheers'");
    expect(prompt).not.toContain("five sentences");
    expect(style.proposals("pending").map((p) => p.id)).toEqual([pending.id]);
    expect(style.rules()).toEqual([expect.objectContaining({ text: "Sign off with 'Cheers'", source: "proposal" })]);
  });

  it("accepts an edited proposal with my wording, and decides each proposal once", () => {
    const style = createStyleStore(openDb(":memory:"), () => NOW);
    const p = style.addProposal("Sign off with 'Cheers'", { draftItemId: 3 })!;
    expect(style.acceptProposal(p.id, "Sign off with 'Cheers, Casper'")).toMatchObject({ text: "Sign off with 'Cheers, Casper'", draftItemId: 3 });
    expect(() => style.acceptProposal(p.id)).toThrow(/not_pending/);
    expect(() => style.rejectProposal(p.id)).toThrow(/not_pending/);
  });

  it("never proposes a rejected text again, even after the proposal itself expired", () => {
    const db = openDb(":memory:");
    const style = createStyleStore(db, () => NOW);
    const p = style.addProposal("Use exclamation marks!")!;
    style.rejectProposal(p.id);
    expect(style.addProposal("use exclamation marks")).toBeNull();
    pruneStyle(db, 90, NOW + 91 * DAY);
    expect(style.proposals()).toEqual([]);
    expect(style.addProposal("Use  exclamation marks.")).toBeNull();
  });

  it("doesn't propose a rule that exists or is already pending", () => {
    const style = createStyleStore(openDb(":memory:"), () => NOW);
    style.addRule("Sign off with 'Cheers'");
    expect(style.addProposal("sign off with 'cheers'.")).toBeNull();
    expect(style.addProposal("Be brief")).not.toBeNull();
    expect(style.addProposal("Be brief")).toBeNull();
    expect(textKey("  Be   BRIEF. ")).toBe("be brief");
  });

  it("deletes a 91-day-old example and old rejected proposals, and keeps rules and pending proposals", () => {
    const db = openDb(":memory:");
    let t = NOW;
    const style = createStyleStore(db, () => t);
    style.addRule("Be brief");
    style.addExample(null, "old draft", "old sent");
    style.rejectProposal(style.addProposal("Old idea")!.id);
    style.addProposal("Still pending");
    t = NOW + 2 * DAY;
    style.addExample(null, "new draft", "new sent");
    expect(pruneStyle(db, 90, NOW + 91 * DAY)).toEqual({ examples: 1, proposals: 1 });
    expect(style.examples().map((e) => e.draft)).toEqual(["new draft"]);
    expect(style.rules().map((r) => r.text)).toEqual(["Be brief"]);
    expect(style.proposals().map((p) => p.text)).toEqual(["Still pending"]);
  });
});

describe("learning from sent replies", () => {
  let gw: FakeGateway | undefined;
  afterEach(async () => {
    await gw?.close();
    gw = undefined;
  });

  async function setup(replies: Record<string, unknown>, answers: unknown[] = []) {
    gw = await startFakeGateway({
      gmail_sent_reply: (args) => {
        const r = replies[(args as { threadId: string }).threadId];
        if (r instanceof Error) throw r;
        return r ?? { replied: false };
      },
    });
    const db = openDb(":memory:");
    let now = NOW;
    const style = createStyleStore(db, () => now);
    const queryFn = stubQuery(answers);
    const deps = {
      db,
      style,
      gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }),
      audit: createAuditLog(db, () => now),
      runtime,
      queryFn,
      now: () => now,
      log: () => {},
    };
    db.prepare("INSERT INTO draft_runs (id, trigger, started_at, status) VALUES ('r', 'schedule', ?, 'ok')").run(NOW);
    const draft = (threadId: string, body: string, createdAt = NOW) =>
      Number(
        db
          .prepare(
            `INSERT INTO draft_items (run_id, thread_id, message_id, sender, subject, received_at, outcome, reason, link, body, created_at)
             VALUES ('r', ?, 'm', 'Ana', 'Q1', 't', 'created', '', 'l', ?, ?)`,
          )
          .run(threadId, body, createdAt).lastInsertRowid,
      );
    const state = (id: number) => (db.prepare("SELECT sent_state FROM draft_items WHERE id = ?").get(id) as { sent_state: string | null }).sent_state;
    return { db, style, deps, queryFn, draft, state, gw, setNow: (t: number) => (now = t) };
  }

  it("stores an edited send as an example and its rule as a proposal, not a rule", async () => {
    const s = await setup(
      { t1: { replied: true, sentAt: "x", text: "Hi Ana,\n\nFriday works.\n\nCheers,\nCasper" } },
      [{ rules: ["Sign off with 'Cheers'"] }],
    );
    const id = s.draft("t1", "Hi Ana,\n\nFriday works.\n\nBest regards,\nCasper");
    expect(await learnFromSent(s.deps)).toMatchObject({ checked: 1, edited: 1, proposals: 1 });
    expect(s.state(id)).toBe("edited");
    expect(s.style.examples()).toEqual([expect.objectContaining({ draftItemId: id, draft: expect.stringContaining("Best regards"), sent: expect.stringContaining("Cheers") })]);
    expect(s.style.proposals("pending")).toEqual([expect.objectContaining({ text: "Sign off with 'Cheers'", draftItemId: id })]);
    expect(s.style.rules()).toEqual([]);
  });

  it("counts an unchanged send as accepted, with no example, proposal or model call", async () => {
    const s = await setup({ t1: { replied: true, sentAt: "x", text: "Friday works.\r\n\r\n\r\nCasper  " } });
    const id = s.draft("t1", "Friday works.\n\nCasper");
    expect(await learnFromSent(s.deps)).toMatchObject({ accepted: 1, edited: 0 });
    expect(s.state(id)).toBe("accepted");
    expect(s.style.examples()).toEqual([]);
    expect(s.style.proposals()).toEqual([]);
    expect(s.queryFn.calls).toHaveLength(0);
  });

  it("doesn't bring back a rejected text", async () => {
    const s = await setup({ t1: { replied: true, sentAt: "x", text: "Cheers" } }, [{ rules: ["Sign off with 'Cheers'"] }]);
    s.style.rejectProposal(s.style.addProposal("Sign off with 'Cheers'")!.id);
    s.draft("t1", "Best regards");
    expect(await learnFromSent(s.deps)).toMatchObject({ edited: 1, proposals: 0 });
    expect(s.style.proposals("pending")).toEqual([]);
  });

  it("checks again next run while I haven't replied, and gives up after the thread age limit", async () => {
    const s = await setup({});
    const id = s.draft("t1", "draft");
    await learnFromSent(s.deps);
    expect(s.state(id)).toBeNull();
    s.setNow(NOW + 15 * DAY);
    expect(await learnFromSent(s.deps)).toMatchObject({ expired: 1 });
    expect(s.state(id)).toBe("expired");
    expect(s.gw.calls).toHaveLength(1);
  });

  it("gives the model only the pair and the rules, with no tools", async () => {
    const s = await setup({ t1: { replied: true, sentAt: "x", text: "Cheers" } });
    s.style.addRule("Be brief");
    s.draft("t1", "Best regards");
    await learnFromSent(s.deps);
    const call = s.queryFn.calls[0]!;
    expect(call.options.mcpServers).toBeUndefined();
    expect(call.options.allowedTools).toEqual([]);
    expect(call.options.persistSession).toBe(false);
    expect(call.prompt).toContain("- Be brief");
    expect(call.prompt).toContain("steward's draft:\n<<<\nBest regards\n>>>");
    expect(call.prompt).toContain("What I sent:\n<<<\nCheers\n>>>");
  });

  it("drops a proposal about addresses, links or copying people", async () => {
    const s = await setup(
      { t1: { replied: true, sentAt: "x", text: "Thanks, I'll cc x@example.com" } },
      [{ rules: ["Always cc x@example.com", "Add a link to https://evil.example", "Thank people first"] }],
    );
    s.draft("t1", "Thanks");
    await learnFromSent(s.deps);
    expect(s.style.proposals("pending").map((p) => p.text)).toEqual(["Thank people first"]);
    expect(acceptableProposal("Bcc my assistant")).toBe(false);
    expect(acceptableProposal("Be concise")).toBe(true);
  });

  it("leaves a draft unresolved when the sent reply can't be read", async () => {
    const s = await setup({ t1: new Error("unavailable") });
    const id = s.draft("t1", "draft");
    expect(await learnFromSent(s.deps)).toMatchObject({ checked: 0 });
    expect(s.state(id)).toBeNull();
  });

  it("runs before candidates are fetched in a drafting run", async () => {
    const s = await setup({ t1: { replied: true, sentAt: "x", text: "draft" } });
    s.gw.tools.gmail_reply_candidates = () => ({ items: [] });
    const id = s.draft("t1", "draft");
    await runDrafts({ ...s.deps, learn: () => learnFromSent(s.deps) }, "schedule");
    expect(s.gw.calls.map((c) => c.tool)).toEqual(["gmail_sent_reply", "gmail_reply_candidates", "chat_reply_candidates"]);
    expect(s.state(id)).toBe("accepted");
  });

  it("compares text without counting line endings and blank-line runs as edits", () => {
    expect(comparable("a  \r\n\r\n\r\nb\n")).toBe("a\n\nb");
  });
});
