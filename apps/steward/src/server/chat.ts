import type { AuthMode } from "@steward/config";
import type { Context } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { toolMeta } from "@steward/shared";
import { z } from "zod";
import { credentialNames } from "./agent/credentials.js";
import { type AgentRuntime, queryOptions } from "./agent/options.js";
import { type ErrorKind, type QueryFn, type TurnEvent, runTurn } from "./agent/runner.js";
import type { AuditLog, RunTrigger } from "./audit/log.js";
import { recordRun } from "./audit/record.js";
import { chatSystemPrompt } from "./prompts.js";
import type { Message, Store, ToolUse } from "./store.js";

const ERROR_TEXT: Record<ErrorKind, string> = {
  model_auth: "Steward isn't signed in to the model.",
  model_unreachable: "Steward could not reach the model.",
  gateway_unreachable: "Steward could not reach its gateway.",
  failed: "Steward could not answer this time.",
};

/** What I'm told when a turn fails; a sign-in failure names the setting to fix (never its value). */
export function turnErrorText(kind: ErrorKind, mode: AuthMode): string {
  return kind === "model_auth"
    ? `${ERROR_TEXT.model_auth} Set ${credentialNames(mode).join(" and ")} (model.auth: ${mode}) and restart steward.`
    : ERROR_TEXT[kind];
}

/** The most earlier-message text a reset thread's first turn carries (design D4). */
export const REPLAY_MAX_CHARS = 40_000;

const REPLAY_LABEL: Partial<Record<Message["role"], string>> = { user: "Me", assistant: "Steward", brief: "Morning brief" };

/**
 * The prompt for a turn in a thread whose SDK session was reset by retention: the thread's earlier
 * messages, newest kept within REPLAY_MAX_CHARS, then the new message. "Earlier" is everything before
 * the last user message, which is the one this turn answers. Error messages are left out. Returns
 * `text` unchanged when there is nothing earlier.
 */
export function promptWithEarlierMessages(messages: Message[], text: string): string {
  const current = messages.map((m) => m.role).lastIndexOf("user");
  const earlier = messages.slice(0, Math.max(current, 0)).filter((m) => REPLAY_LABEL[m.role]);
  if (!earlier.length) return text;
  const blocks: string[] = [];
  let used = 0;
  for (let i = earlier.length - 1; i >= 0; i--) {
    const m = earlier[i]!;
    const block = `${REPLAY_LABEL[m.role]}:\n${m.content}`;
    if (used + block.length > REPLAY_MAX_CHARS) break;
    blocks.unshift(block);
    used += block.length;
  }
  const dropped = earlier.length - blocks.length;
  const note = dropped ? `(${dropped} older message${dropped === 1 ? " was" : "s were"} left out.)\n\n` : "";
  return `This conversation started earlier. Its earlier messages follow, as I and you saw them; results of tools you called back then are no longer available, so call the tools again if you need them.

<earlier-conversation>
${note}${blocks.join("\n\n")}
</earlier-conversation>

My new message:
${text}`;
}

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
  const app = new Hono();

  /** Recent chats. Briefs have their own list at /briefs. */
  app.get("/threads", (c) => c.json({ threads: store.listThreads("chat") }));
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
            const prompt = thread.sdkSessionId === null ? promptWithEarlierMessages(store.messages(threadId), text) : text;
            return runTurn(deps.queryFn, prompt, options);
          },
          log,
        );
        // Call outcomes in call order; a call with no result seen is recorded as ok (the audit log is authoritative).
        const tools = new Map<string, ToolUse>();
        for await (const ev of turn as AsyncGenerator<TurnEvent>) {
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
            const msg = store.addMessage(threadId, "error", turnErrorText(ev.kind, mode));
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
