import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Context } from "hono";
import { bearerMatches, validSessionId } from "./auth.js";
import { type DB, audit } from "./db.js";
import type { Executor } from "./executor.js";
import type { ToolRegistry } from "./registry.js";

export const SESSION_HEADER = "x-steward-session";

export interface McpDeps {
  db: DB;
  registry: ToolRegistry;
  executor: Executor;
  callerToken: string;
  version: string;
}

function jsonRpcError(id: unknown, code: number, message: string, status: number): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status });
}

/** The tool name if the body is a tools/call request, for audit records. */
function calledTool(body: unknown): string | null {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const b = body as { method?: unknown; params?: { name?: unknown } };
    if (b.method === "tools/call" && typeof b.params?.name === "string") return b.params.name.slice(0, 64);
  }
  return null;
}

/** Stateless MCP over Streamable HTTP: a fresh server and transport per request. */
export function mcpHandler(deps: McpDeps) {
  return async (c: Context): Promise<Response> => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      body = undefined;
    }
    const id = body && typeof body === "object" && "id" in body ? (body as { id: unknown }).id : null;

    if (!bearerMatches(c.req.header("authorization"), deps.callerToken)) {
      audit(deps.db, { kind: "request_rejected", tool: calledTool(body), decision: "reject", reason: "unauthenticated" });
      return jsonRpcError(id, -32001, "Unauthorized", 401);
    }
    const sessionId = c.req.header(SESSION_HEADER);
    if (!validSessionId(sessionId)) {
      audit(deps.db, { kind: "request_rejected", tool: calledTool(body), decision: "reject", reason: "missing_session" });
      return jsonRpcError(id, -32600, `${SESSION_HEADER} header required`, 400);
    }
    if (body === undefined) return jsonRpcError(null, -32700, "Parse error", 400);

    const server = new Server({ name: "steward-gateway", version: deps.version }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: deps.registry.mcpToolList() }));
    server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
      const r = await deps.executor.execute(req.params.name, req.params.arguments, sessionId, extra.signal);
      if (r.ok) return { content: [{ type: "text" as const, text: JSON.stringify(r.result) }] };
      return { content: [{ type: "text" as const, text: r.message }], isError: true };
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      // No sessionIdGenerator: stateless mode (exactOptionalPropertyTypes forbids an explicit undefined).
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw, { parsedBody: body });
    } finally {
      void transport.close();
      void server.close();
    }
  };
}
