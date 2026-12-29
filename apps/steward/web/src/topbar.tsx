import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// What the top bar shows besides its buttons: a page's large title once it has scrolled under the
// bar, and a hairline once anything has scrolled. Pages write the title; the bar reads it.

let collapsed: string | null = null;
const listeners = new Set<() => void>();

function setCollapsedTitle(title: string | null) {
  if (title === collapsed) return;
  collapsed = title;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The large title hidden under the top bar, if any. */
export const useCollapsedTitle = () =>
  useSyncExternalStore(
    subscribe,
    () => collapsed,
    () => null,
  );

/**
 * A page's large title. When it scrolls under the top bar, the bar takes over the title, as iOS
 * apps do. The sidebar layout has no top bar, so there it simply scrolls away.
 */
export function LargeTitle({ children, className }: { children: string; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current;
    const bar = document.querySelector<HTMLElement>(".topbar");
    if (!el || !bar || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setCollapsedTitle(entry && !entry.isIntersecting && entry.boundingClientRect.top < bar.offsetHeight ? children : null),
      // Count the title as gone once it is behind the bar, not once it leaves the window.
      { rootMargin: `-${bar.offsetHeight}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      setCollapsedTitle(null);
    };
  }, [children]);
  return (
    <h2 ref={ref} className={className}>
      {children}
    </h2>
  );
}

/** Whether the window or any scrolling part of the page has moved off its top. */
export function useScrolled(resetKey: string): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    setScrolled(false);
    const on = (e: Event) => {
      const t = e.target;
      const top = t === document || t === document.documentElement ? scrollY : t instanceof HTMLElement ? t.scrollTop : 0;
      // A chat's message list scrolls inside the page; a drawer or a dialog does not count.
      if (t instanceof HTMLElement && t.closest("dialog")) return;
      setScrolled(top > 2);
    };
    document.addEventListener("scroll", on, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", on, { capture: true });
  }, [resetKey]);
  return scrolled;
}
