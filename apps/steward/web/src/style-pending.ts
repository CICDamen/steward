import { useSyncExternalStore } from "react";
import { api } from "./api.js";

/** How many proposed style rules wait for my decision, shared by the navigation and the drafts tabs. */
let count = 0;
const listeners = new Set<() => void>();

export function setPendingRules(n: number) {
  if (n === count) return;
  count = n;
  for (const l of listeners) l();
}

/** A failed refresh keeps the last count. */
export const refreshPendingRules = () =>
  api
    .stylePending()
    .then((r) => setPendingRules(r.count))
    .catch(() => {});

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function usePendingRules(): number {
  return useSyncExternalStore(subscribe, () => count, () => 0);
}
