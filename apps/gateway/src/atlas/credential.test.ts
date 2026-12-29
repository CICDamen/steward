import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audit, auditRows, openDb, type DB } from "../db.js";
import {
  ATLAS_CREDENTIAL_VAR,
  AtlasCredentials,
  AtlasSecretError,
  AtlasSignInNeeded,
  CLIENT_NAME,
  type AtlasSecret,
  parseAtlasSecret,
} from "./credential.js";
import { type FakeAtlas, startFakeAtlas } from "./fixtures.js";
import { signInToAtlas } from "./sign-in.js";

describe("Atlas credential", () => {
  let atlas: FakeAtlas;
  let db: DB;
  const browser = async (u: URL) => {
    const res = await fetch(u); // follows the redirect to the loopback callback, like a browser
    expect(res.status).toBe(200);
  };
  const signIn = () => signInToAtlas({ atlasUrl: atlas.mcpUrl, port: 0, openUrl: browser });
  const refresh = (c: AtlasCredentials) => auth(c, { serverUrl: atlas.mcpUrl });
  const refreshToken = () => (db.prepare("SELECT tokens FROM atlas_credential").get() as { tokens: string | null }).tokens;

  beforeEach(async () => {
    atlas = await startFakeAtlas();
    db = openDb(":memory:");
  });
  afterEach(async () => atlas.close());

  it("signs in under steward's own name and asks for offline_access, so Atlas issues a refresh token", async () => {
    const secret = await signIn();
    expect(atlas.registeredNames).toEqual([CLIENT_NAME]);
    expect(atlas.requestedScopes).toEqual(["atlas:read offline_access"]);
    expect(secret.refreshToken).toMatch(/^rt-/);
  });

  it("turns away a callback from another sign-in and still completes its own", async () => {
    const stray = vi.fn();
    const secret = await signInToAtlas({
      atlasUrl: atlas.mcpUrl,
      port: 0,
      onStrayCallback: stray,
      openUrl: async (u) => {
        const callback = new URL(u.searchParams.get("redirect_uri")!);
        callback.search = new URLSearchParams({ code: "old-code", state: "an-older-sign-in" }).toString();
        expect((await fetch(callback)).status).toBe(400);
        await browser(u);
      },
    });
    expect(stray).toHaveBeenCalledOnce();
    expect(secret.refreshToken).toMatch(/^rt-/);
  });

  it("refreshes, keeps the rotated refresh token, and connects to Atlas with it", async () => {
    const creds = new AtlasCredentials(db, await signIn());
    expect(creds.status()).toMatchObject({ state: "signed_in", source: "secret" });
    expect(await refresh(creds)).toBe("AUTHORIZED");
    expect(atlas.refreshGrants).toBe(1);
    expect(creds.status()).toMatchObject({ state: "signed_in", source: "refreshed" });

    const client = new Client({ name: CLIENT_NAME, version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(atlas.mcpUrl), { authProvider: creds }));
    expect((await client.listTools()).tools.map((t) => t.name)).toContain("list_my_tasks");
    await client.close();
  });

  it("connects straight from a new Secret, which holds no access token yet, by refreshing first", async () => {
    const creds = new AtlasCredentials(db, await signIn());
    const client = new Client({ name: CLIENT_NAME, version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(atlas.mcpUrl), { authProvider: creds }));
    expect((await client.listTools()).tools.map((t) => t.name)).toContain("list_my_tasks");
    await client.close();
    expect(atlas.refreshGrants).toBe(1);
    expect(creds.status().source).toBe("refreshed");
  });

  it("after a restart, the refreshed credential wins over the Secret, whose refresh token is spent", async () => {
    const secret = await signIn();
    await refresh(new AtlasCredentials(db, secret));
    // A new process gets the same Secret and the same database: that is the restart.
    const restarted = new AtlasCredentials(db, secret);
    expect(restarted.status()).toMatchObject({ state: "signed_in", source: "refreshed" });
    expect(await refresh(restarted)).toBe("AUTHORIZED");
    expect(atlas.refreshGrants).toBe(2);
  });

  it("a new Secret replaces the refreshed credential", async () => {
    await refresh(new AtlasCredentials(db, await signIn()));
    const before = refreshToken();
    const next = await signIn();
    const creds = new AtlasCredentials(db, next);
    expect(creds.status()).toMatchObject({ state: "signed_in", source: "secret" });
    expect(refreshToken()).not.toBe(before);
    expect(creds.tokens()?.refresh_token).toBe(next.refreshToken);
    expect(await refresh(creds)).toBe("AUTHORIZED");
  });

  it("reports a lost sign-in instead of starting a browser flow, also after a restart with the same Secret", async () => {
    const secret = await signIn();
    const creds = new AtlasCredentials(db, secret);
    atlas.revokeRefreshTokens();
    await expect(refresh(creds)).rejects.toBeInstanceOf(AtlasSignInNeeded);
    expect(creds.status().state).toBe("needs_sign_in");
    expect(new AtlasCredentials(db, secret).status().state).toBe("needs_sign_in");
    expect(atlas.registeredNames).toHaveLength(1);
  });

  it("without a Secret, Atlas is not configured and there is nothing to send", () => {
    const creds = new AtlasCredentials(db, undefined);
    expect(creds.status()).toEqual({ state: "not_configured" });
    expect(creds.tokens()).toBeUndefined();
    expect(creds.clientInformation()).toBeUndefined();
  });

  it("parses the Secret strictly and never echoes it in an error", () => {
    const good: AtlasSecret = { clientId: "c", refreshToken: "rt-secret-value", redirectUrl: "http://127.0.0.1:33418/callback" };
    expect(parseAtlasSecret(JSON.stringify(good))).toEqual(good);
    expect(parseAtlasSecret(undefined)).toBeUndefined();
    expect(parseAtlasSecret("  ")).toBeUndefined();
    for (const bad of ["rt-secret-value", JSON.stringify({ ...good, extra: "rt-secret-value" }), JSON.stringify({ refreshToken: "rt-secret-value" })]) {
      let err: unknown;
      try {
        parseAtlasSecret(bad);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(AtlasSecretError);
      expect((err as Error).message).toContain(ATLAS_CREDENTIAL_VAR);
      expect((err as Error).message).not.toContain("rt-secret-value");
    }
  });

  it("never puts a credential in logs, status, errors or the audit log", async () => {
    const logged: unknown[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a)),
    );
    try {
      const secret = await signIn();
      const creds = new AtlasCredentials(db, secret);
      await refresh(creds);
      audit(db, { kind: "tool_call", tool: "atlas_my_tasks", decision: "allow", detail: JSON.stringify(creds.status()) });
      atlas.revokeRefreshTokens();
      atlas.clock.now += 3600_000;
      const err = await refresh(creds).catch((e: unknown) => e);
      const out = JSON.stringify([logged, creds.status(), String(err), (err as Error).stack, auditRows(db)]);
      for (const token of atlas.issued) expect(out).not.toContain(token);
      expect(out).not.toContain(secret.clientId);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
