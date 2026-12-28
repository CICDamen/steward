import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { type QueryFn, type TurnEvent, runTurn } from "./runner.js";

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
