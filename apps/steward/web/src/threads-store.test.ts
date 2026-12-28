import { describe, expect, it, vi } from "vitest";
import { createThreadsStore } from "./threads-store.js";
import type { Thread } from "./types.js";

const t = (id: string): Thread => ({ id, kind: "chat", title: id, updatedAt: 0 });

describe("threads store", () => {
  it("starts empty-handed and notifies subscribers on refresh", async () => {
    const store = createThreadsStore(async () => ({ threads: [t("a")] }));
    const seen = vi.fn();
    store.subscribe(seen);
    expect(store.get()).toBeNull();
    await store.refresh();
    expect(store.get()).toEqual([t("a")]);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("keeps the last list when a refresh fails", async () => {
    const load = vi.fn().mockResolvedValueOnce({ threads: [t("a")] }).mockRejectedValueOnce(new Error("offline"));
    const store = createThreadsStore(load);
    await store.refresh();
    await store.refresh();
    expect(store.get()).toEqual([t("a")]);
  });

  it("settles on an empty list when the first load fails", async () => {
    const store = createThreadsStore(() => Promise.reject(new Error("offline")));
    await store.refresh();
    expect(store.get()).toEqual([]);
  });

  it("stops notifying after unsubscribe", async () => {
    const store = createThreadsStore(async () => ({ threads: [] }));
    const seen = vi.fn();
    store.subscribe(seen)();
    await store.refresh();
    expect(seen).not.toHaveBeenCalled();
  });
});
