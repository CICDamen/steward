// A stand-in for the gateway in app tests: real MCP over Streamable HTTP plus the push API.
import { type ServerType, serve } from "@hono/node-server";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Hono } from "hono";

export const FAKE_TOKEN = "fake-caller-token";

export interface FakeGateway {
  url: string;
  calls: { session: string; tool: string; args: unknown }[];
  pushes: string[];
  /** Tool name → result (thrown string = tool error). */
  tools: Record<string, (args: unknown) => unknown>;
  pushStatus: number;
  close(): Promise<void>;
}

export async function startFakeGateway(tools: FakeGateway["tools"] = {}): Promise<FakeGateway> {
  const gw: Omit<FakeGateway, "url" | "close"> = { calls: [], pushes: [], tools, pushStatus: 200 };
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.header("authorization") !== `Bearer ${FAKE_TOKEN}`) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.post("/push/send", async (c) => {
    const { template } = (await c.req.json()) as { template: string };
    gw.pushes.push(template);
    return c.json({ template, sent: 1, removed: 0, failed: 0 }, gw.pushStatus as 200);
  });
  app.post("/mcp", async (c) => {
    const session = c.req.header("x-steward-session") ?? "";
    const body: unknown = await c.req.json();
    const server = new Server({ name: "fake-gateway", version: "0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: Object.keys(gw.tools).map((name) => ({ name, inputSchema: { type: "object" as const } })),
    }));
    server.setRequestHandler(CallToolRequestSchema, (req) => {
      gw.calls.push({ session, tool: req.params.name, args: req.params.arguments });
      const fn = gw.tools[req.params.name];
      if (!fn) return { content: [{ type: "text" as const, text: "Denied: unknown tool" }], isError: true };
      try {
        return { content: [{ type: "text" as const, text: JSON.stringify(fn(req.params.arguments)) }] };
      } catch (e) {
        return { content: [{ type: "text" as const, text: String(e) }], isError: true };
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw, { parsedBody: body });
    } finally {
      void transport.close();
      void server.close();
    }
  });
  const server: ServerType = await new Promise((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return Object.assign(gw, {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  });
}
