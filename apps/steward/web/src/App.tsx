import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "./api.js";
import { ConflictList } from "./components/ConflictList.js";
import { BriefsPage } from "./components/Briefs.js";
import { DraftsPage } from "./components/DraftsView.js";
import { StylePage } from "./components/StyleMemory.js";
import { Activity } from "./components/activity/Activity.js";
import { IntroChat } from "./components/IntroChat.js";
import { Menu, MenuPanel } from "./components/Menu.js";
import { Settings } from "./components/Settings.js";
import { ShortcutHelp } from "./components/ShortcutHelp.js";
import { TasksPage } from "./components/Tasks.js";
import { ThreadView } from "./components/ThreadView.js";
import { BrandMark, ChatIcon, MenuIcon, SettingsIcon, SidebarIcon } from "./icons.js";
import { link, navigate } from "./links.js";
import { SHORTCUT_HELP_EVENT, type ShortcutAction, focusComposer, focusTaskAdd, initialShortcutState, isTypingTarget, nextShortcut, openShortcutHelp } from "./shortcuts.js";
import { refreshThreads, useThreads } from "./threads-store.js";
import { refreshPendingRules, usePendingRules } from "./style-pending.js";
import { useDocumentTitle } from "./title.js";
import { LargeTitle, useCollapsedTitle, useScrolled } from "./topbar.js";
import type { ConflictPair, Thread } from "./types.js";
import { setPref, togglePref, usePref } from "./ui-prefs.js";
import { Skeleton } from "./components/Skeleton.js";

function refreshNav() {
  void refreshThreads();
  void refreshPendingRules();
}

function usePath(): { path: string; search: string } {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search });
  const shown = useRef(loc.path);
  useEffect(() => {
    // Every navigation refreshes the lists and counts in the navigation, which covers a chat just started.
    const on = () => {
      const next = { path: location.pathname, search: location.search };
      // A new page fades in where the browser can; a changed filter on the same page just updates.
      const fade = next.path !== shown.current && typeof document.startViewTransition === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
      shown.current = next.path;
      if (fade) document.startViewTransition(() => flushSync(() => setLoc(next)));
      else setLoc(next);
      refreshNav();
    };
    addEventListener("popstate", on);
    // The service worker asks an open window to navigate when a notification is tapped.
    const onMsg = (e: MessageEvent<{ type?: string; url?: string }>) => {
      if (e.data?.type === "navigate" && e.data.url?.startsWith("/")) navigate(e.data.url);
    };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => {
      removeEventListener("popstate", on);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
    };
  }, []);
  return loc;
}

/** Refusals since Activity was last opened; opening Activity marks them seen. */
function useUnseenRefusals(path: string): number {
  const [n, setN] = useState(0);
  const inActivity = path.startsWith("/activity");
  useEffect(() => {
    if (inActivity) {
      setN(0);
      void api.auditSeen().catch(() => {});
    } else {
      void api.auditUnseen().then((r) => setN(r.refusals)).catch(() => {});
    }
  }, [inActivity, path]);
  return n;
}

/** Refreshes the navigation on start and whenever the window comes back into view. */
function useNavRefresh() {
  useEffect(() => {
    refreshNav();
    const onVisible = () => document.visibilityState === "visible" && refreshNav();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}

/** Title label for a section path; conversations set their own. */
export function sectionLabel(path: string): string | null {
  if (path.startsWith("/drafts")) return "Reply drafts";
  if (path === "/brief/today") return "Today's brief";
  if (path === "/briefs") return "Morning briefs";
  if (path === "/tasks") return "Tasks";
  if (path === "/style") return "Writing style";
  if (path === "/conflicts") return "Conflicts";
  if (path === "/activity" || path.startsWith("/activity/")) return "Activity";
  if (path === "/settings") return "Settings";
  return null;
}

/** Hides or shows the sidebar and moves focus to the button that undoes it. */
function setSidebarHidden(hidden: boolean) {
  setPref("sidebar-hidden", hidden);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(hidden ? ".sidebar-show" : ".sidebar-hide")?.focus());
}

/** Runs a shortcut action. */
function runShortcut(action: ShortcutAction) {
  if (action === "help") openShortcutHelp();
  else if (action === "focus-composer") focusComposer();
  else if (action === "add-task") {
    if (focusTaskAdd()) return;
    // From elsewhere: open Tasks, then focus the box once the list has loaded and drawn it.
    navigate("/tasks");
    let tries = 0;
    const retry = () => !focusTaskAdd() && ++tries < 30 && setTimeout(retry, 100);
    setTimeout(retry, 0);
  }
  else if (action === "toggle-sidebar") {
    // Narrow windows have no sidebar, so the key would change something I can't see.
    if (matchMedia("(min-width: 900px)").matches) togglePref("sidebar-hidden");
  } else if (action === "new-chat") {
    if (location.pathname !== "/") navigate("/");
    requestAnimationFrame(() => focusComposer());
  } else navigate(action.slice("go:".length));
}

/** One keydown listener feeding the shortcut reducer. */
function useShortcuts() {
  useEffect(() => {
    let state = initialShortcutState;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing) return;
      const inField = isTypingTarget(document.activeElement, !!document.querySelector("dialog[open]"));
      const r = nextShortcut(state, { key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, inField, now: Date.now() });
      state = r.state;
      if (!r.action) return;
      e.preventDefault();
      runShortcut(r.action);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
}

/** The shortcut list's open state; anything can open it with `openShortcutHelp()`. */
function useShortcutHelp(): [boolean, () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    addEventListener(SHORTCUT_HELP_EVENT, on);
    return () => removeEventListener(SHORTCUT_HELP_EVENT, on);
  }, []);
  return [open, useCallback(() => setOpen(false), [])];
}

/** Persistent navigation for wide windows; CSS hides it on narrow ones, where the drawer takes over. */
export function Sidebar({
  threads,
  path,
  unseen,
  pendingRules = 0,
  openThread = null,
}: {
  threads: ReturnType<typeof useThreads>;
  path: string;
  unseen: number;
  pendingRules?: number;
  openThread?: Thread | null;
}) {
  return (
    <aside className="sidebar" aria-label="Sidebar">
      <MenuPanel
        variant="sidebar"
        threads={threads}
        path={path}
        go={(href) => navigate(href)}
        unseen={unseen}
        pendingRules={pendingRules}
        openThread={openThread}
        onHelp={openShortcutHelp}
        onHide={() => setSidebarHidden(true)}
      />
    </aside>
  );
}

/** Opens today's brief, checking again every few seconds while it is being written. */
function TodayBrief() {
  // Null while the first check runs, shown as the brief's outline.
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const check = () =>
      api
        .briefToday()
        .then((b) => {
          if (!live) return;
          if (b.threadId) return navigate(`/t/${b.threadId}`, true);
          setState("Today's brief isn't ready yet. It opens here when it is.");
          timer = setTimeout(check, 5000);
        })
        .catch((e: Error) => live && setState(e.message));
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  return (
    <div className="page">
      {state === null ? <Skeleton kind="cards" /> : <p className="muted">{state}</p>}
      <a href="/briefs" onClick={link}>
        Previous briefs
      </a>
    </div>
  );
}

/** `/drafts/latest` (where the drafts_ready notification opens) or `/drafts/<run id>`. */
export function draftRoute(path: string): { runId?: string } | null {
  if (path === "/drafts/latest" || path === "/drafts") return {};
  const id = /^\/drafts\/([\w-]+)$/.exec(path)?.[1];
  return id ? { runId: id } : null;
}

function Conflicts() {
  const [data, setData] = useState<ConflictPair[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api
      .conflictsToday()
      .then((r) => setData(r.conflicts))
      .catch(() => setErr("The calendar could not be read."));
  }, []);
  return (
    <div className="page">
      <LargeTitle>Overlapping events today</LargeTitle>
      {err ? <p className="muted">{err}</p> : data === null ? <p className="muted">Loading…</p> : <ConflictList conflicts={data} />}
    </div>
  );
}

/** Top bar: menu button (dotted while refusals are unseen), brand, settings and a chat bubble that opens a new chat. */
export function Header({
  menuOpen,
  onMenu,
  menuButton,
  unseen = 0,
}: {
  menuOpen: boolean;
  onMenu: () => void;
  menuButton?: React.Ref<HTMLButtonElement>;
  unseen?: number;
}) {
  const title = useCollapsedTitle();
  const scrolled = useScrolled(typeof location === "undefined" ? "" : location.pathname);
  return (
    <header className={scrolled ? "topbar scrolled" : "topbar"}>
      <button
        ref={menuButton}
        type="button"
        className="icon-btn"
        aria-label={unseen > 0 ? `Menu, ${unseen} new refusal${unseen === 1 ? "" : "s"} in Activity` : "Menu"}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        onClick={onMenu}
      >
        <MenuIcon />
        {unseen > 0 && <span className="dot" aria-hidden="true" />}
      </button>
      {/* A page's large title takes the brand's place once it has scrolled under the bar. */}
      <div className={title ? "topbar-center titled" : "topbar-center"}>
        <a href="/" onClick={link} className="brand" tabIndex={title ? -1 : undefined} aria-hidden={title ? true : undefined}>
          <BrandMark />
          <span className="brand-word">steward</span>
        </a>
        {title && (
          <span className="topbar-title" aria-hidden="true">
            {title}
          </span>
        )}
      </div>
      <div className="topbar-actions">
        <a href="/settings" onClick={link} className="icon-btn" aria-label="Settings">
          <SettingsIcon />
        </a>
        <button type="button" className="icon-btn" aria-label="New chat" onClick={() => navigate("/")}>
          <ChatIcon />
        </button>
      </div>
    </header>
  );
}

export function App() {
  const { path, search } = usePath();
  const unseen = useUnseenRefusals(path);
  const thread = /^\/t\/([\w-]+)$/.exec(path)?.[1];
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const focusMenuButton = useCallback(() => menuButton.current?.focus(), []);
  const threads = useThreads();
  const pendingRules = usePendingRules();
  const [openThread, setOpenThread] = useState<Thread | null>(null);
  const sidebarHidden = usePref("sidebar-hidden");
  const [helpOpen, closeHelp] = useShortcutHelp();
  useNavRefresh();
  useShortcuts();
  // A conversation titles the window itself once it has loaded.
  useDocumentTitle(sectionLabel(path), !thread);
  return (
    <AppShell
      header={<Header menuOpen={menuOpen} onMenu={() => setMenuOpen(true)} menuButton={menuButton} unseen={unseen} />}
      sidebar={<Sidebar threads={threads} path={path} unseen={unseen} pendingRules={pendingRules} openThread={openThread} />}
      sidebarHidden={sidebarHidden}
      onShowSidebar={() => setSidebarHidden(false)}
      unseen={unseen}
    >
      <Menu open={menuOpen} path={path} unseen={unseen} pendingRules={pendingRules} openThread={openThread} onClose={closeMenu} returnFocus={focusMenuButton} />
      <ShortcutHelp open={helpOpen} onClose={closeHelp} />
      <main>
        {thread ? (
          <ThreadView key={thread} id={thread} onOpen={setOpenThread} />
        ) : path === "/brief/today" ? (
          <TodayBrief />
        ) : path === "/briefs" ? (
          <BriefsPage />
        ) : draftRoute(path) ? (
          <DraftsPage key={path} runId={draftRoute(path)!.runId} />
        ) : path === "/tasks" ? (
          <TasksPage search={search} />
        ) : path === "/style" ? (
          <StylePage />
        ) : path === "/conflicts" ? (
          <Conflicts />
        ) : path === "/activity" || path.startsWith("/activity/") ? (
          <Activity path={path} search={search} />
        ) : path === "/settings" ? (
          <Settings />
        ) : (
          <IntroChat />
        )}
      </main>
    </AppShell>
  );
}

/**
 * Both layouts at once: the top bar for narrow screens, the sidebar for wide windows. CSS picks
 * one, so the routed view keeps its place in the tree and a resize never remounts it. A hidden
 * sidebar leaves a button to bring it back, dotted while refusals are unseen.
 */
export function AppShell({
  header,
  sidebar,
  sidebarHidden = false,
  onShowSidebar,
  unseen = 0,
  children,
}: {
  header: React.ReactNode;
  sidebar: React.ReactNode;
  sidebarHidden?: boolean;
  onShowSidebar?: () => void;
  unseen?: number;
  children: React.ReactNode;
}) {
  return (
    <div className={sidebarHidden ? "app sidebar-hidden" : "app"}>
      {header}
      {sidebar}
      {sidebarHidden && (
        <button
          type="button"
          className="icon-btn sidebar-show"
          aria-label={unseen > 0 ? `Show sidebar, ${unseen} new refusal${unseen === 1 ? "" : "s"} in Activity` : "Show sidebar"}
          title="Show sidebar (B)"
          onClick={onShowSidebar}
        >
          <SidebarIcon />
          {unseen > 0 && <span className="dot" aria-hidden="true" />}
        </button>
      )}
      {children}
    </div>
  );
}
