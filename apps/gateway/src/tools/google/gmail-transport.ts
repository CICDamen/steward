import { gmail_v1 } from "@googleapis/gmail";
import { gateGmailRequest } from "@steward/policy";
import type { OAuth2Client } from "google-auth-library";
import { ToolError } from "../../registry.js";

// The only module that builds a Gmail client. Every request it makes goes through the proved
// request gate (@steward/policy mail-guard) first; see design D4 of add-reply-drafts.
// src/guard-paths.test.ts fails the build if a Gmail client is built anywhere else.

/**
 * Headers some Google front ends honour to change the HTTP method. The gate checks only the method
 * and the URL, so a request carrying one is refused outright.
 */
export const METHOD_OVERRIDE_HEADERS = ["x-http-method-override", "x-http-method", "x-method-override"] as const;

export const MAIL_GUARD_DENIED = "mail_guard_denied";

export interface GuardOptions {
  /** Draft IDs steward wrote: the only drafts it may update. Read on every request. */
  stewardDraftIds: () => string[];
  /** Called once per refused request, before it throws; `reason` is the gate's or "method_override". */
  onDenied: (method: string, reason: string) => void;
  fetch?: typeof fetch;
}

function requestParts(input: string | URL | Request, init?: RequestInit) {
  const isRequest = typeof Request !== "undefined" && input instanceof Request;
  const url = isRequest ? input.url : String(input);
  const method = init?.method ?? (isRequest ? input.method : "GET");
  const headers = new Headers(isRequest ? input.headers : undefined);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  return { url, method, headers };
}

/** A fetch that sends only what the mail guard allows, and throws `mail_guard_denied` otherwise. */
export function guardedFetch({ stewardDraftIds, onDenied, fetch: inner = fetch }: GuardOptions): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const { url, method, headers } = requestParts(input, init);
    const reason = METHOD_OVERRIDE_HEADERS.some((h) => headers.has(h))
      ? "method_override"
      : gateGmailRequest(method, url, stewardDraftIds()).reason;
    if (reason !== "allowed") {
      onDenied(method, reason);
      throw new ToolError(MAIL_GUARD_DENIED, "steward's mail guard refused this Gmail request; nothing was sent.");
    }
    return inner(input, init);
  }) as typeof fetch;
}

/** The Gmail client, with every request routed through the guard. Token refreshes use the auth client's own transport. */
export function gmailClient(auth: OAuth2Client, guard: GuardOptions): gmail_v1.Gmail {
  // A refused request has no response; noResponseRetries 0 keeps the client from retrying it,
  // while 429 and 5xx responses are still retried.
  return new gmail_v1.Gmail({ auth, fetchImplementation: guardedFetch(guard), retryConfig: { noResponseRetries: 0 } });
}
