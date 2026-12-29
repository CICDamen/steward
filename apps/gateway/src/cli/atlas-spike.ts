// Atlas sign-in test for task 1.1 of add-atlas-sync (design D5). Used only by the
// atlas-signin-check CLI and its test; the gateway itself does not import this.
//
// It answers one question: can a background service stay signed in to Atlas with the MCP SDK's
// OAuth client? It signs in once in a browser, then connects, refreshes and reconnects from saved
// state, and only ever lists tools or reads my task list. No credential is ever printed: tokens and
// client secrets appear only as short fingerprints, so a change after a refresh is still visible.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { type OAuthClientProvider, type OAuthDiscoveryState, UnauthorizedError, auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

/** The name Atlas shows for this client. It says what steward is; it does not pose as another app. */
export const CLIENT_NAME = "steward (self-hosted personal assistant, single user)";
const CLIENT_VERSION = "0.1.0-signin-check";
export const DEFAULT_REDIRECT_PORT = 33418;
/** offline_access is what makes Atlas issue a refresh token; without it a sign-in lasts one access token. */
export const DEFAULT_SCOPE = "atlas:read offline_access";
const signInScope = (): string => process.env.ATLAS_SCOPE ?? DEFAULT_SCOPE;
/** The only tool this check may call, with no arguments. Everything else is listing tools. */
export const READ_TOOL = "list_my_tasks";

export interface SpikeState {
  atlasUrl: string;
  redirectUrl: string;
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  /** When the current tokens were saved, in ms since epoch: the SDK keeps only `expires_in`. */
  tokensSavedAt?: number;
  /** How many times new tokens were saved after the first sign-in. */
  refreshCount?: number;
  discovery?: OAuthDiscoveryState;
  codeVerifier?: string;
  signedInAt?: number;
}

export function loadState(path: string): SpikeState {
  if (!existsSync(path)) throw new Error(`No state file at ${path}. Run sign-in first.`);
  const s = JSON.parse(readFileSync(path, "utf8")) as SpikeState;
  if (typeof s.atlasUrl !== "string" || typeof s.redirectUrl !== "string") throw new Error(`${path} is not a sign-in state file.`);
  return s;
}

/** Writes atomically with mode 0600, so a crash mid-write can't lose a rotated refresh token. */
export function saveState(path: string, s: SpikeState): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function fingerprint(secret: string | undefined): string {
  return secret ? createHash("sha256").update(secret).digest("hex").slice(0, 8) : "none";
}

export class NeedsSignInError extends Error {
  constructor() {
    super("Atlas wants a new browser sign-in: the saved credential was not accepted and could not be refreshed.");
  }
}

/**
 * OAuthClientProvider backed by one state file. Interactive only during sign-in; in every other
 * command a request for a browser sign-in is a failure of the thing being tested.
 */
export class SpikeProvider implements OAuthClientProvider {
  tokenSaves = 0;
  /** OAuth `state` parameter, set only for the browser sign-in. */
  state?: () => string;
  constructor(
    private readonly data: SpikeState,
    private readonly persist: () => void,
    private readonly onAuthorizationUrl: ((url: URL) => void) | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  get redirectUrl(): string {
    return this.data.redirectUrl;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: CLIENT_NAME,
      software_id: "steward",
      software_version: CLIENT_VERSION,
      redirect_uris: [this.data.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: signInScope(),
    };
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.data.clientInformation;
  }
  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.data.clientInformation = info;
    this.persist();
  }
  tokens(): OAuthTokens | undefined {
    return this.data.tokens;
  }
  saveTokens(tokens: OAuthTokens): void {
    // Atlas may omit the refresh token on a refresh, meaning "keep using the old one".
    const refresh_token = tokens.refresh_token ?? this.data.tokens?.refresh_token;
    const hadTokens = this.data.tokens !== undefined;
    this.data.tokens = { ...tokens, ...(refresh_token ? { refresh_token } : {}) };
    this.data.tokensSavedAt = this.now();
    if (hadTokens) this.data.refreshCount = (this.data.refreshCount ?? 0) + 1;
    this.tokenSaves++;
    this.persist();
  }
  redirectToAuthorization(url: URL): void {
    if (!this.onAuthorizationUrl) throw new NeedsSignInError();
    this.onAuthorizationUrl(url);
  }
  saveCodeVerifier(v: string): void {
    this.data.codeVerifier = v;
    this.persist();
  }
  codeVerifier(): string {
    if (!this.data.codeVerifier) throw new Error("No PKCE code verifier saved");
    return this.data.codeVerifier;
  }
  saveDiscoveryState(d: OAuthDiscoveryState): void {
    this.data.discovery = d;
    this.persist();
  }
  discoveryState(): OAuthDiscoveryState | undefined {
    return this.data.discovery;
  }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "tokens") delete this.data.tokens;
    if (scope === "all" || scope === "client") delete this.data.clientInformation;
    if (scope === "all" || scope === "verifier") delete this.data.codeVerifier;
    if (scope === "all" || scope === "discovery") delete this.data.discovery;
    this.persist();
  }
}

export interface TokenSummary {
  access: string;
  refresh: string;
  hasRefreshToken: boolean;
  scope: string | undefined;
  expiresInSeconds: number | undefined;
  ageSeconds: number | undefined;
  /** True when the access token's lifetime has passed, by the clock of this machine. */
  expired: boolean | undefined;
}

export function summarizeTokens(s: SpikeState, now = Date.now()): TokenSummary {
  const t = s.tokens;
  const age = s.tokensSavedAt === undefined ? undefined : Math.floor((now - s.tokensSavedAt) / 1000);
  return {
    access: fingerprint(t?.access_token),
    refresh: fingerprint(t?.refresh_token),
    hasRefreshToken: !!t?.refresh_token,
    scope: t?.scope,
    expiresInSeconds: t?.expires_in,
    ageSeconds: age,
    expired: t?.expires_in === undefined || age === undefined ? undefined : age >= t.expires_in,
  };
}

/** Status without secrets: what was registered, by whom, and the token fingerprints. */
export function describeState(s: SpikeState, now = Date.now()): Record<string, unknown> {
  return {
    atlasUrlHost: new URL(s.atlasUrl).host,
    authorizationServer: s.discovery?.authorizationServerUrl,
    clientId: fingerprint(s.clientInformation?.client_id),
    clientRegisteredAs: (s.clientInformation as { client_name?: string } | undefined)?.client_name ?? CLIENT_NAME,
    signedInAt: s.signedInAt ? new Date(s.signedInAt).toISOString() : undefined,
    refreshCount: s.refreshCount ?? 0,
    tokens: summarizeTokens(s, now),
  };
}

export interface ConnectReport {
  before: TokenSummary;
  after: TokenSummary;
  /** Number of times the SDK saved new tokens during this run (0 = the access token was still accepted). */
  tokenSaves: number;
  serverName: string | undefined;
  tools: string[];
  read?: { tool: string; ok: boolean; bytes: number };
}

/** Connects with saved state (no browser), lists tools and optionally reads my task list. */
export async function connectAndList(
  path: string,
  opts: { read?: boolean; fetchFn?: FetchLike; now?: () => number } = {},
): Promise<ConnectReport> {
  const now = opts.now ?? Date.now;
  const state = loadState(path);
  const before = summarizeTokens(state, now());
  const provider = new SpikeProvider(state, () => saveState(path, state), undefined, now);
  const transport = new StreamableHTTPClientTransport(new URL(state.atlasUrl), {
    authProvider: provider,
    ...(opts.fetchFn ? { fetch: opts.fetchFn } : {}),
  });
  const client = new Client({ name: CLIENT_NAME, version: CLIENT_VERSION });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const report: ConnectReport = {
      before,
      after: before,
      tokenSaves: 0,
      serverName: client.getServerVersion()?.name,
      tools: tools.map((t) => t.name).sort(),
    };
    if (opts.read) {
      if (!report.tools.includes(READ_TOOL)) throw new Error(`Atlas has no ${READ_TOOL} tool; nothing was read.`);
      const r = await client.callTool({ name: READ_TOOL, arguments: {} });
      // Only the size is reported: task titles are client data and stay out of the terminal.
      report.read = { tool: READ_TOOL, ok: r.isError !== true, bytes: JSON.stringify(r.content ?? r).length };
    }
    report.after = summarizeTokens(state, now());
    report.tokenSaves = provider.tokenSaves;
    return report;
  } catch (e) {
    throw unwrapAuthError(e);
  } finally {
    await client.close().catch(() => {});
  }
}

/** Refreshes now, whether or not the access token has expired. */
export async function forceRefresh(
  path: string,
  opts: { fetchFn?: FetchLike; now?: () => number } = {},
): Promise<{ before: TokenSummary; after: TokenSummary; refreshTokenRotated: boolean }> {
  const now = opts.now ?? Date.now;
  const state = loadState(path);
  if (!state.tokens?.refresh_token) throw new Error("Atlas gave no refresh token at sign-in, so a service can't stay signed in.");
  const before = summarizeTokens(state, now());
  const provider = new SpikeProvider(state, () => saveState(path, state), undefined, now);
  try {
    await auth(provider, { serverUrl: state.atlasUrl, ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}) });
  } catch (e) {
    throw unwrapAuthError(e);
  }
  if (provider.tokenSaves === 0) throw new Error("Atlas did not return new tokens.");
  const after = summarizeTokens(state, now());
  return { before, after, refreshTokenRotated: before.refresh !== after.refresh };
}

/**
 * Browser sign-in with a loopback redirect, mirroring auth:google. Starts a fresh state file:
 * each sign-in is its own grant, so the laptop and the pod never share a refresh token.
 */
export async function signIn(opts: {
  path: string;
  atlasUrl: string;
  port: number;
  clientId?: string | undefined;
  openUrl: (url: URL) => void | Promise<void>;
  fetchFn?: FetchLike;
  now?: () => number;
}): Promise<void> {
  const now = opts.now ?? Date.now;
  const server = http.createServer();
  await new Promise<void>((r, j) => {
    server.once("error", j);
    server.listen(opts.port, "127.0.0.1", () => r());
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const redirectUrl = `http://127.0.0.1:${port}/callback`;
    const state: SpikeState = {
      atlasUrl: opts.atlasUrl,
      redirectUrl,
      ...(opts.clientId ? { clientInformation: { client_id: opts.clientId } } : {}),
    };
    const persist = () => saveState(opts.path, state);
    persist();
    const oauthState = crypto.randomUUID();
    let authorizationUrl: URL | undefined;
    const provider = new SpikeProvider(state, persist, (u) => (authorizationUrl = u), now);
    provider.state = () => oauthState;
    const fetchOpt = opts.fetchFn ? { fetchFn: opts.fetchFn } : {};
    // The SDK prefers the resource's scopes_supported (only atlas:read) over clientMetadata.scope, so pass it explicitly.
    const scopeOpt = { scope: signInScope() };

    const codePromise = new Promise<string>((resolveCode, reject) => {
      server.on("request", (req, res) => {
        const u = new URL(req.url ?? "/", redirectUrl);
        if (u.pathname !== "/callback") return void res.writeHead(404).end();
        // A callback carrying another sign-in's state (an older tab or a request Atlas kept pending) is
        // turned away without ending this sign-in, so the right callback can still arrive.
        const got = u.searchParams.get("state");
        if (got !== oauthState) {
          console.error(`Ignored a callback for another sign-in (state ${got ? fingerprint(got) : "missing"}, expected ${fingerprint(oauthState)}). Still waiting.`);
          return void res.writeHead(400, { "content-type": "text/plain" }).end("This tab belongs to another sign-in; use the newest one.");
        }
        const err = u.searchParams.get("error");
        const c = u.searchParams.get("code");
        if (err || !c) {
          res.writeHead(400, { "content-type": "text/plain" }).end("Sign-in failed; see the terminal.");
          return reject(new Error(err ? `Atlas refused the sign-in: ${err} ${u.searchParams.get("error_description") ?? ""}`.trim() : "Atlas sent no code."));
        }
        res.writeHead(200, { "content-type": "text/plain" }).end("Done. You can close this tab.");
        resolveCode(c);
      });
    });

    const first = await auth(provider, { serverUrl: opts.atlasUrl, ...scopeOpt, ...fetchOpt }).catch((e: unknown) => {
      throw unwrapAuthError(e);
    });
    if (first !== "REDIRECT" || !authorizationUrl) throw new Error("Atlas did not ask for a browser sign-in.");
    await opts.openUrl(authorizationUrl);
    const code = await codePromise;
    const second = await auth(provider, { serverUrl: opts.atlasUrl, authorizationCode: code, ...scopeOpt, ...fetchOpt });
    if (second !== "AUTHORIZED") throw new Error("Atlas did not issue tokens for the sign-in.");
    delete state.codeVerifier;
    state.signedInAt = now();
    state.refreshCount = 0;
    persist();
  } finally {
    server.close();
  }
}

/** Turns SDK auth failures into the one case that matters here, a lost sign-in, without secrets. */
export function unwrapAuthError(e: unknown): unknown {
  if (e instanceof NeedsSignInError) return e;
  if (e instanceof UnauthorizedError) return new NeedsSignInError();
  if (e instanceof Error && e.cause instanceof NeedsSignInError) return e.cause;
  return e;
}
