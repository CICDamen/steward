import type { StewardConfig } from "@steward/config";
import { buildReplyEnvelope, decideDraft, type EnvelopeReason, type DraftReason } from "@steward/policy";
import { formatInZone } from "@steward/shared";
import { z } from "zod";
import { ToolError, defineTool } from "../../registry.js";
import type { GmailApi, RawMessageMeta, RawThread } from "./adapters.js";
import type { DraftStore } from "./drafts.js";
import { toToolError } from "./errors.js";
import { bodyHash, encodeReply, headerOf, parseAddressList, plainTextOf, stripQuoted } from "./mime.js";
import { truncate } from "./text.js";

// The reply-drafting tools (add-reply-drafts): find threads that may need my reply, read one,
// draft a reply, and read the reply I sent. Every Gmail request goes through the mail guard.

const threadId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "a Gmail thread ID");
const messageId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "a Gmail message ID");

/** My addresses, lower-cased: steward's view of "me" in mail headers. */
export function myAddresses(config: StewardConfig): string[] {
  return config.owner.emails.map((e) => e.toLowerCase());
}

const isDraft = (m: RawMessageMeta) => (m.labelIds ?? []).includes("DRAFT");
const timeOf = (m: RawMessageMeta) => Number(m.internalDate ?? 0);

/** An automatic reply, such as an out-of-office message (RFC 3834 `Auto-Submitted: auto-replied`, or `X-Autoreply`). */
export function isAutoReply(m: RawMessageMeta): boolean {
  const submitted = headerOf(m.payload, "Auto-Submitted").trim().toLowerCase();
  return submitted.startsWith("auto-replied") || headerOf(m.payload, "X-Autoreply").trim() !== "";
}

/**
 * The thread's conversation, oldest first: no drafts and no automatic replies. An out-of-office reply
 * is neither an answer from me nor a message that asks me anything.
 */
export function sentMessages(thread: RawThread): RawMessageMeta[] {
  return (thread.messages ?? []).filter((m) => !isDraft(m) && !isAutoReply(m)).sort((a, b) => timeOf(a) - timeOf(b));
}

const intersects = (a: string[], b: string[]) => a.some((x) => b.includes(x));

/**
 * Whether text @-tags me: "@" or "+" directly before my name, first name or address, as Gmail writes
 * a mention. A bare address doesn't count: calendar mails and signatures name it without asking anything.
 */
export function tagsMe(text: string, name: string | undefined, me: string[]): boolean {
  const names = name ? [name.trim(), name.trim().split(/\s+/)[0]!] : [];
  return [...names, ...me].some((n) => {
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return n.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}._%-])[@+]${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
  });
}

/** Truncates body text to `max` characters, keeping line breaks. */
function truncateText(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

export function replyCandidatesTool(config: StewardConfig, api: GmailApi, now: () => number = Date.now) {
  const me = myAddresses(config);
  return defineTool({
    name: "gmail_reply_candidates",
    description:
      "Threads that may need my reply: the newest message arrived in the recent window, lists me in To or Cc, and isn't from me. " +
      "Per thread: IDs, sender, subject, time, whether I'm in To or only Cc, and whether the message @-tags me. Never message bodies. Read-only.",
    actionClass: "read",
    untrusted: true,
    input: z
      .object({
        windowHours: z.number().int().min(1).max(168).optional().describe(`Default ${config.drafts.windowHours}.`),
      })
      .strict(),
    handler: async (args) => {
      const hours = args.windowHours ?? config.drafts.windowHours;
      const since = now() - hours * 3_600_000;
      // Gmail's newer_than only takes days, so filter to the exact window afterwards.
      const q = `newer_than:${Math.ceil(hours / 24)}d {to:me cc:me} -in:sent -in:drafts -in:chats -in:spam -in:trash`;
      try {
        const refs = await api.searchMessageRefs(q, 100);
        const ids = [...new Set(refs.map((r) => r.threadId))].slice(0, 50);
        const threads = await Promise.all(ids.map((id) => api.getThread(id, "full")));
        const items = threads.flatMap((thread) => {
          const newest = sentMessages(thread).at(-1);
          if (!thread.id || !newest?.id || timeOf(newest) < since) return [];
          if (intersects(parseAddressList(headerOf(newest.payload, "From")), me)) return [];
          const inTo = intersects(parseAddressList(headerOf(newest.payload, "To")), me);
          const inCc = intersects(parseAddressList(headerOf(newest.payload, "Cc")), me);
          if (!inTo && !inCc) return [];
          return [
            {
              t: timeOf(newest),
              threadId: thread.id,
              newestMessageId: newest.id,
              from: truncate(headerOf(newest.payload, "From"), 200),
              subject: truncate(headerOf(newest.payload, "Subject"), 300) || "(no subject)",
              receivedAt: formatInZone(timeOf(newest), config.timezone),
              addressedAs: inTo ? ("to" as const) : ("cc" as const),
              tagsMe: tagsMe(stripQuoted(plainTextOf(newest.payload)), config.owner.name, me),
            },
          ];
        });
        items.sort((a, b) => b.t - a.t);
        return { windowHours: hours, items: items.map(({ t: _t, ...rest }) => rest) };
      } catch (e) {
        throw toToolError(e);
      }
    },
  });
}

export function threadReadTool(config: StewardConfig, api: GmailApi, now: () => number = Date.now) {
  const me = myAddresses(config);
  return defineTool({
    name: "gmail_thread",
    description:
      "The messages of one thread, oldest first, as plain text with quoted earlier text removed where detectable: sender, recipients, time and body. " +
      "No attachments. Use a thread ID from gmail_reply_candidates. Read-only.",
    actionClass: "read",
    untrusted: true,
    input: z.object({ threadId }).strict(),
    handler: async (args) => {
      try {
        const meta = await api.getThread(args.threadId, "metadata");
        const newest = sentMessages(meta).at(-1);
        if (!newest || timeOf(newest) < now() - config.drafts.threadMaxAgeDays * 86_400_000) {
          throw new ToolError("thread_too_old", `Only threads with a message in the last ${config.drafts.threadMaxAgeDays} days can be read.`);
        }
        const thread = await api.getThread(args.threadId, "full");
        const messages = sentMessages(thread).map((m) => ({
          messageId: m.id ?? "",
          from: truncate(headerOf(m.payload, "From"), 200),
          to: truncate(headerOf(m.payload, "To"), 500),
          cc: truncate(headerOf(m.payload, "Cc"), 500),
          time: formatInZone(timeOf(m), config.timezone),
          fromMe: intersects(parseAddressList(headerOf(m.payload, "From")), me),
          text: truncateText(stripQuoted(plainTextOf(m.payload)), config.drafts.bodyMaxChars),
        }));
        return { threadId: args.threadId, subject: truncate(headerOf(thread.messages?.[0]?.payload, "Subject"), 300), messages };
      } catch (e) {
        throw toToolError(e);
      }
    },
  });
}

const ENVELOPE_SKIP: Record<Exclude<EnvelopeReason, "ok">, string> = {
  no_recipients: "no one to reply to",
  malformed_headers: "malformed headers",
};

const DRAFT_SKIP: Record<Exclude<DraftReason, "ok">, string> = {
  already_drafted: "already drafted",
  edited: "you're editing a draft",
  other_draft: "another draft exists in this thread",
};

/** Gmail's link that opens a draft in the web app. */
export function draftLink(draftMessageId: string): string {
  return `https://mail.google.com/mail/u/0/#drafts?compose=${draftMessageId}`;
}

export function draftReplyTool(config: StewardConfig, api: GmailApi, store: DraftStore) {
  const me = myAddresses(config);
  const draftsBySession = new Map<string, number>();
  return defineTool({
    name: "gmail_draft_reply",
    description:
      "Writes a reply draft in a thread, answering its newest message. You give only the body text; recipients (reply-all), subject " +
      "and thread headers come from the thread itself. The draft stays in my Drafts folder until I send it: this tool cannot send. " +
      `At most ${config.drafts.maxPerRun} drafts per run. Returns created, replaced or skipped with a reason, and a link to the draft.`,
    actionClass: "write_internal",
    untrusted: false,
    outboundCapable: false,
    input: z
      .object({
        threadId,
        answersMessageId: messageId.describe("The newest message's ID, from gmail_reply_candidates or gmail_thread."),
        body: z.string().min(1).max(20_000).describe("The reply's plain-text body, without the quoted thread."),
      })
      .strict(),
    handler: async (args, ctx) => {
      const used = draftsBySession.get(ctx.sessionId) ?? 0;
      if (used >= config.drafts.maxPerRun) return { outcome: "skipped" as const, reason: "cap reached" };
      try {
        const thread = await api.getThread(args.threadId, "metadata");
        const newest = sentMessages(thread).at(-1);
        if (!newest || newest.id !== args.answersMessageId) return { outcome: "skipped" as const, reason: "thread changed" };

        const envelope = buildReplyEnvelope(
          {
            threadId: args.threadId,
            messageId: headerOf(newest.payload, "Message-ID"),
            references: headerOf(newest.payload, "References"),
            subject: headerOf(newest.payload, "Subject"),
            from: parseAddressList(headerOf(newest.payload, "From")),
            replyTo: parseAddressList(headerOf(newest.payload, "Reply-To")),
            to: parseAddressList(headerOf(newest.payload, "To")),
            cc: parseAddressList(headerOf(newest.payload, "Cc")),
          },
          me,
        );
        if (!envelope.ok) return { outcome: "skipped" as const, reason: ENVELOPE_SKIP[envelope.reason as Exclude<EnvelopeReason, "ok">] };

        const record = store.record(args.threadId);
        const inThread = (await api.listDrafts()).filter((d) => d.threadId === args.threadId);
        const recorded = record.exists ? inThread.find((d) => d.id === record.draftId) : undefined;
        const recordedDraftHash = recorded ? bodyHash(plainTextOf((await api.getDraftMessage(recorded.id)).payload)) : "";
        const decision = decideDraft(record, {
          newestMessageId: newest.id,
          recordedDraftExists: recorded !== undefined,
          recordedDraftHash,
          otherDraftInThread: inThread.some((d) => d.id !== recorded?.id),
        });
        if (decision.action === "skip") {
          return { outcome: "skipped" as const, reason: DRAFT_SKIP[decision.reason as Exclude<DraftReason, "ok">] };
        }

        const raw = encodeReply(envelope, args.body);
        const written =
          decision.action === "replace"
            ? await api.updateDraft(decision.draftId, raw, args.threadId)
            : await api.createDraft(raw, args.threadId);
        store.save({ threadId: args.threadId, answeredMessageId: newest.id, draftId: written.id, contentHash: bodyHash(args.body) });
        draftsBySession.set(ctx.sessionId, used + 1);
        return {
          outcome: decision.action === "replace" ? ("replaced" as const) : ("created" as const),
          link: draftLink(written.messageId),
        };
      } catch (e) {
        throw toToolError(e);
      }
    },
  });
}

export function sentReplyTool(config: StewardConfig, api: GmailApi, store: DraftStore) {
  const me = myAddresses(config);
  return defineTool({
    name: "gmail_sent_reply",
    description:
      "For a thread with a steward draft: the text of the first reply I sent after the message the draft answered, with quoted text " +
      "removed, or that I haven't replied yet. Returns only my own message. Read-only.",
    actionClass: "read",
    untrusted: true,
    input: z.object({ threadId }).strict(),
    handler: async (args) => {
      const record = store.get(args.threadId);
      if (!record) throw new ToolError("no_steward_draft", "steward has no draft in this thread.");
      try {
        const messages = sentMessages(await api.getThread(args.threadId, "full"));
        const answered = messages.findIndex((m) => m.id === record.answeredMessageId);
        const reply = messages
          .slice(answered + 1)
          .find((m) => intersects(parseAddressList(headerOf(m.payload, "From")), me));
        if (answered < 0 || !reply) return { replied: false as const };
        store.markResolved(args.threadId);
        return {
          replied: true as const,
          sentAt: formatInZone(timeOf(reply), config.timezone),
          text: truncateText(stripQuoted(plainTextOf(reply.payload)), config.drafts.bodyMaxChars),
        };
      } catch (e) {
        throw toToolError(e);
      }
    },
  });
}
