import type { StewardConfig } from "@steward/config";
import { formatInZone } from "@steward/shared";
import { z } from "zod";
import { defineTool } from "../../registry.js";
import type { ChatApi, RawChatMessage } from "./adapters.js";
import { mentions, spaceLink } from "./chat.js";
import { toToolError } from "./errors.js";
import { truncate } from "./text.js";

/** Messages of a conversation given as context, newest included. */
const CONTEXT = 10;
const TEXT_MAX = 1000;

export interface ChatCandidate {
  /** The newest message's resource name. */
  ref: string;
  /** The direct message's space, or the thread in a shared space. */
  conversationId: string;
  sender: string;
  space: string;
  time: string;
  link: string;
  /** Oldest first. */
  messages: { sender: string; mine: boolean; time: string; text: string }[];
}

/**
 * Conversations that may need a reply from me: direct messages where someone else wrote last, and
 * threads in shared spaces that mention me after my own last message. Messages from apps don't count.
 */
export function chatReplyCandidatesTool(config: StewardConfig, api: ChatApi, now: () => number = Date.now) {
  const { selfUserId, maxItems } = config.google.chat;
  return defineTool({
    name: "chat_reply_candidates",
    description:
      "Recent Google Chat conversations where someone else wrote last and I'm addressed: direct messages, and threads that @mention me. Each has its latest messages. Read-only.",
    actionClass: "read",
    untrusted: true,
    input: z.object({}).strict(),
    handler: async () => {
      // Without my own ID, my messages can't be told from other people's.
      if (!selfUserId) return { selfKnown: false, items: [] };
      const since = now() - config.drafts.windowHours * 3_600_000;
      const found: (ChatCandidate & { t: number })[] = [];
      try {
        const spaces = (await api.listSpaces()).filter((s) => s.name && (!s.lastActiveTime || Date.parse(s.lastActiveTime) >= since));
        for (const space of spaces) {
          const direct = space.spaceType === "DIRECT_MESSAGE";
          const conversations = new Map<string, RawChatMessage[]>();
          for (const m of await api.listMessagesSince(space.name!, new Date(since).toISOString(), 100)) {
            if (!m.name || Number.isNaN(Date.parse(m.createTime ?? ""))) continue;
            const id = direct ? space.name! : (m.thread?.name ?? m.name);
            conversations.set(id, [...(conversations.get(id) ?? []), m]);
          }
          for (const [conversationId, unsorted] of conversations) {
            const all = unsorted.sort((a, b) => Date.parse(a.createTime!) - Date.parse(b.createTime!));
            const newest = all.at(-1)!;
            const mine = (m: RawChatMessage) => m.sender?.name === selfUserId;
            if (mine(newest) || newest.sender?.type === "BOT") continue;
            const sinceMine = all.slice(all.findLastIndex(mine) + 1);
            if (!direct && !sinceMine.some((m) => mentions(m, selfUserId))) continue;
            const name = (m: RawChatMessage) => m.sender?.displayName || m.sender?.name || "unknown";
            const at = (m: RawChatMessage) => formatInZone(Date.parse(m.createTime!), config.timezone);
            found.push({
              t: Date.parse(newest.createTime!),
              ref: newest.name!,
              conversationId,
              sender: name(newest),
              space: space.displayName || (direct ? "Direct message" : "Unnamed space"),
              time: at(newest),
              link: spaceLink(space),
              messages: all.slice(-CONTEXT).map((m) => ({ sender: name(m), mine: mine(m), time: at(m), text: truncate(m.text, TEXT_MAX) })),
            });
          }
        }
      } catch (e) {
        throw toToolError(e);
      }
      found.sort((a, b) => b.t - a.t);
      return { selfKnown: true, items: found.slice(0, maxItems).map(({ t: _t, ...c }) => c) };
    },
  });
}
