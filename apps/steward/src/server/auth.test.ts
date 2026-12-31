import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE, authRoutes, createAuth, loadSessionSecret, loginFromEnv, requireSession } from "./auth.js";

const secret = Buffer.alloc(32, 7);
const NOW = Date.parse("2026-12-31T09:00:00Z");
const DAY = 86_400_000;

function server(password: string | null, clock = { t: NOW }) {
  const deps = { auth: password === null ? null : createAuth("casper", password, secret), now: () => clock.t };
  const app = new Hono();
  app.use("/api/*", requireSession(deps));
  app.route("/api/auth", authRoutes(deps));
  app.get("/api/home", (c) => c.json({ hello: true }));
  app.get("/", (c) => c.text("shell"));
  const login = (password: string, username = "casper") =>
    app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
  const cookieOf = (res: Response) => /steward_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  const home = (cookie?: string) => app.request("/api/home", cookie ? { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } } : {});
  return { app, login, cookieOf, home, clock };
}

describe("createAuth", () => {
  const auth = createAuth("casper", "correct horse", secret);

  it("accepts its own token until it expires", () => {
    const token = auth.issue(NOW);
    expect(auth.verify(token, NOW + 29 * DAY)).toBe(true);
    expect(auth.verify(token, NOW + 31 * DAY)).toBe(false);
  });

  it("checks the username and the password", () => {
    expect(auth.check("casper", "correct horse")).toBe(true);
    expect(auth.check("casper", "wrong")).toBe(false);
    expect(auth.check("someone", "correct horse")).toBe(false);
  });

  it("rejects a token with a moved expiry, a different secret or a changed login", () => {
    const token = auth.issue(NOW);
    const [v, exp, sig] = token.split(".");
    expect(auth.verify(`${v}.${Number(exp) + DAY}.${sig}`, NOW)).toBe(false);
    expect(createAuth("casper", "correct horse", Buffer.alloc(32, 8)).verify(token, NOW)).toBe(false);
    expect(createAuth("casper", "new password", secret).verify(token, NOW)).toBe(false);
    expect(createAuth("other", "correct horse", secret).verify(token, NOW)).toBe(false);
    expect(auth.verify(undefined, NOW)).toBe(false);
    expect(auth.verify("garbage", NOW)).toBe(false);
  });
});

describe("loadSessionSecret", () => {
  it("creates an owner-only secret once and reuses it", () => {
    const file = join(mkdtempSync(join(tmpdir(), "steward-auth-")), "session.key");
    const first = loadSessionSecret(file);
    expect(first).toHaveLength(32);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(loadSessionSecret(file).equals(first)).toBe(true);
    expect(readFileSync(file).equals(first)).toBe(true);
  });
});

describe("loginFromEnv", () => {
  it("is off with neither variable, on with both, and refuses only one", () => {
    expect(loginFromEnv({})).toBeNull();
    expect(loginFromEnv({ STEWARD_APP_USERNAME: " casper ", STEWARD_APP_PASSWORD: "pw" })).toEqual({ username: "casper", password: "pw" });
    expect(() => loginFromEnv({ STEWARD_APP_PASSWORD: "pw" })).toThrow(/both/);
    expect(() => loginFromEnv({ STEWARD_APP_USERNAME: "casper" })).toThrow(/both/);
  });
});

describe("sign-in routes", () => {
  it("refuses the API without a session but still serves the shell", async () => {
    const s = server("pw-123456");
    expect((await s.home()).status).toBe(401);
    expect((await s.app.request("/")).status).toBe(200);
    expect(await (await s.app.request("/api/auth/session")).json()).toEqual({ required: true, signedIn: false });
  });

  it("signs in with the right password and sets a strict, http-only cookie", async () => {
    const s = server("pw-123456");
    const res = await s.login("pw-123456");
    expect(res.status).toBe(200);
    const header = res.headers.get("set-cookie") ?? "";
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/Secure/);
    expect(header).toMatch(/SameSite=Strict/);
    expect((await s.home(s.cookieOf(res))).status).toBe(200);
  });

  it("refuses a wrong password or username without a cookie", async () => {
    const s = server("pw-123456");
    for (const res of [await s.login("nope"), await s.login("pw-123456", "someone")]) {
      expect(res.status).toBe(401);
      expect(s.cookieOf(res)).toBeUndefined();
    }
  });

  it("locks sign-in after five wrong passwords and opens again after fifteen minutes", async () => {
    const s = server("pw-123456");
    for (let i = 0; i < 5; i++) expect((await s.login("nope")).status).toBe(401);
    const locked = await s.login("pw-123456");
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as { error: string }).error).toBe("Too many attempts. Try again in 15 minutes.");
    s.clock.t += 15 * 60_000;
    expect((await s.login("pw-123456")).status).toBe(200);
  });

  it("clears the cookie on sign-out", async () => {
    const s = server("pw-123456");
    const res = await s.app.request("/api/auth/logout", { method: "POST" });
    expect(res.headers.get("set-cookie")).toMatch(/steward_session=;.*Max-Age=0/);
  });

  it("stays open when no password is set", async () => {
    const s = server(null);
    expect((await s.home()).status).toBe(200);
    expect(await (await s.app.request("/api/auth/session")).json()).toEqual({ required: false, signedIn: true });
  });
});
