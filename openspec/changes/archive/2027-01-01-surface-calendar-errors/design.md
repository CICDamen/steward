# Design

## Context

- A failed gateway call reaches steward as `{ ok: false, message }`. For a tool error, the gateway's executor formats the message as `<category>: <text>` (`apps/gateway/src/executor.ts`). The steward client adds two messages of its own: `gateway unreachable: …` and `STEWARD_APP_TOKEN is not set` (`apps/steward/src/server/gateway.ts`).
- `time-blocks.ts` reduces every failure to `null` / `false` / `"write_error"`, and `conflicts.ts` to `"calendar_error"`. The message is lost at that point.
- Atlas sync already handles this: it takes the category from the message with `/^([a-z_]+):/`, stores it as the `atlas_sync` job detail, and maps it to a message on the Tasks page (`ATLAS_PROBLEM`). This change follows the same pattern.
- Push templates are compiled into the gateway (`TEMPLATES` in `apps/gateway/src/push.ts`). steward only sends a template id.
- The conflict check runs every 30 minutes, 06:00–22:30. The time-block check runs on its own schedule and after task edits, and only when time blocking is enabled.

## Goals / Non-Goals

**Goals:**
- One shared way to turn a failed gateway message into a known reason code, used by both scheduled calendar jobs.
- The reason survives in three places: the job record, the time-block status served to the Tasks page, and the log.
- At most one `google_signin` push per period of expired access, even when both jobs fail at the same moment.

**Non-Goals:**
- Alerts for Atlas sign-in or for failures inside agent runs (brief, drafts, chat). Only the two plain-code calendar jobs trigger the alert.
- Automatic re-authorization. Google's sign-in needs a browser and the human. This change only makes the need visible sooner.
- Showing a banner for the conflict check. It has no page banner today, and its cause is visible on the Activity page.

## Decisions

### 1. Reason codes come from a small shared helper

`calendarFailure(message): CalendarFailure | null` lives in a new `apps/steward/src/server/calendar-failure.ts`. It returns:

| Message | Code |
|---|---|
| `auth_expired: …` | `auth_expired` |
| `permission_denied: …` | `permission_denied` |
| `rate_limited: …` | `rate_limited` |
| `unavailable: …` | `unavailable` |
| `gateway unreachable: …` | `gateway_unreachable` |
| `STEWARD_APP_TOKEN is not set` | `app_token_missing` |
| anything else (incl. a malformed result) | `null` |

An allowlist, rather than passing through any `<word>:` prefix, keeps job details a closed set of codes: no gateway text reaches the database or the UI.

*Alternative:* reuse the Atlas `errorCode` helper. Rejected: it maps unknown errors to `unavailable` and knows only Atlas's codes.

### 2. Job detail is `<outcome>:<reason>`

`time_blocks` and `conflict_check` job details become e.g. `calendar_error:auth_expired`. They stay `calendar_error` or `write_error` when the reason is unknown. `reasonText` in `audit-reasons.ts` renders a compound code as both parts in words: "Calendar couldn't be read: Google or Atlas needs a new sign-in". `Overview.tsx` already takes the last `:` segment, so it shows the cause.

*Alternative:* store only the reason, as Atlas does. Rejected: losing the read-versus-write distinction matters for time blocks, where `write_error` means changes are still waiting to be sent.

### 3. Time-block status carries the reason

`createTimeBlocks` keeps `last = { outcome, reason, notes }`, and `status()` returns `{ outcome, reason, tasks }`. To fill the reason:
- `readCalendar` returns `{ ok: false, reason }` instead of `null`.
- `takeOverMyChanges` returns the reason instead of `false`.
- `send` returns `{ outcome: "write_error", reason }`.

`sync()` keeps returning `BlocksOutcome`. A new `lastReason()` accessor (or the status) feeds the job detail, so callers such as the tasks routes and tests don't change shape.

On the web, `TimeBlockStatus` gains `reason: CalendarFailure | null`. `Tasks.tsx` shows `BLOCKS_REASON[reason]` when there is one, and `BLOCKS_PROBLEM[outcome]` otherwise. The reason messages apply to `write_error` too: an expired sign-in while writing gets the same advice.

### 4. The sign-in alert lives in steward, keyed in `preferences`

A new `createGoogleSigninAlert({ db, gateway, log })` returns `observe(read: { ok: true } | { ok: false; reason })`:
- **Read failed with `auth_expired`:** `INSERT INTO preferences (key, value, updated_at) VALUES ('google_signin_alerted', …) ON CONFLICT DO NOTHING`. Only the caller whose insert changed a row sends `google_signin`. If the send fails, it deletes the row so the next failing read retries. The atomic insert prevents a double push when both jobs fail together.
- **Read succeeded:** delete the row.
- **Any other failure:** no change.

`index.ts` calls `observe` from the two job wrappers, after the run:
- **Conflict check:** success when `status === "ok"`.
- **Time blocks:** the read succeeded unless the outcome is `calendar_error`. A `write_error` still proves Google access works for reads.

*Alternative:* detect `auth_expired` in the gateway's executor, which sees every Google call, agent runs included. Rejected: it would put notification state and side effects in the security boundary, and Atlas shares the `auth_expired` category there. The conflict check runs every 30 minutes during the day, which is soon enough.

### 5. Template and destination

`google_signin: { title: "steward", body: "Google needs a new sign-in", url: "/settings" }` is added to the gateway's `TEMPLATES`, and to `PushTemplate` in steward. Settings is where notifications and integrations live; there's no dedicated sign-in page.

## Risks / Trade-offs

- [Access expires overnight, and the conflict check doesn't run 22:30–06:00] → The alert arrives at 06:00 at the latest, or earlier if a time-block check runs. That's acceptable.
- [The flag is left set if the alert row survives a re-sign-in with no scheduled read afterwards] → The first successful read clears it. Both jobs run at least every 30 minutes during the day.
- [`permission_denied` (missing scope) also needs a new sign-in, but doesn't push] → The banner covers it. It usually appears right after a config change, when I'm looking at the app anyway. This keeps the push to one unambiguous cause.
- [The gateway changes its message format] → `calendarFailure` returns `null`, and the UI falls back to today's general message. Unit tests pin the formats from `executor.ts` and `gateway.ts`.

## Migration Plan

- No schema change. The gateway and steward deploy together, as usual. If steward is deployed first, the new template isn't known yet, so `sendPush("google_signin")` fails and is retried at the next check. Deploy the gateway first, or together.
- Rollback: revert both. The leftover `google_signin_alerted` preference row is harmless.
