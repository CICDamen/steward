import { describe, expect, it } from "vitest";
import { type KeyInput, type ShortcutState, focusComposer, initialShortcutState, isTypingTarget, nextShortcut } from "./shortcuts.js";

const key = (k: string, extra: Partial<KeyInput> = {}): KeyInput => ({ key: k, meta: false, ctrl: false, alt: false, inField: false, now: 0, ...extra });

/** Feeds keys through the reducer and returns the actions. */
function press(...inputs: KeyInput[]) {
  let state: ShortcutState = initialShortcutState;
  return inputs.map((i) => {
    const r = nextShortcut(state, i);
    state = r.state;
    return r.action;
  });
}

describe("nextShortcut", () => {
  it("maps single keys", () => {
    expect(press(key("n"))).toEqual(["new-chat"]);
    expect(press(key("/"))).toEqual(["focus-composer"]);
    expect(press(key("b"))).toEqual(["toggle-sidebar"]);
    expect(press(key("?"))).toEqual(["help"]);
    expect(press(key("x"))).toEqual([null]);
  });

  it("adds a task with A, and still opens Activity with G then A", () => {
    expect(press(key("a"))).toEqual(["add-task"]);
    expect(press(key("g"), key("a", { now: 100 }))).toEqual([null, "go:/activity"]);
  });

  it("maps every g sequence", () => {
    const go = (k: string) => press(key("g"), key(k, { now: 500 }))[1];
    expect(go("b")).toBe("go:/brief/today");
    expect(go("t")).toBe("go:/tasks");
    expect(go("d")).toBe("go:/drafts/latest");
    expect(go("w")).toBe("go:/style");
    expect(go("c")).toBe("go:/conflicts");
    expect(go("a")).toBe("go:/activity");
    expect(go("s")).toBe("go:/settings");
  });

  it("drops a g sequence after 1.5 s or on an unknown key", () => {
    // Once the sequence is dropped, A is its own shortcut again.
    expect(press(key("g"), key("a", { now: 2000 }))).toEqual([null, "add-task"]);
    expect(press(key("g"), key("x", { now: 100 }), key("a", { now: 200 }))).toEqual([null, null, "add-task"]);
    // A single-key shortcut after g is the second half of nothing, not "new chat".
    expect(press(key("g"), key("n", { now: 100 }))).toEqual([null, null]);
  });

  it("ignores chords so the browser's own shortcuts keep working", () => {
    expect(press(key("n", { meta: true }))).toEqual([null]);
    expect(press(key("n", { ctrl: true }))).toEqual([null]);
    expect(press(key("n", { alt: true }))).toEqual([null]);
    expect(press(key("g"), key("a", { meta: true, now: 100 }))).toEqual([null, null]);
  });

  it("ignores every key while typing or in a dialog", () => {
    for (const k of ["n", "/", "?", "g"]) expect(press(key(k, { inField: true }))).toEqual([null]);
    expect(press(key("g"), key("a", { inField: true, now: 100 }))).toEqual([null, null]);
  });
});

describe("isTypingTarget", () => {
  const el = (tagName: string, more: object = {}) => ({ tagName, ...more }) as unknown as Element;
  it("treats text fields and open dialogs as typing", () => {
    expect(isTypingTarget(el("INPUT", { type: "text" }), false)).toBe(true);
    expect(isTypingTarget(el("INPUT", { type: "search" }), false)).toBe(true);
    expect(isTypingTarget(el("TEXTAREA"), false)).toBe(true);
    expect(isTypingTarget(el("SELECT"), false)).toBe(true);
    expect(isTypingTarget(el("BUTTON", { getAttribute: (n: string) => (n === "role" ? "combobox" : null) }), false)).toBe(true);
    expect(isTypingTarget(el("DIV", { isContentEditable: true }), false)).toBe(true);
    expect(isTypingTarget(el("BUTTON"), true)).toBe(true);
  });
  it("lets shortcuts through on buttons, checkboxes and the page", () => {
    expect(isTypingTarget(el("BUTTON"), false)).toBe(false);
    expect(isTypingTarget(el("INPUT", { type: "checkbox" }), false)).toBe(false);
    expect(isTypingTarget(el("BODY", { isContentEditable: false }), false)).toBe(false);
    expect(isTypingTarget(null, false)).toBe(false);
  });
});

describe("focusComposer", () => {
  it("focuses the message box when there is one", () => {
    let focused = false;
    const doc = { querySelector: () => ({ focus: () => (focused = true) }) } as unknown as Document;
    expect(focusComposer(doc)).toBe(true);
    expect(focused).toBe(true);
  });
  it("does nothing without one", () => {
    expect(focusComposer({ querySelector: () => null } as unknown as Document)).toBe(false);
  });
});
