import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isSignedOut } from "../auth.js";
import { SignInView } from "./SignIn.js";

describe("SignInView", () => {
  it("asks for a username and password the browser can fill in", () => {
    const html = renderToStaticMarkup(<SignInView onSubmit={() => {}} error={null} busy={false} />);
    expect(html).toContain('autoComplete="username"');
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toContain(">Sign in</button>");
    expect(html).not.toContain('role="alert"');
  });

  it("shows the error tied to the field and a busy button", () => {
    const html = renderToStaticMarkup(<SignInView onSubmit={() => {}} error="That username or password isn't right." busy />);
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(html).toContain('aria-describedby="sign-in-error"');
    expect(html).toMatch(/id="sign-in-error"[^>]*role="alert"[^>]*>That username or password isn(&#x27;|')t right\./);
    expect(html).toContain("Signing in…");
  });
});

describe("isSignedOut", () => {
  it("is a 401 from an API route other than sign-in", () => {
    expect(isSignedOut("/api/home", 401)).toBe(true);
    expect(isSignedOut("/api/home", 500)).toBe(false);
    expect(isSignedOut("/api/auth/login", 401)).toBe(false);
    expect(isSignedOut("/icons/icon-192.png", 401)).toBe(false);
  });
});
