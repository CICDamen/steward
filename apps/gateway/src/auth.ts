import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time check of an `Authorization: Bearer <token>` header against the caller token. */
export function bearerMatches(header: string | undefined | null, expected: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  // Hash both sides so lengths match and timing reveals nothing about the token.
  const a = createHash("sha256").update(header.slice(7)).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const SESSION_RE = /^[A-Za-z0-9:._-]{1,128}$/;

export function validSessionId(v: string | undefined | null): v is string {
  return typeof v === "string" && SESSION_RE.test(v);
}
