import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import { openDb } from "../db.js";
import { type ToolDef, ToolRegistry, agentTools } from "../registry.js";
import { buildTools } from "./index.js";

const secrets = { googleClientId: "id", googleClientSecret: "secret", googleRefreshToken: "token" };
const base = { gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } };

function registry(drafts: boolean) {
  const config = parseConfig({ ...base, owner: { emails: ["me@example.com"] }, drafts: { enabled: drafts } });
  return new ToolRegistry(buildTools(config, secrets, openDb(":memory:")));
}

describe("buildTools", () => {
  it("declares the reply tools honestly: readers are untrusted reads, the draft tool is internal and not outbound", () => {
    const decl = Object.fromEntries(registry(true).policyRegistry().map((t) => [t.name, t]));
    expect(decl.gmail_reply_candidates).toEqual({ name: "gmail_reply_candidates", actionClass: "read", untrusted: true, outboundCapable: false });
    expect(decl.gmail_thread).toEqual({ name: "gmail_thread", actionClass: "read", untrusted: true, outboundCapable: false });
    expect(decl.gmail_sent_reply).toEqual({ name: "gmail_sent_reply", actionClass: "read", untrusted: true, outboundCapable: false });
    expect(decl.gmail_draft_reply).toEqual({ name: "gmail_draft_reply", actionClass: "write_internal", untrusted: false, outboundCapable: false });
  });

  it("offers the time block tools only while time blocking is enabled, and only to the app", () => {
    const names = (enabled: boolean, pick: (t: ToolDef[]) => ToolDef[] = (t) => t) =>
      pick(buildTools(parseConfig({ ...base, timeBlocks: { enabled } }), secrets, openDb(":memory:")))
        .map((t) => t.name)
        .filter((n) => n.startsWith("time_block"));
    expect(names(false)).toEqual([]);
    expect(names(true)).toEqual(["time_block_put", "time_block_remove", "time_blocks_state"]);
    expect(names(true, agentTools)).toEqual([]);
  });

  it("has no tool of class send", () => {
    for (const enabled of [true, false]) {
      for (const t of registry(enabled).policyRegistry()) expect(t.actionClass).not.toBe("send");
    }
  });

  it("offers the reply tools only while drafting is enabled", () => {
    const names = (on: boolean) => registry(on).mcpToolList().map((t) => t.name).sort();
    expect(names(false)).toEqual(["calendar_events", "chat_recent_mentions", "gmail_recent_important"]);
    expect(names(true)).toEqual([
      "calendar_events",
      "chat_recent_mentions",
      "chat_reply_candidates",
      "gmail_draft_reply",
      "gmail_recent_important",
      "gmail_reply_candidates",
      "gmail_sent_reply",
      "gmail_thread",
    ]);
  });
});
