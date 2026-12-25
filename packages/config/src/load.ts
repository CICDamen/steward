import { readFileSync } from "node:fs";
import { parse } from "yaml";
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

/** Load config from STEWARD_CONFIG (default /etc/steward/steward.yaml). */
export function loadConfig(path = process.env.STEWARD_CONFIG ?? "/etc/steward/steward.yaml"): StewardConfig {
  return parseConfigYaml(readFileSync(path, "utf8"));
}

