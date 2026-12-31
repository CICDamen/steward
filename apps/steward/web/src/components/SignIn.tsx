import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { SIGNED_OUT_EVENT, session, signIn } from "../auth.js";
import { BrandMark } from "../icons.js";

/** The sign-in form, centred on an empty page. */
export function SignInView({ onSubmit, error, busy }: { onSubmit: (username: string, password: string) => void; error: string | null; busy: boolean }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (username && password) onSubmit(username, password);
  };
  const invalid = error ? { "aria-invalid": true, "aria-describedby": "sign-in-error" } : {};
  return (
    <main className="sign-in">
      <form className="card sign-in-card" onSubmit={submit}>
        <h1 className="brand">
          <BrandMark />
          steward
        </h1>
        <p className="muted">Sign in to continue.</p>
        <label className="field">
          Username
          <input
            type="text"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            {...invalid}
          />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            {...invalid}
          />
        </label>
        {error && (
          <p id="sign-in-error" className="notice" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !username || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

/** Shows the app once signed in, the sign-in form otherwise; a refused API call brings the form back. */
export function SignInGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "signed-out" | "signed-in">("checking");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    session()
      .then((s) => setState(s.signedIn ? "signed-in" : "signed-out"))
      // Offline: show the app, which reports its own connection errors.
      .catch(() => setState("signed-in"));
    const onSignedOut = () => setState("signed-out");
    addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const submit = (username: string, password: string) => {
    setBusy(true);
    setError(null);
    signIn(username, password)
      .then(() => setState("signed-in"))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  if (state === "checking") return null;
  if (state === "signed-out") return <SignInView onSubmit={submit} error={error} busy={busy} />;
  return <>{children}</>;
}
