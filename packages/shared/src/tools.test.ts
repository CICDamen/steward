import { describe, expect, it } from "vitest";
import { toolMeta } from "./tools.js";

describe("toolMeta", () => {
  it("knows the workspace read tools", () => {
    expect(toolMeta("calendar_events")).toMatchObject({ label: "Checking calendar", icon: "calendar" });
    expect(toolMeta("gmail_recent_important")).toMatchObject({ label: "Checking mail", icon: "mail" });
    expect(toolMeta("chat_recent_mentions")).toMatchObject({ label: "Checking chat", icon: "chat" });
  });

  it("falls back to a generic icon and the tool name", () => {
    expect(toolMeta("weather_now")).toEqual({ label: "Using weather_now", icon: "tool", noun: "weather_now" });
    expect(toolMeta("toString").icon).toBe("tool");
  });
});
