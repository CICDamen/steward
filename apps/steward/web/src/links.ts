/** Client-side navigation: updates the URL and lets the router re-render. */
export function navigate(path: string, replace = false, state: unknown = null) {
  if (replace) history.replaceState(state, "", path);
  else history.pushState(state, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

/** Click handler for in-app links: navigates without a reload unless a modifier key asks for a new tab. */
export function link(e: React.MouseEvent<HTMLAnchorElement>) {
  followInApp(e, () => navigate(e.currentTarget.getAttribute("href")!));
}

/** Runs `go` in place of the browser's own navigation, unless a modifier key asks for a new tab. */
export function followInApp(e: React.MouseEvent<HTMLAnchorElement>, go: () => void) {
  if (e.metaKey || e.ctrlKey || e.button !== 0) return;
  e.preventDefault();
  go();
}
