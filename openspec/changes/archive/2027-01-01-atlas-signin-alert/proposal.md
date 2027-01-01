# Proposal

## Why

On 2027-01-01 Atlas refused the gateway's token refresh about 45 hours after the sign-in, and the gateway wiped its tokens as designed. Every Atlas sync after that failed with `auth_expired`, but the only sign was a banner on the Tasks page. Nothing told me until I opened it. The gateway can't start a new grant by itself: that needs a browser sign-in. So the useful thing steward can do is tell me the moment it happens.

## What Changes

- A new fixed push template `atlas_signin`: "Atlas needs a new sign-in". Tapping it opens the Tasks page, whose banner already says what to do.
- An Atlas sync, scheduled or started from the Tasks page, that fails with `auth_expired` sends it once. It isn't sent again until a sync succeeds. If the push can't be delivered, the next failing sync tries again.
- The Google alert's "once until fixed" logic becomes one shared helper. Google and Atlas each keep their own flag, so fixing one never silences or re-arms the other.
- `docs/spike-atlas-signin.md` records the lifetime check as a fail, the open question for the Atlas team, and why the gateway can't keep refreshing past the end of a grant. The README says what the notification means and how to fix it.

Out of scope: the gateway's Atlas client (serialising calls so two refreshes can't collide, and reporting a refresh that timed out as `unavailable`), and a warning before a grant ends, since the lifetime isn't known yet.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `proactive-notifications`: adds `atlas_signin` to the fixed templates, and a requirement for when it is sent and how repeats are suppressed.

## Impact

- `apps/steward/src/server/signin-alert.ts`: the shared alert helper.
- `apps/steward/src/server/calendar-jobs.ts`: the Google alert wraps the helper.
- `apps/steward/src/server/atlas-sync.ts`, `index.ts`: `atlasSyncJob` takes the alert; wired with the `atlas_signin_alerted` flag.
- `apps/steward/src/server/gateway.ts`, `apps/gateway/src/push.ts`: the `atlas_signin` template. Deploy the gateway before or with steward; until it has the template, the push is refused and retried at the next failing sync.
