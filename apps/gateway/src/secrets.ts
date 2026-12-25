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
