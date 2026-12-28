import { describe, expect, it } from "vitest";
import { REQUESTED_SCOPES, missingScopes, subjectOf, unexpectedScopes } from "./scopes.js";

const WRITES = ["https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/calendar.events.owned"];

describe("auth:google scope checks", () => {
  it("requests only read-only Google scopes, Gmail compose, events on calendars I own, and openid", () => {
    for (const s of REQUESTED_SCOPES.filter((s) => s !== "openid")) {
      expect(WRITES.includes(s) || /\.readonly$/.test(s)).toBe(true);
    }
    expect(REQUESTED_SCOPES).toEqual(expect.arrayContaining(WRITES));
  });

  it("accepts the requested grant, compose included", () => {
    expect(unexpectedScopes(REQUESTED_SCOPES.join(" "))).toEqual([]);
    expect(missingScopes(REQUESTED_SCOPES.join(" "))).toEqual([]);
  });

  it("flags every other write scope, including send and modify", () => {
    const writes = [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.modify",
      "https://www.googleapis.com/auth/gmail.insert",
      "https://www.googleapis.com/auth/gmail.settings.sharing",
      "https://mail.google.com/",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar",
    ];
    expect(unexpectedScopes(`${REQUESTED_SCOPES.join(" ")} ${writes.join(" ")}`)).toEqual(writes);
  });

  it("reports scopes withheld by admin policy", () => {
    const granted = REQUESTED_SCOPES.filter((s) => !s.includes("/chat.")).join(" ");
    expect(missingScopes(granted)).toHaveLength(3);
  });

  it("reads the subject from an ID token", () => {
    const tok = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
    expect(subjectOf(tok({ sub: "1234567890" }))).toBe("1234567890");
    expect(subjectOf(tok({ sub: "not-numeric" }))).toBeNull();
    expect(subjectOf(undefined)).toBeNull();
  });
});
