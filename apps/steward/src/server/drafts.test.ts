import type { HookCallback, Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseConfig } from "@steward/config";
import { Cron } from "croner";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import { TOOL_PREFIX } from "./agent/options.js";
import type { QueryFn } from "./agent/runner.js";
import { createServer } from "./app.js";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import { type DraftDeps, type DraftRunSummary, closeInterruptedRuns, draftRun, latestDraftRun, pruneDraftRuns, recentDraftRuns, runDrafts, toolJson } from "./drafts.js";
import { createGatewayClient } from "./gateway.js";
import { nextDraftRun, weekdayPattern } from "./scheduler.js";
import { createStore } from "./store.js";
import { createStyleStore } from "./style.js";

const config = parseConfig({
  gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" },
  owner: { name: "Casper", emails: ["casper@example.com"] },
  drafts: { enabled: true },
});
const runtime = { config, callerToken: "c", claudeConfigDir: "/tmp/claude", workDir: "/tmp/work", env: {} };
const NOW = Date.parse("2026-12-29T12:30:00+01:00");

const candidate = (threadId: string, from: string, subject: string) => ({
  threadId,
  newestMessageId: `${threadId}-m`,
  from,
  subject,
  receivedAt: "2026-12-29T11:00:00+01:00",
  addressedAs: "to",
  tagsMe: false,
});
const CANDIDATES = [
  candidate("t-ask", "Ana <ana@example.com>", "Can you confirm Friday?"),
  candidate("t-anna", "Bob <bob@example.com>", "Deck for Thursday"),
  candidate("t-fyi", "News <news@example.com>", "Weekly update"),
];

type Step = { draft: { threadId: string; answersMessageId: string; body: string }; answer: unknown };

/** A model stand-in: reports the given draft tool calls through the PostToolUse hook, then returns `structured`. */
function stubQuery(steps: Step[], structured: unknown, opts: { error?: string } = {}) {
  const calls: { prompt: string; options: Options }[] = [];
  const fn = ((args: { prompt: string; options: Options }) => {
    calls.push(args);
    return (async function* () {
      const hook = args.options.hooks?.PostToolUse?.[0]?.hooks[0] as HookCallback;
      for (const s of steps) {
        await hook(
          {
            hook_event_name: "PostToolUse",
            tool_name: `${TOOL_PREFIX}gmail_draft_reply`,
            tool_input: s.draft,
            tool_response: [{ type: "text", text: JSON.stringify(s.answer) }],
            tool_use_id: "x",
            session_id: "s",
            transcript_path: "",
            cwd: "",
          } as never,
          "x",
          { signal: new AbortController().signal },
        );
      }
      if (opts.error) {
        yield { type: "result", subtype: "error_during_execution", is_error: true, errors: [opts.error], session_id: "s" } as unknown as SDKMessage;
        return;
      }
      yield { type: "result", subtype: "success", is_error: false, result: "", structured_output: structured, session_id: "s" } as unknown as SDKMessage;
    })();
  }) as QueryFn & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

const DECISIONS = {
  decisions: [
    { threadId: "t-ask", action: "drafted", reason: "confirms Friday" },
    { threadId: "t-anna", action: "skipped", reason: "asks Anna, not you" },
    { threadId: "t-fyi", action: "skipped", reason: "informational, no request" },
  ],
};
const ASK_DRAFT: Step = {
  draft: { threadId: "t-ask", answersMessageId: "t-ask-m", body: "Hi Ana,\n\nFriday works.\n\nCasper" },
  answer: { outcome: "created", link: "https://mail.google.com/mail/u/0/#drafts?compose=dm-1" },
};

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

async function setup(queryFn: QueryFn, candidates: () => unknown = () => ({ items: CANDIDATES })) {
  gw = await startFakeGateway({ gmail_reply_candidates: candidates });
  const db = openDb(":memory:");
  const style = createStyleStore(db, () => NOW);
  const learned: string[] = [];
  const deps: DraftDeps = {
    db,
    audit: createAuditLog(db, () => NOW),
    gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }),
    runtime,
    queryFn,
    style,
    learn: async () => void learned.push("learn"),
    now: () => NOW,
    log: () => {},
  };
  return { db, deps, style, gw, learned };
}

describe("drafting schedule", () => {
  const next = (from: string, t = "12:30") =>
    new Cron(weekdayPattern(t), { timezone: "Europe/Amsterdam" }).nextRun(new Date(from))?.toISOString();

  it("runs at the configured time on a weekday", () => {
    expect(next("2026-12-29T12:00:00+01:00")).toBe("2026-12-29T11:30:00.000Z"); // Tuesday 12:30 local
  });

  it("doesn't run on Saturday or Sunday", () => {
    expect(next("2027-01-01T13:00:00+01:00", "08:30")).toBe("2027-01-04T07:30:00.000Z"); // Friday afternoon → Monday
  });

  it("skips a missed run instead of catching up", () => {
    // Started at 09:10 after missing 08:30: the next run is the 12:30 one.
    const runs = config.drafts.times.map((t) => next("2026-12-29T09:10:00+01:00", t)!).sort();
    expect(runs[0]).toBe("2026-12-29T11:30:00.000Z");
  });

  it("follows daylight saving time", () => {
    expect(next("2027-03-29T00:00:00+02:00", "08:30")).toBe("2027-03-29T06:30:00.000Z"); // CEST
  });

  it("tells the drafts page when the next run starts, and nothing while drafting is off", () => {
    // Friday 16:45, after the last run of the week: the next one is Monday 08:30.
    expect(nextDraftRun(config, new Date("2027-01-01T16:45:00+01:00"))).toBe(Date.parse("2027-01-04T08:30:00+01:00"));
    expect(nextDraftRun(config, new Date("2026-12-29T09:10:00+01:00"))).toBe(Date.parse("2026-12-29T12:30:00+01:00"));
    expect(nextDraftRun({ ...config, drafts: { ...config.drafts, enabled: false } })).toBeNull();
  });
});

describe("drafting run", () => {
  it("drafts the question to me, skips the rest with reasons, and pushes drafts_ready", async () => {
    const q = stubQuery([ASK_DRAFT], DECISIONS);
    const { deps, gw, learned } = await setup(q);
    const run = await runDrafts(deps, "schedule");
    expect(run).toMatchObject({ status: "ok", error: null, trigger: "schedule" });
    if (run === "busy") throw new Error("busy");
    expect(run.items.map((i) => [i.threadId, i.outcome, i.reason])).toEqual([
      ["t-ask", "created", "confirms Friday"],
      ["t-anna", "skipped", "asks Anna, not you"],
      ["t-fyi", "skipped", "informational, no request"],
    ]);
    expect(run.items[0]).toMatchObject({
      sender: "Ana <ana@example.com>",
      subject: "Can you confirm Friday?",
      link: "https://mail.google.com/mail/u/0/#drafts?compose=dm-1",
      body: "Hi Ana,\n\nFriday works.\n\nCasper",
    });
    expect(gw.pushes).toEqual(["drafts_ready"]);
    expect(learned).toEqual(["learn"]);
    // Candidates are fetched by steward, in the run's own gateway session.
    expect(gw.calls).toEqual(["gmail_reply_candidates", "chat_reply_candidates"].map((tool) => ({ session: expect.stringMatching(/^drafts:/), tool, args: {} })));
    expect(q.calls[0]!.options.mcpServers?.steward).toMatchObject({ headers: { "X-Steward-Session": gw.calls[0]!.session } });
    // A drafting run is never resumed, so it leaves no transcript of the mail it read.
    expect(q.calls[0]!.options.persistSession).toBe(false);
  });

  it("takes drafts from the gateway's answers, not from the model's claims", async () => {
    const claims = { decisions: [{ threadId: "t-anna", action: "drafted", reason: "replied" }] };
    const { deps } = await setup(stubQuery([], claims));
    const run = await runDrafts(deps, "manual");
    if (run === "busy") throw new Error("busy");
    expect(run.items.every((i) => i.outcome === "skipped")).toBe(true);
    expect(run.items.find((i) => i.threadId === "t-fyi")!.reason).toBe("not looked at in this run");
  });

  it("reports the gateway's own skip reason, such as the cap", async () => {
    const capped: Step = { draft: { ...ASK_DRAFT.draft, threadId: "t-fyi", answersMessageId: "t-fyi-m" }, answer: { outcome: "skipped", reason: "cap reached" } };
    const { deps, gw } = await setup(stubQuery([ASK_DRAFT, capped], DECISIONS));
    const run = await runDrafts(deps, "manual");
    if (run === "busy") throw new Error("busy");
    expect(run.items.find((i) => i.threadId === "t-fyi")).toMatchObject({ outcome: "skipped", reason: "cap reached", body: null });
    expect(gw.pushes).toEqual(["drafts_ready"]);
  });

  it("lists a draft written in a thread that wasn't a candidate", async () => {
    const stray: Step = { draft: { threadId: "t-other", answersMessageId: "o-m", body: "x" }, answer: { outcome: "created", link: "l" } };
    const { deps } = await setup(stubQuery([stray], { decisions: [] }));
    const run = await runDrafts(deps, "manual");
    if (run === "busy") throw new Error("busy");
    expect(run.items.find((i) => i.threadId === "t-other")).toMatchObject({ outcome: "created", subject: "(a thread that wasn't a candidate)" });
  });

  it("says mail couldn't be read when the candidate search fails, without a model call or push", async () => {
    const q = stubQuery([], DECISIONS);
    const { deps, gw } = await setup(q, () => {
      throw new Error("unavailable");
    });
    const run = await runDrafts(deps, "schedule");
    expect(run).toMatchObject({ status: "failed", error: "mail_unreadable", items: [] });
    expect(q.calls).toHaveLength(0);
    expect(gw.pushes).toEqual([]);
  });

  it("sends no push after a quiet run", async () => {
    const { deps, gw } = await setup(stubQuery([], { decisions: DECISIONS.decisions.map((d) => ({ ...d, action: "skipped" })) }));
    expect(await runDrafts(deps, "schedule")).toMatchObject({ status: "ok" });
    expect(gw.pushes).toEqual([]);
  });

  it("skips the model when there are no candidates", async () => {
    const q = stubQuery([], DECISIONS);
    const { deps, gw } = await setup(q, () => ({ items: [] }));
    expect(await runDrafts(deps, "schedule")).toMatchObject({ status: "ok", items: [] });
    expect(q.calls).toHaveLength(0);
    expect(gw.pushes).toEqual([]);
  });

  it("keeps drafts already written when the model run fails, and marks the run failed", async () => {
    const { deps, gw } = await setup(stubQuery([ASK_DRAFT], null, { error: "API Error: 529 overloaded" }));
    const run = await runDrafts(deps, "schedule");
    if (run === "busy") throw new Error("busy");
    expect(run).toMatchObject({ status: "failed", error: "failed" });
    expect(run.items.find((i) => i.threadId === "t-ask")!.outcome).toBe("created");
    expect(gw.pushes).toEqual(["drafts_ready"]);
  });

  it("refuses a second run while one is in progress", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { deps } = await setup(stubQuery([], DECISIONS));
    deps.learn = () => gate;
    const first = runDrafts(deps, "schedule");
    expect(await runDrafts(deps, "manual")).toBe("busy");
    release();
    expect(await first).toMatchObject({ status: "ok" });
  });

  it("gives the agent the rules, recent examples and the drafting rules, never pending proposals", async () => {
    const q = stubQuery([], { decisions: [] });
    const { deps, style } = await setup(q);
    style.addRule("Sign off with 'Cheers'");
    style.addExample(null, "Best regards, Casper", "Cheers, Casper");
    style.addProposal("Never use exclamation marks");
    await runDrafts(deps, "manual");
    const system = String(q.calls[0]!.options.systemPrompt);
    expect(system).toContain("- Sign off with 'Cheers'");
    expect(system).toContain("what I sent:\nCheers, Casper");
    expect(system).not.toContain("exclamation");
    expect(system).toMatch(/explicitly asks me for a reply, a decision or an action/);
    expect(system).toMatch(/@-tag of me is strong evidence but not enough by itself/);
    expect(system).toMatch(/language of the message you answer/);
    expect(q.calls[0]!.prompt).toContain('"threadId":"t-ask"');
  });

  it("marks an earlier draft in the same thread superseded by a newer one", async () => {
    const { db, deps } = await setup(stubQuery([ASK_DRAFT], DECISIONS));
    await runDrafts(deps, "schedule");
    deps.queryFn = stubQuery([{ ...ASK_DRAFT, answer: { outcome: "replaced", link: "l2" } }], DECISIONS);
    await runDrafts(deps, "schedule");
    const states = db.prepare("SELECT outcome, sent_state FROM draft_items WHERE thread_id = 't-ask' ORDER BY id").all();
    expect(states).toEqual([
      { outcome: "created", sent_state: "superseded" },
      { outcome: "replaced", sent_state: null },
    ]);
  });
});

describe("draft run storage", () => {
  it("closes a run interrupted by a restart, and prunes runs after the retention period", async () => {
    const { db, deps } = await setup(stubQuery([ASK_DRAFT], DECISIONS));
    await runDrafts(deps, "schedule");
    db.prepare("INSERT INTO draft_runs (id, trigger, started_at, status) VALUES ('stuck', 'schedule', ?, 'running')").run(NOW);
    expect(closeInterruptedRuns(db, NOW)).toBe(1);
    expect(latestDraftRun(db)).toMatchObject({ status: expect.any(String) });
    expect(pruneDraftRuns(db, 90, NOW + 89 * 86_400_000)).toBe(0);
    expect(pruneDraftRuns(db, 90, NOW + 91 * 86_400_000)).toBe(2);
    expect(db.prepare("SELECT count(*) n FROM draft_items").get()).toEqual({ n: 0 });
  });

  it("lists finished runs newest first, counting Gmail drafts and Chat replies apart", async () => {
    const { db, deps } = await setup(stubQuery([ASK_DRAFT], DECISIONS));
    const first = (await runDrafts(deps, "schedule")) as DraftRunSummary;
    db.prepare(
      `INSERT INTO draft_items (run_id, channel, thread_id, message_id, sender, subject, received_at, outcome, reason, link, body, created_at)
       VALUES (?, 'chat', 'spaces/a', 'spaces/a/messages/1', 'Bob', 'Team', '2026-12-29T11:00:00+01:00', 'created', 'asks for the file', null, 'Sent it.', ?)`,
    ).run(first.id, NOW);
    deps.now = () => NOW + 60_000;
    deps.queryFn = stubQuery([], { decisions: [] });
    const second = (await runDrafts(deps, "manual")) as DraftRunSummary;
    db.prepare("INSERT INTO draft_runs (id, trigger, started_at, status) VALUES ('live', 'schedule', ?, 'running')").run(NOW + 120_000);

    expect(recentDraftRuns(db)).toEqual([
      { id: second.id, trigger: "manual", startedAt: NOW + 60_000, status: "ok", error: null, chat: second.chat, mail: 0, chats: 0, skipped: expect.any(Number) },
      { id: first.id, trigger: "schedule", startedAt: NOW, status: "ok", error: null, chat: first.chat, mail: 1, chats: 1, skipped: 2 },
    ]);
  });

  it("gives each item its sent state", async () => {
    const { db, deps } = await setup(stubQuery([ASK_DRAFT], DECISIONS));
    const first = (await runDrafts(deps, "schedule")) as DraftRunSummary;
    const ask = () => draftRun(db, first.id)!.items.find((i) => i.threadId === "t-ask")!;
    expect(ask().sentState).toBeNull();
    // What the learning job records when my sent reply matches the draft.
    db.prepare("UPDATE draft_items SET sent_state = 'accepted' WHERE id = ?").run(ask().id);
    expect(ask().sentState).toBe("accepted");
    db.prepare("UPDATE draft_items SET sent_state = NULL WHERE id = ?").run(ask().id);
    deps.queryFn = stubQuery([{ ...ASK_DRAFT, answer: { outcome: "replaced", link: "l2" } }], DECISIONS);
    await runDrafts(deps, "schedule");
    expect(ask().sentState).toBe("superseded");
  });

  it("finds the tool's JSON however the SDK wraps it", () => {
    const a = { outcome: "created", link: "l" };
    expect(toolJson(JSON.stringify(a))).toEqual(a);
    expect(toolJson([{ type: "text", text: JSON.stringify(a) }])).toEqual(a);
    expect(toolJson({ content: [{ type: "text", text: JSON.stringify(a) }] })).toEqual(a);
    expect(toolJson(a)).toEqual(a);
    expect(toolJson("not json")).toBeUndefined();
  });
});

describe("draft routes", () => {
  async function server(draftsJob: (t: string) => Promise<unknown>, enabled = true) {
    const { db, gw } = await setup(stubQuery([], DECISIONS));
    const cfg = enabled ? config : parseConfig({ gateway: config.gateway });
    const app = createServer({
      db,
      store: createStore(db),
      audit: createAuditLog(db),
      config: cfg,
      runtime: { ...runtime, config: cfg },
      queryFn: (() => {
        throw new Error("model not used");
      }) as QueryFn,
      gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }),
      briefJob: async () => {},
      draftsJob,
      log: () => {},
      readinessProblems: () => [],
    });
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    return { db, call };
  }

  it("starts a run on 'Run now' and refuses one while a run is in progress", async () => {
    const started: string[] = [];
    const { db, call } = await server(async (t) => void started.push(t));
    expect((await call("POST", "/drafts/run")).status).toBe(202);
    expect(started).toEqual(["manual"]);

    // A scheduled run holds the lock.
    let release!: () => void;
    const { deps } = await setup(stubQuery([], DECISIONS));
    deps.db = db;
    deps.learn = () => new Promise<void>((r) => (release = r));
    const scheduled = runDrafts(deps, "schedule");
    const res = await call("POST", "/drafts/run");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "a run is in progress" });
    expect((await (await call("GET", "/drafts/latest")).json()) as object).toMatchObject({ running: true });
    expect(started).toEqual(["manual"]);
    release();
    await scheduled;
  });

  it("refuses 'Run now' while drafting is off", async () => {
    const { call } = await server(async () => {}, false);
    expect((await call("POST", "/drafts/run")).status).toBe(409);
  });

  it("serves the latest summary, and saves feedback on a draft as a rule linked to it", async () => {
    const { db, call } = await server(async () => {});
    const { deps } = await setup(stubQuery([ASK_DRAFT], DECISIONS));
    deps.db = db;
    deps.style = createStyleStore(db);
    await runDrafts(deps, "schedule");
    const latest = (await (await call("GET", "/drafts/latest")).json()) as { run: { items: { id: number; outcome: string }[] } };
    expect(latest.run.items.map((i) => i.outcome)).toEqual(["created", "skipped", "skipped"]);
    const draft = latest.run.items[0]!;
    const res = await call("POST", `/drafts/items/${draft.id}/feedback`, { text: "too formal, drop the greeting" });
    expect(res.status).toBe(201);
    expect(await (await call("GET", "/style/pending")).json()).toEqual({ count: 0 });
    const style = (await (await call("GET", "/style")).json()) as { rules: { text: string; source: string; draftItemId: number }[] };
    expect(style.rules).toEqual([expect.objectContaining({ text: "too formal, drop the greeting", source: "feedback", draftItemId: draft.id })]);
    // Feedback goes on drafts only, and only as plain text.
    expect((await call("POST", `/drafts/items/${latest.run.items[1]!.id}/feedback`, { text: "x" })).status).toBe(404);
    expect((await call("POST", `/drafts/items/${draft.id}/feedback`, { text: "x", source: "proposal" })).status).toBe(400);
  });
});
