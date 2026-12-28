import { describe, expect, it } from "vitest";
import { createGatewayClient } from "./gateway.js";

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
});
