import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { ConflictList } from "./components/ConflictList.js";
import { IntroChat } from "./components/IntroChat.js";
import { Menu } from "./components/Menu.js";
import { Settings } from "./components/Settings.js";
import { ThreadView } from "./components/ThreadView.js";
import { MenuIcon, PlusIcon, SettingsIcon } from "./icons.js";
import { link, navigate } from "./nav.js";
import type { ConflictPair } from "./types.js";

function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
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
  return path;
}

function TodayBrief() {
  const [state, setState] = useState<string>("Loading…");
  useEffect(() => {
    api
      .briefToday()
      .then((b) => (b.threadId ? navigate(`/t/${b.threadId}`, true) : setState("Today's brief isn't ready yet.")))
      .catch((e: Error) => setState(e.message));
  }, []);
  return <p className="page muted">{state}</p>;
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
      <h2>Overlapping events today</h2>
      {err ? <p className="muted">{err}</p> : data === null ? <p className="muted">Loading…</p> : <ConflictList conflicts={data} />}
    </div>
  );
}

/** Top bar: menu button, brand, settings and new chat. */
export function Header({ menuOpen, onMenu, menuButton }: { menuOpen: boolean; onMenu: () => void; menuButton?: React.Ref<HTMLButtonElement> }) {
  return (
    <header className="topbar">
      <button ref={menuButton} type="button" className="icon-btn" aria-label="Menu" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={onMenu}>
        <MenuIcon />
      </button>
      <a href="/" onClick={link} className="brand">
        steward
      </a>
      <div className="topbar-actions">
        <a href="/settings" onClick={link} className="icon-btn" aria-label="Settings">
          <SettingsIcon />
        </a>
        <button type="button" className="icon-btn" aria-label="New chat" onClick={() => navigate("/")}>
          <PlusIcon />
        </button>
      </div>
    </header>
  );
}

export function App() {
  const path = usePath();
  const thread = /^\/t\/([\w-]+)$/.exec(path)?.[1];
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const focusMenuButton = useCallback(() => menuButton.current?.focus(), []);
  return (
    <div className="app">
      <Header menuOpen={menuOpen} onMenu={() => setMenuOpen(true)} menuButton={menuButton} />
      <Menu open={menuOpen} path={path} onClose={closeMenu} returnFocus={focusMenuButton} />
      <main>
        {thread ? (
          <ThreadView key={thread} id={thread} />
        ) : path === "/brief/today" ? (
          <TodayBrief />
        ) : path === "/conflicts" ? (
          <Conflicts />
        ) : path === "/settings" ? (
          <Settings />
        ) : (
          <IntroChat />
        )}
      </main>
    </div>
  );
}
