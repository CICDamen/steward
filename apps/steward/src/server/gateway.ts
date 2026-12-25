import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type ToolResult = { ok: true; data: unknown } | { ok: false; message: string };
export type PushTemplate = "brief_ready" | "calendar_conflict" | "test";

export interface GatewayClient {
  /** Calls one gateway tool directly (no model), under the given session id. Never throws. */
  callTool(session: string, name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** Raw passthrough for the push API (`/push/...`), with the caller token added. */
  pushRequest(method: string, path: string, body?: unknown): Promise<Response>;
  sendPush(template: PushTemplate): Promise<boolean>;
}

export function createGatewayClient(opts: {
  url: string;
  callerToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): GatewayClient {
  const base = opts.url.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const auth = { authorization: `Bearer ${opts.callerToken}` };

  const pushRequest = (method: string, path: string, body?: unknown) =>
    doFetch(`${base}${path}`, {
      method,
      headers: { ...auth, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });

  return {
    async callTool(session, name, args) {
      const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { ...auth, "x-steward-session": session } },
        fetch: doFetch,
      });
      const client = new Client({ name: "steward-scheduler", version: "1" });
      try {
        await client.connect(transport, { timeout: timeoutMs });
        const r = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
        const content = r.content as { type: string; text?: string }[] | undefined;
        const text = content?.find((c) => c.type === "text")?.text ?? "";
        if (r.isError) return { ok: false, message: text || "tool error" };
        try {
          return { ok: true, data: JSON.parse(text) as unknown };
        } catch {
          return { ok: true, data: text };
        }
      } catch (e) {
        return { ok: false, message: `gateway unreachable: ${e instanceof Error ? e.message : String(e)}` };
      } finally {
        await client.close().catch(() => {});
      }
    },
    pushRequest,
    async sendPush(template) {
      try {
        return (await pushRequest("POST", "/push/send", { template })).ok;
      } catch {
        return false;
      }
    },
  };
}
