import { describe, expect, it } from "vitest";
import type { RawMessagePart } from "./adapters.js";
import { checkDrafts, redactPayload } from "./draft-check.js";
import { bodyHash } from "./mime.js";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const part = (text: string): RawMessagePart => ({
  mimeType: "multipart/alternative",
  headers: [
    { name: "From", value: "Casper <casper@example.com>" },
    { name: "To", value: "ana@example.com" },
    { name: "Subject", value: "Re: Q1 plan" },
    { name: "Content-Type", value: "multipart/alternative; boundary=x" },
  ],
  body: { size: 0 },
  parts: [
    { mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { size: text.length, data: b64(text) } },
    { mimeType: "text/html", body: { data: b64(`<div>${text}</div>`) } },
  ],
});

describe("draft check", () => {
  it("reports match, differs, gone and error per recorded draft", async () => {
    const drafts: Record<string, RawMessagePart> = { d1: part("Friday works.\r\n"), d2: part("Friday works, edited") };
    const api = {
      getDraftMessage: async (id: string) => {
        if (id === "d3") throw Object.assign(new Error("Not Found"), { status: 404 });
        if (id === "d4") throw new Error("unavailable");
        return { payload: drafts[id]! };
      },
    };
    const hash = bodyHash("Friday works.");
    const rows = ["d1", "d2", "d3", "d4"].map((d, i) => ({ thread_id: `t${i + 1}`, draft_id: d, content_hash: hash }));
    expect(await checkDrafts(rows, api)).toEqual([
      { threadId: "t1", result: "match" },
      { threadId: "t2", result: "differs" },
      { threadId: "t3", result: "gone" },
      { threadId: "t4", result: "error" },
    ]);
  });

  it("keeps the MIME structure and body data of a fixture, and drops addresses and subject", () => {
    const r = redactPayload(part("Friday works."));
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/casper@|ana@|Q1 plan|From|Subject/);
    expect(r.parts?.[0]).toEqual({
      mimeType: "text/plain",
      headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }],
      body: { size: 13, data: b64("Friday works.") },
    });
    expect(r.headers).toEqual([{ name: "Content-Type", value: "multipart/alternative; boundary=x" }]);
  });
});
