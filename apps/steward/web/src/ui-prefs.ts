import { useSyncExternalStore } from "react";

/** Layout choices kept per device. Each is off until I switch it on. */
export type UiPref = "sidebar-hidden" | "recent-folded";

const storageKey = (pref: UiPref) => `steward:${pref}`;
const values = new Map<UiPref, boolean>();
const listeners = new Set<() => void>();

export function getPref(pref: UiPref): boolean {
  let v = values.get(pref);
  if (v === undefined) {
    try {
      v = localStorage.getItem(storageKey(pref)) === "1";
    } catch {
      v = false;
    }
    values.set(pref, v);
  }
  return v;
}

/** Applies at once; when storage is blocked the choice lasts until the page closes. */
export function setPref(pref: UiPref, on: boolean) {
  values.set(pref, on);
  try {
    localStorage.setItem(storageKey(pref), on ? "1" : "0");
  } catch {
    // Storage is unavailable, so the in-memory value is all there is.
  }
  for (const l of listeners) l();
}

export const togglePref = (pref: UiPref) => setPref(pref, !getPref(pref));

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function usePref(pref: UiPref): boolean {
  return useSyncExternalStore(subscribe, () => getPref(pref), () => false);
}
