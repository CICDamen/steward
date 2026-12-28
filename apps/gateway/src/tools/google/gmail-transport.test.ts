import { OAuth2Client } from "google-auth-library";
import { describe, expect, it, vi } from "vitest";
import { audit, auditRows, openDb } from "../../db.js";
import { createDraftStore } from "./drafts.js";
import { toToolError } from "./errors.js";
import { MAIL_GUARD_DENIED, guardedFetch, gmailClient } from "./gmail-transport.js";

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

function setup(draftIds: string[] = []) {
  const db = openDb(":memory:");
  const sent: string[] = [];
  const tokenCalls: string[] = [];
  const network = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${String(u)}`);
    return json({ id: "r-new", messages: [] });
  }) as unknown as typeof fetch;
  const auth = new OAuth2Client({ clientId: "id", clientSecret: "secret" });
  auth.setCredentials({ refresh_token: "r", access_token: "expired", expiry_date: 1 });
  // The token refresh uses the auth client's own transport, never the guarded one.
  (auth as unknown as { transporter: { defaults: Record<string, unknown> } }).transporter.defaults.fetchImplementation =
    (async (u: string | URL | Request) => {
      tokenCalls.push(String(u));
      return json({ access_token: "fresh", expires_in: 3600 });
    }) as typeof fetch;
  const onDenied = vi.fn((method: string, reason: string) =>
    audit(db, { kind: "egress_refused", decision: "reject", reason: MAIL_GUARD_DENIED, detail: `gmail ${method} ${reason}` }),
  );
  const gmail = gmailClient(auth, { stewardDraftIds: () => draftIds, onDenied, fetch: network });
  return { db, gmail, sent, tokenCalls, onDenied, network };
}

describe("guarded Gmail transport", () => {
  it("sees the final method and URL of a read, and lets it through", async () => {
    const { gmail, sent, tokenCalls } = setup();
    await gmail.users.messages.list({ userId: "me", q: "is:unread newer_than:1d", maxResults: 5 });
    expect(sent).toEqual(["GET https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is%3Aunread%20newer_than%3A1d&maxResults=5"]);
    expect(tokenCalls).toEqual(["https://oauth2.googleapis.com/token"]);
  });

  it("lets a draft create and an update of steward's own draft through", async () => {
    const { gmail, sent } = setup(["r-1"]);
    await gmail.users.drafts.create({ userId: "me", requestBody: { message: { raw: "eA", threadId: "t1" } } });
    await gmail.users.drafts.update({ userId: "me", id: "r-1", requestBody: { message: { raw: "eA", threadId: "t1" } } });
    expect(sent).toEqual([
      "POST https://gmail.googleapis.com/gmail/v1/users/me/drafts",
      "PUT https://gmail.googleapis.com/gmail/v1/users/me/drafts/r-1",
    ]);
  });

  it.each([
    ["drafts.send", (g: ReturnType<typeof setup>["gmail"]) => g.users.drafts.send({ userId: "me", requestBody: { id: "r-1" } })],
    ["messages.send", (g: ReturnType<typeof setup>["gmail"]) => g.users.messages.send({ userId: "me", requestBody: { raw: "eA" } })],
    ["drafts.delete", (g: ReturnType<typeof setup>["gmail"]) => g.users.drafts.delete({ userId: "me", id: "r-1" })],
    ["messages.trash", (g: ReturnType<typeof setup>["gmail"]) => g.users.messages.trash({ userId: "me", id: "m1" })],
    ["update of someone else's draft", (g: ReturnType<typeof setup>["gmail"]) => g.users.drafts.update({ userId: "me", id: "r-9", requestBody: {} })],
  ])("refuses %s with no network call, audited once as mail_guard_denied", async (_name, call) => {
    const { db, gmail, sent, onDenied } = setup(["r-1"]);
    const err = await call(gmail).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(toToolError(err).category).toBe(MAIL_GUARD_DENIED);
    expect(sent).toEqual([]);
    expect(onDenied).toHaveBeenCalledTimes(1);
    const rows = auditRows(db).filter((r) => r.reason === MAIL_GUARD_DENIED);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "egress_refused", decision: "reject" });
    expect(rows[0]!.detail).not.toMatch(/googleapis|r-1|m1/);
  });

  it.each(["X-HTTP-Method-Override", "x-http-method", "X-Method-Override"])(
    "refuses an otherwise allowed draft create carrying %s",
    async (header) => {
      const network = vi.fn(async () => json({})) as unknown as typeof fetch;
      const onDenied = vi.fn();
      const f = guardedFetch({ stewardDraftIds: () => [], onDenied, fetch: network });
      await expect(
        f("https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST", headers: { [header]: "GET" } }),
      ).rejects.toMatchObject({ category: MAIL_GUARD_DENIED });
      expect(network).not.toHaveBeenCalled();
      expect(onDenied).toHaveBeenCalledWith("POST", "method_override");
    },
  );

  it("reads steward's draft IDs from the reply_drafts table", async () => {
    const db = openDb(":memory:");
    const store = createDraftStore(db);
    const network = vi.fn(async () => json({})) as unknown as typeof fetch;
    const f = guardedFetch({ stewardDraftIds: store.draftIds, onDenied: () => {}, fetch: network });
    const url = "https://gmail.googleapis.com/gmail/v1/users/me/drafts/r-7";
    await expect(f(url, { method: "PUT" })).rejects.toMatchObject({ category: MAIL_GUARD_DENIED });
    store.save({ threadId: "t1", answeredMessageId: "m1", draftId: "r-7", contentHash: "h" });
    await f(url, { method: "PUT" });
    expect(network).toHaveBeenCalledTimes(1);
  });
});
