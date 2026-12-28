import { gmail_v1 } from "@googleapis/gmail";
import { gateGmailRequest } from "@steward/policy";
import type { OAuth2Client } from "google-auth-library";
import { gatedFetch } from "./guarded-fetch.js";

// The only module that builds a Gmail client. Every request it makes goes through the proved
// request gate (@steward/policy mail-guard) first; see design D4 of add-reply-drafts.
// src/guard-paths.test.ts fails the build if a Gmail client is built anywhere else.

export const MAIL_GUARD_DENIED = "mail_guard_denied";

export interface GuardOptions {
  /** Draft IDs steward wrote: the only drafts it may update. Read on every request. */
  stewardDraftIds: () => string[];
  /** Called once per refused request, before it throws; `reason` is the gate's or "method_override". */
  onDenied: (method: string, reason: string) => void;
  fetch?: typeof fetch;
}

/** A fetch that sends only what the mail guard allows, and throws `mail_guard_denied` otherwise. */
export function guardedFetch({ stewardDraftIds, onDenied, fetch }: GuardOptions): typeof globalThis.fetch {
  return gatedFetch({
    gate: (method, url) => gateGmailRequest(method, url, stewardDraftIds()).reason,
    category: MAIL_GUARD_DENIED,
    message: "steward's mail guard refused this Gmail request; nothing was sent.",
    onDenied,
    fetch,
  });
}

/** The Gmail client, with every request routed through the guard. Token refreshes use the auth client's own transport. */
export function gmailClient(auth: OAuth2Client, guard: GuardOptions): gmail_v1.Gmail {
  // A refused request has no response; noResponseRetries 0 keeps the client from retrying it,
  // while 429 and 5xx responses are still retried.
  return new gmail_v1.Gmail({ auth, fetchImplementation: guardedFetch(guard), retryConfig: { noResponseRetries: 0 } });
}
