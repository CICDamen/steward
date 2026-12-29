// Browser sign-in to Atlas with a loopback redirect, for the auth:atlas helper on my laptop. It
// registers steward under its own name, asks for offline_access so Atlas issues a refresh token, and
// returns what the gateway-atlas Secret holds. Nothing here prints a token.
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { type OAuthClientProvider, type OAuthDiscoveryState, auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ATLAS_SCOPE, type AtlasSecret, clientMetadata } from "./credential.js";

export const DEFAULT_REDIRECT_PORT = 33418;

/** Short, non-reversible label for a value that must not be shown, such as an OAuth state. */
export function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}

class SignInProvider implements OAuthClientProvider {
  client: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  private verifier: string | undefined;
  private discovery: OAuthDiscoveryState | undefined;
  constructor(
    readonly redirectUrl: string,
    private readonly oauthState: string,
    private readonly onUrl: (u: URL) => void,
    clientId: string | undefined,
  ) {
    if (clientId) this.client = { client_id: clientId };
  }
  get clientMetadata(): OAuthClientMetadata {
    return clientMetadata(this.redirectUrl);
  }
  state(): string {
    return this.oauthState;
  }
  clientInformation() {
    return this.client;
  }
  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.client = info;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(t: OAuthTokens): void {
    this.saved = t;
  }
  redirectToAuthorization(u: URL): void {
    this.onUrl(u);
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v;
  }
  codeVerifier(): string {
    if (!this.verifier) throw new Error("No PKCE code verifier saved");
    return this.verifier;
  }
  saveDiscoveryState(d: OAuthDiscoveryState): void {
    this.discovery = d;
  }
  discoveryState() {
    return this.discovery;
  }
}

export interface SignInOptions {
  atlasUrl: string;
  /** Loopback port for the redirect; 0 picks a free one. */
  port: number;
  /** A client the Atlas team registered, if Atlas doesn't allow dynamic registration. */
  clientId?: string | undefined;
  openUrl: (url: URL) => void | Promise<void>;
  /** Told about a callback that carries another sign-in's `state`, which is turned away. */
  onStrayCallback?: (got: string | undefined, expected: string) => void;
  fetchFn?: FetchLike;
}

export async function signInToAtlas(opts: SignInOptions): Promise<AtlasSecret> {
  const server = http.createServer();
  await new Promise<void>((r, j) => {
    server.once("error", j);
    server.listen(opts.port, "127.0.0.1", () => r());
  });
  try {
    const redirectUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
    const oauthState = crypto.randomUUID();
    let authorizationUrl: URL | undefined;
    const provider = new SignInProvider(redirectUrl, oauthState, (u) => (authorizationUrl = u), opts.clientId);
    const common = { serverUrl: opts.atlasUrl, scope: ATLAS_SCOPE, ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}) };

    const code = new Promise<string>((resolveCode, reject) => {
      server.on("request", (req, res) => {
        const u = new URL(req.url ?? "/", redirectUrl);
        if (u.pathname !== "/callback") return void res.writeHead(404).end();
        // Atlas can send back an earlier, unfinished sign-in from the same browser. Turning it away
        // without failing lets this sign-in's own callback still arrive.
        const got = u.searchParams.get("state") ?? undefined;
        if (got !== oauthState) {
          opts.onStrayCallback?.(got, oauthState);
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

    if ((await auth(provider, common)) !== "REDIRECT" || !authorizationUrl) throw new Error("Atlas did not ask for a browser sign-in.");
    await opts.openUrl(authorizationUrl);
    if ((await auth(provider, { ...common, authorizationCode: await code })) !== "AUTHORIZED") {
      throw new Error("Atlas did not issue tokens for the sign-in.");
    }
    const refreshToken = provider.saved?.refresh_token;
    if (!refreshToken) throw new Error("Atlas issued no refresh token, so the gateway could not stay signed in. Check that it granted offline_access.");
    if (!provider.client) throw new Error("No client registration was kept.");
    return { clientId: provider.client.client_id, refreshToken, redirectUrl };
  } finally {
    server.close();
  }
}
