import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIcon, BriefIcon, ChevronIcon, CloseIcon, ConflictIcon, MailIcon, PlusIcon, SettingsIcon, SidebarIcon, TasksIcon, WrenchIcon } from "../icons.js";
import { navigate } from "../links.js";
import { refreshThreads, useThreads } from "../threads-store.js";
import type { Thread } from "../types.js";
import { togglePref, usePref } from "../ui-prefs.js";

const SLIDE_MS = 240;

export const threadTitle = (t: Thread) => t.title || (t.kind === "brief" ? "Morning brief" : "New chat");

/** Keys shown as keycaps, for the sidebar's shortcut entry. */
export function KeyHint({ keys }: { keys: string[] }) {
  return (
    <span className="key-hint" aria-hidden="true">
      {keys.map((k) => (
        <kbd key={k}>{k.toUpperCase()}</kbd>
      ))}
    </span>
  );
}

/** Recent conversations under a heading that folds them away. */
export function RecentThreads({
  threads,
  path,
  go,
  folded,
  onToggle,
}: {
  threads: Thread[] | null;
  path: string;
  go: (href: string) => void;
  folded: boolean;
  onToggle: () => void;
}) {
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
      ) : threads.length === 0 ? (
        <p className="muted drawer-item">No conversations yet.</p>
      ) : (
        <ul className="drawer-threads">
          {threads.map((t) => (
            <li key={t.id}>
              <a className="drawer-item" href={`/t/${t.id}`} aria-current={path === `/t/${t.id}` ? "page" : undefined} onClick={(e) => (e.preventDefault(), go(`/t/${t.id}`))}>
                <span className="name">{threadTitle(t)}</span>
                <span className="when">{new Date(t.updatedAt).toLocaleDateString()}</span>
              </a>
            </li>
          ))}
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
  variant = "drawer",
  onHelp,
  onHide,
}: {
  threads: Thread[] | null;
  path: string;
  go: (href: string) => void;
  onClose?: () => void;
  unseen?: number;
  variant?: "drawer" | "sidebar";
  onHelp?: () => void;
  onHide?: () => void;
}) {
  const recentFolded = usePref("recent-folded");
  const sidebar = variant === "sidebar";
  const item = (href: string, icon: ReactNode, label: string, extra?: { current?: boolean; badge?: ReactNode; aria?: string | undefined }) => (
    <a
      className="drawer-item"
      href={href}
      aria-current={(extra?.current ?? path === href) ? "page" : undefined}
      aria-label={extra?.aria}
      onClick={(e) => (e.preventDefault(), go(href))}
    >
      {icon}
      {label}
      {extra?.badge}
    </a>
  );
  return (
    <div className="drawer-inner">
      <div className="drawer-head">
        <strong>steward</strong>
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
      <nav className="drawer-nav" aria-label="Main">
        {item("/", <PlusIcon />, "New chat")}
        {item("/brief/today", <BriefIcon />, "Today's brief")}
        {item("/tasks", <TasksIcon />, "Tasks")}
        {item("/drafts/latest", <MailIcon />, "Reply drafts", { current: path.startsWith("/drafts") })}
        {item("/style", <WrenchIcon />, "Writing style")}
        {item("/conflicts", <ConflictIcon />, "Conflicts")}
        {item("/activity", <ActivityIcon />, "Activity", {
          current: path === "/activity" || path.startsWith("/activity/"),
          badge: unseen > 0 && (
            <span className="drawer-badge" aria-hidden="true">
              {unseen}
            </span>
          ),
          aria: unseen > 0 ? `Activity, ${unseen} new refusal${unseen === 1 ? "" : "s"}` : undefined,
        })}
        {item("/settings", <SettingsIcon />, "Settings")}
      </nav>
      <RecentThreads threads={threads} path={path} go={go} folded={recentFolded} onToggle={() => togglePref("recent-folded")} />
      {sidebar && (
        <button type="button" className="drawer-item shortcuts-entry" onClick={onHelp}>
          Keyboard shortcuts
          <KeyHint keys={["?"]} />
        </button>
      )}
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
  onClose,
  returnFocus,
}: {
  open: boolean;
  path: string;
  unseen?: number;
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
      <MenuPanel threads={threads} path={path} go={go} onClose={onClose} unseen={unseen} />
    </dialog>
  );
}
