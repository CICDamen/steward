import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const load = () => import("./ui-prefs.js");

describe("ui prefs", () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    vi.resetModules();
    stored = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts off, and a choice survives a reload", async () => {
    const first = await load();
    expect(first.getPref("sidebar-hidden")).toBe(false);
    first.togglePref("sidebar-hidden");
    vi.resetModules();
    const second = await load();
    expect(second.getPref("sidebar-hidden")).toBe(true);
    expect(second.getPref("recent-folded")).toBe(false);
  });

  it("still works while storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const { getPref, togglePref } = await load();
    togglePref("recent-folded");
    expect(getPref("recent-folded")).toBe(true);
    togglePref("recent-folded");
    expect(getPref("recent-folded")).toBe(false);
  });
});
