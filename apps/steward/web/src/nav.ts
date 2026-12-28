/** Client-side navigation: updates history and notifies the router in App. */
export function navigate(path: string, replace = false, state: unknown = null) {
  if (replace) history.replaceState(state, "", path);
  else history.pushState(state, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

/** Click handler for in-app links that keeps modifier-clicks (new tab) native. */
export function link(e: React.MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.button !== 0) return;
  e.preventDefault();
  navigate(e.currentTarget.getAttribute("href")!);
}
