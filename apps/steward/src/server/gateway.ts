import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { UserAction } from "./user-action.js";

export type ToolResult = { ok: true; data: unknown } | { ok: false; message: string };
export type ApproveResult = { ok: true; approvalId: string; expiresAt: string } | { ok: false; message: string };
export type PushTemplate = "brief_ready" | "drafts_ready" | "calendar_conflict" | "google_signin" | "atlas_signin" | "test";

export interface GatewayClient {
  /** Calls one gateway tool directly (no model), under the given session id. Never throws. */
  callTool(session: string, name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** Like `callTool`, on the app-only endpoint, which also serves the tools the agent can't reach. */
  callAppTool(session: string, name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /**
   * Creates the one approval an app-only tool call needs, for exactly these arguments, as the direct
   * result of my request. Then call the tool with the same session, name and arguments. Never throws.
   */
  approve(from: UserAction, session: string, name: string, args: Record<string, unknown>): Promise<ApproveResult>;
  /** Raw passthrough for the push API (`/push/...`), with the caller token added. */
  pushRequest(method: string, path: string, body?: unknown): Promise<Response>;
  sendPush(template: PushTemplate): Promise<boolean>;
  /** GET on the read-only audit API (`/audit/<path>`). Throws on transport errors and non-2xx answers. */
  audit<T>(path: "events" | "summary" | "verify", query?: Record<string, string | number | undefined>): Promise<T>;
}

export function createGatewayClient(opts: {
  url: string;
  callerToken: string;
  /** Opens `/app/mcp`. Held only by this client: the agent runtime never gets it. */
  appToken?: string | undefined;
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

  const call = async (path: string, token: string, session: string, name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const transport = new StreamableHTTPClientTransport(new URL(`${base}${path}`), {
      requestInit: { headers: { authorization: `Bearer ${token}`, "x-steward-session": session } },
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
  };

  return {
    callTool: (session, name, args) => call("/mcp", opts.callerToken, session, name, args),
    callAppTool: async (session, name, args) =>
      opts.appToken ? call("/app/mcp", opts.appToken, session, name, args) : { ok: false, message: "STEWARD_APP_TOKEN is not set" },
    async approve(from, session, name, args) {
      // The type already demands a UserAction; this catches one forged with a cast.
      const method = from?.request instanceof Request ? from.request.method.toUpperCase() : "";
      if (!method || method === "GET" || method === "HEAD") return { ok: false, message: "approvals come only from my own requests" };
      if (!opts.appToken) return { ok: false, message: "STEWARD_APP_TOKEN is not set" };
      try {
        const res = await doFetch(`${base}/approvals`, {
          method: "POST",
          headers: { authorization: `Bearer ${opts.appToken}`, "content-type": "application/json" },
          body: JSON.stringify({ sessionId: session, tool: name, args }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const body = (await res.json().catch(() => ({}))) as { approvalId?: string; expiresAt?: string; error?: string };
        if (res.status !== 201 || !body.approvalId || !body.expiresAt) {
          return { ok: false, message: `approval refused: ${body.error ?? `HTTP ${res.status}`}` };
        }
        return { ok: true, approvalId: body.approvalId, expiresAt: body.expiresAt };
      } catch (e) {
        return { ok: false, message: `gateway unreachable: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
    pushRequest,
    async audit<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, String(v));
      const res = await doFetch(`${base}/audit/${path}${qs.size ? `?${qs}` : ""}`, {
        headers: auth,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`gateway audit ${path}: HTTP ${res.status}`);
      return (await res.json()) as T;
    },
    async sendPush(template) {
      try {
        return (await pushRequest("POST", "/push/send", { template })).ok;
      } catch {
        return false;
      }
    },
  };
}
