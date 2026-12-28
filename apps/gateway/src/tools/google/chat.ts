import type { StewardConfig } from "@steward/config";
import { formatInZone } from "@steward/shared";
import { z } from "zod";
import { defineTool } from "../../registry.js";
import type { ChatApi, RawChatMessage, RawSpace } from "./adapters.js";
import { toToolError } from "./errors.js";
import { truncate } from "./text.js";

export interface ChatItem {
  sender: string;
  space: string;
  direct: boolean;
  time: string;
  text: string;
  unread: boolean;
  mentionsMe: boolean;
  /** The message's resource name, to refer back to this item. */
  ref: string;
  /** Opens the conversation in Google Chat. */
  link: string;
}

/** Google's own address for a space, or the usual one when it gives none. */
export function spaceLink(space: RawSpace): string {
  if (space.spaceUri?.startsWith("https://chat.google.com/")) return space.spaceUri;
  const id = encodeURIComponent((space.name ?? "").replace(/^spaces\//, ""));
  return `https://chat.google.com/${space.spaceType === "DIRECT_MESSAGE" ? "dm" : "room"}/${id}`;
}

export function mentions(m: RawChatMessage, selfUserId: string | undefined): boolean {
  if (!selfUserId) return false;
  return (m.annotations ?? []).some((a) => a.type === "USER_MENTION" && a.userMention?.user?.name === selfUserId);
}

export function chatTool(config: StewardConfig, api: ChatApi, now: () => number = Date.now) {
  const { windowHours: defHours, maxItems: defMax, textMaxChars, selfUserId } = config.google.chat;
  return defineTool({
    name: "chat_recent_mentions",
    description:
      "Google Chat messages from the recent window that need me: unread direct messages and messages that @mention me. Read-only.",
    actionClass: "read",
    untrusted: true,
    input: z
      .object({
        windowHours: z.number().int().min(1).max(168).optional().describe(`Default ${defHours}.`),
        maxItems: z.number().int().min(1).max(defMax).optional().describe(`Default and maximum ${defMax}.`),
      })
      .strict(),
    handler: async (args) => {
      const hours = args.windowHours ?? defHours;
      const max = args.maxItems ?? defMax;
      const since = now() - hours * 3_600_000;
      const sinceIso = new Date(since).toISOString();
      const items: (ChatItem & { t: number })[] = [];
      try {
        const spaces = (await api.listSpaces()).filter(
          (s: RawSpace) => !s.lastActiveTime || Date.parse(s.lastActiveTime) >= since,
        );
        for (const space of spaces) {
          if (!space.name) continue;
          const direct = space.spaceType === "DIRECT_MESSAGE";
          const lastRead = await api.lastReadTime(space.name);
          const lastReadMs = lastRead ? Date.parse(lastRead) : 0;
          for (const m of await api.listMessagesSince(space.name, sinceIso, 50)) {
            const t = Date.parse(m.createTime ?? "");
            if (Number.isNaN(t) || t < since) continue;
            if (selfUserId && m.sender?.name === selfUserId) continue; // my own messages
            const unread = t > lastReadMs;
            const mentionsMe = mentions(m, selfUserId);
            if (!((direct && unread) || mentionsMe)) continue;
            items.push({
              t,
              sender: m.sender?.displayName || m.sender?.name || "unknown",
              space: space.displayName || (direct ? "Direct message" : "Unnamed space"),
              direct,
              time: formatInZone(t, config.timezone),
              text: truncate(m.text, textMaxChars),
              unread,
              mentionsMe,
              ref: m.name ?? "",
              link: spaceLink(space),
            });
          }
        }
      } catch (e) {
        throw toToolError(e);
      }
      items.sort((a, b) => b.t - a.t);
      return {
        windowHours: hours,
        mentionDetection: selfUserId ? "on" : "off (google.chat.selfUserId not set)",
        items: items.slice(0, max).map(({ t: _t, ...rest }) => rest),
      };
    },
  });
}
