// The gateway's Atlas credential (design D5). `auth:atlas` writes a sign-in to a file for the
// `gateway-atlas` Secret; the gateway copies it into `atlas_credential` and from then on keeps the
// tokens Atlas rotates there, so a restart needs no new sign-in. A different Secret replaces the
// row: that is how a new sign-in takes over. No method returns or logs a token.
import { createHash } from "node:crypto";
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { z } from "zod";
import type { DB } from "../db.js";

/** Environment variable the `gateway-atlas` Secret sets. */
export const ATLAS_CREDENTIAL_VAR = "ATLAS_CREDENTIAL";

/** The name Atlas shows for this client. It says what steward is; it does not pose as another app. */
export const CLIENT_NAME = "steward (self-hosted personal assistant, single user)";
const CLIENT_VERSION = "0.1.0";

/**
 * offline_access is what makes Atlas issue a refresh token. It is passed to the SDK explicitly: left
 * alone, the SDK asks for the resource's scopes_supported (only atlas:read) and gets no refresh token.
 */
export const ATLAS_SCOPE = "atlas:read offline_access";

export function clientMetadata(redirectUrl: string): OAuthClientMetadata {
  return {
    client_name: CLIENT_NAME,
    software_id: "steward",
    software_version: CLIENT_VERSION,
    redirect_uris: [redirectUrl],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: ATLAS_SCOPE,
  };
}

/** What `auth:atlas` writes and the Secret holds. */
const AtlasSecretSchema = z.strictObject({
  clientId: z.string().min(1),
  refreshToken: z.string().min(1),
  redirectUrl: z.url(),
});
export type AtlasSecret = z.infer<typeof AtlasSecretSchema>;

/** Says what is wrong with the Secret without echoing any of it. */
export class AtlasSecretError extends Error {}

export function parseAtlasSecret(raw: string | undefined): AtlasSecret | undefined {
  if (!raw?.trim()) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AtlasSecretError(`${ATLAS_CREDENTIAL_VAR} is not JSON; create it from the file auth:atlas writes.`);
  }
  const parsed = AtlasSecretSchema.safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(root)"))].join(", ");
    throw new AtlasSecretError(`${ATLAS_CREDENTIAL_VAR} has missing or unexpected fields: ${fields}.`);
  }
  return parsed.data;
}

/** Atlas no longer accepts steward's sign-in; only a new `auth:atlas` and Secret fix that. */
export class AtlasSignInNeeded extends Error {
  constructor() {
    super("Atlas needs a new sign-in: run auth:atlas and update the gateway-atlas Secret.");
  }
}

export type AtlasCredentialState = "not_configured" | "signed_in" | "needs_sign_in";

export interface AtlasCredentialStatus {
  state: AtlasCredentialState;
  /** `secret` until Atlas first rotates the tokens, then `refreshed`. */
  source?: "secret" | "refreshed";
  updatedAt?: string;
}

interface Row {
  secret_hash: string;
  client_id: string;
  tokens: string | null;
  refreshed: number;
  updated_at: string;
}

const hashSecret = (s: AtlasSecret): string =>
  createHash("sha256").update(JSON.stringify([s.clientId, s.refreshToken, s.redirectUrl])).digest("hex");

/**
 * The OAuthClientProvider the gateway's Atlas client uses. It never signs in: whenever the SDK would
 * start a browser flow, it throws AtlasSignInNeeded instead.
 */
export class AtlasCredentials implements OAuthClientProvider {
  private discovery: OAuthDiscoveryState | undefined;
  private readonly secret: AtlasSecret | undefined;

  constructor(
    private readonly db: DB,
    secret: AtlasSecret | undefined,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.secret = secret;
    if (!secret) return;
    const hash = hashSecret(secret);
    if (this.row()?.secret_hash === hash) return;
    // A Secret the table hasn't seen is a new sign-in: it replaces whatever was refreshed before.
    const tokens: OAuthTokens = { access_token: "", token_type: "Bearer", refresh_token: secret.refreshToken };
    db.prepare(
      `INSERT INTO atlas_credential (id, secret_hash, client_id, tokens, refreshed, updated_at)
       VALUES (1, @hash, @clientId, @tokens, 0, @at)
       ON CONFLICT (id) DO UPDATE SET secret_hash = @hash, client_id = @clientId, tokens = @tokens, refreshed = 0, updated_at = @at`,
    ).run({ hash, clientId: secret.clientId, tokens: JSON.stringify(tokens), at: this.now().toISOString() });
  }

  private row(): Row | undefined {
    return this.db.prepare("SELECT * FROM atlas_credential WHERE id = 1").get() as Row | undefined;
  }

  private update(tokens: OAuthTokens | null, refreshed: boolean): void {
    this.db
      .prepare("UPDATE atlas_credential SET tokens = ?, refreshed = ?, updated_at = ? WHERE id = 1")
      .run(tokens ? JSON.stringify(tokens) : null, refreshed ? 1 : 0, this.now().toISOString());
  }

  status(): AtlasCredentialStatus {
    const row = this.secret ? this.row() : undefined;
    if (!row) return { state: "not_configured" };
    return {
      state: row.tokens ? "signed_in" : "needs_sign_in",
      source: row.refreshed ? "refreshed" : "secret",
      updatedAt: row.updated_at,
    };
  }

  get redirectUrl(): string {
    if (!this.secret) throw new AtlasSignInNeeded();
    return this.secret.redirectUrl;
  }
  get clientMetadata(): OAuthClientMetadata {
    return clientMetadata(this.secret?.redirectUrl ?? "http://127.0.0.1/callback");
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    const row = this.secret ? this.row() : undefined;
    return row ? { client_id: row.client_id } : undefined;
  }
  saveClientInformation(): void {
    // Registering a new client is part of a browser sign-in, which only auth:atlas does.
    throw new AtlasSignInNeeded();
  }
  tokens(): OAuthTokens | undefined {
    const row = this.secret ? this.row() : undefined;
    return row?.tokens ? (JSON.parse(row.tokens) as OAuthTokens) : undefined;
  }
  saveTokens(tokens: OAuthTokens): void {
    // A refresh may omit the refresh token, meaning "keep using the current one".
    const refresh_token = tokens.refresh_token ?? this.tokens()?.refresh_token;
    this.update({ ...tokens, ...(refresh_token ? { refresh_token } : {}) }, true);
  }
  redirectToAuthorization(): void {
    throw new AtlasSignInNeeded();
  }
  saveCodeVerifier(): void {
    throw new AtlasSignInNeeded();
  }
  codeVerifier(): string {
    throw new AtlasSignInNeeded();
  }
  saveDiscoveryState(d: OAuthDiscoveryState): void {
    this.discovery = d;
  }
  discoveryState(): OAuthDiscoveryState | undefined {
    return this.discovery;
  }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "discovery") this.discovery = undefined;
    // Tokens Atlas refused stay gone until a new Secret arrives; the old Secret's refresh token is spent.
    if ((scope === "all" || scope === "tokens" || scope === "client") && this.row()) {
      this.update(null, this.row()?.refreshed === 1);
    }
  }
}
