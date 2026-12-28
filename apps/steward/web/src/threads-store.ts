import { useSyncExternalStore } from "react";
import { api } from "./api.js";
import type { Thread } from "./types.js";

/**
 * The recent-conversations list shared by the menu drawer and the sidebar. `null` until the first
 * load; a failed refresh keeps the last list.
 */
export function createThreadsStore(load: () => Promise<{ threads: Thread[] }>) {
  let snapshot: Thread[] | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Thread[]) => {
    snapshot = next;
    for (const l of listeners) l();
  };
  return {
    get: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async refresh(): Promise<void> {
      try {
        set((await load()).threads);
      } catch {
        if (snapshot === null) set([]);
      }
    },
  };
}

const store = createThreadsStore(() => api.threads());

export const refreshThreads = () => store.refresh();

export function useThreads(): Thread[] | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}
