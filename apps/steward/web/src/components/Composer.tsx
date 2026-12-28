import { useState } from "react";
import { SendIcon } from "../icons.js";

/** Message input with a round send button; trims and clears on submit. */
export function Composer({ onSend, placeholder, disabled = false }: { onSend: (text: string) => void; placeholder: string; disabled?: boolean }) {
  const [draft, setDraft] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || disabled) return;
    setDraft("");
    onSend(text);
  };
  return (
    <form className="composer" onSubmit={submit}>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} maxLength={4000} aria-label="Message" enterKeyHint="send" />
      <button type="submit" className="send" aria-label="Send" disabled={!draft.trim() || disabled}>
        <SendIcon />
      </button>
    </form>
  );
}
