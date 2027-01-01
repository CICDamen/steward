import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig, parseConfigYaml, withAtlasUrl, withOwnerEmails } from "./index.js";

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
    expect(cfg.retention.transcriptDays).toBe(14);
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

  it("applies reply-drafting defaults, off by default", () => {
    expect(parseConfig({ gateway }).drafts).toEqual({
      enabled: false,
      chat: true,
      times: ["08:30", "12:30", "16:30"],
      windowHours: 24,
      maxPerRun: 5,
      examplesInPrompt: 5,
      threadMaxAgeDays: 14,
      bodyMaxChars: 4000,
      retentionDays: 90,
    });
  });

  it("applies time-blocking defaults, off by default", () => {
    expect(parseConfig({ gateway }).timeBlocks).toEqual({
      enabled: false,
      days: [1, 2, 3, 4, 5],
      start: "09:00",
      end: "17:30",
      horizonDays: 10,
      maxBlockMinutes: 120,
    });
  });

  it("rejects working hours that end before they start", () => {
    expect(issuesOf(() => parseConfig({ gateway, timeBlocks: { start: "17:00", end: "09:00" } }))[0]).toMatch(/^timeBlocks\.end:/);
    expect(issuesOf(() => parseConfig({ gateway, timeBlocks: { days: [] } }))[0]).toMatch(/^timeBlocks\.days:/);
  });

  it("keeps Atlas sync off by default and needs an https address to turn it on", () => {
    expect(parseConfig({ gateway }).atlas).toEqual({ enabled: false, syncTimes: ["09:00", "13:00", "17:00"] });
    expect(issuesOf(() => parseConfig({ gateway, atlas: { enabled: true } }))[0]).toMatch(/^atlas\.url:/);
    expect(issuesOf(() => parseConfig({ gateway, atlas: { url: "http://atlas.example.com/v1/mcp" } }))[0]).toMatch(/^atlas\.url:/);
    expect(parseConfig({ gateway, atlas: { enabled: true, url: "https://atlas.example.com/v1/mcp" } }).atlas.enabled).toBe(true);
  });

  it("rejects an invalid drafting time", () => {
    expect(issuesOf(() => parseConfig({ gateway, drafts: { times: ["8:30"] } }))[0]).toMatch(/^drafts\.times\.0:/);
    expect(issuesOf(() => parseConfig({ gateway, drafts: { times: [] } }))[0]).toMatch(/^drafts\.times:/);
  });

  it("needs my addresses when drafting is enabled", () => {
    expect(issuesOf(() => parseConfig({ gateway, drafts: { enabled: true } }))[0]).toMatch(/^owner\.emails:/);
    expect(parseConfig({ gateway, drafts: { enabled: true }, owner: { emails: ["me@example.com"] } }).drafts.enabled).toBe(true);
  });
});

describe("STEWARD_OWNER_EMAILS", () => {
  const raw = { gateway, owner: { name: "Ada Lovelace" } };

  it("leaves the config alone when the variable is unset", () => {
    expect(withOwnerEmails(raw, {})).toBe(raw);
  });

  it("reads a comma-separated list and keeps the name", () => {
    const cfg = parseConfig(withOwnerEmails(raw, { STEWARD_OWNER_EMAILS: " ada@work.example, ada@home.example ," }));
    expect(cfg.owner).toEqual({ name: "Ada Lovelace", emails: ["ada@work.example", "ada@home.example"] });
  });

  it("rejects something that is not an address", () => {
    expect(() => withOwnerEmails(raw, { STEWARD_OWNER_EMAILS: "ada@work.example,nope" })).toThrow(ConfigError);
  });

  it("satisfies the drafting requirement", () => {
    const cfg = parseConfig(withOwnerEmails({ ...raw, drafts: { enabled: true } }, { STEWARD_OWNER_EMAILS: "ada@work.example" }));
    expect(cfg.drafts.enabled).toBe(true);
  });
});

describe("STEWARD_ATLAS_URL", () => {
  const raw = { gateway, atlas: { enabled: true } };

  it("leaves the config alone when the variable is unset", () => {
    expect(withAtlasUrl(raw, {})).toBe(raw);
  });

  it("supplies atlas.url, which Atlas sync needs", () => {
    expect(issuesOf(() => parseConfig(raw))[0]).toMatch(/^atlas\.url:.*STEWARD_ATLAS_URL/);
    expect(parseConfig(withAtlasUrl(raw, { STEWARD_ATLAS_URL: " https://atlas.example/v1/mcp " })).atlas).toEqual({ enabled: true, url: "https://atlas.example/v1/mcp", syncTimes: ["09:00", "13:00", "17:00"] });
  });

  it("is checked like the config value, without echoing it", () => {
    const issues = issuesOf(() => parseConfig(withAtlasUrl(raw, { STEWARD_ATLAS_URL: "http://atlas.example/secret-path" })));
    expect(issues[0]).toMatch(/^atlas\.url:/);
    expect(issues.join(" ")).not.toContain("secret-path");
  });
});
