import { describe, expect, it } from "vitest";
import { REQUESTED_SCOPES, missingScopes, subjectOf, unexpectedScopes } from "./scopes.js";

describe("auth:google scope checks", () => {
  it("requests only read-only Google scopes plus openid", () => {
    for (const s of REQUESTED_SCOPES.filter((s) => s !== "openid")) {
      expect(s).toMatch(/\.readonly$/);
    }
  });

  it("accepts the read-only grant", () => {
    expect(unexpectedScopes(REQUESTED_SCOPES.join(" "))).toEqual([]);
    expect(missingScopes(REQUESTED_SCOPES.join(" "))).toEqual([]);
  });

  it("flags any write scope", () => {
    const granted = `${REQUESTED_SCOPES.join(" ")} https://www.googleapis.com/auth/gmail.send https://mail.google.com/`;
    expect(unexpectedScopes(granted)).toEqual(["https://www.googleapis.com/auth/gmail.send", "https://mail.google.com/"]);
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
