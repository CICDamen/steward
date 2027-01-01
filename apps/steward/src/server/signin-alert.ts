import type { DB } from "./db.js";
import type { GatewayClient, PushTemplate } from "./gateway.js";

/** What one check of a sign-in found: it worked, the sign-in is gone, or it failed for another reason. */
export type SigninCheck = "ok" | "expired" | "other";

export interface SigninAlert {
  /** Pushes once when the sign-in is gone, and arms again after a check that works. */
  observe(check: SigninCheck): Promise<void>;
}

export interface SigninAlertOptions {
  db: DB;
  gateway: Pick<GatewayClient, "sendPush">;
  /** The `preferences` row that marks the alert as sent; one per service, so each arms on its own. */
  key: string;
  template: PushTemplate;
  /** Names the service in log lines, e.g. "google sign-in". */
  name: string;
  log?: (m: string) => void;
  now?: () => number;
}

/**
 * A "needs a new sign-in" alert. Plain code, no model. The row in `preferences` is claimed before the push
 * is sent, so two checks failing together push once; a push that can't be sent gives the row back.
 */
export function createSigninAlert(opts: SigninAlertOptions): SigninAlert {
  const { db, gateway, key, template, name } = opts;
  const log = opts.log ?? console.error;
  const now = opts.now ?? Date.now;
  const claim = db.prepare("INSERT INTO preferences (key, value, updated_at) VALUES (?, 'sent', ?) ON CONFLICT (key) DO NOTHING");
  const release = db.prepare("DELETE FROM preferences WHERE key = ?");
  return {
    async observe(check) {
      if (check === "ok") {
        release.run(key);
        return;
      }
      if (check !== "expired") return;
      if (claim.run(key, now()).changes === 0) return;
      if (await gateway.sendPush(template)) {
        log(`${name}: expired, notification sent`);
      } else {
        release.run(key);
        log(`${name}: expired, notification failed; trying again at the next check`);
      }
    },
  };
}
