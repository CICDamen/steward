import { useEffect, useState } from "react";
import { api } from "../api.js";
import { link } from "../links.js";
import type { BriefEntry } from "../types.js";
import { longDate } from "./BriefView.js";
import { LargeTitle } from "../topbar.js";
import { Skeleton } from "./Skeleton.js";

export function BriefList({ briefs }: { briefs: BriefEntry[] }) {
  if (briefs.length === 0) return <p className="muted">No briefs yet.</p>;
  return (
    <ul className="threads">
      {briefs.map((b) => (
        <li key={b.date}>
          <a href={`/t/${b.threadId}`} onClick={link}>
            {longDate(b.date)}
          </a>
          {b.status === "failed" && <span className="muted"> · could not be generated</span>}
        </li>
      ))}
    </ul>
  );
}

/** Every kept morning brief, newest first. */
export function BriefsPage() {
  const [briefs, setBriefs] = useState<BriefEntry[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    api
      .briefs()
      .then((r) => setBriefs(r.briefs))
      .catch(() => setErr(true));
  }, []);
  return (
    <div className="page">
      <LargeTitle>Morning briefs</LargeTitle>
      {err ? <p className="muted">The briefs could not be loaded.</p> : briefs === null ? <Skeleton kind="list" /> : <BriefList briefs={briefs} />}
    </div>
  );
}
