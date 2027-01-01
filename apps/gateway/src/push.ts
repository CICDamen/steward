import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, type DB } from "./db.js";

/**
 * The only notifications steward can send. Text is compiled in, so a push can never carry
 * event titles, names, senders, subjects or model output.
 */
export const TEMPLATES = {
  brief_ready: { title: "steward", body: "Your morning brief is ready", url: "/brief/today" },
  drafts_ready: { title: "steward", body: "New reply drafts are ready", url: "/drafts/latest" },
  calendar_conflict: { title: "steward", body: "You have overlapping events today", url: "/conflicts" },
  google_signin: { title: "steward", body: "Google needs a new sign-in", url: "/settings" },
  atlas_signin: { title: "steward", body: "Atlas needs a new sign-in", url: "/tasks" },
  test: { title: "steward", body: "Notifications are working", url: "/settings" },
} as const;
export type TemplateId = keyof typeof TEMPLATES;
export const TEMPLATE_IDS = Object.keys(TEMPLATES) as [TemplateId, ...TemplateId[]];

/** Push services the gateway will deliver to; anything else is refused at subscribe time. */
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

export function isPushServiceUrl(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/).max(256);
export const SubscriptionInput = z.strictObject({
  endpoint: z.string().max(2048).refine(isPushServiceUrl, "not a known push service URL"),
  // Browsers include expirationTime in PushSubscription.toJSON(); accepted and ignored.
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({ p256dh: b64url, auth: b64url }),
});
export type SubscriptionInput = z.infer<typeof SubscriptionInput>;
export const SendInput = z.strictObject({ template: z.enum(TEMPLATE_IDS) });

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
/** Delivers one encrypted payload. Rejects with an object carrying `statusCode` on HTTP failure. */
export type PushSender = (sub: StoredSubscription, payload: string) => Promise<unknown>;

export interface DeviceInfo {
  id: string;
  service: string;
  createdAt: string;
}
export interface SendReport {
  template: TemplateId;
  sent: number;
  removed: number;
  failed: number;
}

export interface PushService {
  subscribe(input: SubscriptionInput): DeviceInfo;
  list(): DeviceInfo[];
  remove(id: string): boolean;
  send(template: TemplateId): Promise<SendReport>;
}

interface Row {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

const device = (r: Pick<Row, "id" | "endpoint" | "created_at">): DeviceInfo => ({
  id: r.id,
  service: new URL(r.endpoint).hostname,
  createdAt: r.created_at,
});

export function createPushService(opts: { db: DB; sender: PushSender; now?: () => Date }): PushService {
  const { db, sender } = opts;
  const now = opts.now ?? (() => new Date());
  return {
    subscribe(input) {
      const existing = db.prepare("SELECT id, created_at FROM push_subscriptions WHERE endpoint = ?").get(input.endpoint) as
        | Pick<Row, "id" | "created_at">
        | undefined;
      if (existing) {
        // Same browser re-subscribing: keep the id, refresh the keys.
        db.prepare("UPDATE push_subscriptions SET p256dh = ?, auth = ? WHERE id = ?").run(
          input.keys.p256dh,
          input.keys.auth,
          existing.id,
        );
        return device({ ...existing, endpoint: input.endpoint });
      }
      const row = { id: randomUUID(), endpoint: input.endpoint, created_at: now().toISOString() };
      db.prepare("INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)").run(
        row.id,
        row.endpoint,
        input.keys.p256dh,
        input.keys.auth,
        row.created_at,
      );
      audit(db, { kind: "push_subscribed", detail: device(row).service });
      return device(row);
    },
    list() {
      return (db.prepare("SELECT id, endpoint, created_at FROM push_subscriptions ORDER BY created_at").all() as Row[]).map(device);
    },
    remove(id) {
      const n = db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id).changes;
      if (n > 0) audit(db, { kind: "push_unsubscribed", detail: id });
      return n > 0;
    },
    async send(template) {
      const payload = JSON.stringify({ template, ...TEMPLATES[template] });
      const rows = db.prepare("SELECT * FROM push_subscriptions").all() as Row[];
      const report: SendReport = { template, sent: 0, removed: 0, failed: 0 };
      await Promise.all(
        rows.map(async (r) => {
          try {
            await sender({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload);
            report.sent++;
          } catch (e) {
            const status = (e as { statusCode?: unknown } | null)?.statusCode;
            if (status === 404 || status === 410) {
              db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(r.id);
              report.removed++;
            } else {
              report.failed++;
            }
          }
        }),
      );
      audit(db, {
        kind: "push_sent",
        detail: `${template} sent=${report.sent} removed=${report.removed} failed=${report.failed}`,
      });
      return report;
    },
  };
}
