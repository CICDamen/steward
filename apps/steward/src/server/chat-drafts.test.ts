import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseConfig } from "@steward/config";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TOKEN, type FakeGateway, startFakeGateway } from "../test/fake-gateway.js";
import type { QueryFn } from "./agent/runner.js";
import { createAuditLog } from "./audit/log.js";
import { openDb } from "./db.js";
import { type DraftDeps, type DraftRunSummary, runDrafts } from "./drafts.js";
import { createGatewayClient } from "./gateway.js";
import { learnFromSent } from "./learn.js";
import { createStyleStore } from "./style.js";

const NOW = Date.parse("2026-12-29T12:30:00+01:00");
const conversation = (id: string, text = "Can you send the deck?") => ({
  ref: `spaces/${id}/messages/1`,
  conversationId: `spaces/${id}`,
  sender: "Jo",
  space: "Direct message",
  time: "2026-12-29T11:00:00+01:00",
  link: `https://chat.google.com/dm/${id}`,
  messages: [{ sender: "Jo", mine: false, time: "2026-12-29T11:00:00+01:00", text }],
});
const drafted = (index: number, body = "Will do, today.") => ({ index, action: "drafted", reason: "agrees", body });

let gw: FakeGateway | undefined;
afterEach(async () => {
  await gw?.close();
  gw = undefined;
});

async function setup(chat: () => unknown, structured: unknown, drafts: object = {}, error?: string) {
  const config = parseConfig({
    gateway: { url: "http://gateway:8080", proxyUrl: "http://gateway:3128" },
    owner: { emails: ["me@example.com"] },
    drafts: { enabled: true, ...drafts },
  });
  gw = await startFakeGateway({ gmail_reply_candidates: () => ({ items: [] }), chat_reply_candidates: chat });
  const db = openDb(":memory:");
  const calls: { prompt: string; options: Options }[] = [];
  const queryFn = ((args: { prompt: string; options: Options }) => {
    calls.push(args);
    const end = error
      ? { type: "result", subtype: "error_during_execution", is_error: true, errors: [error], session_id: "s" }
      : { type: "result", subtype: "success", is_error: false, result: "", structured_output: structured, session_id: "s" };
    return (async function* () {
      yield end as unknown as SDKMessage;
    })();
  }) as QueryFn;
  const deps: DraftDeps = {
    db,
    audit: createAuditLog(db, () => NOW),
    gateway: createGatewayClient({ url: gw.url, callerToken: FAKE_TOKEN }),
    runtime: { config, callerToken: "c", claudeConfigDir: "/tmp/claude", workDir: "/tmp/work", env: {} },
    queryFn,
    style: createStyleStore(db, () => NOW),
    now: () => NOW,
    log: () => {},
  };
  const run = async () => (await runDrafts(deps, "manual")) as DraftRunSummary;
  return { deps, calls, gw, run };
}

describe("Google Chat replies", () => {
  it("stores a reply with the conversation's link and pushes, with a model call that has no tools", async () => {
    const s = await setup(() => ({ selfKnown: true, items: [conversation("a"), conversation("b", "thanks!")] }), {
      decisions: [drafted(0), { index: 1, action: "skipped", reason: "no request", body: "" }],
    });
    const run = await s.run();
    expect(run).toMatchObject({ status: "ok", chat: "ok" });
    expect(run.items).toMatchObject([
      { channel: "chat", outcome: "created", threadId: "spaces/a", sender: "Jo", body: "Will do, today.", link: "https://chat.google.com/dm/a" },
      { channel: "chat", outcome: "skipped", reason: "no request", body: null, link: "https://chat.google.com/dm/b" },
    ]);
    expect(s.gw.pushes).toEqual(["drafts_ready"]);
    expect(s.calls[0]!.options.mcpServers ?? {}).toEqual({});
    expect(s.calls[0]!.options.persistSession).toBe(false);
    expect(s.calls[0]!.prompt).not.toContain("https://");
  });

  it("writes one reply per newest message", async () => {
    let items = [conversation("a")];
    const s = await setup(() => ({ selfKnown: true, items }), { decisions: [drafted(0)] });
    await s.run();
    expect((await s.run()).items).toEqual([]);
    expect(s.calls).toHaveLength(1);
    items = [{ ...conversation("a"), ref: "spaces/a/messages/2" }];
    expect((await s.run()).items).toHaveLength(1);
  });

  it("stops at the cap in code, and ignores decisions about conversations that don't exist", async () => {
    const s = await setup(() => ({ selfKnown: true, items: [conversation("a"), conversation("b"), conversation("c")] }), { decisions: [drafted(0), drafted(1), drafted(9)] }, { maxPerRun: 1 });
    expect((await s.run()).items.map((i) => [i.outcome, i.reason])).toEqual([
      ["created", "agrees"],
      ["skipped", "cap reached"],
      ["skipped", "not looked at in this run"],
    ]);
  });

  it("says why there are no replies, without failing the run", async () => {
    const broken = await setup(() => {
      throw new Error("down");
    }, null);
    expect(await broken.run()).toMatchObject({ status: "ok", chat: "unreadable", items: [] });
    await gw!.close();
    const noSelf = await setup(() => ({ selfKnown: false, items: [] }), null);
    expect(await noSelf.run()).toMatchObject({ status: "ok", chat: "no_self" });
    await gw!.close();
    const failed = await setup(() => ({ selfKnown: true, items: [conversation("a")] }), null, {}, "API Error: 529 overloaded");
    expect(await failed.run()).toMatchObject({ status: "ok", chat: "failed", items: [] });
  });

  it("leaves Chat out when it is switched off", async () => {
    const s = await setup(() => ({ selfKnown: true, items: [conversation("a")] }), null, { chat: false });
    expect(await s.run()).toMatchObject({ chat: null, items: [] });
    expect(s.gw.calls.map((c) => c.tool)).toEqual(["gmail_reply_candidates"]);
  });

  it("is never looked up in Gmail by the learning step", async () => {
    const s = await setup(() => ({ selfKnown: true, items: [conversation("a")] }), { decisions: [drafted(0)] });
    await s.run();
    expect(await learnFromSent(s.deps)).toMatchObject({ checked: 0 });
    expect(s.gw.calls.map((c) => c.tool)).not.toContain("gmail_sent_reply");
  });
});
