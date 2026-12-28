import { link } from "../links.js";
import { usePendingRules } from "../style-pending.js";

export const proposedRules = (n: number) => `${n} proposed rule${n === 1 ? "" : "s"}`;

/** Switches between the drafts and the writing style they follow. */
export function DraftsTabs({ current, pending }: { current: "drafts" | "style"; pending: number }) {
  return (
    <nav className="tabs drafts-tabs" aria-label="Reply drafts">
      <a href="/drafts/latest" onClick={link} aria-current={current === "drafts" ? "page" : undefined}>
        Drafts
      </a>
      <a
        href="/style"
        onClick={link}
        aria-current={current === "style" ? "page" : undefined}
        aria-label={pending > 0 ? `Writing style, ${proposedRules(pending)}` : undefined}
      >
        Writing style
        {pending > 0 && (
          <span className="tab-count" aria-hidden="true">
            {pending}
          </span>
        )}
      </a>
    </nav>
  );
}

/** The tabs with the live count. */
export const LiveDraftsTabs = ({ current }: { current: "drafts" | "style" }) => <DraftsTabs current={current} pending={usePendingRules()} />;
