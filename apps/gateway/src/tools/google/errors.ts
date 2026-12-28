import { ToolError } from "../../registry.js";

export type GoogleErrorCategory = "auth_expired" | "permission_denied" | "rate_limited" | "unavailable";

const MESSAGES: Record<GoogleErrorCategory, string> = {
  auth_expired: "Google access has expired or was revoked; it needs to be re-authorized.",
  permission_denied: "Google refused access to this data (scope or admin policy).",
  rate_limited: "Google rate-limited the request; try again shortly.",
  unavailable: "Google could not be reached.",
};

/** Maps any Google client error to a safe category. Never includes tokens, headers or response bodies. */
export function toToolError(e: unknown): ToolError {
  if (e instanceof ToolError) return e;
  // The HTTP client wraps errors thrown by its fetch (such as the mail guard's) in its own.
  const cause = (e as { cause?: unknown } | null)?.cause;
  if (cause instanceof ToolError) return cause;
  const err = e as { status?: number; code?: number | string; response?: { status?: number; data?: unknown }; message?: string };
  const status = err?.response?.status ?? err?.status ?? (typeof err?.code === "number" ? err.code : undefined);
  const text = `${err?.message ?? ""} ${JSON.stringify(err?.response?.data ?? "")}`;
  let category: GoogleErrorCategory = "unavailable";
  if (status === 401 || /invalid_grant|invalid_token|unauthorized_client/i.test(text)) category = "auth_expired";
  else if (status === 403) category = /rate ?limit|quota/i.test(text) ? "rate_limited" : "permission_denied";
  else if (status === 429) category = "rate_limited";
  return new ToolError(category, MESSAGES[category]);
}
