import { useEffect, useRef, useState } from "react";
import { SendIcon } from "../icons.js";

/**
 * Message input with a round send button; trims and clears on submit. Escape leaves the field and
 * keeps the draft, so single-key shortcuts work again.
 */
export function Composer({
  onSend,
  placeholder,
  disabled = false,
  focusOnMount = false,
}: {
  onSend: (text: string) => void;
  placeholder: string;
  disabled?: boolean;
  /** Focus with a mouse or trackpad only, so a phone keyboard doesn't pop up. */
  focusOnMount?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusOnMount && matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, [focusOnMount]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || disabled) return;
    setDraft("");
    onSend(text);
  };
  return (
    <form className="composer" onSubmit={submit}>
      <input
        ref={input}
        data-composer=""
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
        placeholder={placeholder}
        maxLength={4000}
        aria-label="Message"
        enterKeyHint="send"
      />
      <button type="submit" className="send" aria-label="Send" disabled={!draft.trim() || disabled}>
        <SendIcon />
      </button>
    </form>
  );
}
