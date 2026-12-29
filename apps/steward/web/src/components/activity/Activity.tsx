import { Overview } from "./Overview.js";
import { Refusals } from "./Refusals.js";
import { SessionTrace } from "./SessionTrace.js";
import { Timeline } from "./Timeline.js";
import { ActivityTabs } from "./parts.js";
import { LargeTitle } from "../../topbar.js";

/** The Activity section: what the agent did, what was refused and why, and whether the log is intact. */
export function Activity({ path, search }: { path: string; search: string }) {
  const session = /^\/activity\/session\/([^/]+)$/.exec(path)?.[1];
  return (
    <div className="page activity">
      <header className="activity-head">
        <LargeTitle>Activity</LargeTitle>
        <ActivityTabs path={path} />
      </header>
      {session ? (
        <SessionTrace key={session} id={decodeURIComponent(session)} />
      ) : path === "/activity/timeline" ? (
        <Timeline search={search} />
      ) : path === "/activity/refusals" ? (
        <Refusals search={search} />
      ) : (
        <Overview />
      )}
      <p className="footnote muted">
        The audit trail keeps tool names, decisions, reason codes and argument hashes. It never stores arguments, results, prompts or replies.
      </p>
    </div>
  );
}
