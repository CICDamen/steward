import { useCallback, useEffect, useRef, useState } from "react";
import { api, send } from "../api.js";
import { ActivityIcon } from "../icons.js";
import { link, navigate } from "../links.js";
import { refreshThreads } from "../threads-store.js";
import { useDocumentTitle } from "../title.js";
import { Markdown } from "../markdown.js";
import type { Message, Thread } from "../types.js";
import { Composer } from "./Composer.js";
import { threadTitle } from "./Menu.js";
import { MessageView } from "./MessageView.js";
import { type Step, ToolSteps } from "./ToolSteps.js";
import { Skeleton } from "./Skeleton.js";

/** Takes a prompt handed over by the intro chat, once: clearing it keeps a reload from resending. */
export function takeAutoSend(): string | null {
  const text = (history.state as { autoSend?: unknown } | null)?.autoSend;
  if (typeof text !== "string") return null;
  history.replaceState(null, "", location.pathname);
  return text;
}

export function ThreadView({ id, onOpen }: { id: string; onOpen?: (thread: Thread) => void }) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<{ text: string; steps: Step[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [todayFailed, setTodayFailed] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useDocumentTitle(thread ? threadTitle(thread) : null, thread !== null);

  const run = useCallback(
    async (text: string | null) => {
      setProblem(null);
      setPending({ text: "", steps: [] });
      if (text !== null) setMessages((ms) => [...ms, { id: -Date.now(), threadId: id, role: "user", content: text, createdAt: Date.now() }]);
      try {
        for await (const ev of send(id, text)) {
          if (ev.event === "text") setPending((p) => p && { ...p, text: p.text + ev.data.delta });
          else if (ev.event === "tool") setPending((p) => p && { ...p, steps: [...p.steps, { ...ev.data, state: "running" }] });
          else if (ev.event === "tool_result") {
            const state = ev.data.ok ? "done" : "failed";
            setPending((p) => p && { ...p, steps: p.steps.map((s) => (s.id === ev.data.id ? { ...s, state } : s)) });
          } else {
            setMessages((ms) => [...ms, ev.data.message]);
            // Mirror the server, which titles a thread after its first message.
            if (text !== null) setThread((t) => (t && !t.title ? { ...t, title: text.slice(0, 80) } : t));
            // The sidebar picks up the new title and the conversation's place at the top.
            void refreshThreads();
          }
        }
      } catch (e) {
        setProblem((e as Error).message);
      } finally {
        setPending(null);
      }
    },
    [id],
  );

  useEffect(() => {
    let live = true;
    api
      .thread(id)
      .then((r) => {
        if (!live) return;
        setThread(r.thread);
        onOpen?.(r.thread);
        setMessages(r.messages);
        const auto = takeAutoSend();
        if (auto !== null) void run(auto);
      })
      .catch((e: Error) => setProblem(e.message));
    return () => {
      live = false;
    };
  }, [id, run, onOpen]);
  // A brief's failure note is retried by rerunning the brief job, which only exists for today's brief.
  useEffect(() => {
    if (thread?.kind !== "brief") return;
    let live = true;
    api
      .briefToday()
      .then((b) => live && setTodayFailed(b.status === "failed" && b.threadId === id))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [thread?.kind, id]);
  // Block body: Chromium's scrollIntoView returns a Promise, which React would call as the effect cleanup.
  // A brief reads top-down, so stay at its header until a follow-up arrives.
  useEffect(() => {
    if (!pending && messages.at(-1)?.role === "brief") return;
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  const retryBrief = async () => {
    setProblem(null);
    try {
      await api.retryBrief();
      navigate("/brief/today", true);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const last = messages.at(-1);
  const canRetry = last?.role === "error" && !pending && (thread?.kind !== "brief" || todayFailed);
  const onRetry = thread?.kind === "brief" ? () => void retryBrief() : () => void run(null);
  return (
    <div className="thread">
      <div className="thread-head">
        {thread?.kind === "brief" && (
          <a className="all-briefs" href="/briefs" onClick={link}>
            Previous briefs
          </a>
        )}
        <h2 className={thread?.kind === "brief" ? "sr-only" : "thread-title"}>{thread ? threadTitle(thread) : ""}</h2>
        <a className="icon-btn thread-activity" href={`/activity/session/${encodeURIComponent(id)}`} onClick={link} aria-label="Activity for this conversation" title="Activity for this conversation">
          <ActivityIcon />
        </a>
      </div>
      <div className="messages" aria-live="polite">
        {thread === null && !problem && <Skeleton kind="cards" />}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} onRetry={m === last && canRetry ? onRetry : undefined} />
        ))}
        {pending && (
          <div className="reply">
            <ToolSteps steps={pending.steps} />
            {pending.text ? <div className="msg assistant pending md">
                <Markdown text={pending.text} />
              </div> : !pending.steps.length && (
                <div className="typing" role="status" aria-label="Thinking">
                  <span />
                  <span />
                  <span />
                </div>
              )}
          </div>
        )}
        {problem && <div className="msg error">{problem}</div>}
        <div ref={end} />
      </div>
      <Composer onSend={(t) => void run(t)} placeholder={thread?.kind === "brief" ? "Ask about this brief…" : "Message steward…"} disabled={!!pending} />
    </div>
  );
}
