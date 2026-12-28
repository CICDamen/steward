import { type DragEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { CloseIcon } from "../icons.js";

/**
 * A native modal <dialog>, open for as long as it is mounted. While it is open the page's single-key
 * shortcuts are off, wherever the focus is. A tap on the backdrop does nothing, and a dropped file never makes
 * the browser leave the page, so typed work isn't lost.
 */
export function Modal({
  title,
  onClose,
  onFiles,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Files dropped anywhere on the dialog. */
  onFiles?: ((files: File[]) => void) | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // A layout effect closes the dialog while it is still in the page, so focus goes back to what opened it.
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  const [dragging, setDragging] = useState(false);
  const drag = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDragging(e.type === "dragover");
    if (e.type === "drop" && e.dataTransfer.files.length > 0) onFiles?.([...e.dataTransfer.files]);
  };
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onDragOver={drag}
      onDrop={drag}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      data-dragging={dragging || undefined}
      onCancel={(e) => {
        // A file picker inside the dialog also fires `cancel`; only the dialog's own means Escape.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modal-inner">
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
