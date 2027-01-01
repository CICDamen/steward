import { parseConfig } from "@steward/config";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import { createAuditLog } from "./audit/log.js";
import type { CalendarFailure } from "./calendar-failure.js";
import { conflictCheckJob, createGoogleSigninAlert, timeBlocksJob } from "./calendar-jobs.js";
import { openDb } from "./db.js";
import { type GatewayClient, createGatewayClient } from "./gateway.js";
import type { BlocksOutcome } from "./time-blocks.js";

const config = parseConfig({ gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" } });
const EXPIRED = "auth_expired: Google access has expired or was revoked; it needs to be re-authorized.";

/** A gateway that only sends pushes; `sent` counts them and `works` says whether sending succeeds. */
function pushOnly() {
  const state = { sent: [] as string[], works: true };
  const gateway = {
    sendPush: async (t: string) => {
      if (!state.works) return false;
      state.sent.push(t);
      return true;
    },
  } as unknown as GatewayClient;
  return { state, gateway };
}

const failed = (reason: CalendarFailure | null) => ({ ok: false as const, reason });

describe("Google sign-in alert", () => {
  it("pushes once when access expires, not again while it stays expired", async () => {
    const { state, gateway } = pushOnly();
    const alert = createGoogleSigninAlert({ db: openDb(":memory:"), gateway, log: () => {} });
    await alert.observe(failed("auth_expired"));
    await alert.observe(failed("auth_expired"));
    expect(state.sent).toEqual(["google_signin"]);
  });

  it("pushes once when two jobs find it expired at the same moment", async () => {
    const { state, gateway } = pushOnly();
    const alert = createGoogleSigninAlert({ db: openDb(":memory:"), gateway, log: () => {} });
    await Promise.all([alert.observe(failed("auth_expired")), alert.observe(failed("auth_expired"))]);
    expect(state.sent).toEqual(["google_signin"]);
  });

  it("pushes again after a read worked and access expired again", async () => {
    const { state, gateway } = pushOnly();
    const alert = createGoogleSigninAlert({ db: openDb(":memory:"), gateway, log: () => {} });
    await alert.observe(failed("auth_expired"));
    await alert.observe({ ok: true });
    await alert.observe(failed("auth_expired"));
    expect(state.sent).toEqual(["google_signin", "google_signin"]);
  });

  it.each<CalendarFailure | null>(["unavailable", "rate_limited", "permission_denied", "gateway_unreachable", "app_token_missing", null])(
    "never pushes for %s",
    async (reason) => {
      const { state, gateway } = pushOnly();
      const alert = createGoogleSigninAlert({ db: openDb(":memory:"), gateway, log: () => {} });
      await alert.observe(failed(reason));
      expect(state.sent).toEqual([]);
    },
  );

  it("tries again at the next failing read when the push couldn't be sent", async () => {
    const { state, gateway } = pushOnly();
    const alert = createGoogleSigninAlert({ db: openDb(":memory:"), gateway, log: () => {} });
    state.works = false;
    await alert.observe(failed("auth_expired"));
    expect(state.sent).toEqual([]);
    state.works = true;
    await alert.observe(failed("auth_expired"));
    expect(state.sent).toEqual(["google_signin"]);
  });

  it("remembers across restarts that it already pushed", async () => {
    const db = openDb(":memory:");
    const { state, gateway } = pushOnly();
    await createGoogleSigninAlert({ db, gateway, log: () => {} }).observe(failed("auth_expired"));
    await createGoogleSigninAlert({ db, gateway, log: () => {} }).observe(failed("auth_expired"));
    expect(state.sent).toEqual(["google_signin"]);
  });
});

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

const jobRows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT job, outcome, detail FROM job_runs ORDER BY seq").all();

describe("conflict check job", () => {
  it("records the reason, logs it and sends the sign-in alert once", async () => {
    gw = await startFakeGateway({
      calendar_events: () => {
        throw EXPIRED;
      },
    });
    const db = openDb(":memory:");
    const logs: string[] = [];
    const gateway = createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN });
    const deps = { audit: createAuditLog(db), alert: createGoogleSigninAlert({ db, gateway, log: () => {} }), log: (m: string) => logs.push(m), db, gateway, config };
    await conflictCheckJob(deps);
    await conflictCheckJob(deps);
    expect(jobRows(db)).toEqual([
      { job: "conflict_check", outcome: "error", detail: "calendar_error:auth_expired" },
      { job: "conflict_check", outcome: "error", detail: "calendar_error:auth_expired" },
    ]);
    expect(logs).toContain("conflict check: calendar_error:auth_expired");
    expect(gw.pushes).toEqual(["google_signin"]);
  });

  it("keeps the plain code when the reason is unknown", async () => {
    gw = await startFakeGateway({ calendar_events: () => ({ nothing: true }) });
    const db = openDb(":memory:");
    const gateway = createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN });
    await conflictCheckJob({ audit: createAuditLog(db), alert: createGoogleSigninAlert({ db, gateway, log: () => {} }), log: () => {}, db, gateway, config });
    expect(jobRows(db)).toEqual([{ job: "conflict_check", outcome: "error", detail: "calendar_error" }]);
    expect(gw.pushes).toEqual([]);
  });
});

describe("time blocks job", () => {
  function fakeBlocks(outcomes: [BlocksOutcome, CalendarFailure | null][]) {
    let reason: CalendarFailure | null = null;
    return {
      sync: async () => {
        const [o, r] = outcomes.shift()!;
        reason = r;
        return o;
      },
      lastReason: () => reason,
    };
  }

  it("records read and write failures with their reason, and alerts only for a failed read", async () => {
    const db = openDb(":memory:");
    const { state, gateway } = pushOnly();
    const blocks = fakeBlocks([
      ["write_error", "auth_expired"],
      ["calendar_error", "auth_expired"],
      ["ok", null],
      ["calendar_error", null],
    ]);
    const deps = { audit: createAuditLog(db), alert: createGoogleSigninAlert({ db, gateway, log: () => {} }), log: () => {}, blocks };
    for (let i = 0; i < 4; i++) await timeBlocksJob(deps);
    expect(jobRows(db)).toEqual([
      { job: "time_blocks", outcome: "error", detail: "write_error:auth_expired" },
      { job: "time_blocks", outcome: "error", detail: "calendar_error:auth_expired" },
      { job: "time_blocks", outcome: "ok", detail: null },
      { job: "time_blocks", outcome: "error", detail: "calendar_error" },
    ]);
    expect(state.sent).toEqual(["google_signin"]);
  });
});
