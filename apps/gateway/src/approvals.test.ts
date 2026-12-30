import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { auditRows } from "./db.js";
import { APPROVAL_MISSING } from "./executor.js";
import { defineTool } from "./registry.js";
import { TEST_APPROVAL_TTL_MS, TEST_APP_TOKEN, TEST_TOKEN, type TestGateway, startTestGateway } from "./test-helpers.js";

const boardWrite = vi.fn(async (a: { title: string }) => ({ written: a.title }));
const agentSend = vi.fn(async () => ({ sent: true }));

const tools = [
  defineTool({
    name: "board_write",
    description: "App-only write colleagues see",
    actionClass: "send",
    untrusted: false,
    audience: "app",
    input: z.strictObject({ title: z.string().min(1), done: z.boolean().optional() }),
    handler: boardWrite,
  }),
  defineTool({
    name: "agent_send",
    description: "A send tool the agent can call",
    actionClass: "send",
    untrusted: false,
    input: z.strictObject({ to: z.string() }),
    handler: agentSend,
  }),
];

describe("POST /approvals", () => {
  let gw: TestGateway;
  const clock = { now: Date.UTC(2026, 11, 30, 9) };

  const approve = (body: unknown, token = TEST_APP_TOKEN) =>
    fetch(`${gw.url}/approvals`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  const callOnApp = async (sessionId: string, args: Record<string, unknown>) => {
    const c = new Client({ name: "steward-app", version: "test" });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${gw.url}/app/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${TEST_APP_TOKEN}`, "x-steward-session": sessionId } },
      }),
    );
    const r = await c.callTool({ name: "board_write", arguments: args });
    await c.close();
    return { isError: r.isError === true, text: (r.content as { text: string }[])[0]?.text ?? "" };
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    clock.now = Date.UTC(2026, 11, 30, 9);
    gw = await startTestGateway(tools, { now: () => clock.now });
  });
  afterEach(async () => gw.close());

  it("creates one approval that lets exactly that call run once, and audits it without the arguments", async () => {
    const res = await approve({ sessionId: "save-1", tool: "board_write", args: { title: "Invented title" } });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { approvalId: string; expiresAt: string };
    expect(body.expiresAt).toBe(new Date(clock.now + TEST_APPROVAL_TTL_MS).toISOString());

    expect((await callOnApp("save-1", { title: "Invented title" })).isError).toBe(false);
    expect(boardWrite).toHaveBeenCalledOnce();

    const rows = auditRows(gw.db);
    expect(rows[0]).toMatchObject({ kind: "approval_created", session_id: "save-1", tool: "board_write", args_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(rows.slice(1)).toMatchObject([
      { kind: "tool_call", tool: "board_write", decision: "allow", args_hash: rows[0]!.args_hash },
      { kind: "tool_outcome", outcome: "ok" },
    ]);
    expect(JSON.stringify(rows)).not.toContain("Invented title");
  });

  it("doesn't let a call with changed arguments use it", async () => {
    await approve({ sessionId: "save-1", tool: "board_write", args: { title: "Invented title" } });
    const r = await callOnApp("save-1", { title: "Another title" });
    expect(r).toEqual({ isError: true, text: APPROVAL_MISSING });
    expect(boardWrite).not.toHaveBeenCalled();
  });

  it("doesn't let another session use it", async () => {
    await approve({ sessionId: "save-1", tool: "board_write", args: { title: "Invented title" } });
    expect((await callOnApp("save-2", { title: "Invented title" })).isError).toBe(true);
    expect(boardWrite).not.toHaveBeenCalled();
  });

  it("is used up by the call, so repeating it needs a new approval", async () => {
    await approve({ sessionId: "save-1", tool: "board_write", args: { title: "Invented title" } });
    expect((await callOnApp("save-1", { title: "Invented title" })).isError).toBe(false);
    expect(await callOnApp("save-1", { title: "Invented title" })).toEqual({ isError: true, text: APPROVAL_MISSING });
    expect(boardWrite).toHaveBeenCalledOnce();
  });

  it("expires after the configured time", async () => {
    await approve({ sessionId: "save-1", tool: "board_write", args: { title: "Invented title" } });
    clock.now += TEST_APPROVAL_TTL_MS;
    expect((await callOnApp("save-1", { title: "Invented title" })).isError).toBe(true);
    expect(boardWrite).not.toHaveBeenCalled();
  });

  it("refuses an unknown tool, a tool the agent can call, and arguments that don't fit the tool", async () => {
    const refused = async (body: unknown, status: number, error: string) => {
      const res = await approve(body);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error });
    };
    await refused({ sessionId: "s", tool: "no_such_tool", args: {} }, 400, "unknown_tool");
    await refused({ sessionId: "s", tool: "agent_send", args: { to: "x@example.com" } }, 403, "agent_tool");
    await refused({ sessionId: "s", tool: "board_write", args: { title: "" } }, 400, "invalid_arguments");
    await refused({ sessionId: "s", tool: "board_write", args: { title: "t", extra: 1 } }, 400, "invalid_arguments");
    await refused({ sessionId: "bad session id", tool: "board_write", args: { title: "t" } }, 400, "invalid_session");
    await refused({ sessionId: "s", tool: "board_write", args: { title: "t" }, approvalId: "mine" }, 400, "invalid_request");
    expect(gw.db.prepare("SELECT count(*) AS n FROM approvals").get()).toEqual({ n: 0 });
    expect(auditRows(gw.db).map((r) => [r.kind, r.reason])).toEqual([
      ["request_rejected", "unknown_tool"],
      ["request_rejected", "agent_tool"],
      ["request_rejected", "invalid_arguments"],
      ["request_rejected", "invalid_arguments"],
      ["request_rejected", "invalid_session"],
      ["request_rejected", "invalid_request"],
    ]);
  });

  it("answers 401 to the agent's token and creates nothing", async () => {
    const res = await approve({ sessionId: "s", tool: "board_write", args: { title: "t" } }, TEST_TOKEN);
    expect(res.status).toBe(401);
    expect(gw.db.prepare("SELECT count(*) AS n FROM approvals").get()).toEqual({ n: 0 });
    expect(auditRows(gw.db)).toMatchObject([{ kind: "request_rejected", reason: "unauthenticated" }]);
  });
});
