import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { auditRows, openDb } from "./db.js";
import { createExecutor } from "./executor.js";
import { createPushService, isPushServiceUrl, type PushSender, TEMPLATES } from "./push.js";
import { ToolRegistry } from "./registry.js";
import { TEST_TOKEN } from "./test-helpers.js";

const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const sub = (endpoint: string) => ({ endpoint, expirationTime: null, keys });
const FCM = "https://fcm.googleapis.com/fcm/send/abc";
const APPLE = "https://web.push.apple.com/QGuQyavXut";

function setup(sender: PushSender = async () => ({})) {
  const db = openDb(":memory:");
  const registry = new ToolRegistry([]);
  const service = createPushService({ db, sender });
  const app = createApp({
    db,
    registry,
    executor: createExecutor({ db, registry, log: () => {} }),
    callerToken: TEST_TOKEN,
    version: "test",
    readinessProblems: () => [],
    push: { service, publicKey: "vapid-pub" },
  });
  const call = (method: string, path: string, body?: unknown, token = TEST_TOKEN) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { db, app, call };
}

describe("push API", () => {
  it("requires the caller token", async () => {
    const { call } = setup();
    expect((await call("GET", "/push/subscriptions", undefined, "wrong")).status).toBe(401);
  });

  it("answers 503 when VAPID is not configured", async () => {
    const db = openDb(":memory:");
    const registry = new ToolRegistry([]);
    const app = createApp({
      db,
      registry,
      executor: createExecutor({ db, registry, log: () => {} }),
      callerToken: TEST_TOKEN,
      version: "test",
      readinessProblems: () => [],
    });
    const res = await app.request("/push/send", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: '{"template":"test"}',
    });
    expect(res.status).toBe(503);
  });

  it("stores subscriptions from several devices and lists them without endpoints or keys", async () => {
    const { call } = setup();
    expect((await call("POST", "/push/subscriptions", sub(FCM))).status).toBe(201);
    expect((await call("POST", "/push/subscriptions", sub(APPLE))).status).toBe(201);
    expect((await call("POST", "/push/subscriptions", sub(FCM))).status).toBe(201); // re-subscribe: same device
    const body = await (await call("GET", "/push/subscriptions")).text();
    const { devices } = JSON.parse(body) as { devices: { service: string }[] };
    expect(devices.map((d) => d.service).sort()).toEqual(["fcm.googleapis.com", "web.push.apple.com"]);
    expect(body).not.toContain("/fcm/send/abc");
    expect(body).not.toContain(keys.auth);
  });

  it("rejects subscriptions to unknown hosts and with extra fields", async () => {
    const { call } = setup();
    expect((await call("POST", "/push/subscriptions", sub("https://evil.example/push"))).status).toBe(400);
    expect((await call("POST", "/push/subscriptions", sub("http://fcm.googleapis.com/x"))).status).toBe(400);
    expect((await call("POST", "/push/subscriptions", { ...sub(FCM), note: "x" })).status).toBe(400);
  });

  it("sends only a template id; any extra field is rejected and nothing is sent", async () => {
    const sent: string[] = [];
    const { call } = setup(async (_s, payload) => sent.push(payload));
    await call("POST", "/push/subscriptions", sub(FCM));
    expect((await call("POST", "/push/send", { template: "brief_ready", body: "Lunch with Alex" })).status).toBe(400);
    expect((await call("POST", "/push/send", { template: "custom" })).status).toBe(400);
    expect((await call("POST", "/push/send", { title: "hi" })).status).toBe(400);
    expect(sent).toEqual([]);
    const res = await call("POST", "/push/send", { template: "calendar_conflict" });
    expect(await res.json()).toEqual({ template: "calendar_conflict", sent: 1, removed: 0, failed: 0 });
    expect(JSON.parse(sent[0]!)).toEqual({ template: "calendar_conflict", ...TEMPLATES.calendar_conflict });
    expect((await call("POST", "/push/send", { template: "google_signin" })).status).toBe(200);
    expect(JSON.parse(sent[1]!)).toEqual({ template: "google_signin", title: "steward", body: "Google needs a new sign-in", url: "/settings" });
    expect((await call("POST", "/push/send", { template: "atlas_signin" })).status).toBe(200);
    expect(JSON.parse(sent[2]!)).toEqual({ template: "atlas_signin", title: "steward", body: "Atlas needs a new sign-in", url: "/tasks" });
  });

  it("sends drafts_ready with its fixed text, and refuses a subject or sender alongside it", async () => {
    const sent: string[] = [];
    const { call } = setup(async (_s, payload) => sent.push(payload));
    await call("POST", "/push/subscriptions", sub(FCM));
    expect((await call("POST", "/push/send", { template: "drafts_ready", body: "Re: Q1 plan from Ana" })).status).toBe(400);
    expect(sent).toEqual([]);
    expect((await call("POST", "/push/send", { template: "drafts_ready" })).status).toBe(200);
    expect(JSON.parse(sent[0]!)).toEqual({
      template: "drafts_ready",
      title: "steward",
      body: "New reply drafts are ready",
      url: "/drafts/latest",
    });
  });

  it("removes subscriptions the push service reports gone (404/410) and keeps the rest", async () => {
    const { call, db } = setup(async (s) => {
      if (s.endpoint === APPLE) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (s.endpoint.endsWith("/flaky")) throw Object.assign(new Error("busy"), { statusCode: 503 });
      return {};
    });
    for (const e of [FCM, APPLE, "https://fcm.googleapis.com/fcm/send/flaky"]) await call("POST", "/push/subscriptions", sub(e));
    const res = await call("POST", "/push/send", { template: "test" });
    expect(await res.json()).toEqual({ template: "test", sent: 1, removed: 1, failed: 1 });
    const { devices } = (await (await call("GET", "/push/subscriptions")).json()) as { devices: unknown[] };
    expect(devices).toHaveLength(2);
    expect(auditRows(db).at(-1)).toMatchObject({ kind: "push_sent", detail: "test sent=1 removed=1 failed=1" });
  });

  it("deletes a device", async () => {
    const { call } = setup();
    const { device } = (await (await call("POST", "/push/subscriptions", sub(FCM))).json()) as { device: { id: string } };
    expect((await call("DELETE", `/push/subscriptions/${device.id}`)).status).toBe(204);
    expect((await call("DELETE", `/push/subscriptions/${device.id}`)).status).toBe(404);
  });

  it("templates carry no personal content", () => {
    for (const t of Object.values(TEMPLATES)) expect(Object.keys(t).sort()).toEqual(["body", "title", "url"]);
    expect(isPushServiceUrl("https://fcm.googleapis.com.evil.example/x")).toBe(false);
  });
});
