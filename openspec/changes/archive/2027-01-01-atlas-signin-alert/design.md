# Design

## Context

The Google sign-in alert (`surface-calendar-errors`) claims a row in `preferences` before sending `google_signin`, so two jobs failing together push once, and deletes the row after a read that works or a push that fails. Atlas needs the same behaviour with its own flag.

## Decisions

### D1: One helper, one flag per service
`createSigninAlert({ key, template, name })` holds the claim-send-release logic and takes a plain `ok | expired | other` check. The Google alert maps a calendar read onto it; the Atlas sync job maps its outcome. Keys are `google_signin_alerted` and `atlas_signin_alerted`, so a working Google read never re-arms the Atlas alert and the other way round.

### D2: The alert sits in the sync job wrapper
`atlasSyncJob` already records every sync, scheduled or started from the Tasks page, so both paths alert without touching the sync itself. Only `auth_expired` counts as a lost sign-in; `unavailable`, `unexpected_result` and the rest don't push.

### D3: The notification opens the Tasks page
The Tasks page banner already names the cause and the fix (`auth:atlas`, replace `gateway-atlas`, restart the gateway), so `atlas_signin` points at `/tasks`, not Settings.

## Risks

- Overnight, when no sync runs, a grant that ends is reported at the first sync of the working day. Acceptable: nothing reads Atlas in between.
- If the gateway is deployed after steward, the push is refused as an unknown template and retried at the next failing sync.
