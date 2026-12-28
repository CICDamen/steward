import { useEffect } from "react";

/** "steward", or "steward · <view>" so the window menu and app switcher say where I am. */
export function titleFor(label?: string | null): string {
  return label ? `steward · ${label}` : "steward";
}

/** Sets the window title; `enabled: false` leaves it to a child view. */
export function useDocumentTitle(label: string | null | undefined, enabled = true) {
  useEffect(() => {
    if (enabled) document.title = titleFor(label);
  }, [label, enabled]);
}
