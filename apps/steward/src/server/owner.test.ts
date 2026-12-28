import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import { briefSystemPrompt, chatSystemPrompt } from "./prompts.js";

const base = parseConfig({
  gateway: { url: "http://gw:8080", proxyUrl: "http://gw:3128" },
  owner: { name: "Ada Lovelace", emails: ["ada@work.example", "ada@home.example"] },
});
const now = Date.UTC(2026, 11, 28, 8, 0);

describe("owner in system prompts", () => {
  const cfg = base;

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
