import type { ActionClass, ToolSpec } from "@steward/policy";
import { z } from "zod";

export interface ToolContext {
  sessionId: string;
  signal?: AbortSignal | undefined;
}

/** Error a tool handler throws to report a safe, categorised failure to the agent. */
export class ToolError extends Error {
  constructor(
    public readonly category: string,
    message: string,
    /** Non-sensitive detail for the audit log only; the caller never sees it. */
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  actionClass: ActionClass;
  /** Results contain third-party text: reading them taints the session. */
  untrusted: boolean;
  outboundCapable?: boolean;
  /** Who may call it. The agent's endpoint doesn't register `app` tools, so there they are unknown tools. Default: `agent`. */
  audience?: "agent" | "app";
  input: S;
  handler: (args: z.output<S>, ctx: ToolContext) => Promise<unknown>;
}

/** Keeps the handler's argument type tied to its schema. */
export function defineTool<S extends z.ZodType>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

export interface McpToolListing {
  name: string;
  description: string;
  inputSchema: { type: "object"; [k: string]: unknown };
}

/** The tools the agent's endpoint serves. The app's endpoint serves all of them. */
export const agentTools = (defs: readonly ToolDef[]): ToolDef[] => defs.filter((d) => d.audience !== "app");

/**
 * The one place tools are declared. Both the MCP tool list and the policy
 * registry are derived from it, so they cannot drift apart.
 */
export class ToolRegistry {
  private readonly byName = new Map<string, ToolDef>();

  constructor(defs: readonly ToolDef[]) {
    for (const d of defs) {
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(d.name)) throw new Error(`invalid tool name: ${d.name}`);
      if (this.byName.has(d.name)) throw new Error(`duplicate tool name: ${d.name}`);
      this.byName.set(d.name, d);
    }
  }

  get(name: string): ToolDef | undefined {
    return this.byName.get(name);
  }

  policyRegistry(): ToolSpec[] {
    return [...this.byName.values()].map((d) => ({
      name: d.name,
      actionClass: d.actionClass,
      untrusted: d.untrusted,
      outboundCapable: d.outboundCapable ?? false,
    }));
  }

  mcpToolList(): McpToolListing[] {
    return [...this.byName.values()].map((d) => {
      const schema = z.toJSONSchema(d.input, { target: "draft-07" }) as Record<string, unknown>;
      if (schema.type !== "object") throw new Error(`tool ${d.name}: input schema must be an object`);
      delete schema.$schema;
      return { name: d.name, description: d.description, inputSchema: schema as McpToolListing["inputSchema"] };
    });
  }
}
