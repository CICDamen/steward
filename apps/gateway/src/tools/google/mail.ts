import type { StewardConfig } from "@steward/config";
import { formatInZone } from "@steward/shared";
import { z } from "zod";
import { defineTool } from "../../registry.js";
import type { GmailApi, RawMessageMeta } from "./adapters.js";
import { toToolError } from "./errors.js";
import { truncate } from "./text.js";

export interface MailItem {
  from: string;
  subject: string;
  receivedAt: string;
  snippet: string;
  /** The thread's ID, to refer back to this item. */
  ref: string;
  /** Opens the thread in Gmail. */
  link: string | null;
}

export const threadLink = (threadId: string) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;

function header(m: RawMessageMeta, name: string): string {
  return m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

export function mailTool(config: StewardConfig, api: GmailApi, now: () => number = Date.now) {
  const { windowHours: defHours, maxItems: defMax } = config.google.mail;
  return defineTool({
    name: "gmail_recent_important",
    description:
      "Unread Inbox mail marked Important from the recent window: sender, subject, time and Gmail's snippet. Never message bodies. Read-only.",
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
      // Gmail's newer_than only takes days, so filter to the exact window afterwards.
      const q = `is:unread is:important in:inbox newer_than:${Math.ceil(hours / 24)}d`;
      try {
        const ids = await api.searchIds(q, max);
        const metas = await Promise.all(ids.map((id) => api.getMetadata(id)));
        const items: (MailItem & { t: number })[] = metas
          .map((m) => ({ m, t: Number(m.internalDate ?? 0) }))
          .filter(({ t }) => t >= since)
          .map(({ m, t }) => ({
            t,
            from: truncate(header(m, "From"), 200),
            subject: truncate(header(m, "Subject"), 300) || "(no subject)",
            receivedAt: formatInZone(t, config.timezone),
            snippet: truncate(m.snippet, 300),
            ref: m.threadId ?? "",
            link: m.threadId ? threadLink(m.threadId) : null,
          }));
        items.sort((a, b) => b.t - a.t);
        return { windowHours: hours, items: items.slice(0, max).map(({ t: _t, ...rest }) => rest) };
      } catch (e) {
        throw toToolError(e);
      }
    },
  });
}
