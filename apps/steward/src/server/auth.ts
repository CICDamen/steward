import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

export const SESSION_COOKIE = "steward_session";
const SESSION_DAYS = 30;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60_000;

export interface Auth {
  /** Whether the username and password are the app's, both compared in constant time. */
  check: (username: string, password: string) => boolean;
  /** A session token valid for `SESSION_DAYS` from `now`. */
  issue: (now: number) => string;
  /** Whether `token` is one this server issued and it hasn't expired. */
  verify: (token: string | undefined, now: number) => boolean;
}

/**
 * Stateless sessions: a token is its expiry plus an HMAC over it. The HMAC key mixes the server
 * secret with the username and password, so changing either signs every device out.
 */
export function createAuth(username: string, password: string, secret: Buffer): Auth {
  const key = createHmac("sha256", secret).update(`${username}\0${password}`).digest();
  const sign = (body: string) => createHmac("sha256", key).update(body).digest("base64url");
  const digest = (s: string) => createHash("sha256").update(s).digest();
  const wantUser = digest(username);
  const wantPassword = digest(password);
  return {
    // Both comparisons always run, so the timing doesn't tell which one failed.
    check: (user, attempt) => {
      const userOk = timingSafeEqual(digest(user), wantUser);
      const passwordOk = timingSafeEqual(digest(attempt), wantPassword);
      return userOk && passwordOk;
    },
    issue: (now) => {
      const body = `v1.${now + SESSION_DAYS * 86_400_000}`;
      return `${body}.${sign(body)}`;
    },
    verify: (token, now) => {
      const m = /^(v1\.(\d+))\.([\w-]+)$/.exec(token ?? "");
      if (!m) return false;
      const expected = Buffer.from(sign(m[1]!));
      const given = Buffer.from(m[3]!);
      return expected.length === given.length && timingSafeEqual(expected, given) && Number(m[2]) > now;
    },
  };
}

/** The signing secret in `file`, created on first use so sessions survive restarts. */
export function loadSessionSecret(file: string): Buffer {
  if (existsSync(file)) return readFileSync(file);
  const secret = randomBytes(32);
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

/**
 * The app login from the environment: null when neither variable is set. Setting only one is a
 * mistake that would leave the app open, so it throws.
 */
export function loginFromEnv(env: NodeJS.ProcessEnv): { username: string; password: string } | null {
  const username = env.STEWARD_APP_USERNAME?.trim() ?? "";
  const password = env.STEWARD_APP_PASSWORD ?? "";
  if (!username && !password) return null;
  if (!username || !password) throw new Error("set both STEWARD_APP_USERNAME and STEWARD_APP_PASSWORD, or neither");
  return { username, password };
}

export interface AuthDeps {
  /** Absent when no app login is set: the app is open to anyone who can reach it. */
  auth: Auth | null;
  now?: () => number;
}

/** Session state and sign-in/out (mounted under /api/auth). Repeated failed sign-ins lock sign-in for a while. */
export function authRoutes({ auth, now = Date.now }: AuthDeps): Hono {
  const app = new Hono();
  let failures: number[] = [];

  app.get("/session", (c) =>
    c.json({ required: auth !== null, signedIn: auth === null || auth.verify(getCookie(c, SESSION_COOKIE), now()) }),
  );

  app.post("/login", async (c) => {
    if (!auth) return c.json({ ok: true });
    const t = now();
    failures = failures.filter((f) => t - f < LOCKOUT_MS);
    if (failures.length >= MAX_FAILURES) {
      const minutes = Math.ceil((failures[0]! + LOCKOUT_MS - t) / 60_000);
      return c.json({ error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` }, 429);
    }
    const body = (await c.req.json().catch(() => ({}))) as { username?: unknown; password?: unknown };
    if (typeof body.username !== "string" || typeof body.password !== "string" || !auth.check(body.username, body.password)) {
      failures.push(t);
      return c.json({ error: "That username or password isn't right." }, 401);
    }
    failures = [];
    setCookie(c, SESSION_COOKIE, auth.issue(t), {
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
      path: "/",
      maxAge: SESSION_DAYS * 86_400,
    });
    return c.json({ ok: true });
  });

  app.post("/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.json({ ok: true });
  });
  return app;
}

/** Refuses every API request without a valid session, except the sign-in routes themselves. */
export function requireSession({ auth, now = Date.now }: AuthDeps): MiddlewareHandler {
  return async (c, next) => {
    if (!auth || c.req.path.startsWith("/api/auth/") || auth.verify(getCookie(c, SESSION_COOKIE), now())) return next();
    return c.json({ error: "sign in required" }, 401);
  };
}
