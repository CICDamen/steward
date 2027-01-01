# Tasks

## 1. Shared alert

- [x] 1.1 Move the Google alert's claim-send-release logic into `createSigninAlert` in `signin-alert.ts`, with a key, template and log name per service; make `createGoogleSigninAlert` wrap it. Verify the Google alert tests pass unchanged.

## 2. Atlas alert

- [x] 2.1 Add the `atlas_signin` template ("Atlas needs a new sign-in", `/tasks`) to the gateway and to steward's `PushTemplate`. Verify with the gateway push test.
- [x] 2.2 Give `atlasSyncJob` an optional alert and wire it in `index.ts` with key `atlas_signin_alerted`. Verify with tests: one push per loss, again after a working sync, none for `unavailable` or `unexpected_result`, a retry after a failed push, and a flag apart from Google's.

## 3. Docs

- [x] 3.1 Record the lifetime check result, the question for the Atlas team and the key-card explanation in `docs/spike-atlas-signin.md`.
- [x] 3.2 Describe the notification and the fix in the README's Atlas section, and add `atlas_signin` to the gateway README's template list.

## 4. Checks

- [x] 4.1 Run typecheck, lint and tests.
