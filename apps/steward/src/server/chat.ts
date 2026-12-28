import type { Context } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { toolMeta } from "@steward/shared";
import { z } from "zod";
import { type AgentRuntime, queryOptions } from "./agent/options.js";
import { type QueryFn, type TurnEvent, runTurn } from "./agent/runner.js";
import { chatSystemPrompt } from "./prompts.js";
import type { Store, ToolUse } from "./store.js";

const ERROR_TEXT: Record<string, string> = {
  model_unreachable: "Steward could not reach the model.",
  gateway_unreachable: "Steward could not reach its gateway.",
  failed: "Steward could not answer this time.",
};

export interface ChatDeps {
  store: Store;
  runtime: AgentRuntime;
  queryFn: QueryFn;
  now?: () => number;
  log?: (msg: string) => void;
}

const MessageBody = z.object({ text: z.string().trim().min(1).max(4000) });

export function chatRoutes(deps: ChatDeps): Hono {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? console.error;
  const busy = new Set<string>();
  const app = new Hono();

  app.get("/threads", (c) => c.json({ threads: store.listThreads() }));
  app.post("/threads", (c) => c.json({ thread: store.createThread("chat") }, 201));
  app.get("/threads/:id", (c) => {
    const thread = store.getThread(c.req.param("id"));
    if (!thread) return c.json({ error: "not found" }, 404);
    return c.json({ thread, messages: store.messages(thread.id) });
  });

  const stream = (c: Context, threadId: string, text: string) =>
    streamSSE(c, async (sse) => {
      busy.add(threadId);
      try {
        const thread = store.getThread(threadId)!;
        const options = queryOptions(deps.runtime, {
          threadId,
          systemPrompt: chatSystemPrompt(deps.runtime.config, now()),
          resume: thread.sdkSessionId,
        });
        // Call outcomes in call order; a call with no result seen is recorded as ok (the audit log is authoritative).
        const tools = new Map<string, ToolUse>();
        for await (const ev of runTurn(deps.queryFn, text, options) as AsyncGenerator<TurnEvent>) {
          if (ev.type === "text") await sse.writeSSE({ event: "text", data: JSON.stringify({ delta: ev.delta }) });
          else if (ev.type === "tool") {
            tools.set(ev.id, { name: ev.name, ok: true });
            const { label, icon } = toolMeta(ev.name);
            await sse.writeSSE({ event: "tool", data: JSON.stringify({ id: ev.id, name: ev.name, label, icon }) });
          } else if (ev.type === "tool_result") {
            const call = tools.get(ev.id);
            if (call) call.ok = ev.ok;
            await sse.writeSSE({ event: "tool_result", data: JSON.stringify({ id: ev.id, ok: ev.ok }) });
          } else if (ev.type === "done") {
            store.setSdkSession(threadId, ev.sessionId);
            const msg = store.addMessage(threadId, "assistant", ev.text, [...tools.values()]);
            await sse.writeSSE({ event: "done", data: JSON.stringify({ message: msg }) });
          } else {
            if (ev.sessionId) store.setSdkSession(threadId, ev.sessionId);
            log(`turn failed in thread ${threadId}: ${ev.kind}`);
            const msg = store.addMessage(threadId, "error", ERROR_TEXT[ev.kind]!);
            await sse.writeSSE({ event: "error", data: JSON.stringify({ kind: ev.kind, retryable: true, message: msg }) });
          }
        }
      } finally {
        busy.delete(threadId);
      }
    });

  app.post("/threads/:id/messages", async (c) => {
    const thread = store.getThread(c.req.param("id"));
    if (!thread) return c.json({ error: "not found" }, 404);
    const body = MessageBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "text required (1-4000 characters)" }, 400);
    if (busy.has(thread.id)) return c.json({ error: "a reply is still being written" }, 409);
    store.addMessage(thread.id, "user", body.data.text);
    store.setTitleIfEmpty(thread.id, body.data.text);
    return stream(c, thread.id, body.data.text);
  });

  /** Re-runs the last user message after a failed turn (the message itself was kept). */
  app.post("/threads/:id/retry", (c) => {
    const thread = store.getThread(c.req.param("id"));
    if (!thread) return c.json({ error: "not found" }, 404);
    if (busy.has(thread.id)) return c.json({ error: "a reply is still being written" }, 409);
    const last = [...store.messages(thread.id)].reverse().find((m) => m.role === "user");
    if (!last) return c.json({ error: "nothing to retry" }, 400);
    return stream(c, thread.id, last.content);
  });

  return app;
}
