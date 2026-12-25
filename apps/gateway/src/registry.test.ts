import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolRegistry, defineTool } from "./registry.js";

const calendar = defineTool({
  name: "calendar_events",
  description: "List events",
  actionClass: "read",
  untrusted: true,
  input: z.object({ days: z.number().int().max(14) }),
  handler: async () => [],
});

describe("tool registry", () => {
  it("derives both the MCP tool list and the policy registry from one declaration", () => {
    const send = defineTool({
      name: "mail_send",
      description: "Send mail",
      actionClass: "send",
      untrusted: false,
      input: z.object({ to: z.string() }),
      handler: async () => ({}),
    });
    const before = new ToolRegistry([calendar]);
    const after = new ToolRegistry([calendar, send]);
    expect(before.mcpToolList().map((t) => t.name)).toEqual(["calendar_events"]);
    expect(after.mcpToolList().map((t) => t.name)).toEqual(["calendar_events", "mail_send"]);
    expect(after.policyRegistry()).toEqual([
      { name: "calendar_events", actionClass: "read", untrusted: true, outboundCapable: false },
      { name: "mail_send", actionClass: "send", untrusted: false, outboundCapable: false },
    ]);
    expect(after.mcpToolList()[0]!.inputSchema).toMatchObject({
      type: "object",
      properties: { days: { type: "integer", maximum: 14 } },
      required: ["days"],
    });
  });

  it("rejects duplicate and malformed names", () => {
    expect(() => new ToolRegistry([calendar, calendar])).toThrow(/duplicate/);
    expect(() => new ToolRegistry([{ ...calendar, name: "Bad Name" }])).toThrow(/invalid tool name/);
  });
});
