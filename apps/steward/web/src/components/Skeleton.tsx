/**
 * Grey shapes standing in for content while it loads, so the page keeps its layout instead of
 * jumping when the content arrives. They fade in after a short delay, so a fast load never shows them.
 */
export function Skeleton({ kind }: { kind: "cards" | "list" }) {
  return (
    <div className={`skeleton ${kind}`} role="status">
      <span className="sr-only">Loading…</span>
      {kind === "cards"
        ? [0, 1, 2].map((i) => (
            <div key={i} className="skeleton-card" aria-hidden="true">
              <span className="skeleton-line short" />
              <span className="skeleton-line" />
              <span className="skeleton-line mid" />
            </div>
          ))
        : [0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton-row" aria-hidden="true">
              <span className="skeleton-dot" />
              <span className="skeleton-line" />
            </div>
          ))}
    </div>
  );
}
