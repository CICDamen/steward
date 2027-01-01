import { describe, expect, it } from "vitest";
import { calendarFailure, withReason } from "./calendar-failure.js";

describe("calendarFailure", () => {
  it.each([
    // The gateway executor's `${category}: ${message}` for Google tool errors.
    ["auth_expired: Google access has expired or was revoked; it needs to be re-authorized.", "auth_expired"],
    ["permission_denied: Google refused access to this data (scope or admin policy).", "permission_denied"],
    ["rate_limited: Google rate-limited the request; try again shortly.", "rate_limited"],
    ["unavailable: Google could not be reached.", "unavailable"],
    // The steward gateway client's own messages.
    ["gateway unreachable: fetch failed", "gateway_unreachable"],
    ["STEWARD_APP_TOKEN is not set", "app_token_missing"],
  ])("reads %j as %s", (message, reason) => {
    expect(calendarFailure(message)).toBe(reason);
  });

  it.each([
    "internal: The tool failed unexpectedly.",
    "not_found: no such task",
    "Denied: arguments do not match the tool's schema.",
    "unexpected calendar result",
    "tool error",
    "",
    null,
  ])("gives null for %j", (message) => {
    expect(calendarFailure(message)).toBeNull();
  });
});

describe("withReason", () => {
  it("adds a known reason and leaves the code alone otherwise", () => {
    expect(withReason("calendar_error", "auth_expired")).toBe("calendar_error:auth_expired");
    expect(withReason("calendar_error", null)).toBe("calendar_error");
  });
});
