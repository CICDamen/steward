/** Why a calendar call through the gateway failed, as far as steward can tell. A closed set: no gateway text passes through. */
export const CALENDAR_FAILURES = ["auth_expired", "permission_denied", "rate_limited", "unavailable", "gateway_unreachable", "app_token_missing"] as const;
export type CalendarFailure = (typeof CALENDAR_FAILURES)[number];

const FROM_GATEWAY: readonly string[] = ["auth_expired", "permission_denied", "rate_limited", "unavailable"];

/**
 * The reason in a failed gateway call's message: the gateway's `<category>: <text>`, or one of the
 * steward client's own messages. Null for anything else, such as a result in an unexpected shape.
 */
export function calendarFailure(message: string | null | undefined): CalendarFailure | null {
  if (!message) return null;
  if (message.startsWith("gateway unreachable:")) return "gateway_unreachable";
  if (message === "STEWARD_APP_TOKEN is not set") return "app_token_missing";
  const category = /^([a-z_]+):/.exec(message)?.[1];
  return category && FROM_GATEWAY.includes(category) ? (category as CalendarFailure) : null;
}

/** A job detail: the outcome code, with the reason after a colon when it is known. */
export function withReason(code: string, reason: CalendarFailure | null): string {
  return reason ? `${code}:${reason}` : code;
}
