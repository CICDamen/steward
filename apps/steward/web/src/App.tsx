import { useEffect, useState } from "react";
import { api } from "./api.js";
import { ConflictList } from "./components/ConflictList.js";
import { Activity } from "./components/activity/Activity.js";
import { Settings } from "./components/Settings.js";
import { ThreadView } from "./components/ThreadView.js";
import { link, navigate } from "./links.js";
import type { ConflictPair, Thread } from "./types.js";

function usePath(): { path: string; search: string } {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search });
  useEffect(() => {
    const on = () => setLoc({ path: location.pathname, search: location.search });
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

/** Opens today's brief, checking again every few seconds while it is being written. */
function TodayBrief() {
  const [state, setState] = useState<string>("Loading…");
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

export function App() {
  const { path, search } = usePath();
  const unseen = useUnseenRefusals(path);
  const thread = /^\/t\/([\w-]+)$/.exec(path)?.[1];
  return (
    <div className="app">
      <header>
        <a href="/" onClick={link} className="brand">
          steward
        </a>
        <nav>
          <a
            href="/activity"
            onClick={link}
            aria-current={path.startsWith("/activity") ? "page" : undefined}
            aria-label={unseen > 0 ? `Activity, ${unseen} new refusal${unseen === 1 ? "" : "s"}` : undefined}
          >
            Activity
            {unseen > 0 && <span className="dot" aria-hidden="true" />}
          </a>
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
        ) : path === "/activity" || path.startsWith("/activity/") ? (
          <Activity path={path} search={search} />
        ) : path === "/settings" ? (
          <Settings />
        ) : (
          <Home />
        )}
      </main>
    </div>
  );
}
