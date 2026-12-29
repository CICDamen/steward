import { Fragment, type MouseEvent, useEffect, useRef, useState } from "react";
import { ActivityIcon, BrandMark, BriefIcon, ChevronIcon, CloseIcon, MailIcon, PlusIcon, SettingsIcon, SidebarIcon, TasksIcon } from "../icons.js";
import { followInApp, navigate } from "../links.js";
import { refreshThreads, useThreads } from "../threads-store.js";
import type { Thread } from "../types.js";
import { togglePref, usePref } from "../ui-prefs.js";
import { proposedRules } from "./DraftsTabs.js";

const SLIDE_MS = 240;

export const threadTitle = (t: Thread) => t.title || (t.kind === "brief" ? "Morning brief" : "New chat");

/** Conversations listed before "Show all". */
export const RECENT_SHOWN = 7;

/** The latest chats, plus the open one when it is older, so the current view is always marked. */
export function recentRows(threads: Thread[], path: string, openThread: Thread | null, all: boolean): Thread[] {
  const rows = all ? [...threads] : threads.slice(0, RECENT_SHOWN);
  const isOpen = (t: Thread) => path === `/t/${t.id}`;
  if (!rows.some(isOpen)) {
    const open = threads.find(isOpen) ?? (openThread?.kind === "chat" && isOpen(openThread) ? openThread : null);
    if (open) rows.push(open);
  }
  return rows;
}

/** The heading a conversation's day goes under: Today, Yesterday, a weekday this week, then a date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const start = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((start(now) - start(ms)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const d = new Date(ms);
  if (days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Recent conversations under a heading that folds them away, grouped by the day they last changed. */
export function RecentThreads({
  threads,
  path,
  go,
  folded,
  onToggle,
  openThread = null,
}: {
  threads: Thread[] | null;
  path: string;
  openThread?: Thread | null;
  go: (href: string) => void;
  folded: boolean;
  onToggle: () => void;
}) {
  const [all, setAll] = useState(false);
  const rows = recentRows(threads ?? [], path, openThread, all);
  return (
    <>
      <h3>
        <button type="button" className="recent-toggle" aria-expanded={!folded} onClick={onToggle}>
          Recent
          <ChevronIcon />
        </button>
      </h3>
      {folded ? null : threads === null ? (
        <p className="muted drawer-item">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted drawer-item">No conversations yet.</p>
      ) : (
        <ul className="drawer-threads">
          {rows.map((t, i) => {
            const day = dayLabel(t.updatedAt);
            return (
              <Fragment key={t.id}>
                {(i === 0 || dayLabel(rows[i - 1]!.updatedAt) !== day) && (
                  <li className="recent-day" aria-hidden="true">
                    {day}
                  </li>
                )}
                <li>
                  <a
                    className="drawer-item"
                    href={`/t/${t.id}`}
                    aria-current={path === `/t/${t.id}` ? "page" : undefined}
                    aria-label={`${threadTitle(t)}, ${day}`}
                    onClick={(e) => followInApp(e, () => go(`/t/${t.id}`))}
                  >
                    <span className="name">{threadTitle(t)}</span>
                  </a>
                </li>
              </Fragment>
            );
          })}
          {threads.length > RECENT_SHOWN && (
            <li>
              <button type="button" className="drawer-item show-all" onClick={() => setAll(!all)}>
                {all ? "Show fewer" : "Show all"}
              </button>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

/**
 * Navigation and recent conversations: the drawer's contents on narrow screens, the sidebar in
 * wide windows. Separate from the dialog so it renders without DOM APIs in tests.
 */
export function MenuPanel({
  threads,
  path,
  go,
  onClose,
  unseen = 0,
  pendingRules = 0,
  openThread = null,
  variant = "drawer",
  onHelp,
  onHide,
}: {
  threads: Thread[] | null;
  path: string;
  go: (href: string) => void;
  onClose?: () => void;
  unseen?: number;
  /** Proposed style rules waiting for a decision. */
  pendingRules?: number;
  openThread?: Thread | null;
  variant?: "drawer" | "sidebar";
  onHelp?: () => void;
  onHide?: () => void;
}) {
  const recentFolded = usePref("recent-folded");
  const sidebar = variant === "sidebar";
  const to = (href: string) => ({ href, onClick: (e: MouseEvent<HTMLAnchorElement>) => followInApp(e, () => go(href)) });
  const current = (on: boolean) => (on ? "page" : undefined);
  // Briefs aren't in the recent list, so an open one marks the brief entry, as do the pages it links to.
  const inBrief = ["/brief/today", "/briefs", "/conflicts"].includes(path) || (openThread?.kind === "brief" && path === `/t/${openThread.id}`);
  return (
    <div className="drawer-inner">
      <div className="drawer-head">
        <a {...to("/")} className="brand" aria-label="steward, home">
          <BrandMark />
          <span className="brand-word">steward</span>
        </a>
        <div className="drawer-head-actions">
          <a {...to("/")} className="icon-btn" aria-label="New chat" title={sidebar ? "New chat (N)" : "New chat"}>
            <PlusIcon />
          </a>
          {sidebar ? (
            <button type="button" className="icon-btn sidebar-hide" aria-label="Hide sidebar" title="Hide sidebar (B)" onClick={onHide}>
              <SidebarIcon />
            </button>
          ) : (
            <button type="button" className="icon-btn" aria-label="Close menu" onClick={onClose}>
              <CloseIcon />
            </button>
          )}
        </div>
      </div>
      <nav className="drawer-nav" aria-label="Main">
        <a {...to("/brief/today")} className="drawer-item" aria-current={current(inBrief)}>
          <BriefIcon />
          Today's brief
        </a>
        <a {...to("/tasks")} className="drawer-item" aria-current={current(path === "/tasks")}>
          <TasksIcon />
          Tasks
        </a>
        <a
          {...to("/drafts/latest")}
          className="drawer-item"
          aria-current={current(path.startsWith("/drafts") || path === "/style")}
          aria-label={pendingRules > 0 ? `Reply drafts, ${proposedRules(pendingRules)}` : undefined}
        >
          <MailIcon />
          Reply drafts
          {pendingRules > 0 && (
            <span className="drawer-badge soft" aria-hidden="true">
              {pendingRules}
            </span>
          )}
        </a>
      </nav>
      <RecentThreads threads={threads} path={path} go={go} openThread={openThread} folded={recentFolded} onToggle={() => togglePref("recent-folded")} />
      <nav className="drawer-foot" aria-label="More">
        <a
          {...to("/activity")}
          className="icon-btn"
          aria-current={current(path === "/activity" || path.startsWith("/activity/"))}
          aria-label={unseen > 0 ? `Activity, ${unseen} new refusal${unseen === 1 ? "" : "s"}` : "Activity"}
          title="Activity"
        >
          <ActivityIcon />
          {unseen > 0 && (
            <span className="drawer-badge" aria-hidden="true">
              {unseen}
            </span>
          )}
        </a>
        <a {...to("/settings")} className="icon-btn" aria-current={current(path === "/settings")} aria-label="Settings" title="Settings">
          <SettingsIcon />
        </a>
        {sidebar && (
          <button type="button" className="icon-btn shortcuts-entry" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={onHelp}>
            <span aria-hidden="true">?</span>
          </button>
        )}
      </nav>
    </div>
  );
}

/**
 * Slide-in navigation drawer on a native modal <dialog>: focus trap, Escape and inert background
 * come from the platform. Closing animates out, then closes the dialog and hands focus back.
 */
export function Menu({
  open,
  path,
  unseen = 0,
  pendingRules = 0,
  openThread = null,
  onClose,
  returnFocus,
}: {
  open: boolean;
  path: string;
  unseen?: number;
  pendingRules?: number;
  openThread?: Thread | null;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const threads = useThreads();
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      void refreshThreads();
      // With autofocus on the dialog itself, showModal focuses the dialog rather than the first
      // link, so the brand doesn't open wearing a focus ring (iOS shows one on every open).
      d.setAttribute("autofocus", "");
      d.showModal();
      requestAnimationFrame(() => setShown(true));
    } else if (!open && d.open) {
      setShown(false);
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const t = setTimeout(() => {
        d.close();
        returnFocus();
      }, reduce ? 0 : SLIDE_MS);
      return () => clearTimeout(t);
    }
  }, [open, returnFocus]);

  const go = (href: string) => {
    onClose();
    navigate(href);
  };

  return (
    <dialog
      ref={ref}
      className={`drawer${shown ? " shown" : ""}`}
      tabIndex={-1}
      aria-label="Menu"
      // Escape fires `cancel`; route it through onClose so the slide-out runs.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // A click whose target is the dialog itself landed on the backdrop.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <MenuPanel threads={threads} path={path} go={go} onClose={onClose} unseen={unseen} pendingRules={pendingRules} openThread={openThread} />
    </dialog>
  );
}
