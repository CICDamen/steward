# Tasks

## 1. Reason codes

- [x] 1.1 Add `calendar-failure.ts` with `calendarFailure(message)` and the `CalendarFailure` code list of design D1. Verify with unit tests for each message format the gateway executor and the steward client produce, plus an unknown category and a malformed result, which both give `null`.

## 2. Carry the reason through the jobs

- [x] 2.1 In `time-blocks.ts`, return the reason from `readCalendar`, `takeOverMyChanges` and `send`, keep it in `last`, and return `{ outcome, reason, tasks }` from `status()` (design D3). Verify with `time-blocks.test.ts` cases: an `auth_expired` read, a `time_blocks_state` failure with the app token missing, a `write_error` with a reason, and the reason cleared after a good check.
- [x] 2.2 In `conflicts.ts`, return `reason` with `calendar_error`. Verify with `conflicts.test.ts` cases for `auth_expired` and an unexpected result (`null`).
- [x] 2.3 In `index.ts`, write `<outcome>:<reason>` job details for `time_blocks` and `conflict_check`, and log the reason when a check fails (design D2). Verify with a `record.test.ts`-style test, or a job-wrapper test, that the detail is `calendar_error:auth_expired`, and stays `calendar_error` when the reason is unknown.

## 3. Google sign-in alert

- [x] 3.1 Add the `google_signin` template to `TEMPLATES` in `apps/gateway/src/push.ts` and to `PushTemplate` in steward, and add it to the template list in `apps/gateway/README.md` if one is there. Verify with the gateway push tests and that `SendInput` accepts `google_signin`.
- [x] 3.2 Add `createGoogleSigninAlert` (design D4), backed by the `google_signin_alerted` row in `preferences`, and call `observe` from the conflict-check and time-block job wrappers in `index.ts`. Verify with tests for each `Google sign-in alert` scenario: first expiry pushes once, repeated and simultaneous failures don't push again, success then expiry pushes again, `unavailable` and `rate_limited` never push, and a failed send retries at the next failing read.

## 4. Show the cause

- [x] 4.1 Add `reason` to `TimeBlockStatus` in `web/src/types.ts`, and `BLOCKS_REASON` messages in `web/src/tasks.ts` for each code. Have `Tasks.tsx` prefer the reason message over `BLOCKS_PROBLEM[outcome]`. Verify with `tasks.test.tsx` cases for `auth_expired`, `gateway_unreachable`, a `write_error` with a reason, and a `null` reason falling back to the general text.
- [x] 4.2 Teach `reasonText` in `audit-reasons.ts` to render `<outcome>:<reason>` as both parts in words, and add `gateway_unreachable` and `app_token_missing` to `REASONS`. Verify that the reason glossary test passes and that a compound code renders as "Calendar couldn't be read: …".
- [x] 4.3 Document in the README's "Time for tasks" section that steward pushes "Google needs a new sign-in" and names the cause on the Tasks page. Add a note to `apps/gateway/README.md`'s `auth:google` section that a Google OAuth app in Testing mode expires refresh tokens after 7 days, so it should be published or Internal. Verify that the README statements match the template text and the banner messages.

## 5. Checks

- [x] 5.1 Run the workspace typecheck, lint and tests (`pnpm -r typecheck`, `pnpm lint`, `pnpm -r test`, or the scripts in `package.json`), and verify that they pass.

## Workflow follow-up

- Archive `add-task-management` before archiving this change, so the `task-time-blocking` delta has its main spec.
- After deploying, the next scheduled check while Google access is expired should send the push, and Activity should show `calendar_error:auth_expired`.
