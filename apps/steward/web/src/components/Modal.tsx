import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { type Dropped, DropHint, useDrop } from "../drop.js";
import { CloseIcon } from "../icons.js";

/**
 * A native modal <dialog>, open for as long as it is mounted. While it is open the page's single-key
 * shortcuts are off, wherever the focus is. A tap on the backdrop does nothing, and a dropped file never makes
 * the browser leave the page, so typed work isn't lost.
 */
export function Modal({
  title,
  onClose,
  onDropped,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Takes images or text dropped anywhere while the dialog is open. */
  onDropped?: ((d: Dropped) => void) | undefined;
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
  const { dragging, onDrag } = useDrop(onDropped);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={id}
      onDragOver={onDrag}
      onDrop={onDrag}
      onCancel={(e) => {
        // A file picker inside the dialog also fires `cancel`; only the dialog's own means Escape.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      {dragging && <DropHint>Drop to make tasks</DropHint>}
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
