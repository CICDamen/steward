import { isTypingTarget } from "./shortcuts.js";

/**
 * Marks <html data-input="pointer"> after a tap or click and "keyboard" after a key that moves
 * around the page, so focus rings show only to keyboard users. iOS otherwise rings a button that
 * gets focus back from code, such as the menu button when the drawer closes, or a tapped select.
 * Typing in a field doesn't count: it moves no focus.
 */
export function trackInputModality(root: HTMLElement = document.documentElement): () => void {
  const pointer = () => {
    root.dataset.input = "pointer";
  };
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTypingTarget(e.target as Element | null, false) && e.key !== "Tab" && e.key !== "Escape") return;
    root.dataset.input = "keyboard";
  };
  addEventListener("pointerdown", pointer, true);
  addEventListener("keydown", key, true);
  return () => {
    removeEventListener("pointerdown", pointer, true);
    removeEventListener("keydown", key, true);
  };
}
