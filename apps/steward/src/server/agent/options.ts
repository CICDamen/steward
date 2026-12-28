import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import type { StewardConfig } from "@steward/config";
import type { OnRefusal } from "../audit/record.js";
import { credentialEnv } from "./credentials.js";

export const MCP_SERVER_NAME = "steward";
export const TOOL_PREFIX = `mcp__${MCP_SERVER_NAME}__`;
/** The SDK's own tool for returning a turn's JSON when an output schema is set; it runs nothing. */
export const STRUCTURED_OUTPUT_TOOL = "StructuredOutput";

/** Ambient variables the claude CLI needs to run; everything else is withheld from the child process. */
const PASSTHROUGH = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TZ", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"];

export interface AgentRuntime {
  config: StewardConfig;
  /** Shared MCP caller token for the gateway. */
  callerToken: string;
  /** Writable directory for the CLI's config and session transcripts (CLAUDE_CONFIG_DIR). */
  claudeConfigDir: string;
  /** Empty working directory for the CLI (nothing to read there). */
  workDir: string;
  env?: NodeJS.ProcessEnv;
}

export interface TurnOptions {
  /** Chat thread id: also the gateway session id that carries taint. */
  threadId: string;
  systemPrompt: string;
  /** SDK session to continue, if this is a follow-up. */
  resume?: string | null;
  outputSchema?: Record<string, unknown>;
  abortController?: AbortController;
  /** Told about every tool the guard refuses, for the run log. */
  onRefusal?: OnRefusal;
  /** Told about every gateway tool call that returned, with its arguments and response. */
  onToolResult?: OnToolResult;
  /** A model call with no tools at all: the gateway isn't connected. */
  noTools?: boolean;
  /** Keep no session transcript of the run; it can't be resumed. */
  ephemeral?: boolean;
}

/** A gateway tool's name (prefix removed), the arguments it was called with, and what it returned. */
export type OnToolResult = (tool: string, input: unknown, response: unknown) => void;

/** Reports each completed gateway tool call, so steward can record what a tool actually did. */
export function toolResultHook(onToolResult: OnToolResult): HookCallback {
  return async (input) => {
    if (input.hook_event_name === "PostToolUse" && input.tool_name.startsWith(TOOL_PREFIX)) {
      onToolResult(input.tool_name.slice(TOOL_PREFIX.length), input.tool_input, input.tool_response);
    }
    return {};
  };
}

/**
 * Defence in depth: refuse any tool that isn't one of the gateway's (design D3), reporting each refusal.
 * A run with an output schema may also call `StructuredOutput`, which only hands its JSON back to steward.
 */
export function gatewayGuard(onRefusal?: OnRefusal, opts: { structuredOutput?: boolean } = {}): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    if (opts.structuredOutput && input.tool_name === STRUCTURED_OUTPUT_TOOL) return {};
    if (!input.tool_name.startsWith(TOOL_PREFIX)) {
      onRefusal?.(input.tool_name, "not_gateway_tool");
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: "Only steward gateway tools are available.",
        },
      };
    }
    return {};
  };
}

export const gatewayOnlyGuard: HookCallback = gatewayGuard();

export function agentEnv(rt: AgentRuntime): Record<string, string> {
  const src = rt.env ?? process.env;
  const env: Record<string, string> = {};
  for (const k of PASSTHROUGH) {
    const v = src[k];
    if (v) env[k] = v;
  }
  const gatewayHost = new URL(rt.config.gateway.url).hostname;
  return {
    ...env,
    ...credentialEnv(rt.config.model.auth, src),
    HTTPS_PROXY: rt.config.gateway.proxyUrl,
    https_proxy: rt.config.gateway.proxyUrl,
    NO_PROXY: gatewayHost,
    no_proxy: gatewayHost,
    CLAUDE_CONFIG_DIR: rt.claudeConfigDir,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_TELEMETRY: "1",
    DISABLE_ERROR_REPORTING: "1",
  };
}

/** The single factory for every query() steward makes (chat turns and briefs). */
export function queryOptions(rt: AgentRuntime, turn: TurnOptions): Options {
  const opts: Options = {
    tools: [],
    settingSources: [],
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: "http",
        url: `${rt.config.gateway.url.replace(/\/$/, "")}/mcp`,
        headers: { Authorization: `Bearer ${rt.callerToken}`, "X-Steward-Session": turn.threadId },
      },
    },
    allowedTools: [`${TOOL_PREFIX}*`],
    permissionMode: "dontAsk",
    model: rt.config.model.id,
    systemPrompt: turn.systemPrompt,
    includePartialMessages: true,
    cwd: rt.workDir,
    env: agentEnv(rt),
    hooks: { PreToolUse: [{ hooks: [gatewayGuard(turn.onRefusal, { structuredOutput: Boolean(turn.outputSchema) })] }] },
  };
  if (turn.noTools) {
    delete opts.mcpServers;
    opts.allowedTools = [];
  }
  if (turn.ephemeral) opts.persistSession = false;
  if (turn.onToolResult) opts.hooks!.PostToolUse = [{ hooks: [toolResultHook(turn.onToolResult)] }];
  if (turn.resume) opts.resume = turn.resume;
  if (turn.outputSchema) opts.outputFormat = { type: "json_schema", schema: turn.outputSchema };
  if (turn.abortController) opts.abortController = turn.abortController;
  return opts;
}
