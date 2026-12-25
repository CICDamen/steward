import { useEffect, useState } from "react";
import { api } from "./api.js";
import { ConflictList } from "./components/ConflictList.js";
import { Settings } from "./components/Settings.js";
import { ThreadView } from "./components/ThreadView.js";
import type { ConflictPair, Thread } from "./types.js";

export function navigate(path: string, replace = false) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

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

function Home() {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [brief, setBrief] = useState<{ status: string; threadId: string | null } | null>(null);
  useEffect(() => {
    void api.threads().then((r) => setThreads(r.threads));
    void api.briefToday().then(setBrief).catch(() => {});
  }, []);
  const start = async () => navigate(`/t/${(await api.newThread()).thread.id}`);
  return (
    <div className="page">
      <button type="button" className="primary wide" onClick={() => void start()}>
        What's next?
      </button>
      {brief?.threadId && (
        <a className="card" href={`/t/${brief.threadId}`} onClick={link}>
          {brief.status === "ready" ? "Today's morning brief" : "Morning brief could not be generated"}
        </a>
      )}
      <h3>Recent</h3>
      {threads === null ? (
        <p className="muted">Loading…</p>
      ) : threads.length === 0 ? (
        <p className="muted">No conversations yet.</p>
      ) : (
        <ul className="threads">
          {threads.map((t) => (
            <li key={t.id}>
              <a href={`/t/${t.id}`} onClick={link}>
                {t.title || (t.kind === "brief" ? "Morning brief" : "New chat")}
              </a>
              <span className="muted"> · {new Date(t.updatedAt).toLocaleDateString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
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

function link(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.button !== 0) return;
  e.preventDefault();
  navigate(e.currentTarget.getAttribute("href")!);
}

export function App() {
  const path = usePath();
  const thread = /^\/t\/([\w-]+)$/.exec(path)?.[1];
  return (
    <div className="app">
      <header>
        <a href="/" onClick={link} className="brand">
          steward
        </a>
        <nav>
          <a href="/conflicts" onClick={link}>
            Conflicts
          </a>
          <a href="/settings" onClick={link}>
            Settings
          </a>
        </nav>
      </header>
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
          <Home />
        )}
      </main>
    </div>
  );
}
