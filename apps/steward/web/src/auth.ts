/** Fired when the server refuses an API call for want of a session, so the app can ask to sign in again. */
export const SIGNED_OUT_EVENT = "steward:signed-out";

export interface SessionState {
  required: boolean;
  signedIn: boolean;
}

export async function session(): Promise<SessionState> {
  const res = await fetch("/api/auth/session");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SessionState;
}

/** Signs in; throws with the message to show when the login is wrong or sign-in is locked. */
export async function signIn(username: string, password: string): Promise<void> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  }).catch(() => {
    throw new Error("Steward can't be reached.");
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't sign in. Try again.");
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

/** Whether a response means the session is gone: a 401 from any API route but the sign-in ones. */
export function isSignedOut(url: string, status: number): boolean {
  const path = url.startsWith("/") ? url : new URL(url, location.origin).pathname;
  return status === 401 && path.startsWith("/api/") && !path.startsWith("/api/auth/");
}

/** Watches every fetch for an expired session, so no caller has to. */
export function watchForSignOut(): void {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await original(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (isSignedOut(url, res.status)) dispatchEvent(new Event(SIGNED_OUT_EVENT));
    return res;
  };
}
