import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ServerType, serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_NAME, NeedsSignInError, connectAndList, describeState, forceRefresh, loadState, signIn } from "./atlas-spike.js";

// An invented Atlas: OAuth with dynamic registration, PKCE and rotating refresh tokens, and an
// MCP endpoint that wants a live access token. Its clock is the test's clock.
interface FakeAtlas {
  url: string;
  clock: { now: number };
  registeredNames: string[];
  refreshGrants: number;
  revokeRefreshTokens: () => void;
  refuseRegistration: boolean;
  calledTools: string[];
  issued: Set<string>;
  close: () => Promise<void>;
}

async function startFakeAtlas(accessTtlSeconds = 3600): Promise<FakeAtlas> {
  const app = new Hono();
  const fake: FakeAtlas = {
    url: "",
    clock: { now: Date.UTC(2026, 11, 29, 9) },
    registeredNames: [],
    refreshGrants: 0,
    revokeRefreshTokens: () => refresh.clear(),
    refuseRegistration: false,
    calledTools: [],
    issued: new Set(),
    close: async () => {},
  };
  const codes = new Map<string, { challenge: string; clientId: string }>();
  const access = new Map<string, number>(); // token -> expires at
  const refresh = new Set<string>();
  const issue = () => {
    const a = `at-${randomUUID()}`;
    const r = `rt-${randomUUID()}`;
    access.set(a, fake.clock.now + accessTtlSeconds * 1000);
    refresh.add(r);
    fake.issued.add(a).add(r);
    return { access_token: a, refresh_token: r, token_type: "Bearer", expires_in: accessTtlSeconds, scope: "tasks" };
  };

  app.get("/.well-known/oauth-protected-resource/*", (c) => c.json({ resource: `${fake.url}/mcp`, authorization_servers: [fake.url] }));
  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer: fake.url,
      authorization_endpoint: `${fake.url}/authorize`,
      token_endpoint: `${fake.url}/token`,
      registration_endpoint: `${fake.url}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    }),
  );
  app.post("/register", async (c) => {
    if (fake.refuseRegistration) return c.json({ error: "invalid_client_metadata", error_description: "client not allowed" }, 400);
    const body = (await c.req.json()) as { client_name: string };
    fake.registeredNames.push(body.client_name);
    return c.json({ ...body, client_id: `client-${randomUUID()}` }, 201);
  });
  app.get("/authorize", (c) => {
    const q = c.req.query();
    const code = `code-${randomUUID()}`;
    codes.set(code, { challenge: q.code_challenge!, clientId: q.client_id! });
    const to = new URL(q.redirect_uri!);
    to.searchParams.set("code", code);
    to.searchParams.set("state", q.state!);
    return c.redirect(to.href, 302);
  });
  app.post("/token", async (c) => {
    const f = new URLSearchParams(await c.req.text());
    if (f.get("grant_type") === "authorization_code") {
      const entry = codes.get(f.get("code") ?? "");
      const challenge = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
      if (!entry || entry.challenge !== challenge) return c.json({ error: "invalid_grant" }, 400);
      codes.delete(f.get("code")!);
      return c.json(issue());
    }
    const rt = f.get("refresh_token") ?? "";
    if (!refresh.has(rt)) return c.json({ error: "invalid_grant", error_description: "refresh token revoked" }, 400);
    refresh.delete(rt); // rotation: each refresh token works once
    fake.refreshGrants++;
    return c.json(issue());
  });
  app.all("/mcp", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
    const exp = access.get(token);
    if (exp === undefined || exp <= fake.clock.now) {
      return c.json({ error: "invalid_token" }, 401, {
        "WWW-Authenticate": `Bearer resource_metadata="${fake.url}/.well-known/oauth-protected-resource/mcp"`,
      });
    }
    const server = new McpServer({ name: "atlas-fake", version: "1" });
    server.registerTool("list_my_tasks", {}, () => {
      fake.calledTools.push("list_my_tasks");
      return { content: [{ type: "text", text: JSON.stringify([{ id: "t1", title: "Invented task" }]) }] };
    });
    server.registerTool("create_task", {}, () => {
      fake.calledTools.push("create_task");
      return { content: [] };
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  });

  const server: ServerType = await new Promise((r) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => r(s));
  });
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise((r) => server.close(() => r()));
  return fake;
}

describe("Atlas sign-in check", () => {
  let atlas: FakeAtlas;
  let path: string;
  const now = () => atlas.clock.now;
  const browser = async (u: URL) => {
    const res = await fetch(u); // follows the redirect to the loopback callback, like a browser
    expect(res.status).toBe(200);
  };
  const doSignIn = () => signIn({ path, atlasUrl: `${atlas.url}/mcp`, port: 0, openUrl: browser, now });

  beforeEach(async () => {
    atlas = await startFakeAtlas();
    path = join(mkdtempSync(join(tmpdir(), "atlas-spike-")), "state.json");
  });
  afterEach(async () => atlas.close());

  it("signs in under steward's own name and writes the state file with mode 0600", async () => {
    await doSignIn();
    expect(atlas.registeredNames).toEqual([CLIENT_NAME]);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const s = loadState(path);
    expect(s.tokens?.refresh_token).toBeDefined();
    expect(s.codeVerifier).toBeUndefined();
  });

  it("connects with the saved access token and reads only the size of my task list", async () => {
    await doSignIn();
    const r = await connectAndList(path, { read: true, now });
    expect(r.tokenSaves).toBe(0);
    expect(r.tools).toEqual(["create_task", "list_my_tasks"]);
    expect(r.read).toEqual({ tool: "list_my_tasks", ok: true, bytes: expect.any(Number) });
    expect(JSON.stringify(r)).not.toContain("Invented task");
    expect(atlas.calledTools).toEqual(["list_my_tasks"]);
  });

  it("refreshes after the access token expires, keeps the rotated token, and works again after a restart", async () => {
    await doSignIn();
    atlas.clock.now += 2 * 3600 * 1000;
    const first = await connectAndList(path, { now });
    expect(first.before.expired).toBe(true);
    expect(first.tokenSaves).toBe(1);
    expect(first.after.refresh).not.toBe(first.before.refresh);
    expect(atlas.refreshGrants).toBe(1);
    // A new process only has the file: that is the restart.
    const second = await connectAndList(path, { now });
    expect(second.tokenSaves).toBe(0);
    expect(loadState(path).refreshCount).toBe(1);
  });

  it("forces a refresh and saves the rotated refresh token, so the old one is no longer needed", async () => {
    await doSignIn();
    const r = await forceRefresh(path, { now });
    expect(r.refreshTokenRotated).toBe(true);
    atlas.clock.now += 2 * 3600 * 1000;
    expect((await connectAndList(path, { now })).tokenSaves).toBe(1);
    expect(atlas.refreshGrants).toBe(2);
  });

  it("reports a lost sign-in instead of starting a browser flow", async () => {
    await doSignIn();
    atlas.revokeRefreshTokens();
    atlas.clock.now += 2 * 3600 * 1000;
    await expect(connectAndList(path, { now })).rejects.toBeInstanceOf(NeedsSignInError);
    await expect(forceRefresh(path, { now })).rejects.toThrow();
  });

  it("stops when Atlas refuses to register the client", async () => {
    atlas.refuseRegistration = true;
    await expect(doSignIn()).rejects.toThrow(/client not allowed|invalid_client_metadata/);
  });

  it("never shows a credential in the status or the reports", async () => {
    await doSignIn();
    const out = JSON.stringify([describeState(loadState(path), now()), await connectAndList(path, { now }), await forceRefresh(path, { now })]);
    for (const secret of atlas.issued) expect(out).not.toContain(secret);
    expect(out).not.toContain(loadState(path).clientInformation!.client_id);
  });
});
