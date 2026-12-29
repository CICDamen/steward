import { type ReactNode, useEffect, useState } from "react";
import { api } from "../api.js";
import { BriefIcon, CalendarIcon, ConflictIcon, MailIcon, type Tone } from "../icons.js";
import { navigate } from "../links.js";
import type { HomeContext, PartOfDay } from "../types.js";
import { Composer } from "./Composer.js";

const HELLO: Record<PartOfDay, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  night: "Hi",
};
const FOLLOW_UP: Record<PartOfDay, string> = {
  morning: "Want me to look at what's on today?",
  afternoon: "What can I look into for you?",
  evening: "Anything to check before tomorrow?",
  night: "Up late? I can check what tomorrow looks like.",
};

export const PROMPTS = {
  next: "What's next?",
  conflicts: "Any conflicts today?",
  urgent: "Anything urgent in mail or chat?",
} as const;

export function greeting(home: Pick<HomeContext, "partOfDay" | "firstName">): string {
  return home.firstName ? `${HELLO[home.partOfDay]}, ${home.firstName}` : HELLO[home.partOfDay];
}

/** Scripted opening message and suggestion chips; no model call. */
export function IntroView({ home, onPrompt, onBrief }: { home: HomeContext; onPrompt: (text: string) => void; onBrief: (threadId: string) => void }) {
  const chip = (icon: ReactNode, label: string, onClick?: () => void, tone?: Tone) => (
    <button type="button" className="prompt-chip" disabled={!onClick} onClick={onClick} data-tone={tone}>
      {icon}
      {label}
    </button>
  );
  const briefId = home.brief.threadId;
  return (
    <div className="messages" aria-live="polite">
      <div className="msg assistant greeting">
        <strong>{greeting(home)}.</strong>
        {FOLLOW_UP[home.partOfDay]}
      </div>
      <div className="prompt-chips" role="group" aria-label="Suggestions">
        {chip(<CalendarIcon />, PROMPTS.next, () => onPrompt(PROMPTS.next), "blue")}
        {briefId
          ? chip(<BriefIcon />, home.brief.status === "failed" ? "Today's brief (failed)" : "Today's brief", () => onBrief(briefId), "amber")
          : chip(<BriefIcon />, "Brief not ready yet")}
        {chip(<ConflictIcon />, PROMPTS.conflicts, () => onPrompt(PROMPTS.conflicts), "orange")}
        {chip(<MailIcon />, PROMPTS.urgent, () => onPrompt(PROMPTS.urgent), "red")}
      </div>
    </div>
  );
}

const FALLBACK: HomeContext = { partOfDay: "afternoon", firstName: null, brief: { status: "pending", threadId: null } };

/** Home page: opens as a conversation. Sending starts a new thread that sends the prompt on open. */
export function IntroChat() {
  const [home, setHome] = useState<HomeContext | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.home().then(setHome).catch(() => setHome(FALLBACK));
  }, []);
  const start = async (text: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const { thread } = await api.newThread();
      navigate(`/t/${thread.id}`, false, { autoSend: text });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="intro">
      {home ? <IntroView home={home} onPrompt={(t) => void start(t)} onBrief={(id) => navigate(`/t/${id}`)} /> : <div className="messages" />}
      <Composer onSend={(t) => void start(t)} placeholder="Ask steward anything…" disabled={busy} focusOnMount />
    </div>
  );
}
