import { GOOGLE_SCOPES } from "../tools/google/adapters.js";

/** Scopes the helper requests: the read-only Workspace scopes plus OpenID to learn the account id. */
export const REQUESTED_SCOPES = ["openid", ...GOOGLE_SCOPES] as const;

const ALLOWED = new Set<string>([
  ...REQUESTED_SCOPES,
  // Google may echo OpenID as the userinfo scopes.
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "email",
  "profile",
]);

/** Granted scopes that are not on the read-only allowlist (should be empty). */
export function unexpectedScopes(granted: string): string[] {
  return granted.split(/\s+/).filter((s) => s && !ALLOWED.has(s));
}

/** Requested read scopes that Google did not grant (e.g. blocked by Workspace admin policy). */
export function missingScopes(granted: string): string[] {
  const g = new Set(granted.split(/\s+/));
  return GOOGLE_SCOPES.filter((s) => !g.has(s));
}

/** The `sub` claim of an ID token (not verified: it comes straight from Google's token endpoint over TLS). */
export function subjectOf(idToken: string | null | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const sub = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: unknown }).sub;
    return typeof sub === "string" && /^[0-9]+$/.test(sub) ? sub : null;
  } catch {
    return null;
  }
}
