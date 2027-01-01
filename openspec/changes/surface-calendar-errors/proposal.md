# Proposal

## Why

When Google access stops working, steward says only "Your calendar couldn't be read" on the Tasks page. It never says why, and nothing tells me until I open the page. The gateway already knows the cause (for example `auth_expired`), but the time-block check throws that answer away. A Google sign-in that expired, for instance because the OAuth app is in Testing mode and its refresh token lasts 7 days, can then go unnoticed for days. Meanwhile briefs, conflict alerts and time blocks quietly stop working.

## What Changes

- The time-block check keeps the gateway's error category when it can't read or change the calendar: `auth_expired`, `permission_denied`, `rate_limited`, `unavailable`, gateway unreachable, or the app token missing.
- The `time_blocks` and `conflict_check` job records carry that reason next to the existing code (e.g. `calendar_error:auth_expired`). The Activity page shows it in words.
- The Tasks page banner names the cause and what to do. For example: "Google needs a new sign-in. Run auth:google and update the gateway-google Secret." The message is chosen by reason, with the current generic text kept as the fallback.
- A new fixed push template `google_signin`: "Google needs a new sign-in". It is sent once when a scheduled calendar read (time-block check or conflict check) finds Google access expired, and not again until a later scheduled read succeeds.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `proactive-notifications`: adds the `google_signin` template to the fixed template list, and a requirement for when it is sent and how repeats are suppressed.
- `task-time-blocking` (introduced by the unarchived `add-task-management` change): adds a requirement that the Tasks page names why the calendar couldn't be read or changed.

## Impact

- `apps/steward/src/server/time-blocks.ts`: carry the failure reason through `readCalendar`, `takeOverMyChanges`, `send` and `status()`.
- `apps/steward/src/server/conflicts.ts`: carry the failure reason in its result.
- `apps/steward/src/server/index.ts`: job details; a small Google sign-in alert helper used by both jobs.
- `apps/steward/src/server/gateway.ts`: `PushTemplate` gains `google_signin`.
- `apps/gateway/src/push.ts`: new template.
- `apps/steward/web/src`: `types.ts`, `tasks.ts` (banner messages by reason), `components/Tasks.tsx`, `audit-reasons.ts` (compound job details in words).
- No database migration: the alert state lives in the existing `preferences` table.
- Ordering: the `task-time-blocking` delta assumes `add-task-management` is archived first.
