import { useCallback, useEffect, useRef, useState } from "react";
import { api, send } from "../api.js";
import { link, navigate } from "../links.js";
import type { Message, Thread } from "../types.js";
import { MessageView } from "./MessageView.js";

export function ThreadView({ id }: { id: string }) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<{ text: string; tool: string | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [todayFailed, setTodayFailed] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    api
      .thread(id)
      .then((r) => {
        if (!live) return;
        setThread(r.thread);
        setMessages(r.messages);
      })
      .catch((e: Error) => setProblem(e.message));
    return () => {
      live = false;
    };
  }, [id]);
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
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  const run = useCallback(
    async (text: string | null) => {
      setProblem(null);
      setPending({ text: "", tool: null });
      if (text !== null) setMessages((ms) => [...ms, { id: -Date.now(), threadId: id, role: "user", content: text, createdAt: Date.now() }]);
      try {
        for await (const ev of send(id, text)) {
          if (ev.event === "text") setPending((p) => ({ text: (p?.text ?? "") + ev.data.delta, tool: null }));
          else if (ev.event === "tool") setPending((p) => ({ text: p?.text ?? "", tool: ev.data.label }));
          else setMessages((ms) => [...ms, ev.data.message]);
        }
      } catch (e) {
        setProblem((e as Error).message);
      } finally {
        setPending(null);
      }
    },
    [id],
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    setDraft("");
    void run(text);
  };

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
        <h2 className="thread-title">{thread?.title || (thread?.kind === "brief" ? "Morning brief" : "New chat")}</h2>
        <a className="thread-activity" href={`/activity/session/${encodeURIComponent(id)}`} onClick={link} title="Activity for this conversation">
          Activity
        </a>
      </div>
      <div className="messages" aria-live="polite">
        {messages.map((m) => (
          <MessageView key={m.id} m={m} onRetry={m === last && canRetry ? onRetry : undefined} />
        ))}
        {pending && (
          <div className="msg assistant pending">
            {pending.text}
            {pending.tool && <span className="tool">{pending.tool}…</span>}
            {!pending.text && !pending.tool && <span className="tool">thinking…</span>}
          </div>
        )}
        {problem && <div className="msg error">{problem}</div>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={submit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={thread?.kind === "brief" ? "Ask about this brief…" : "What's next?"}
          maxLength={4000}
          aria-label="Message"
        />
        <button type="submit" disabled={!draft.trim() || !!pending}>
          Send
        </button>
      </form>
    </div>
  );
}
