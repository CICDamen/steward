import { afterEach, describe, expect, it } from "vitest";
import { readAppToken, readSecrets } from "./secrets.js";
import { type TestGateway, startTestGateway } from "./test-helpers.js";

let gw: TestGateway | undefined;
afterEach(async () => {
  await gw?.close();
});

const FULL = {
  STEWARD_CALLER_TOKEN: "tok-123",
  GOOGLE_CLIENT_ID: "client-id-value",
  GOOGLE_CLIENT_SECRET: "client-secret-value",
  GOOGLE_REFRESH_TOKEN: "refresh-token-value",
  VAPID_PUBLIC_KEY: "vapid-public",
  VAPID_PRIVATE_KEY: "vapid-private-value",
  VAPID_SUBJECT: "mailto:steward@example.com",
};

describe("readiness", () => {
  it("is ready when every secret is present", async () => {
    const { missing } = readSecrets(FULL);
    expect(missing).toEqual([]);
    gw = await startTestGateway([], { readinessProblems: () => [...missing] });
    const res = await fetch(`${gw.url}/readyz`);
    expect(res.status).toBe(200);
  });

  it("names a missing Google secret without revealing any value", async () => {
    const { GOOGLE_REFRESH_TOKEN: _omit, ...env } = FULL;
    const { missing } = readSecrets(env);
    gw = await startTestGateway([], { readinessProblems: () => [...missing] });
    const res = await fetch(`${gw.url}/readyz`);
    expect(res.status).toBe(503);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ ready: false, missing: ["GOOGLE_REFRESH_TOKEN"] });
    for (const v of Object.values(FULL)) expect(body).not.toContain(v);
  });

  it("names missing VAPID secrets and treats blank values as missing", async () => {
    const { missing } = readSecrets({ ...FULL, VAPID_PRIVATE_KEY: "  ", VAPID_PUBLIC_KEY: "" });
    expect(missing).toEqual(["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]);
  });

  it("needs an app token of its own only while a feature uses it", () => {
    expect(readAppToken(false, FULL)).toEqual({ token: undefined, problem: undefined });
    expect(readAppToken(true, FULL).problem).toBe("STEWARD_APP_TOKEN");
    expect(readAppToken(true, { ...FULL, STEWARD_APP_TOKEN: "app-1" })).toEqual({ token: "app-1", problem: undefined });
    const same = readAppToken(false, { ...FULL, STEWARD_APP_TOKEN: FULL.STEWARD_CALLER_TOKEN });
    expect(same.token).toBeUndefined();
    expect(same.problem).toMatch(/must differ/);
    expect(same.problem).not.toContain(FULL.STEWARD_CALLER_TOKEN);
  });

  it("keeps liveness up while not ready", async () => {
    gw = await startTestGateway([], { readinessProblems: () => ["GOOGLE_CLIENT_ID"] });
    expect((await fetch(`${gw.url}/healthz`)).status).toBe(200);
  });
});
