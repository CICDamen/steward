import { useCallback, useEffect, useRef, useState } from "react";

/** What was dropped: files, or text when there were none. */
export interface Dropped {
  text: string;
  files: File[];
}

/** What a drag carries, or null when it isn't ours to take: something I picked up on this page, or neither files nor text. */
export function dragKind(types: readonly string[] | undefined, startedHere: boolean): "files" | "text" | null {
  if (startedHere || !types) return null;
  // A dragged image often comes with its address as text; the image is what I meant.
  if (types.includes("Files")) return "files";
  return types.includes("text/plain") ? "text" : null;
}

let startedHere = false;
if (typeof window !== "undefined") {
  window.addEventListener("dragstart", () => (startedHere = true));
  window.addEventListener("dragend", () => (startedHere = false));
  // `dragend` is lost when the dragged element leaves the page.
  window.addEventListener("pointerdown", () => (startedHere = false));
}

/** Longer than the gap between two `dragover` events in any browser. */
const GONE_MS = 500;

/**
 * Handlers for `dragover` and `drop`, and whether to show the hint. Without `take`, text goes where the browser puts
 * it and files are refused, so the browser never leaves the page to open one.
 */
export function useDrop(take: ((d: Dropped) => void) | undefined) {
  const [dragging, setDragging] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onDrag = useCallback(
    (e: Pick<DragEvent, "type" | "dataTransfer" | "preventDefault">) => {
      const kind = dragKind(e.dataTransfer?.types, startedHere);
      if (!kind || (!take && kind === "text")) return;
      e.preventDefault();
      clearTimeout(timer.current);
      if (e.type === "dragover") {
        setDragging(!!take);
        // Safari doesn't tell leaving the window from moving between elements, so the hint goes when the events stop.
        timer.current = setTimeout(() => setDragging(false), GONE_MS);
        return;
      }
      setDragging(false);
      const files = [...e.dataTransfer!.files];
      const text = kind === "text" ? e.dataTransfer!.getData("text/plain") : "";
      if (files.length > 0 || text.trim()) take?.({ files, text });
    },
    [take],
  );
  return { dragging: dragging && !!take, onDrag };
}

/** Covers the window while something is dragged over it. */
export function DropHint({ children }: { children: string }) {
  return (
    <div className="drop-hint" aria-hidden="true">
      {children}
    </div>
  );
}
