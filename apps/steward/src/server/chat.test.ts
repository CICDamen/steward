import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseConfig } from "@steward/config";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { QueryFn } from "./agent/runner.js";
import { createAuditLog } from "./audit/log.js";
import { REPLAY_MAX_CHARS, chatRoutes } from "./chat.js";
import { openDb } from "./db.js";
import { createStore } from "./store.js";

const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
const runtime = { config, callerToken: "c", claudeConfigDir: "/tmp/claude", workDir: "/tmp/work", env: {} };

const ev = (event: unknown) => ({ type: "stream_event", event, session_id: "sess-1", parent_tool_use_id: null, uuid: "u" }) as unknown as SDKMessage;
const result = (text: string, session = "sess-1") =>
  ({ type: "result", subtype: "success", is_error: false, result: text, session_id: session }) as unknown as SDKMessage;
const failure = (msg: string) =>
  ({ type: "result", subtype: "success", is_error: true, result: msg, session_id: "sess-err" }) as unknown as SDKMessage;

/** A stand-in for the SDK's query(): replays scripted messages and records the options it got. */
function stubQuery(script: SDKMessage[][]): QueryFn & { calls: { prompt: string; options: Options }[] } {
  const calls: { prompt: string; options: Options }[] = [];
  const fn = ((args: { prompt: string; options: Options }) => {
    calls.push(args);
    const msgs = script[calls.length - 1] ?? [];
    return (async function* () {
      for (const m of msgs) yield m;
    })();
  }) as QueryFn & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

function setup(script: SDKMessage[][]) {
  const db = openDb(":memory:");
  const store = createStore(db);
  const queryFn = stubQuery(script);
  const app = new Hono().route("/api", chatRoutes({ store, audit: createAuditLog(db), runtime, queryFn, log: () => {} }));
  return { app, store, queryFn, db };
}

async function sse(res: Response): Promise<{ event: string; data: Record<string, unknown> }[]> {
  const body = await res.text();
  return body
    .split("\n\n")
    .filter((b) => b.trim())
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? "message";
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}") as Record<string, unknown>;
      return { event, data };
    });
}

async function newThread(app: Hono): Promise<string> {
  const r = await app.request("/api/threads", { method: "POST" });
  return ((await r.json()) as { thread: { id: string } }).thread.id;
}

const post = (app: Hono, path: string, body?: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : null });

const toolResult = (id: string, isError = false) =>
  ({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: "x" }] },
    parent_tool_use_id: null,
    session_id: "sess-1",
    uuid: "u",
  }) as unknown as SDKMessage;
const toolUse = (id: string, name: string) =>
  ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name: `mcp__steward__${name}`, input: {} } });

describe("chat API", () => {
  it("streams tool steps with outcomes and stores the tool record on the reply", async () => {
    const { app, store } = setup([
      [
        toolUse("t1", "calendar_events"),
        toolResult("t1"),
        toolUse("t2", "gmail_recent_important"),
        toolResult("t2", true),
        ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Standup at 09:30." } }),
        result("Standup at 09:30."),
      ],
    ]);
    const id = await newThread(app);
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    expect(events.map((e) => e.event)).toEqual(["tool", "tool_result", "tool", "tool_result", "text", "done"]);
    expect(events[2]!.data).toEqual({ id: "t2", name: "gmail_recent_important", label: "Checking mail", icon: "mail" });
    expect(events[3]!.data).toEqual({ id: "t2", ok: false });
    const tools = [
      { name: "calendar_events", ok: true },
      { name: "gmail_recent_important", ok: false },
    ];
    expect((events[5]!.data.message as { tools: unknown }).tools).toEqual(tools);
    expect(store.messages(id).at(-1)!.tools).toEqual(tools);
  });

  it("records a call with no result as ok and omits tools on replies without calls", async () => {
    const { app, store } = setup([[toolUse("t1", "chat_recent_mentions"), result("Nothing new.")], [result("Hi.")]]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "chat?" }));
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "hello" }));
    const replies = store.messages(id).filter((m) => m.role === "assistant");
    expect(replies[0]!.tools).toEqual([{ name: "chat_recent_mentions", ok: true }]);
    expect(replies[1]).not.toHaveProperty("tools");
  });

  it("streams text and tool indicators, then stores the reply and SDK session", async () => {
    const { app, store, queryFn } = setup([
      [
        ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "mcp__steward__calendar_events", input: {} } }),
        ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Standup " } }),
        ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "at 09:30." } }),
        result("Standup at 09:30."),
      ],
    ]);
    const id = await newThread(app);
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    expect(events.map((e) => e.event)).toEqual(["tool", "text", "text", "done"]);
    expect(events[0]!.data).toEqual({ id: "t1", name: "calendar_events", label: "Checking calendar", icon: "calendar" });
    expect(store.messages(id).map((m) => [m.role, m.content])).toEqual([
      ["user", "what's next?"],
      ["assistant", "Standup at 09:30."],
    ]);
    expect(store.getThread(id)!.sdkSessionId).toBe("sess-1");
    expect(store.getThread(id)!.title).toBe("what's next?");
    expect(queryFn.calls[0]!.options).toMatchObject({ tools: [], settingSources: [] });
    expect(queryFn.calls[0]!.options.resume).toBeUndefined();
    expect((queryFn.calls[0]!.options.mcpServers as Record<string, { headers: Record<string, string> }>).steward!.headers["X-Steward-Session"]).toBe(id);
  });

  it("continues the same SDK session for a follow-up", async () => {
    const { app, queryFn } = setup([[result("Standup at 09:30.")], [result("Then lunch at 12:00.")]]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "and after that?" }));
    expect(events.at(-1)!.event).toBe("done");
    expect(queryFn.calls[1]!.options.resume).toBe("sess-1");
    expect(queryFn.calls[1]!.prompt).toBe("and after that?");
  });

  it("reports an unreachable model as retryable and keeps my message", async () => {
    const { app, store, queryFn } = setup([[failure("API Error: Connection error.")], [result("Standup at 09:30.")]]);
    const id = await newThread(app);
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    expect(events.at(-1)).toMatchObject({ event: "error", data: { kind: "model_unreachable", retryable: true } });
    expect(store.messages(id).map((m) => m.role)).toEqual(["user", "error"]);

    const retried = await sse(await post(app, `/api/threads/${id}/retry`));
    expect(retried.at(-1)!.event).toBe("done");
    expect(queryFn.calls[1]!.prompt).toBe("what's next?");
    expect(store.messages(id).map((m) => m.role)).toEqual(["user", "error", "assistant"]);
  });

  it("treats a thrown SDK error as a failed turn, not a crash", async () => {
    const db = openDb(":memory:");
    const store = createStore(db);
    const queryFn: QueryFn = () =>
      ({
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("fetch failed")) }),
      }) as unknown as ReturnType<QueryFn>;
    const app = new Hono().route("/api", chatRoutes({ store, audit: createAuditLog(db), runtime, queryFn, log: () => {} }));
    const id = await newThread(app);
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "hi" }));
    expect(events.at(-1)).toMatchObject({ event: "error", data: { kind: "model_unreachable" } });
  });

  it("rejects empty messages and unknown threads", async () => {
    const { app } = setup([]);
    const id = await newThread(app);
    expect((await post(app, `/api/threads/${id}/messages`, { text: "  " })).status).toBe(400);
    expect((await post(app, "/api/threads/nope/messages", { text: "hi" })).status).toBe(404);
  });

  it("records one run per turn, with chat and chat_retry triggers and tool uses", async () => {
    const { app, db } = setup([
      [failure("API Error: Connection error.")],
      [
        ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "mcp__steward__calendar_events", input: {} } }),
        result("Standup at 09:30."),
      ],
    ]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    await sse(await post(app, `/api/threads/${id}/retry`));
    expect(db.prepare("SELECT trigger, session_id, thread_id, outcome, error_kind, tool_calls FROM agent_runs ORDER BY seq").all()).toEqual([
      { trigger: "chat", session_id: id, thread_id: id, outcome: "error", error_kind: "model_unreachable", tool_calls: 0 },
      { trigger: "chat_retry", session_id: id, thread_id: id, outcome: "ok", error_kind: null, tool_calls: 1 },
    ]);
  });

  it("keeps message and reply text out of the audit tables", async () => {
    const subject = "Quarterly numbers for ACME";
    const { app, db } = setup([
      [
        ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "mcp__steward__gmail_recent_important", input: {} } }),
        ev({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: `Mail: ${subject}` } }),
        result(`Mail: ${subject}`),
      ],
    ]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "anything about the private offsite?" }));
    const dump = JSON.stringify(
      ["agent_runs", "agent_events", "job_runs"].flatMap((t) => db.prepare(`SELECT * FROM ${t}`).all()),
    );
    expect(dump).toContain("gmail_recent_important");
    expect(dump).not.toContain(subject);
    expect(dump).not.toContain("offsite");
  });

  it("names the setting to fix when the model credential is missing, and doesn't offer a retry", async () => {
    const { app, store, db } = setup([[failure("Not logged in · Please run /login")]]);
    const id = await newThread(app);
    const events = await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    expect(events.at(-1)).toMatchObject({ event: "error", data: { kind: "model_auth", retryable: false } });
    expect(store.messages(id).at(-1)!.content).toBe(
      "Steward isn't signed in to the model. Set CLAUDE_CODE_OAUTH_TOKEN (model.auth: oauth) and restart steward.",
    );
    expect(db.prepare("SELECT outcome, error_kind FROM agent_runs").get()).toEqual({ outcome: "error", error_kind: "model_auth" });
  });
});

describe("follow-up after retention reset the SDK session", () => {
  const resetSession = (db: ReturnType<typeof openDb>, id: string) => db.prepare("UPDATE threads SET sdk_session_id = NULL WHERE id = ?").run(id);

  it("gives the agent the earlier messages, in order and without errors, then my new message", async () => {
    const { app, store, queryFn, db } = setup([[result("Standup at 09:30.")], [failure("overloaded")], [result("It was about the Q1 budget.", "sess-2")]]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "what's next?" }));
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "anything else?" }));
    expect(store.messages(id).map((m) => m.role)).toEqual(["user", "assistant", "user", "error"]);
    resetSession(db, id);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "what was Ana's mail about?" }));
    const call = queryFn.calls[2]!;
    expect(call.options.resume).toBeUndefined();
    expect(call.prompt).toContain("<earlier-conversation>\nMe:\nwhat's next?\n\nSteward:\nStandup at 09:30.\n\nMe:\nanything else?\n</earlier-conversation>");
    expect(call.prompt.endsWith("My new message:\nwhat was Ana's mail about?")).toBe(true);
    expect(call.prompt).not.toContain("Steward could not answer");
    expect(call.prompt).not.toContain("left out");
  });

  it("labels a brief as the morning brief", async () => {
    const { app, store, queryFn } = setup([[result("Yes, at 14:00.")]]);
    const thread = store.createThread("brief");
    store.addMessage(thread.id, "brief", '{"summary":"Dentist at 14:00"}');
    await sse(await post(app, `/api/threads/${thread.id}/messages`, { text: "is the dentist today?" }));
    expect(queryFn.calls[0]!.prompt).toContain('Morning brief:\n{"summary":"Dentist at 14:00"}');
  });

  it("keeps the newest messages within the limit and says how many were left out", async () => {
    const { app, store, queryFn } = setup([[result("ok")]]);
    const id = await newThread(app);
    const big = "x".repeat(REPLAY_MAX_CHARS / 3);
    for (const n of [1, 2, 3, 4]) store.addMessage(id, n % 2 ? "user" : "assistant", `m${n} ${big}`);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "and now?" }));
    const prompt = queryFn.calls[0]!.prompt;
    expect(prompt).toContain("(2 older messages were left out.)");
    expect(prompt).not.toContain("m1 ");
    expect(prompt).not.toContain("m2 ");
    expect(prompt).toContain("m3 ");
    expect(prompt).toContain("m4 ");
  });

  it("stores the new session, so the next turn sends only its own message", async () => {
    const { app, store, queryFn, db } = setup([[result("a")], [result("b", "sess-2")], [result("c", "sess-2")]]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "first" }));
    resetSession(db, id);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "second" }));
    expect(store.getThread(id)!.sdkSessionId).toBe("sess-2");
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "third" }));
    expect(queryFn.calls[2]!.options.resume).toBe("sess-2");
    expect(queryFn.calls[2]!.prompt).toBe("third");
  });

  it("sends a new thread's first message as is", async () => {
    const { app, queryFn } = setup([[result("hi")]]);
    const id = await newThread(app);
    await sse(await post(app, `/api/threads/${id}/messages`, { text: "hello" }));
    expect(queryFn.calls[0]!.prompt).toBe("hello");
  });
});
