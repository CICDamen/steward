import type { Context } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { credentialNames } from "./agent/credentials.js";
import { type AgentRuntime, queryOptions } from "./agent/options.js";
import { type QueryFn, type TurnEvent, runTurn } from "./agent/runner.js";
import type { AuditLog, RunTrigger } from "./audit/log.js";
import { recordRun } from "./audit/record.js";
import { chatSystemPrompt } from "./prompts.js";
import type { Store } from "./store.js";

export const TOOL_LABELS: Record<string, string> = {
  calendar_events: "checking calendar",
  gmail_recent_important: "checking mail",
  chat_recent_mentions: "checking chat",
};

const ERROR_TEXT: Record<string, string> = {
  model_auth: "Steward isn't signed in to the model.",
  model_unreachable: "Steward could not reach the model.",
  gateway_unreachable: "Steward could not reach its gateway.",
  failed: "Steward could not answer this time.",
};

export interface ChatDeps {
  store: Store;
  audit: AuditLog;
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
  const mode = deps.runtime.config.model.auth;
  /** The message shown in the thread; a sign-in failure names the setting to fix (never its value). */
  const errorText = (kind: string) =>
    kind === "model_auth"
      ? `${ERROR_TEXT.model_auth} Set ${credentialNames(mode).join(" and ")} (model.auth: ${mode}) and restart steward.`
      : ERROR_TEXT[kind]!;
  const app = new Hono();

  app.get("/threads", (c) => c.json({ threads: store.listThreads() }));
  app.post("/threads", (c) => c.json({ thread: store.createThread("chat") }, 201));
  app.get("/threads/:id", (c) => {
    const thread = store.getThread(c.req.param("id"));
    if (!thread) return c.json({ error: "not found" }, 404);
    return c.json({ thread, messages: store.messages(thread.id) });
  });

  const stream = (c: Context, threadId: string, text: string, trigger: RunTrigger) =>
    streamSSE(c, async (sse) => {
      busy.add(threadId);
      try {
        const thread = store.getThread(threadId)!;
        const meta = {
          trigger,
          sessionId: threadId,
          threadId,
          model: deps.runtime.config.model.id,
          resumed: thread.sdkSessionId !== null,
        };
        const turn = recordRun(
          deps.audit,
          meta,
          (onRefusal) => {
            const options = queryOptions(deps.runtime, {
              threadId,
              systemPrompt: chatSystemPrompt(deps.runtime.config, now()),
              resume: thread.sdkSessionId,
              onRefusal,
            });
            return runTurn(deps.queryFn, text, options);
          },
          log,
        );
        for await (const ev of turn as AsyncGenerator<TurnEvent>) {
          if (ev.type === "text") await sse.writeSSE({ event: "text", data: JSON.stringify({ delta: ev.delta }) });
          else if (ev.type === "tool") {
            await sse.writeSSE({
              event: "tool",
              data: JSON.stringify({ name: ev.name, label: TOOL_LABELS[ev.name] ?? `using ${ev.name}` }),
            });
          } else if (ev.type === "done") {
            store.setSdkSession(threadId, ev.sessionId);
            const msg = store.addMessage(threadId, "assistant", ev.text);
            await sse.writeSSE({ event: "done", data: JSON.stringify({ message: msg }) });
          } else {
            if (ev.sessionId) store.setSdkSession(threadId, ev.sessionId);
            log(`turn failed in thread ${threadId}: ${ev.kind}`);
            const msg = store.addMessage(threadId, "error", errorText(ev.kind));
            await sse.writeSSE({
              event: "error",
              data: JSON.stringify({ kind: ev.kind, retryable: ev.kind !== "model_auth", message: msg }),
            });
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
    return stream(c, thread.id, body.data.text, "chat");
  });

  /** Re-runs the last user message after a failed turn (the message itself was kept). */
  app.post("/threads/:id/retry", (c) => {
    const thread = store.getThread(c.req.param("id"));
    if (!thread) return c.json({ error: "not found" }, 404);
    if (busy.has(thread.id)) return c.json({ error: "a reply is still being written" }, 409);
    const last = [...store.messages(thread.id)].reverse().find((m) => m.role === "user");
    if (!last) return c.json({ error: "nothing to retry" }, 400);
    return stream(c, thread.id, last.content, "chat_retry");
  });

  return app;
}
