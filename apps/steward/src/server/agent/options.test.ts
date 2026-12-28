import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import { missingCredentials } from "./credentials.js";
import { agentEnv, gatewayGuard, gatewayOnlyGuard, queryOptions } from "./options.js";

const ENV = {
  PATH: "/usr/bin",
  HOME: "/tmp",
  CLAUDE_CODE_OAUTH_TOKEN: "oauth-token",
  ANTHROPIC_API_KEY: "api-key",
  STEWARD_CALLER_TOKEN: "caller",
  STEWARD_APP_TOKEN: "app-only-token",
  GOOGLE_REFRESH_TOKEN: "should-never-appear",
  AWS_REGION: "eu-central-1",
};

function rt(auth: "oauth" | "api_key" | "bedrock", extra: object = {}) {
  return {
    config: parseConfig({
      gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" },
      model: { auth, ...(auth === "bedrock" ? { providerHosts: ["bedrock-runtime.eu-central-1.amazonaws.com"] } : {}) },
      ...extra,
    }),
    callerToken: "caller",
    claudeConfigDir: "/data/claude",
    workDir: "/data/work",
    env: ENV,
  };
}

describe("query options factory", () => {
  it("locks the agent down to gateway tools with no ambient configuration", () => {
    const o = queryOptions(rt("oauth"), { threadId: "thread-1", systemPrompt: "sys" });
    expect(o).toMatchObject({
      tools: [],
      settingSources: [],
      allowedTools: ["mcp__steward__*"],
      permissionMode: "dontAsk",
      model: "claude-sonnet-5-5",
      cwd: "/data/work",
      mcpServers: {
        steward: {
          type: "http",
          url: "http://gateway:8080/mcp",
          headers: { Authorization: "Bearer caller", "X-Steward-Session": "thread-1" },
        },
      },
    });
    expect(o.resume).toBeUndefined();
    expect(o.outputFormat).toBeUndefined();
  });

  it("never carries the app token, in the options or the environment", () => {
    for (const mode of ["oauth", "api_key", "bedrock"] as const) {
      expect(JSON.stringify(queryOptions(rt(mode), { threadId: "t", systemPrompt: "s" }))).not.toContain("app-only-token");
      expect(JSON.stringify(agentEnv(rt(mode)))).not.toContain("app-only-token");
    }
  });

  it("resumes a session and requests structured output when asked", () => {
    const o = queryOptions(rt("oauth"), { threadId: "t", systemPrompt: "s", resume: "sess-1", outputSchema: { type: "object" } });
    expect(o.resume).toBe("sess-1");
    expect(o.outputFormat).toEqual({ type: "json_schema", schema: { type: "object" } });
  });

  it.each([
    ["oauth", { CLAUDE_CODE_OAUTH_TOKEN: "oauth-token" }, ["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK"]],
    ["api_key", { ANTHROPIC_API_KEY: "api-key" }, ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK"]],
    ["bedrock", { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "eu-central-1" }, ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]],
  ] as const)("passes only the %s credential to the CLI", (mode, present, absent) => {
    const env = agentEnv(rt(mode));
    expect(env).toMatchObject(present);
    for (const k of absent) expect(env).not.toHaveProperty(k);
    expect(env).not.toHaveProperty("STEWARD_CALLER_TOKEN");
    expect(env).not.toHaveProperty("GOOGLE_REFRESH_TOKEN");
    expect(env).toMatchObject({
      PATH: "/usr/bin",
      HTTPS_PROXY: "http://gateway:3128",
      NO_PROXY: "gateway",
      CLAUDE_CONFIG_DIR: "/data/claude",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      DISABLE_AUTOUPDATER: "1",
    });
  });

  it("names missing credentials without values", () => {
    expect(missingCredentials("oauth", {})).toEqual(["CLAUDE_CODE_OAUTH_TOKEN"]);
    expect(missingCredentials("api_key", { ANTHROPIC_API_KEY: "  " })).toEqual(["ANTHROPIC_API_KEY"]);
    expect(missingCredentials("api_key", ENV)).toEqual([]);
  });

  it("guard denies anything that is not a gateway tool", async () => {
    const base = { session_id: "s", transcript_path: "", cwd: "", hook_event_name: "PreToolUse" as const, tool_input: {}, tool_use_id: "u" };
    const denied = await gatewayOnlyGuard({ ...base, tool_name: "Bash" } as never, "u", { signal: new AbortController().signal });
    expect(denied).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    const allowed = await gatewayOnlyGuard({ ...base, tool_name: "mcp__steward__calendar_events" } as never, "u", {
      signal: new AbortController().signal,
    });
    expect(allowed).toEqual({});
  });

  it("guard reports each refusal before denying", async () => {
    const base = { session_id: "s", transcript_path: "", cwd: "", hook_event_name: "PreToolUse" as const, tool_input: {}, tool_use_id: "u" };
    const refusals: [string, string][] = [];
    const guard = gatewayGuard((tool, reason) => refusals.push([tool, reason]));
    const signal = new AbortController().signal;
    expect(await guard({ ...base, tool_name: "Bash" } as never, "u", { signal })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    await guard({ ...base, tool_name: "mcp__steward__calendar_events" } as never, "u", { signal });
    expect(refusals).toEqual([["Bash", "not_gateway_tool"]]);
  });

  it("wires the run's refusal callback into the guard", async () => {
    const refusals: string[] = [];
    const o = queryOptions(rt("oauth"), { threadId: "t", systemPrompt: "s", onRefusal: (tool) => refusals.push(tool) });
    const hook = o.hooks!.PreToolUse![0]!.hooks[0]!;
    const input = { session_id: "s", transcript_path: "", cwd: "", hook_event_name: "PreToolUse", tool_input: {}, tool_use_id: "u", tool_name: "WebSearch" };
    await hook(input as never, "u", { signal: new AbortController().signal });
    expect(refusals).toEqual(["WebSearch"]);
  });

  it("lets StructuredOutput through only on runs with an output schema", async () => {
    const input = { session_id: "s", transcript_path: "", cwd: "", hook_event_name: "PreToolUse", tool_input: {}, tool_use_id: "u", tool_name: "StructuredOutput" };
    const signal = new AbortController().signal;
    const refusals: string[] = [];
    const onRefusal = (tool: string) => refusals.push(tool);
    const brief = queryOptions(rt("oauth"), { threadId: "t", systemPrompt: "s", outputSchema: { type: "object" }, onRefusal });
    expect(await brief.hooks!.PreToolUse![0]!.hooks[0]!(input as never, "u", { signal })).toEqual({});
    const chat = queryOptions(rt("oauth"), { threadId: "t", systemPrompt: "s", onRefusal });
    expect(await chat.hooks!.PreToolUse![0]!.hooks[0]!(input as never, "u", { signal })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    expect(await brief.hooks!.PreToolUse![0]!.hooks[0]!({ ...input, tool_name: "Bash" } as never, "u", { signal })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    expect(refusals).toEqual(["StructuredOutput", "Bash"]);
  });
});
