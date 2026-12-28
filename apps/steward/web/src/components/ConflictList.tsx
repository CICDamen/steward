import type { ConflictPair } from "../types.js";
import { EventTitle, hhmm } from "./BriefView.js";

export function ConflictList({ conflicts }: { conflicts: ConflictPair[] }) {
  if (conflicts.length === 0) return <p className="muted">No overlapping events today.</p>;
  return (
    <ul className="conflicts">
      {conflicts.map((c) => (
        <li key={c.pairKey}>
          {[c.a, c.b].map((e) => (
            <div key={e.id}>
              <span className="time">
                {hhmm(e.start)}–{hhmm(e.end)}
              </span>{" "}
              <span className="title">
                <EventTitle e={e} />
              </span>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}
