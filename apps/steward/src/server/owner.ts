import type { StewardConfig } from "@steward/config";
import { z } from "zod";

const emails = z.array(z.email());

/**
 * Overrides `owner.emails` with STEWARD_OWNER_EMAILS (comma-separated) when set.
 * The addresses come from a Secret so they stay out of the public config repo.
 */
export function withOwnerEmails(config: StewardConfig, env: NodeJS.ProcessEnv): StewardConfig {
  const raw = env.STEWARD_OWNER_EMAILS?.trim();
  if (!raw) return config;
  const parsed = emails.safeParse(raw.split(",").map((e) => e.trim()).filter(Boolean));
  if (!parsed.success) throw new Error("STEWARD_OWNER_EMAILS must be a comma-separated list of email addresses");
  return { ...config, owner: { ...config.owner, emails: parsed.data } };
}
