import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { type QueryFn, classifyError, runTurn } from "./runner.js";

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
