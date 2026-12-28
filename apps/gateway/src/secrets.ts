/** Secrets the gateway needs, by environment variable name (values never logged or returned). */
export const SECRET_VARS = {
  callerToken: "STEWARD_CALLER_TOKEN",
  googleClientId: "GOOGLE_CLIENT_ID",
  googleClientSecret: "GOOGLE_CLIENT_SECRET",
  googleRefreshToken: "GOOGLE_REFRESH_TOKEN",
  vapidPublicKey: "VAPID_PUBLIC_KEY",
  vapidPrivateKey: "VAPID_PRIVATE_KEY",
  vapidSubject: "VAPID_SUBJECT",
} as const;

export type SecretKey = keyof typeof SECRET_VARS;
export type GatewaySecrets = Record<SecretKey, string>;

/** The token for `/app/mcp`, which only the steward app holds. */
export const APP_TOKEN_VAR = "STEWARD_APP_TOKEN";

/**
 * Reads the app token. `required` is whether an enabled feature needs it. A token equal to the caller
 * token is refused, because the agent holds that one.
 */
export function readAppToken(required: boolean, env: NodeJS.ProcessEnv = process.env): { token: string | undefined; problem: string | undefined } {
  const token = env[APP_TOKEN_VAR]?.trim() || undefined;
  if (token && token === env[SECRET_VARS.callerToken]?.trim()) {
    return { token: undefined, problem: `${APP_TOKEN_VAR} (must differ from ${SECRET_VARS.callerToken})` };
  }
  return { token, problem: required && !token ? APP_TOKEN_VAR : undefined };
}

export function readSecrets(env: NodeJS.ProcessEnv = process.env): {
  secrets: Partial<GatewaySecrets>;
  missing: string[];
} {
  const secrets: Partial<GatewaySecrets> = {};
  const missing: string[] = [];
  for (const [key, name] of Object.entries(SECRET_VARS) as [SecretKey, string][]) {
    const v = env[name]?.trim();
    if (v) secrets[key] = v;
    else missing.push(name);
  }
  return { secrets, missing };
}
