import { afterEach, describe, expect, it, vi } from "vitest";
import { trackInputModality } from "./input-modality.js";

const win = new EventTarget();
const fire = (type: string, props: Record<string, unknown> = {}, target: unknown = null) => {
  const e = Object.assign(new Event(type), props);
  Object.defineProperty(e, "target", { value: target });
  win.dispatchEvent(e);
};

describe("trackInputModality", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("marks taps as pointer and moving keys as keyboard, but not typing", () => {
    vi.stubGlobal("addEventListener", win.addEventListener.bind(win));
    vi.stubGlobal("removeEventListener", win.removeEventListener.bind(win));
    const root = { dataset: {} as Record<string, string> } as HTMLElement;
    const stop = trackInputModality(root);

    fire("pointerdown");
    expect(root.dataset.input).toBe("pointer");
    fire("keydown", { key: "a" }, { tagName: "INPUT", type: "text" });
    expect(root.dataset.input).toBe("pointer");
    fire("keydown", { key: "c", metaKey: true });
    expect(root.dataset.input).toBe("pointer");
    fire("keydown", { key: "Tab" }, { tagName: "INPUT", type: "text" });
    expect(root.dataset.input).toBe("keyboard");
    fire("pointerdown");
    fire("keydown", { key: "Escape" }, { tagName: "BUTTON" });
    expect(root.dataset.input).toBe("keyboard");

    stop();
    fire("pointerdown");
    expect(root.dataset.input).toBe("keyboard");
  });
});
