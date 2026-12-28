import type { AuthMode } from "@steward/config";

/** Env vars that carry model credentials or select a provider, per auth mode. */
const MODE_VARS: Record<AuthMode, { required: string[]; optional: string[]; set?: Record<string, string> }> = {
  oauth: { required: ["CLAUDE_CODE_OAUTH_TOKEN"], optional: [] },
  api_key: { required: ["ANTHROPIC_API_KEY"], optional: [] },
  bedrock: {
    required: ["AWS_REGION"],
    optional: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_BEARER_TOKEN_BEDROCK"],
    set: { CLAUDE_CODE_USE_BEDROCK: "1" },
  },
  vertex: {
    required: ["CLOUD_ML_REGION", "ANTHROPIC_VERTEX_PROJECT_ID"],
    optional: ["GOOGLE_APPLICATION_CREDENTIALS"],
    set: { CLAUDE_CODE_USE_VERTEX: "1" },
  },
};

/** Names of the settings a mode requires (never values). */
export function credentialNames(mode: AuthMode): string[] {
  return [...MODE_VARS[mode].required];
}

/** Names of required credential settings that are missing for this mode (never values). */
export function missingCredentials(mode: AuthMode, env: NodeJS.ProcessEnv): string[] {
  return MODE_VARS[mode].required.filter((name) => !env[name]?.trim());
}

/** Only the selected mode's credential variables, plus any provider switch. Every other credential is dropped. */
export function credentialEnv(mode: AuthMode, env: NodeJS.ProcessEnv): Record<string, string> {
  const spec = MODE_VARS[mode];
  const out: Record<string, string> = { ...spec.set };
  for (const name of [...spec.required, ...spec.optional]) {
    const v = env[name];
    if (v) out[name] = v;
  }
  return out;
}
