import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { auditRows } from "./db.js";
import { APPROVAL_UNAVAILABLE } from "./executor.js";
import { ToolError, defineTool } from "./registry.js";
import { TEST_APP_TOKEN, TEST_TOKEN, type TestGateway, startTestGateway } from "./test-helpers.js";

const calendarHandler = vi.fn(async (args: { days: number }) => [{ title: "Standup", days: args.days }]);
const mailHandler = vi.fn(async () => [{ subject: "hi" }]);
const sendHandler = vi.fn(async () => ({ sent: true }));
const blockHandler = vi.fn(async () => ({ placed: true }));
const brokenHandler = vi.fn(async (): Promise<unknown> => {
  throw new ToolError("auth_expired", "Google access needs to be re-authorized.", "refresh refused: 400 invalid_grant");
});

const tools = [
  defineTool({
    name: "calendar_events",
    description: "List events",
    actionClass: "read",
    untrusted: true,
    input: z.object({ days: z.number().int().min(1).max(14) }),
    handler: calendarHandler,
  }),
  defineTool({
    name: "clock",
    description: "Current time",
    actionClass: "read",
    untrusted: false,
    input: z.object({}),
    handler: async () => ({ now: "2026-12-25T07:00:00Z" }),
  }),
  defineTool({
    name: "gmail_recent",
    description: "Recent mail",
    actionClass: "read",
    untrusted: true,
    input: z.object({}),
    handler: mailHandler,
  }),
  // Test-only outbound tool (task 4.4): must never run in milestone 1.
  defineTool({
    name: "test_send",
    description: "Send something",
    actionClass: "send",
    untrusted: false,
    input: z.object({ to: z.string() }),
    handler: sendHandler,
  }),
  defineTool({
    name: "block_put",
    description: "App-only write",
    actionClass: "write_internal",
    untrusted: false,
    audience: "app",
    input: z.object({}).strict(),
    handler: blockHandler,
  }),
  defineTool({
    name: "broken",
    description: "Always fails",
    actionClass: "read",
    untrusted: false,
    input: z.object({}),
    handler: brokenHandler,
  }),
];

let gw: TestGateway;
beforeEach(async () => {
  vi.clearAllMocks();
  gw = await startTestGateway(tools);
});
afterEach(async () => {
  await gw.close();
});

async function client(session: string, path = "/mcp", token = TEST_TOKEN): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${gw.url}${path}`), {
    requestInit: { headers: { authorization: `Bearer ${token}`, "x-steward-session": session } },
  });
  const c = new Client({ name: "test", version: "0" });
  await c.connect(transport);
  return c;
}

function rawCall(headers: Record<string, string>, tool = "calendar_events", path = "/mcp") {
  return fetch(`${gw.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: { days: 1 } } }),
  });
}

function text(r: Awaited<ReturnType<Client["callTool"]>>): string {
  return (r.content as { type: string; text: string }[])[0]!.text;
}

describe("MCP endpoint", () => {
  it("returns 401 without the caller token, executes nothing, and audits it", async () => {
    const res = await rawCall({ "x-steward-session": "s1" });
    expect(res.status).toBe(401);
    const res2 = await rawCall({ authorization: "Bearer wrong", "x-steward-session": "s1" });
    expect(res2.status).toBe(401);
    expect(calendarHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "request_rejected", tool: "calendar_events", decision: "reject", reason: "unauthenticated" },
      { kind: "request_rejected", reason: "unauthenticated" },
    ]);
  });

  it("rejects a call without a session header and audits it", async () => {
    const res = await rawCall({ authorization: `Bearer ${TEST_TOKEN}` });
    expect(res.status).toBe(400);
    expect(calendarHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "request_rejected", tool: "calendar_events", decision: "reject", reason: "missing_session" },
    ]);
  });

  it("lists exactly the registry's tools", async () => {
    const c = await client("s1");
    const { tools: listed } = await c.listTools();
    expect(listed.map((t) => t.name)).toEqual(["calendar_events", "clock", "gmail_recent", "test_send", "broken"]);
    await c.close();
  });

  it("runs an allowed read, audits decision and outcome, and persists taint", async () => {
    const c = await client("thread-1");
    const r = await c.callTool({ name: "calendar_events", arguments: { days: 1 } });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toEqual([{ title: "Standup", days: 1 }]);
    expect(calendarHandler).toHaveBeenCalledTimes(1);
    const rows = auditRows(gw.db);
    expect(rows).toMatchObject([
      { kind: "tool_call", session_id: "thread-1", tool: "calendar_events", decision: "allow", reason: "allowed", tainted: 1 },
      { kind: "tool_outcome", session_id: "thread-1", tool: "calendar_events", outcome: "ok", tainted: 1 },
    ]);
    expect(rows[0]!.args_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(gw.db.prepare("SELECT tainted FROM sessions WHERE id = ?").get("thread-1")).toEqual({ tainted: 1 });
    await c.close();
  });

  it("never reaches the handler for an unknown tool or invalid arguments", async () => {
    const c = await client("s1");
    const unknown = await c.callTool({ name: "rm_rf", arguments: {} });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toMatch(/Denied: unknown tool/);
    const invalid = await c.callTool({ name: "calendar_events", arguments: { days: 99 } });
    expect(invalid.isError).toBe(true);
    expect(text(invalid)).toMatch(/Denied: arguments/);
    expect(calendarHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "tool_call", tool: "rm_rf", decision: "deny", reason: "unknown_tool", tainted: 0 },
      { kind: "tool_call", tool: "calendar_events", decision: "deny", reason: "invalid_arguments", tainted: 0 },
    ]);
    await c.close();
  });

  it("refuses outbound tools in milestone 1 without executing them", async () => {
    const c = await client("s2");
    const r = await c.callTool({ name: "test_send", arguments: { to: "x@example.com" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(APPROVAL_UNAVAILABLE);
    expect(sendHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "tool_call", tool: "test_send", decision: "needs_approval", reason: "approval_required" },
    ]);
    expect(auditRows(gw.db)).toHaveLength(1);
    await c.close();
  });

  it("keeps taint across calls in a session, separately per session", async () => {
    const a = await client("A");
    await a.callTool({ name: "gmail_recent", arguments: {} });
    await a.callTool({ name: "clock", arguments: {} });
    const b = await client("B");
    await b.callTool({ name: "clock", arguments: {} });
    const taint = (id: string) => gw.db.prepare("SELECT tainted FROM sessions WHERE id = ?").get(id);
    expect(taint("A")).toEqual({ tainted: 1 });
    expect(taint("B")).toEqual({ tainted: 0 });
    await a.close();
    await b.close();
  });

  it("returns a categorised error for a failing tool and audits the outcome with its detail, which the caller never sees", async () => {
    const c = await client("s3");
    const r = await c.callTool({ name: "broken", arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe("auth_expired: Google access needs to be re-authorized.");
    expect(auditRows(gw.db).at(-1)).toMatchObject({ kind: "tool_outcome", outcome: "error:auth_expired", detail: "refresh refused: 400 invalid_grant" });
    await c.close();
  });

  it("answers 405 to GET", async () => {
    const res = await fetch(`${gw.url}/mcp`);
    expect(res.status).toBe(405);
  });
});

describe("app-only endpoint", () => {
  it("runs an app-only tool for the app, through the same policy and audit", async () => {
    const c = await client("job-1", "/app/mcp", TEST_APP_TOKEN);
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toContain("block_put");
    expect(names).toContain("calendar_events");
    expect((await c.callTool({ name: "block_put", arguments: {} })).isError).toBeFalsy();
    const invalid = await c.callTool({ name: "block_put", arguments: { guests: ["x@example.com"] } });
    expect(text(invalid)).toMatch(/Denied: arguments/);
    expect(blockHandler).toHaveBeenCalledTimes(1);
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "tool_call", session_id: "job-1", tool: "block_put", decision: "allow" },
      { kind: "tool_outcome", tool: "block_put", outcome: "ok" },
      { kind: "tool_call", tool: "block_put", decision: "deny", reason: "invalid_arguments" },
    ]);
    await c.close();
  });

  it("is an unknown tool on the agent's endpoint, and audited", async () => {
    const c = await client("thread-1");
    expect((await c.listTools()).tools.map((t) => t.name)).not.toContain("block_put");
    expect(text(await c.callTool({ name: "block_put", arguments: {} }))).toMatch(/Denied: unknown tool/);
    expect(blockHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([{ kind: "tool_call", tool: "block_put", decision: "deny", reason: "unknown_tool" }]);
    await c.close();
  });

  it("answers 401 when either token is used on the other endpoint", async () => {
    const session = { "x-steward-session": "s" };
    expect((await rawCall({ ...session, authorization: `Bearer ${TEST_TOKEN}` }, "block_put", "/app/mcp")).status).toBe(401);
    expect((await rawCall({ ...session, authorization: `Bearer ${TEST_APP_TOKEN}` })).status).toBe(401);
    expect(blockHandler).not.toHaveBeenCalled();
    expect(calendarHandler).not.toHaveBeenCalled();
    expect(auditRows(gw.db)).toMatchObject([
      { kind: "request_rejected", tool: "block_put", reason: "unauthenticated" },
      { kind: "request_rejected", tool: "calendar_events", reason: "unauthenticated" },
    ]);
  });
});
