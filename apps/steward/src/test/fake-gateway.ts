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
  /** Audit records served by `/audit/*`, in ID order. */
  auditRows: FakeAuditRow[];
  /** Summary returned by `/audit/summary`; buckets are added from `edges`. */
  auditSummary: Record<string, unknown>;
  auditVerify: unknown;
  /** When set, every `/audit/*` request fails with 500. */
  auditDown: boolean;
  close(): Promise<void>;
}

export interface FakeAuditRow {
  id: number;
  ts: string;
  kind: string;
  session_id: string | null;
  tool: string | null;
  args_hash: string | null;
  decision: string | null;
  reason: string | null;
  tainted: number | null;
  outcome: string | null;
  detail: string | null;
}

/** An audit row with defaults for the fields a test doesn't care about. */
export const auditRow = (r: Partial<FakeAuditRow> & Pick<FakeAuditRow, "id" | "ts" | "kind">): FakeAuditRow => ({
  session_id: null,
  tool: null,
  args_hash: null,
  decision: null,
  reason: null,
  tainted: null,
  outcome: null,
  detail: null,
  ...r,
});

const isRefusalRow = (r: FakeAuditRow) =>
  (r.kind === "tool_call" && r.decision !== "allow") || r.kind === "request_rejected" || r.kind === "egress_refused";

export async function startFakeGateway(tools: FakeGateway["tools"] = {}): Promise<FakeGateway> {
  const gw: Omit<FakeGateway, "url" | "close"> = {
    calls: [],
    pushes: [],
    tools,
    pushStatus: 200,
    auditRows: [],
    auditSummary: { total: 0, byKind: {}, byDecision: {}, refusalsByReason: {}, byOutcome: {}, taintedSessions: 0, lastId: null },
    auditVerify: { ok: true, count: 0 },
    auditDown: false,
  };
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.header("authorization") !== `Bearer ${FAKE_TOKEN}`) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.use("/audit/*", async (c, next) => {
    if (gw.auditDown) return c.json({ error: "down" }, 500);
    await next();
  });
  app.get("/audit/events", (c) => {
    const q = c.req.query();
    const list = (k: string) => q[k]?.split(",");
    const limit = Number(q.limit ?? 50);
    let rows = gw.auditRows.filter(
      (r) =>
        (!q.session || r.session_id === q.session) &&
        (!list("kind") || list("kind")!.includes(r.kind)) &&
        (!list("decision") || list("decision")!.includes(r.decision ?? "")) &&
        (!list("tool") || list("tool")!.includes(r.tool ?? "")) &&
        (!q.refusal || isRefusalRow(r)) &&
        (!q.since || r.ts >= new Date(q.since).toISOString()) &&
        (!q.until || r.ts < new Date(q.until).toISOString()) &&
        (!q.before || r.id < Number(q.before)) &&
        (q.after === undefined || r.id > Number(q.after)),
    );
    if (q.after === undefined) rows = [...rows].reverse();
    const page = rows.slice(0, limit);
    const more = rows.length > limit && q.after === undefined;
    return c.json({ events: page, nextBefore: more ? page.at(-1)!.id : null });
  });
  app.get("/audit/summary", (c) => {
    const edges = c.req.query("edges")?.split(",");
    const buckets = edges?.slice(0, -1).map((start, i) => {
      const inB = gw.auditRows.filter((r) => r.ts >= new Date(start).toISOString() && r.ts < new Date(edges[i + 1]!).toISOString());
      return { start, toolCalls: inB.filter((r) => r.kind === "tool_call").length, refusals: inB.filter(isRefusalRow).length };
    });
    return c.json({ ...gw.auditSummary, ...(buckets ? { buckets } : {}) });
  });
  app.get("/audit/verify", (c) => c.json(gw.auditVerify as object));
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
