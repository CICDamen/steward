import { ToolError } from "../../registry.js";

/**
 * Headers some Google front ends honour to change the HTTP method. A gate checks only the method
 * and the URL, so a request carrying one is refused outright.
 */
export const METHOD_OVERRIDE_HEADERS = ["x-http-method-override", "x-http-method", "x-method-override"] as const;

export interface RequestGuard {
  /** A proved gate from @steward/policy: "allowed", or why not. Asked on every request. */
  gate: (method: string, url: string) => string;
  /** Error category and message of a refused request. */
  category: string;
  message: string;
  /** Called once per refused request, before it throws; `reason` is the gate's or "method_override". */
  onDenied: (method: string, reason: string) => void;
  fetch?: typeof fetch | undefined;
}

function requestParts(input: string | URL | Request, init?: RequestInit) {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const url = isRequest ? input.url : String(input);
  const method = init?.method ?? (isRequest ? input.method : "GET");
  const headers = new Headers(isRequest ? input.headers : undefined);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  return { url, method, headers };
}

/** A fetch that sends only what its gate allows, and throws before any I/O otherwise. */
export function gatedFetch({ gate, category, message, onDenied, fetch: inner = fetch }: RequestGuard): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const { url, method, headers } = requestParts(input, init);
    const reason = METHOD_OVERRIDE_HEADERS.some((h) => headers.has(h)) ? "method_override" : gate(method, url);
    if (reason !== "allowed") {
      onDenied(method, reason);
      throw new ToolError(category, message);
    }
    return inner(input, init);
  }) as typeof fetch;
}
