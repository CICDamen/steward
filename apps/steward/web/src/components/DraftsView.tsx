import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { AlertIcon, ChatIcon, ChevronDownIcon, MailIcon, SkipIcon } from "../icons.js";
import { link } from "../links.js";
import type { DraftItem, DraftRun, DraftsLatest } from "../types.js";
import { AppLink, Count } from "./BriefView.js";
import { LiveDraftsTabs } from "./DraftsTabs.js";
import { LargeTitle } from "../topbar.js";
import { Skeleton } from "./Skeleton.js";

/** What a failed run's summary says, by its error code. */
export const RUN_FAILURES: Record<NonNullable<DraftRun["error"]>, string> = {
  mail_unreadable: "Mail could not be read, so no drafts were written.",
  model_auth: "steward isn't signed in to the model. Drafts written before it stopped are listed below.",
  failed: "The run stopped before it finished. Drafts written before it stopped are listed below.",
};

export const mailThreadUrl = (threadId: string) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;

/** What a run says about Google Chat when it wrote no replies there. */
export const CHAT_PROBLEMS: Record<Exclude<NonNullable<DraftRun["chat"]>, "ok">, string> = {
  unreadable: "Google Chat could not be read.",
  no_self: "Chat replies need google.chat.selfUserId in the config, so steward can tell your messages from others'.",
  failed: "The replies could not be written.",
};

/** A Google Chat reply: Chat has no drafts, so I copy the text and paste it in the conversation. */
export function ChatReply({ body, link: href }: { body: string; link: string | null }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(body))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );
  return (
    <>
      <p className="chat-reply">{body}</p>
      <div className="row">
        <button type="button" onClick={() => void copy()}>
          {state === "copied" ? "Copied" : "Copy"}
        </button>
        {href && (
          <a className="button secondary" href={href} target="_blank" rel="noreferrer">
            Open in Google Chat
          </a>
        )}
      </div>
      <p className="muted small" role="status">
        {state === "failed" ? "Copying didn't work. Select the text instead." : ""}
      </p>
    </>
  );
}

/** The sender's name without the address, for a compact entry. */
export function senderName(from: string): string {
  const name = /^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1]?.trim();
  return name || from.trim() || "Unknown sender";
}

export function runTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** A draft entry: sender, subject, a link that opens the draft in Gmail, and a feedback box. */
export function DraftEntry({
  item,
  onFeedback,
}: {
  item: DraftItem;
  onFeedback?: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const submit = async () => {
    if (!onFeedback || !text.trim()) return;
    setState("saving");
    try {
      await onFeedback(text.trim());
      setText("");
      setState("saved");
    } catch {
      setState("failed");
    }
  };
  return (
    <li className="draft">
      <div className="draft-head">
        <strong>{senderName(item.sender)}</strong>
        {item.outcome === "replaced" && <span className="draft-tag">updated</span>}
      </div>
      <div className="draft-subject">{item.subject || "(no subject)"}</div>
      {item.reason && <p className="draft-reason">{item.reason}</p>}
      {item.channel === "chat" ? (
        <ChatReply body={item.body ?? ""} link={item.link} />
      ) : item.link && (
        <a className="button secondary" href={item.link} target="_blank" rel="noreferrer">
          Open draft in Gmail
        </a>
      )}
      <form
        className="feedback"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor={`fb-${item.id}`} className="visually-hidden">
          Feedback on this draft
        </label>
        <input
          id={`fb-${item.id}`}
          value={text}
          maxLength={300}
          placeholder="Feedback, e.g. too formal, drop the greeting"
          onChange={(e) => {
            setText(e.target.value);
            if (state !== "saving") setState("idle");
          }}
        />
        <button type="submit" className="secondary" disabled={!text.trim() || state === "saving"}>
          Save
        </button>
      </form>
      {state === "saved" && (
        <p className="muted" role="status">
          Saved as a style rule.
        </p>
      )}
      {state === "failed" && (
        <p className="notice" role="alert">
          The feedback wasn't saved. Try again.
        </p>
      )}
    </li>
  );
}

/** One run's summary: drafts with feedback boxes, then skipped threads with reasons. */
export function DraftSummary({
  run,
  onFeedback,
}: {
  run: DraftRun;
  onFeedback?: (itemId: number, text: string) => Promise<void>;
}) {
  const written = run.items.filter((i) => i.outcome !== "skipped");
  const drafts = written.filter((i) => i.channel === "mail");
  const chats = written.filter((i) => i.channel === "chat");
  const list = (items: DraftItem[]) => (
    <ul className="draft-list">
      {items.map((d) => (
        <DraftEntry key={d.id} item={d} {...(onFeedback ? { onFeedback: (t: string) => onFeedback(d.id, t) } : {})} />
      ))}
    </ul>
  );
  const skipped = run.items.filter((i) => i.outcome === "skipped");
  return (
    <div className="brief drafts">
      <div className="brief-head">
        <LargeTitle>Reply drafts</LargeTitle>
        <p className="brief-generated">
          {run.trigger === "manual" ? "Run by you" : "Scheduled run"}, {runTime(run.startedAt)}
        </p>
      </div>
      {run.status === "failed" && run.error && (
        <div className="notice" role="alert">
          <AlertIcon /> {RUN_FAILURES[run.error]}
        </div>
      )}
      <section className="brief-section">
        <h3>
          <span className="brief-section-icon" data-tone="red">
            <MailIcon />
          </span>
          <AppLink href="https://mail.google.com/mail/u/0/#drafts" app="Gmail">
            Drafts in Gmail
          </AppLink>
          <Count n={drafts.length} />
        </h3>
        {drafts.length === 0 ? (
          <p className="brief-empty">No drafts in this run.</p>
        ) : (
          list(drafts)
        )}
      </section>
      {run.chat && (
        <section className="brief-section">
          <h3>
            <span className="brief-section-icon" data-tone="green">
              <ChatIcon />
            </span>
            Replies for Google Chat
            <Count n={chats.length} />
          </h3>
          {run.chat !== "ok" ? <p className="brief-empty failed">{CHAT_PROBLEMS[run.chat]}</p> : chats.length === 0 ? <p className="brief-empty">No replies in this run.</p> : list(chats)}
        </section>
      )}
      {skipped.length > 0 && (
        // Folded by default: the reasons are there to check, not to read every run.
        <details className="brief-section fold-section">
          <summary>
            <h3>
              <span className="brief-section-icon">
                <SkipIcon />
              </span>
              Skipped
              <Count n={skipped.length} />
              <span className="fold-chevron">
                <ChevronDownIcon />
              </span>
            </h3>
          </summary>
          <ul className="skip-list">
            {skipped.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{senderName(s.sender)}</strong> ·{" "}
                  <AppLink href={s.channel === "chat" ? s.link : mailThreadUrl(s.threadId)} app={s.channel === "chat" ? "Google Chat" : "Gmail"}>
                    {s.subject || "(no subject)"}
                  </AppLink>
                </div>
                <div className="muted">{s.reason}</div>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="muted">
        steward never sends. Review each draft in Gmail, or paste a reply in Google Chat, and send it yourself. Feedback becomes a rule in{" "}
        <a href="/style" onClick={link}>
          Writing style
        </a>
        .
      </p>
    </div>
  );
}

/** The drafts page: the latest run (or the one in `runId`), with "Run now". */
export function DraftsPage({ runId }: { runId?: string | undefined }) {
  const [latest, setLatest] = useState<DraftsLatest | null>(null);
  const [run, setRun] = useState<DraftRun | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      const l = await api.draftsLatest();
      setLatest(l);
      setRun(runId ? await api.draftRun(runId) : l.run);
      setErr(null);
      return l;
    } catch {
      setErr("The drafts could not be loaded.");
      return null;
    }
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a run is in progress, check every few seconds until its summary is stored.
  useEffect(() => {
    if (!latest?.running) return;
    const timer = setTimeout(() => void load(), 4000);
    return () => clearTimeout(timer);
  }, [latest, load]);

  const runNow = async () => {
    setStarting(true);
    try {
      await api.runDraftsNow();
    } catch (e) {
      setErr(e instanceof Error && e.message === "a run is in progress" ? "A run is already in progress." : "The run could not start.");
    } finally {
      setStarting(false);
      await load();
    }
  };

  return (
    <div className="page">
      <LiveDraftsTabs current="drafts" />
      <DraftsToolbar latest={latest} starting={starting} onRunNow={() => void runNow()} />
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
      {latest === null && !err ? (
        <Skeleton kind="cards" />
      ) : run ? (
        <DraftSummary run={run} onFeedback={async (id, text) => void (await api.draftFeedback(id, text))} />
      ) : latest ? (
        <p className="muted">No drafting runs yet.</p>
      ) : null}
    </div>
  );
}

export function DraftsToolbar({ latest, starting, onRunNow }: { latest: DraftsLatest | null; starting: boolean; onRunNow: () => void }) {
  if (!latest) return null;
  if (!latest.enabled) return <p className="muted">Reply drafting is off.</p>;
  return (
    <div className="row drafts-toolbar">
      {latest.running ? (
        <p className="muted" role="status">
          A run is in progress…
        </p>
      ) : (
        <button type="button" onClick={onRunNow} disabled={starting}>
          Run now
        </button>
      )}
    </div>
  );
}
