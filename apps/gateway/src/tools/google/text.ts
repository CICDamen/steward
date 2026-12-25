/** Truncates to `max` characters (adding an ellipsis) and collapses whitespace. */
export function truncate(s: string | null | undefined, max: number): string {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (max <= 0) return "";
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1))}…`;
}
