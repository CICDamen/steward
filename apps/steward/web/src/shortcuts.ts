/**
 * Single-key shortcuts. Browsers reserve most ⌘/Ctrl chords in Safari web apps and Chrome app
 * windows, and differently in each, so steward uses plain keys and ignores any chord.
 */

export type ShortcutAction = "new-chat" | "focus-composer" | "add-task" | "toggle-sidebar" | "help" | `go:${string}`;

export interface Shortcut {
  /** Keys as pressed, in order: ["n"] or ["g", "a"]. */
  keys: string[];
  label: string;
  action: ShortcutAction;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { keys: ["n"], label: "New chat", action: "new-chat" },
  { keys: ["/"], label: "Focus the message box", action: "focus-composer" },
  { keys: ["a"], label: "Add a task", action: "add-task" },
  { keys: ["b"], label: "Hide or show the sidebar", action: "toggle-sidebar" },
  { keys: ["g", "b"], label: "Today's brief", action: "go:/brief/today" },
  { keys: ["g", "t"], label: "Tasks", action: "go:/tasks" },
  { keys: ["g", "d"], label: "Reply drafts", action: "go:/drafts/latest" },
  { keys: ["g", "w"], label: "Writing style", action: "go:/style" },
  { keys: ["g", "c"], label: "Conflicts", action: "go:/conflicts" },
  { keys: ["g", "a"], label: "Activity", action: "go:/activity" },
  { keys: ["g", "s"], label: "Settings", action: "go:/settings" },
  { keys: ["?"], label: "Show keyboard shortcuts", action: "help" },
];

/** Handled by the message box itself, so listed in the help but not in the reducer. */
export const ESCAPE_HINT = { keys: ["Esc"], label: "Leave the message box" } as const;

export const SEQUENCE_MS = 1500;

export interface ShortcutState {
  /** When `g` was pressed, while waiting for the second key. */
  pendingSince: number | null;
}

export interface KeyInput {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  /** Focus is in a text field, or a dialog is open. */
  inField: boolean;
  now: number;
}

export const initialShortcutState: ShortcutState = { pendingSince: null };

/** Maps a key press to an action. Pure, so it is tested without a DOM. */
export function nextShortcut(state: ShortcutState, input: KeyInput): { state: ShortcutState; action: ShortcutAction | null } {
  const idle = { state: initialShortcutState, action: null };
  if (input.meta || input.ctrl || input.alt || input.inField) return idle;
  const pending = state.pendingSince !== null && input.now - state.pendingSince <= SEQUENCE_MS;
  if (pending) {
    const hit = SHORTCUTS.find((s) => s.keys.length === 2 && s.keys[1] === input.key);
    return { state: initialShortcutState, action: hit?.action ?? null };
  }
  if (input.key === "g") return { state: { pendingSince: input.now }, action: null };
  const hit = SHORTCUTS.find((s) => s.keys.length === 1 && s.keys[0] === input.key);
  return { state: initialShortcutState, action: hit?.action ?? null };
}

/** True when typed keys belong to a field (a select's letters pick an option), or a modal dialog owns the keyboard. */
export function isTypingTarget(el: Element | null, dialogOpen: boolean): boolean {
  if (dialogOpen) return true;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT" || el.getAttribute?.("role") === "combobox") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true;
}

/** Focuses the message box on screen, if there is one. */
export function focusComposer(doc: Pick<Document, "querySelector"> = document): boolean {
  const input = doc.querySelector<HTMLInputElement>("[data-composer]");
  input?.focus();
  return !!input;
}

/** Focuses the box that adds a task, if it is on screen. */
export function focusTaskAdd(doc: Pick<Document, "querySelector"> = document): boolean {
  const input = doc.querySelector<HTMLInputElement>("[data-task-add]");
  input?.focus();
  return !!input;
}

export const SHORTCUT_HELP_EVENT = "steward:shortcuts";

/** Opens the shortcut list from anywhere (Settings, sidebar) without passing props around. */
export function openShortcutHelp() {
  dispatchEvent(new Event(SHORTCUT_HELP_EVENT));
}
