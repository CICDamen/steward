import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { type QueryFn, type TurnEvent, classifyError, runTurn } from "./runner.js";

const resultMsg = (extra: Record<string, unknown>) =>
  ({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "ok",
    session_id: "s1",
    num_turns: 3,
    total_cost_usd: 0.0123,
    usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 900, cache_creation_input_tokens: 40 },
    permission_denials: [
      { tool_name: "WebFetch", tool_use_id: "u1", tool_input: { url: "https://example.com/secret" } },
      { tool_name: "mcp__steward__test_send", tool_use_id: "u2", tool_input: { to: "x" } },
    ],
    ...extra,
  }) as unknown as SDKMessage;

const once = (m: SDKMessage): QueryFn => () =>
  (async function* () {
    yield m;
  })();

describe("runTurn result metadata", () => {
  it("passes figures and denial tool names on the done event, never their inputs", async () => {
    const events = [];
    for await (const e of runTurn(once(resultMsg({})), "p", {})) events.push(e);
    expect(events).toEqual([
      {
        type: "done",
        text: "ok",
        sessionId: "s1",
        meta: {
          figures: { tokensIn: 1200, tokensOut: 80, cacheRead: 900, cacheWrite: 40, costUsd: 0.0123, turns: 3 },
          denials: ["WebFetch", "test_send"],
        },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain("secret");
  });

  it("passes figures on an error result", async () => {
    const events = [];
    for await (const e of runTurn(once(resultMsg({ subtype: "error_during_execution", errors: ["boom"], permission_denials: [] })), "p", {})) {
      events.push(e);
    }
    expect(events[0]).toMatchObject({ type: "error", kind: "failed", meta: { figures: { turns: 3 }, denials: [] } });
  });

  it("tolerates a result without usage fields", async () => {
    const events = [];
    const bare = { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "s1" } as unknown as SDKMessage;
    for await (const e of runTurn(once(bare), "p", {})) events.push(e);
    expect(events[0]).toMatchObject({ meta: { figures: { tokensIn: 0, costUsd: 0, turns: 0 }, denials: [] } });
  });
});

describe("classifyError", () => {
  it("recognises sign-in failures before anything else", () => {
    for (const text of [
      "Not logged in · Please run /login",
      "Invalid API key · Please run /login",
      'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
      "OAuth token has expired. Please obtain a new token or refresh your existing token.",
      "OAuth token has been revoked",
    ]) {
      expect(classifyError(text), text).toBe("model_auth");
    }
  });

  it("keeps the other kinds", () => {
    expect(classifyError("API Error: Connection error.")).toBe("model_unreachable");
    expect(classifyError("API Error: 529 overloaded")).toBe("model_unreachable");
    expect(classifyError("MCP server steward failed to connect")).toBe("gateway_unreachable");
    expect(classifyError("something else")).toBe("failed");
  });
});

const stream = (event: unknown) => ({ type: "stream_event", event, session_id: "s", parent_tool_use_id: null, uuid: "u" }) as unknown as SDKMessage;
const toolUse = (id: string, name: string) =>
  stream({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id, name: `mcp__steward__${name}`, input: {} } });
// Shape of the SDK's synthetic user message that returns tool results to the model.
const user = (content: unknown) =>
  ({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: "s", uuid: "u2" }) as unknown as SDKMessage;
const done = { type: "result", subtype: "success", is_error: false, result: "ok", session_id: "s" } as unknown as SDKMessage;

async function events(msgs: SDKMessage[]): Promise<TurnEvent[]> {
  const q: QueryFn = () =>
    (async function* () {
      for (const m of msgs) yield m;
    })();
  const out: TurnEvent[] = [];
  for await (const e of runTurn(q, "hi", {})) out.push(e);
  return out;
}

describe("runTurn tool events", () => {
  it("reports a successful tool result with its call id", async () => {
    const out = await events([
      toolUse("toolu_1", "calendar_events"),
      user([{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: "[]" }] }]),
      done,
    ]);
    expect(out.slice(0, 2)).toEqual([
      { type: "tool", id: "toolu_1", name: "calendar_events" },
      { type: "tool_result", id: "toolu_1", ok: true },
    ]);
  });

  it("reports an error result as not ok", async () => {
    const out = await events([
      toolUse("toolu_2", "gmail_recent_important"),
      user([{ type: "tool_result", tool_use_id: "toolu_2", is_error: true, content: "denied by policy" }]),
      done,
    ]);
    expect(out[1]).toEqual({ type: "tool_result", id: "toolu_2", ok: false });
  });

  it("ignores malformed blocks and plain user text", async () => {
    const out = await events([
      user([{ type: "tool_result", content: "no id" }, null, { type: "text", text: "hello" }]),
      user("plain string content"),
      done,
    ]);
    expect(out.map((e) => e.type)).toEqual(["done"]);
  });
});

describe("runTurn prompts", () => {
  it("passes a stream of user messages with a text and an image block to the SDK", async () => {
    const content = [
      { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: "AAAA" } },
      { type: "text" as const, text: "what is this?" },
    ];
    const seen: unknown[] = [];
    const queryFn: QueryFn = ({ prompt }) =>
      (async function* () {
        for await (const m of prompt as AsyncIterable<SDKUserMessage>) seen.push(m.message.content);
        yield resultMsg({});
      })();
    async function* messages(): AsyncGenerator<SDKUserMessage> {
      yield { type: "user", parent_tool_use_id: null, message: { role: "user", content } };
    }
    const events = [];
    for await (const e of runTurn(queryFn, messages(), {})) events.push(e.type);
    expect(seen).toEqual([content]);
    expect(events).toEqual(["done"]);
  });
});
