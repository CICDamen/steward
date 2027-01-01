import { z } from "zod";

/** True when `tz` is an IANA time zone known to this runtime's Intl data. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected HH:MM (24h)");

export const AUTH_MODES = ["oauth", "api_key", "bedrock", "vertex"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

const hostname = z
  .string()
  .regex(/^[a-z0-9.-]+$/i, "expected a bare hostname (no scheme, port or path)");

export const configSchema = z
  .object({
    timezone: z
      .string()
      .default("Europe/Amsterdam")
      .refine(isValidTimeZone, { message: "unknown IANA time zone" }),
    brief: z
      .object({
        time: hhmm.default("07:00"),
        catchUpCutoff: hhmm.default("12:00"),
        retries: z.number().int().min(0).max(10).default(3),
        /** Window searched for the brief's first free block. */
        workdayStart: hhmm.default("08:00"),
        workdayEnd: hhmm.default("18:00"),
        freeBlockMinutes: z.number().int().min(15).max(480).default(60),
      })
      .prefault({}),
    conflicts: z
      .object({
        schedule: z.string().min(1).default("*/30 6-22 * * *"),
      })
      .prefault({}),
    retention: z
      .object({
        chatDays: z.number().int().min(1).default(90),
        /** Agent session transcripts of chats and briefs; a value above chatDays acts as chatDays. */
        transcriptDays: z.number().int().min(1).default(14),
      })
      .prefault({}),
    model: z
      .object({
        id: z.string().min(1).default("claude-sonnet-5-5"),
        auth: z.enum(AUTH_MODES).default("oauth"),
        /** Required for bedrock/vertex: hosts the egress proxy may tunnel to. */
        providerHosts: z.array(hostname).default([]),
      })
      .prefault({}),
    google: z
      .object({
        calendars: z.array(z.string().min(1)).min(1).default(["primary"]),
        calendarMaxWindowDays: z.number().int().min(1).max(60).default(14),
        descriptionMaxChars: z.number().int().min(0).default(500),
        mail: z
          .object({
            windowHours: z.number().int().min(1).max(168).default(24),
            maxItems: z.number().int().min(1).max(50).default(15),
          })
          .prefault({}),
        chat: z
          .object({
            enabled: z.boolean().default(true),
            windowHours: z.number().int().min(1).max(168).default(24),
            maxItems: z.number().int().min(1).max(100).default(20),
            textMaxChars: z.number().int().min(0).default(300),
            /** Chat user resource name of the account owner (users/<google id>), for @mention detection. */
            selfUserId: z
              .string()
              .regex(/^users\/[0-9]+$/, "expected users/<numeric id>")
              .optional(),
          })
          .prefault({}),
      })
      .prefault({}),
    /** Who steward works for, so the agent recognises my own mail, invites and notifications. */
    owner: z
      .object({
        name: z.string().min(1).optional(),
        /** Usually supplied by STEWARD_OWNER_EMAILS (a Secret) to keep addresses out of Git. */
        emails: z.array(z.email()).default([]),
      })
      .prefault({}),
    /** Scheduled reply drafting (add-reply-drafts). Drafts only: steward never sends. */
    drafts: z
      .object({
        enabled: z.boolean().default(false),
        /** Also write replies for Google Chat, kept in steward for me to paste. Needs google.chat. */
        chat: z.boolean().default(true),
        /** Local times on weekdays (Mon–Fri) in `timezone`. */
        times: z.array(hhmm).min(1).default(["08:30", "12:30", "16:30"]),
        /** Candidate threads: newest message within this window. */
        windowHours: z.number().int().min(1).max(168).default(24),
        maxPerRun: z.number().int().min(1).max(20).default(5),
        /** Example pairs (steward's draft, what I sent) given to the drafting run. */
        examplesInPrompt: z.number().int().min(0).max(20).default(5),
        /** The thread read tool refuses threads whose newest message is older than this. */
        threadMaxAgeDays: z.number().int().min(1).max(60).default(14),
        /** Plain-text body length per message returned by the thread read tool. */
        bodyMaxChars: z.number().int().min(200).max(20000).default(4000),
        /** Retention of run summaries, draft bodies, example pairs and rejected proposals. */
        retentionDays: z.number().int().min(1).default(90),
      })
      .prefault({}),
    /** Where I open steward, e.g. https://steward.example.com. Used in links back to it, such as in a time block. */
    publicUrl: z.url({ protocol: /^https?$/ }).optional(),
    /** Private calendar events for tasks I choose (add-task-management). Off: no calendar write tool exists. */
    timeBlocks: z
      .object({
        enabled: z.boolean().default(false),
        /** Working days, 1 (Monday) to 7 (Sunday). */
        days: z.array(z.number().int().min(1).max(7)).min(1).default([1, 2, 3, 4, 5]),
        /** Working hours in `timezone`. Blocks stay inside them. */
        start: hhmm.default("09:00"),
        end: hhmm.default("17:30"),
        /** How many working days ahead blocks may be placed. */
        horizonDays: z.number().int().min(1).max(30).default(10),
        /** Longer tasks are split into blocks of at most this many minutes. */
        maxBlockMinutes: z.number().int().min(60).max(480).default(120),
      })
      .prefault({}),
    /** Atlas sync (add-atlas-sync): my Atlas tasks in steward, through app-only gateway tools. Off: no Atlas tool exists. */
    atlas: z
      .object({
        enabled: z.boolean().default(false),
        /** Atlas's MCP address. Usually supplied by STEWARD_ATLAS_URL (a Secret), never kept in this repo. */
        url: z.url({ protocol: /^https$/ }).optional(),
        /** Local times on weekdays (Mon–Fri) in `timezone` for the scheduled sync. Each sync refreshes the sign-in, so keep it sparse. */
        syncTimes: z.array(hhmm).min(1).default(["09:00", "13:00", "17:00"]),
      })
      .prefault({}),
    approvals: z
      .object({
        ttlSeconds: z.number().int().min(1).default(600),
      })
      .prefault({}),
    gateway: z.object({
      /** Base URL of the gateway's MCP + internal API, e.g. http://gateway:8080 */
      url: z.url(),
      /** Egress CONNECT proxy for the agent, e.g. http://gateway:3128 */
      proxyUrl: z.url(),
    }),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.drafts.enabled && cfg.owner.emails.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["owner", "emails"],
        message: "reply drafting needs my addresses (owner.emails or STEWARD_OWNER_EMAILS) to tell my mail from others'",
      });
    }
    if (cfg.atlas.enabled && !cfg.atlas.url) {
      ctx.addIssue({ code: "custom", path: ["atlas", "url"], message: "Atlas sync needs atlas.url or STEWARD_ATLAS_URL, Atlas's MCP address" });
    }
    if (cfg.timeBlocks.end <= cfg.timeBlocks.start) {
      ctx.addIssue({ code: "custom", path: ["timeBlocks", "end"], message: "must be later than timeBlocks.start" });
    }
    if ((cfg.model.auth === "bedrock" || cfg.model.auth === "vertex") && cfg.model.providerHosts.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["model", "providerHosts"],
        message: `auth mode "${cfg.model.auth}" requires model.providerHosts`,
      });
    }
  });

export type StewardConfig = z.infer<typeof configSchema>;
