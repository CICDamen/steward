import { parseConfig } from "@steward/config";
import { describe, expect, it } from "vitest";
import type { ChatApi, RawChatMessage, RawSpace } from "./adapters.js";
import { type ChatCandidate, chatReplyCandidatesTool } from "./chat-reply.js";
import { SELF } from "./fixtures.js";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const base = { gateway: { url: "http://g", proxyUrl: "http://p" } };
const config = parseConfig({ ...base, google: { chat: { selfUserId: SELF } } });

const msg = (space: string, id: string, hour: string, who: string, extra: Partial<RawChatMessage> = {}): RawChatMessage => ({
  name: `spaces/${space}/messages/${id}`,
  createTime: `2026-12-29T${hour}:00Z`,
  text: `text ${id}`,
  sender: { name: who === "me" ? SELF : `users/${who}`, displayName: who, type: "HUMAN" },
  ...extra,
});
const mention = { annotations: [{ type: "USER_MENTION", userMention: { user: { name: SELF } } }] };
const dm = (id: string): RawSpace => ({ name: `spaces/${id}`, spaceType: "DIRECT_MESSAGE" });
const room: RawSpace = { name: "spaces/team", spaceType: "SPACE", displayName: "Team" };

async function run(spaces: RawSpace[], messages: Record<string, RawChatMessage[]>, cfg = config) {
  const api: ChatApi = { listSpaces: async () => spaces, listMessagesSince: async (s) => messages[s] ?? [], lastReadTime: async () => null };
  return (await chatReplyCandidatesTool(cfg, api, () => NOW).handler({}, {} as never)) as { selfKnown: boolean; items: ChatCandidate[] };
}

describe("chat_reply_candidates", () => {
  it("returns direct messages where someone else wrote last, with context oldest first", async () => {
    const r = await run([dm("a"), dm("b"), dm("c")], {
      "spaces/a": [msg("a", "2", "10:00", "jo"), msg("a", "1", "09:00", "me")],
      "spaces/b": [msg("b", "2", "10:00", "me"), msg("b", "1", "09:00", "kim")],
      "spaces/c": [msg("c", "1", "11:00", "app", { sender: { name: "users/app", type: "BOT" } })],
    });
    expect(r.items.map((i) => i.conversationId)).toEqual(["spaces/a"]);
    expect(r.items[0]).toMatchObject({ ref: "spaces/a/messages/2", sender: "jo", space: "Direct message", link: "https://chat.google.com/dm/a" });
    expect(r.items[0]!.messages.map((m) => [m.text, m.mine])).toEqual([["text 1", true], ["text 2", false]]);
  });

  it("returns threads that mention me after my last message, one per thread", async () => {
    const t = (name: string) => ({ thread: { name: `spaces/team/threads/${name}` } });
    const r = await run([room], {
      "spaces/team": [
        msg("team", "1", "08:00", "lee", { ...t("open"), ...mention }),
        msg("team", "2", "08:30", "kim", t("open")),
        msg("team", "3", "09:00", "lee", { ...t("answered"), ...mention }),
        msg("team", "4", "09:10", "me", t("answered")),
        msg("team", "5", "09:20", "lee", t("answered")),
        msg("team", "6", "10:00", "lee", t("chatter")),
      ],
    });
    expect(r.items.map((i) => [i.conversationId, i.ref])).toEqual([["spaces/team/threads/open", "spaces/team/messages/2"]]);
  });

  it("returns nothing when my own ID isn't configured", async () => {
    expect(await run([dm("a")], { "spaces/a": [msg("a", "1", "09:00", "jo")] }, parseConfig(base))).toEqual({ selfKnown: false, items: [] });
  });

  it("caps the text and the number of messages", async () => {
    const many = Array.from({ length: 15 }, (_, i) => msg("a", String(i), `09:${String(i + 10)}`, "jo", { text: "x".repeat(5000) }));
    const [c] = (await run([dm("a")], { "spaces/a": many })).items;
    expect(c!.messages).toHaveLength(10);
    expect(c!.messages[0]!.text.length).toBeLessThanOrEqual(1000);
  });
});
