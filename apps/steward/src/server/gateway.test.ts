import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { createGatewayClient } from "./gateway.js";
import { type UserAction, userAction } from "./user-action.js";

function recorder() {
  const seen: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
    return new Response("no", { status: 500 });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

describe("gateway client", () => {
  it("sends each token only to its own endpoint", async () => {
    const { seen, fetchImpl } = recorder();
    const gw = createGatewayClient({ url: "http://gateway:8080/", callerToken: "caller", appToken: "app", fetch: fetchImpl });
    await gw.callTool("s", "calendar_events", {});
    await gw.callAppTool("s", "time_block_put", {});
    expect(new Set(seen.map((s) => `${s.url} ${s.auth}`))).toEqual(new Set(["http://gateway:8080/mcp Bearer caller", "http://gateway:8080/app/mcp Bearer app"]));
  });

  it("makes no request for an app tool without the app token", async () => {
    const { seen, fetchImpl } = recorder();
    const r = await createGatewayClient({ url: "http://gateway:8080", callerToken: "caller", fetch: fetchImpl }).callAppTool("s", "time_block_put", {});
    expect(r).toEqual({ ok: false, message: "STEWARD_APP_TOKEN is not set" });
    expect(seen).toEqual([]);
  });

  it("creates an approval with the app token, from my own request only", async () => {
    const seen: { url: string; auth: string | null; body: unknown }[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
      return Response.json({ approvalId: "a1", expiresAt: "2026-12-30T09:10:00.000Z" }, { status: 201 });
    }) as typeof fetch;
    const gw = createGatewayClient({ url: "http://gateway:8080", callerToken: "caller", appToken: "app", fetch: fetchImpl });

    const app = new Hono();
    app.post("/save", async (c) => c.json(await gw.approve(userAction(c), "save-1", "atlas_board_task_write", { title: "t" })));
    app.get("/look", async (c) => c.json(await gw.approve(userAction(c), "s", "atlas_board_task_write", {})));
    expect(await (await app.request("/save", { method: "POST" })).json()).toEqual({ ok: true, approvalId: "a1", expiresAt: "2026-12-30T09:10:00.000Z" });
    expect(seen).toEqual([
      { url: "http://gateway:8080/approvals", auth: "Bearer app", body: { sessionId: "save-1", tool: "atlas_board_task_write", args: { title: "t" } } },
    ]);

    // A read is never an approval, and neither is anything that only looks like a UserAction.
    expect((await app.request("/look")).status).toBe(500);
    expect(await gw.approve({} as UserAction, "s", "atlas_board_task_write", {})).toEqual({ ok: false, message: "approvals come only from my own requests" });
    expect(seen).toHaveLength(1);
  });

  it("makes no approval request without the app token, and reports a refusal", async () => {
    const { seen, fetchImpl } = recorder();
    const app = new Hono();
    const noToken = createGatewayClient({ url: "http://gateway:8080", callerToken: "caller", fetch: fetchImpl });
    app.post("/save", async (c) => c.json(await noToken.approve(userAction(c), "s", "x", {})));

    const refusing = createGatewayClient({
      url: "http://gateway:8080",
      callerToken: "caller",
      appToken: "app",
      fetch: (async () => Response.json({ error: "agent_tool" }, { status: 403 })) as typeof fetch,
    });
    app.post("/refused", async (c) => c.json(await refusing.approve(userAction(c), "s", "x", {})));
    expect(await (await app.request("/save", { method: "POST" })).json()).toEqual({ ok: false, message: "STEWARD_APP_TOKEN is not set" });
    expect(seen).toEqual([]);
    expect(await (await app.request("/refused", { method: "POST" })).json()).toEqual({ ok: false, message: "approval refused: agent_tool" });
  });
});
