import type { Options, Query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { TOOL_PREFIX } from "./options.js";

export type QueryFn = (args: { prompt: string; options: Options }) => Query | AsyncIterable<SDKMessage>;

export type ErrorKind = "model_unreachable" | "gateway_unreachable" | "failed";

export type TurnEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; name: string }
  | { type: "tool_result"; id: string; ok: boolean }
  | { type: "done"; text: string; sessionId: string; structured?: unknown }
  | { type: "error"; kind: ErrorKind; sessionId?: string };

export function classifyError(text: string): ErrorKind {
  if (/mcp|gateway/i.test(text)) return "gateway_unreachable";
  if (/connection error|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|proxy|overloaded|API Error: (5\d\d|Connection)|socket hang up|ENOTFOUND/i.test(text)) {
    return "model_unreachable";
  }
  return "failed";
}

/** Tool outcomes carried in an SDK user message; blocks without a tool_use_id are skipped. */
function* toolResults(content: unknown): Generator<TurnEvent> {
  if (!Array.isArray(content)) return;
  for (const block of content as unknown[]) {
    if (typeof block !== "object" || block === null) continue;
    const b = block as { type?: unknown; tool_use_id?: unknown; is_error?: unknown };
    if (b.type === "tool_result" && typeof b.tool_use_id === "string" && b.tool_use_id) {
      yield { type: "tool_result", id: b.tool_use_id, ok: b.is_error !== true };
    }
  }
}

/** Runs one agent turn and yields UI-level events. Never throws. */
export async function* runTurn(queryFn: QueryFn, prompt: string, options: Options): AsyncGenerator<TurnEvent> {
  let sessionId: string | undefined;
  let streamed = "";
  try {
    for await (const m of queryFn({ prompt, options })) {
      if ("session_id" in m && typeof m.session_id === "string") sessionId = m.session_id;
      if (m.type === "stream_event") {
        const e = m.event;
        if (e.type === "content_block_delta" && e.delta.type === "text_delta") {
          streamed += e.delta.text;
          yield { type: "text", delta: e.delta.text };
        } else if (e.type === "content_block_start" && e.content_block.type === "tool_use") {
          const { id, name } = e.content_block;
          yield { type: "tool", id, name: name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : name };
        }
      } else if (m.type === "user") {
        yield* toolResults(m.message.content);
      } else if (m.type === "result") {
        if (m.subtype === "success" && !m.is_error) {
          const done: TurnEvent = { type: "done", text: m.result || streamed, sessionId: m.session_id };
          if (m.structured_output !== undefined) done.structured = m.structured_output;
          yield done;
        } else {
          const detail = m.subtype === "success" ? m.result : m.errors.join("; ");
          yield { type: "error", kind: classifyError(detail), sessionId: m.session_id };
        }
        return;
      }
    }
    yield { type: "error", kind: "failed", ...(sessionId ? { sessionId } : {}) };
  } catch (e) {
    yield { type: "error", kind: classifyError(e instanceof Error ? e.message : String(e)), ...(sessionId ? { sessionId } : {}) };
  }
}
