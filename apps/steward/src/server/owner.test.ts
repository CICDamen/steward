import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import { withOwnerEmails } from "./owner.js";
import { briefSystemPrompt, chatSystemPrompt } from "./prompts.js";

const base = parseConfig({ gateway: { url: "http://gw:8080", proxyUrl: "http://gw:3128" }, owner: { name: "Ada Lovelace" } });
const now = Date.UTC(2026, 11, 28, 8, 0);

describe("withOwnerEmails", () => {
  it("leaves the config alone when the variable is unset", () => {
    expect(withOwnerEmails(base, {})).toBe(base);
  });

  it("reads a comma-separated list and keeps the name", () => {
    const cfg = withOwnerEmails(base, { STEWARD_OWNER_EMAILS: " ada@work.example, ada@home.example ," });
    expect(cfg.owner).toEqual({ name: "Ada Lovelace", emails: ["ada@work.example", "ada@home.example"] });
  });

  it("rejects something that is not an address", () => {
    expect(() => withOwnerEmails(base, { STEWARD_OWNER_EMAILS: "ada@work.example,nope" })).toThrow(/STEWARD_OWNER_EMAILS/);
  });
});

describe("owner in system prompts", () => {
  const cfg = withOwnerEmails(base, { STEWARD_OWNER_EMAILS: "ada@work.example,ada@home.example" });

  it("names me and my addresses in chat and brief prompts", () => {
    for (const prompt of [chatSystemPrompt(cfg, now), briefSystemPrompt(cfg, now)]) {
      expect(prompt).toContain("I am Ada Lovelace");
      expect(prompt).toContain("ada@work.example, ada@home.example");
    }
  });

  it("omits the section when no owner is configured", () => {
    const anon = parseConfig({ gateway: { url: "http://gw:8080", proxyUrl: "http://gw:3128" } });
    expect(chatSystemPrompt(anon, now)).not.toContain("About me");
  });
});
