import { type PointerEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Dropped, DropHint, useDrop } from "../drop.js";
import { CloseIcon } from "../icons.js";

/** How long a dialog takes to leave: a fade on desktop, a slide down on phones. */
const CLOSE_MS = 200;
/** How far a sheet is dragged down before letting go closes it. */
const DISMISS_PX = 100;

/**
 * Closing with an exit animation: `close` marks the dialog closing, then calls `onClose` once the
 * animation has played. A dialog that closes itself, say after saving, uses this and hands
 * `closing` and `close` to its Modal; one that only closes from the Modal needn't.
 */
export function useClosing(onClose: () => void): { closing: boolean; close: () => void } {
  const [closing, setClosing] = useState(false);
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  }, [onClose]);
  const started = useRef(false);
  const close = useCallback(() => {
    if (started.current) return;
    started.current = true;
    setClosing(true);
    setTimeout(() => latest.current(), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : CLOSE_MS);
  }, []);
  return { closing, close };
}

/**
 * A native modal <dialog>, open for as long as it is mounted. While it is open the page's single-key
 * shortcuts are off, wherever the focus is. A tap on the backdrop does nothing, and a dropped file never makes
 * the browser leave the page, so typed work isn't lost.
 */
export function Modal({
  title,
  onClose,
  onDropped,
  closing,
  fullScreen = false,
  children,
}: {
  title: string;
  /** On phones, fill the screen as a page instead of a sheet that pulls down; for long forms. */
  fullScreen?: boolean;
  onClose: () => void;
  /** Set by a dialog that runs its own `useClosing`; otherwise the Modal runs one around `onClose`. */
  closing?: boolean;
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
  const own = useClosing(onClose);
  const isClosing = closing ?? own.closing;
  const close = closing === undefined ? own.close : onClose;
  const sheet = useSheetDrag(close, !fullScreen);
  return (
    <dialog
      ref={ref}
      className={["modal", fullScreen && "full-screen", isClosing && "closing"].filter(Boolean).join(" ")}
      style={sheet.style}
      aria-labelledby={id}
      onDragOver={onDrag}
      onDrop={onDrag}
      onCancel={(e) => {
        // A file picker inside the dialog also fires `cancel`; only the dialog's own means Escape.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      {dragging && <DropHint>Drop to make tasks</DropHint>}
      <div className="modal-inner">
        {/* On phones the dialog is a sheet: drag the handle or the title row down to close it. */}
        {!fullScreen && <div className="sheet-grabber" aria-hidden="true" {...sheet.handlers} />}
        <div className="modal-head" {...sheet.handlers}>
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Dragging a phone sheet down by its top: it follows the finger, and closes once pulled far enough. */
function useSheetDrag(close: () => void, enabled: boolean) {
  const [dy, setDy] = useState(0);
  const drag = useRef<{ y: number; active: boolean } | null>(null);
  const end = () => {
    const pulled = drag.current?.active ? dy : 0;
    drag.current = null;
    setDy(0);
    if (pulled > DISMISS_PX) close();
  };
  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!enabled || e.pointerType !== "touch" || !matchMedia("(max-width: 600px)").matches) return;
      drag.current = { y: e.clientY, active: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const moved = e.clientY - d.y;
      if (!d.active) {
        // A tap on the close button stays a tap; only a real pull starts dragging.
        if (moved < 6) return;
        d.active = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setDy(Math.max(0, moved));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
  // While dragging the sheet follows the finger with no easing; letting go snaps back or slides away.
  return { handlers, style: dy > 0 ? { transform: `translateY(${dy}px)`, transition: "none" } : undefined };
}
