/** Every code that can appear as an audit reason, error kind or job detail, in plain words. */
export const REASONS: Record<string, string> = {
  // Gateway policy decisions
  allowed: "Allowed by policy",
  approved: "Allowed with a single-use approval",
  unknown_tool: "The tool doesn't exist on the gateway",
  invalid_arguments: "The arguments didn't match the tool's schema",
  approval_required: "Needs a single-use approval, and none matched this exact call",
  approval_created: "Approval for one exact change, created when I saved it in the app",
  // Gateway request rejections
  unauthenticated: "Request without a valid caller token",
  missing_session: "Request without a session ID",
  // Approval requests the gateway refused
  agent_tool: "Approval refused: the agent can call that tool, so it can't be approved",
  invalid_request: "Approval refused: malformed request",
  invalid_session: "Approval refused: invalid session ID",
  // Egress proxy
  mail_guard_denied: "Gmail request the mail guard doesn't allow",
  calendar_guard_denied: "Calendar request the calendar guard doesn't allow",
  host_not_allowed: "Connection to a host outside the model allowlist",
  port_not_allowed: "Connection to a port other than 443",
  bad_target: "Malformed connection target",
  not_connect: "Plain HTTP request to the egress proxy",
  // Agent-side refusals
  not_gateway_tool: "Blocked by the guard: not a gateway tool",
  permission_denied: "Denied by the agent's permission check",
  // Run errors
  model_auth: "Not signed in to the model: the credential is missing, invalid or expired",
  model_unreachable: "Couldn't reach the model",
  gateway_unreachable: "Couldn't reach the gateway",
  failed: "The run failed",
  // Tool error categories
  auth_expired: "Google access needs to be authorized again",
  rate_limited: "Google rate limit hit",
  unavailable: "Google was unavailable",
  invalid_window: "Requested time window too large",
  internal: "The tool failed unexpectedly",
  // Jobs
  ready: "Brief produced",
  exists: "Brief already existed",
  busy: "Brief already in progress",
  calendar_error: "Calendar couldn't be read",
  write_error: "Calendar couldn't be changed; tried again at the next check",
  pushed: "Sent a conflict notification",
  exception: "The job crashed",
};

/** Words for a reason code; unknown codes are shown as they are. */
export function reasonText(code: string | null | undefined): string | null {
  if (!code) return null;
  return REASONS[code] ?? code;
}
