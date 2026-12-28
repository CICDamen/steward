import { useEffect, useRef } from "react";
import { CloseIcon } from "../icons.js";
import { ESCAPE_HINT, SHORTCUTS } from "../shortcuts.js";

/** Every shortcut with its keys; pure so it renders in tests. */
export function ShortcutTable() {
  const rows = [...SHORTCUTS, ESCAPE_HINT];
  return (
    <table className="shortcut-table">
      <tbody>
        {rows.map((s) => (
          <tr key={s.keys.join(" ")}>
            <td>
              {s.keys.map((k, i) => (
                <span key={k}>
                  {i > 0 && <span className="muted"> then </span>}
                  <kbd>{k.length === 1 ? k.toUpperCase() : k}</kbd>
                </span>
              ))}
            </td>
            <td>{s.label}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The shortcut list on a native modal <dialog>: Escape, the focus trap and handing focus back to
 * whatever had it come from the platform.
 */
export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="shortcut-help"
      aria-labelledby="shortcut-help-title"
      onClose={onClose}
      // A click whose target is the dialog itself landed on the backdrop.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="shortcut-help-inner">
        <div className="shortcut-help-head">
          <h2 id="shortcut-help-title">Keyboard shortcuts</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <p className="muted small">They work whenever you're not typing in a field.</p>
        <ShortcutTable />
      </div>
    </dialog>
  );
}
