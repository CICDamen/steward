import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronDownIcon } from "../icons.js";

export type SelectOption = [value: string, name: string];

/** Where the list stands after a key: open or closed, the highlighted option, and whether to choose it. */
export interface ListMove {
  open: boolean;
  active: number;
  choose: boolean;
}

const PAGE = 10;

/**
 * The select-only combobox keys (WAI-ARIA APG): arrows, Home, End and Page keys move the highlight,
 * Enter and Space choose it, Escape and Tab close without choosing. null leaves the key to the page.
 */
export function listKey(key: string, alt: boolean, open: boolean, active: number, count: number): ListMove | null {
  const at = (i: number) => Math.max(0, Math.min(count - 1, i));
  if (!open) {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) return { open: true, active: at(active), choose: false };
    if (key === "Home") return { open: true, active: 0, choose: false };
    if (key === "End") return { open: true, active: count - 1, choose: false };
    return null;
  }
  switch (key) {
    case "ArrowDown":
      return { open: true, active: at(active + 1), choose: false };
    case "ArrowUp":
      return alt ? { open: false, active, choose: true } : { open: true, active: at(active - 1), choose: false };
    case "Home":
      return { open: true, active: 0, choose: false };
    case "End":
      return { open: true, active: count - 1, choose: false };
    case "PageDown":
      return { open: true, active: at(active + PAGE), choose: false };
    case "PageUp":
      return { open: true, active: at(active - PAGE), choose: false };
    case "Enter":
    case " ":
      return { open: false, active, choose: true };
    case "Escape":
    case "Tab":
      return { open: false, active, choose: false };
    default:
      return null;
  }
}

/** The first option at or after `from` whose name starts with the typed text, wrapping round; -1 if none. */
export function typeAhead(options: SelectOption[], typed: string, from: number): number {
  const t = typed.toLowerCase();
  for (let k = 0; k < options.length; k++) {
    const i = (from + k) % options.length;
    if (options[i]![1].toLowerCase().startsWith(t)) return i;
  }
  return -1;
}

/** Keeps the list on screen: below the button, or above it when there is more room there. */
function place(list: HTMLElement, button: HTMLElement) {
  const r = button.getBoundingClientRect();
  const below = window.innerHeight - r.bottom;
  const up = below < Math.min(list.scrollHeight, 240) && r.top > below;
  list.style.minWidth = `${r.width}px`;
  list.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - list.offsetWidth - 8))}px`;
  list.style.maxHeight = `${Math.max(120, (up ? r.top : below) - 16)}px`;
  list.style.top = up ? "" : `${r.bottom + 4}px`;
  list.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : "";
}

/**
 * A select in the app's own style: a button showing the chosen option, opening a list like the "⋯" menu.
 * The list sits in the top layer, so a dialog's scrolling never clips it. Inside a <label>, the label names it.
 */
export function Select({
  value,
  options,
  onChange,
  disabled = false,
  className = "select-field",
  label,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  /** The button's class: select-field in a form, filter-chip in the filter bar. */
  className?: string;
  /** Names the select when no <label> wraps it. */
  label?: string;
}) {
  const id = useId();
  const chosen = Math.max(0, options.findIndex(([v]) => v === value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(chosen);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const close = (choose: number | null) => {
    setOpen(false);
    if (choose !== null && options[choose] && options[choose][0] !== value) onChange(options[choose][0]);
  };

  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el || !button.current) return;
    if (typeof el.showPopover === "function" && !el.matches(":popover-open")) el.showPopover();
    place(el, button.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node) && setOpen(false);
    const follow = (e: Event) => {
      if (list.current?.contains(e.target as Node)) return;
      if (list.current && button.current) place(list.current, button.current);
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", follow);
    document.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", follow);
      document.removeEventListener("scroll", follow, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const move = listKey(e.key, e.altKey, open, open ? active : chosen, options.length);
    if (move) {
      if (e.key !== "Tab") e.preventDefault();
      if (e.key === "Escape" && open) e.stopPropagation();
      setActive(move.active);
      if (move.open) setOpen(true);
      else close(move.choose ? move.active : null);
      return;
    }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const now = Date.now();
    const t = typed.current;
    const fresh = now - t.at > 600;
    t.text = fresh ? e.key : t.text + e.key;
    t.at = now;
    const from = open ? active : chosen;
    const i = typeAhead(options, t.text, fresh ? from + 1 : from);
    if (i < 0) return;
    setActive(i);
    setOpen(true);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        className={className}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => {
          setActive(chosen);
          setOpen(!open);
        }}
        onKeyDown={onKey}
        // Space opens on keydown; its keyup would click the button and close the list again.
        onKeyUp={(e) => e.key === " " && e.preventDefault()}
        onBlur={() => setOpen(false)}
      >
        <span className="select-value">{options[chosen]?.[1] ?? ""}</span>
        <ChevronDownIcon />
      </button>
      {open &&
        // Outside any <label>, whose click would reach the button and reopen the list; inside an open
        // modal dialog, since the page around one is inert.
        createPortal(
          <ul ref={list} id={`${id}-list`} className="select-list" role="listbox" popover="manual" tabIndex={-1} onPointerDown={(e) => e.preventDefault()}>
            {options.map(([v, name], i) => (
              <li
                key={v}
                id={`${id}-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === chosen}
                data-active={i === active || undefined}
                onPointerEnter={() => setActive(i)}
                onClick={() => {
                  close(i);
                  button.current?.focus();
                }}
              >
                <span>{name}</span>
                {i === chosen && <CheckIcon />}
              </li>
            ))}
          </ul>,
          button.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
}
