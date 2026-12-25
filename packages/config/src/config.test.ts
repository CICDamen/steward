import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig, parseConfigYaml } from "./index.js";

const gateway = { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" };

function issuesOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (e) {
    if (e instanceof ConfigError) return e.issues;
    throw e;
  }
  throw new Error("expected ConfigError");
}

describe("config schema", () => {
  it("applies spec defaults", () => {
    const cfg = parseConfig({ gateway });
    expect(cfg.timezone).toBe("Europe/Amsterdam");
    expect(cfg.brief).toEqual({ time: "07:00", catchUpCutoff: "12:00", retries: 3, workdayStart: "08:00", workdayEnd: "18:00", freeBlockMinutes: 60 });
    expect(cfg.conflicts.schedule).toBe("*/30 6-22 * * *");
    expect(cfg.retention.chatDays).toBe(90);
    expect(cfg.model.auth).toBe("oauth");
    expect(cfg.google.calendarMaxWindowDays).toBe(14);
    expect(cfg.google.mail).toEqual({ windowHours: 24, maxItems: 15 });
    expect(cfg.google.chat.enabled).toBe(true);
  });

  it("parses YAML", () => {
    const cfg = parseConfigYaml(`
timezone: Europe/London
brief:
  time: "06:30"
model:
  auth: api_key
gateway:
  url: http://gateway:8080
  proxyUrl: http://gateway:3128
`);
    expect(cfg.timezone).toBe("Europe/London");
    expect(cfg.brief.time).toBe("06:30");
    expect(cfg.brief.catchUpCutoff).toBe("12:00");
    expect(cfg.model.auth).toBe("api_key");
  });

  it("rejects an invalid time zone", () => {
    expect(issuesOf(() => parseConfig({ gateway, timezone: "Europe/Atlantis" }))).toEqual([
      "timezone: unknown IANA time zone",
    ]);
  });

  it("rejects an unknown auth mode", () => {
    const issues = issuesOf(() => parseConfig({ gateway, model: { auth: "password" } }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^model\.auth:/);
  });

  it("rejects missing required fields", () => {
    expect(issuesOf(() => parseConfig({})).map((i) => i.split(":")[0])).toEqual(["gateway"]);
    expect(issuesOf(() => parseConfig({ gateway: { url: "http://gateway:8080" } }))[0]).toMatch(
      /^gateway\.proxyUrl:/,
    );
  });

  it("requires provider hosts for bedrock and vertex", () => {
    expect(issuesOf(() => parseConfig({ gateway, model: { auth: "bedrock" } }))).toEqual([
      'model.providerHosts: auth mode "bedrock" requires model.providerHosts',
    ]);
    expect(
      parseConfig({ gateway, model: { auth: "vertex", providerHosts: ["europe-west4-aiplatform.googleapis.com"] } })
        .model.providerHosts,
    ).toHaveLength(1);
  });

  it("rejects a malformed brief time", () => {
    expect(issuesOf(() => parseConfig({ gateway, brief: { time: "7am" } }))[0]).toMatch(/^brief\.time:/);
  });
});
