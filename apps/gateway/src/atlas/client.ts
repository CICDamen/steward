// The gateway's only way to reach Atlas (design D5). `call` is the one function that sends an Atlas
// operation: it refuses anything outside ATLAS_OPERATIONS before a request is made, parses every
// answer with the caller's schema and turns failures into safe tool error categories. Atlas content
// never appears in an error message; only the audit log keeps why Atlas refused a token refresh.
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { z } from "zod";
import { type DB, audit } from "../db.js";
import { ToolError } from "../registry.js";
import { type AtlasCredentials, AtlasSignInNeeded, CLIENT_NAME } from "./credential.js";

/** The Atlas operations sync needs: my tasks, one task, my projects, one project, and creating and updating tasks. */
export const ATLAS_OPERATIONS = ["list_my_tasks", "get_task", "list_projects", "get_project", "create_tasks", "update_tasks"] as const;
export type AtlasOperation = (typeof ATLAS_OPERATIONS)[number];

/** Audit reason for an attempt to call an Atlas operation outside the list. */
export const ATLAS_OPERATION_REFUSED = "atlas_operation_refused";

export type AtlasErrorCategory = "auth_expired" | "not_found" | "not_allowed" | "rejected" | "unexpected_result" | "unavailable" | "operation_refused";

const MESSAGES: Record<AtlasErrorCategory, string> = {
  auth_expired: "Atlas needs a new sign-in: run auth:atlas and update the gateway-atlas Secret.",
  not_found: "Atlas has no such task or project, or I can't see it.",
  not_allowed:
    "Atlas didn't allow the change. Atlas only lets AI tools edit tasks while that is allowed under Settings, Connected apps, and my own board permissions apply.",
  rejected: "Atlas refused the request.",
  unexpected_result: "Atlas answered in a shape steward doesn't know; nothing was changed in steward.",
  unavailable: "Atlas could not be reached.",
  operation_refused: "That Atlas operation is not one steward may use.",
};

export function atlasError(category: AtlasErrorCategory, detail?: string): ToolError {
  return new ToolError(category, MESSAGES[category], detail);
}

const isRefresh = (init: RequestInit | undefined): boolean =>
  typeof init?.body === "string" || init?.body instanceof URLSearchParams
    ? new URLSearchParams(init.body).get("grant_type") === "refresh_token"
    : false;

/**
 * Why Atlas refused a token refresh, for the audit log: the HTTP status, the OAuth error code and at
 * most 200 characters of its description, with anything token-shaped removed.
 */
export function refusalDetail(status: number, body: unknown): string {
  const b = (typeof body === "object" && body !== null ? body : {}) as { error?: unknown; error_description?: unknown };
  const code = typeof b.error === "string" && /^[a-z_]{1,64}$/.test(b.error) ? b.error : "unknown_error";
  const text =
    typeof b.error_description === "string"
      ? b.error_description
          .replace(/[^\x20-\x7e]/g, " ")
          .replace(/[A-Za-z0-9._~+/=-]{24,}/g, "[removed]")
          .slice(0, 200)
          .trim()
      : "";
  return `refresh refused: ${status} ${code}${text ? ` (${text})` : ""}`;
}

/** Sorts an error Atlas wrote in plain text. Only the category leaves this function, never the text. */
export function classifyAtlasError(text: string): AtlasErrorCategory {
  if (/connected apps|permission|not allowed|isn't allowed|may not|lets? ai tools/i.test(text)) return "not_allowed";
  if (/not on that board|cannot see it|not one of the person's|not found|no such/i.test(text)) return "not_found";
  return "rejected";
}

export interface AtlasClient {
  call<S extends z.ZodType>(op: string, args: Record<string, unknown>, schema: S, signal?: AbortSignal): Promise<z.output<S>>;
  /** Ends the connection to Atlas; the next call opens a new one. */
  close(): Promise<void>;
}

export interface AtlasClientOptions {
  url: string;
  credentials: AtlasCredentials;
  db: DB;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}

const isOperation = (op: string): op is AtlasOperation => (ATLAS_OPERATIONS as readonly string[]).includes(op);

const signInLost = (e: unknown): boolean =>
  e instanceof AtlasSignInNeeded ||
  e instanceof UnauthorizedError ||
  (e instanceof Error && (e.cause instanceof AtlasSignInNeeded || e.cause instanceof UnauthorizedError));

export function createAtlasClient(opts: AtlasClientOptions): AtlasClient {
  let connecting: Promise<Client> | undefined;
  // The SDK drops Atlas's answer when a refresh is refused; this fetch keeps why, for the audit log.
  let refusal: string | undefined;
  const base: FetchLike = opts.fetchFn ?? fetch;
  const watched: FetchLike = async (url, init) => {
    const res = await base(url, init);
    if (!res.ok && isRefresh(init)) refusal = refusalDetail(res.status, await res.clone().json().catch(() => undefined));
    return res;
  };

  const connect = (): Promise<Client> => {
    connecting ??= (async () => {
      const client = new Client({ name: CLIENT_NAME, version: "0.1.0" });
      const transport = new StreamableHTTPClientTransport(new URL(opts.url), {
        authProvider: opts.credentials,
        fetch: watched,
      });
      await client.connect(transport);
      return client;
    })();
    // A failed connection is not kept: the next call starts a new one.
    connecting.catch(() => (connecting = undefined));
    return connecting;
  };

  const drop = async (): Promise<void> => {
    const c = connecting;
    connecting = undefined;
    await c?.then((client) => client.close()).catch(() => {});
  };

  return {
    close: drop,
    async call(op, args, schema, signal) {
      if (!isOperation(op)) {
        audit(opts.db, { kind: "egress_refused", decision: "reject", reason: ATLAS_OPERATION_REFUSED, detail: `atlas ${op}` });
        throw atlasError("operation_refused");
      }
      if (opts.credentials.status().state !== "signed_in") throw atlasError("auth_expired");

      let result: Awaited<ReturnType<Client["callTool"]>>;
      refusal = undefined;
      try {
        const client = await connect();
        result = await client.callTool({ name: op, arguments: args }, undefined, {
          ...(signal ? { signal } : {}),
          timeout: opts.timeoutMs ?? 30_000,
        });
      } catch (e) {
        await drop();
        throw signInLost(e) ? atlasError("auth_expired", refusal) : atlasError("unavailable");
      }

      const text = (result.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text ?? "";
      if (result.isError) throw atlasError(classifyAtlasError(text));
      let body: unknown;
      try {
        body = result.structuredContent ?? JSON.parse(text);
      } catch {
        throw atlasError("unexpected_result");
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw atlasError("unexpected_result");
      return parsed.data;
    },
  };
}
