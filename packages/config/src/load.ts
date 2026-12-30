import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { configSchema, type StewardConfig } from "./schema.js";

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`invalid steward config:\n  - ${issues.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/** Validate an already-parsed config object, applying defaults. */
export function parseConfig(raw: unknown): StewardConfig {
  const result = configSchema.safeParse(raw ?? {});
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  return result.data;
}

/** Parse YAML text into a validated config. */
export function parseConfigYaml(text: string): StewardConfig {
  return parseConfig(parse(text));
}

/**
 * Applies STEWARD_OWNER_EMAILS (comma-separated) over `owner.emails` in a raw config. The addresses
 * come from a Secret so they stay out of the public config repo.
 */
export function withOwnerEmails(raw: unknown, env: Record<string, string | undefined>): unknown {
  const list = env.STEWARD_OWNER_EMAILS?.trim();
  if (!list) return raw;
  const parsed = z.array(z.email()).safeParse(list.split(",").map((e) => e.trim()).filter(Boolean));
  if (!parsed.success) throw new ConfigError(["STEWARD_OWNER_EMAILS: must be a comma-separated list of email addresses"]);
  const obj = (raw ?? {}) as Record<string, unknown>;
  return { ...obj, owner: { ...((obj.owner as object | undefined) ?? {}), emails: parsed.data } };
}

/**
 * Applies STEWARD_ATLAS_URL over `atlas.url` in a raw config. Atlas's address comes from a Secret so it stays out of
 * the public config repo; the schema checks it like any other value.
 */
export function withAtlasUrl(raw: unknown, env: Record<string, string | undefined>): unknown {
  const url = env.STEWARD_ATLAS_URL?.trim();
  if (!url) return raw;
  const obj = (raw ?? {}) as Record<string, unknown>;
  return { ...obj, atlas: { ...((obj.atlas as object | undefined) ?? {}), url } };
}

/** Load config from STEWARD_CONFIG (default /etc/steward/steward.yaml), with STEWARD_OWNER_EMAILS and STEWARD_ATLAS_URL applied. */
export function loadConfig(
  path = process.env.STEWARD_CONFIG ?? "/etc/steward/steward.yaml",
  env: Record<string, string | undefined> = process.env,
): StewardConfig {
  return parseConfig(withAtlasUrl(withOwnerEmails(parse(readFileSync(path, "utf8")), env), env));
}

