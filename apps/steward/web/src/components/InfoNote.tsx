import { type ReactNode, useId, useState } from "react";
import { InfoIcon } from "../icons.js";

/**
 * An explanation folded behind an "i" button: `lead` sits beside the button, the note opens below.
 * A tap toggles it, so it works on touch screens where a hover tooltip wouldn't.
 */
export function InfoNote({ label, lead, open: initial = false, children }: { label: string; lead?: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return (
    <div className="info-note">
      <div className="info-note-row">
        {lead}
        <button type="button" className="icon-btn info-btn" aria-label={label} title={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <InfoIcon />
        </button>
      </div>
      <p id={id} className="muted small" hidden={!open}>
        {children}
      </p>
    </div>
  );
}
