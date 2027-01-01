# proactive-notifications Specification

## Purpose

Lets steward get my attention without exposing anything sensitive: web push subscription management, a fixed set of content-free notifications, and the calendar conflict alert.

## Requirements

### Requirement: Push subscription
The app SHALL let me turn notifications on from a user gesture, register the browser's push subscription with the gateway, and turn them off again. It SHALL support more than one device.

#### Scenario: Enable on phone
- **WHEN** I tap "Enable notifications" in the installed app and grant permission
- **THEN** the subscription is stored by the gateway, and a test push can be sent from the settings screen

#### Scenario: Expired subscription
- **WHEN** the push service answers that a subscription is gone
- **THEN** the gateway removes that subscription and keeps the others

### Requirement: Fixed notification templates
Notifications SHALL use only these templates:
- `brief_ready`: "Your morning brief is ready"
- `calendar_conflict`: "You have overlapping events today"
- `drafts_ready`: "New reply drafts are ready"
- `google_signin`: "Google needs a new sign-in"
- `atlas_signin`: "Atlas needs a new sign-in"
- `test`: "Notifications are working"

No template SHALL include event titles, names, senders, subjects, draft counts or model output.

#### Scenario: Lock screen privacy
- **WHEN** a `calendar_conflict` notification appears on my lock screen
- **THEN** it reveals neither which events overlap nor who is involved

#### Scenario: Drafts ready
- **WHEN** a `drafts_ready` notification appears and I tap it
- **THEN** it shows no sender, subject or count, and opens the latest run summary in the app

### Requirement: Calendar conflict alert
The system SHALL check today's calendar for overlapping events on a configured schedule (default every 30 minutes, 06:00 to 22:00 local time). It SHALL send `calendar_conflict` when it finds a conflict that has not yet been notified. All-day events, declined events, events marked free and steward's own time blocks SHALL be excluded.

#### Scenario: New conflict
- **WHEN** a newly accepted meeting overlaps an existing meeting today
- **THEN** one `calendar_conflict` push is sent at the next check

#### Scenario: Same conflict again
- **WHEN** the same pair of events still overlaps at the next check
- **THEN** no further push is sent for that pair today

#### Scenario: Declined overlap
- **WHEN** an overlapping event is one I declined
- **THEN** no conflict is reported

#### Scenario: Meeting over a time block
- **WHEN** a meeting overlaps one of steward's time blocks
- **THEN** no conflict is reported

### Requirement: Conflicts visible in app
When a conflict notification is opened, the app SHALL show today's conflicting events.

#### Scenario: Open conflict notification
- **WHEN** I tap a `calendar_conflict` notification
- **THEN** the app opens a view listing the overlapping events with their times

### Requirement: Deterministic detection
Conflict detection SHALL be computed from calendar data by deterministic code, without the model.

#### Scenario: Model unavailable
- **WHEN** the model API is unreachable during a scheduled check
- **THEN** conflict detection and notification still work

### Requirement: Google sign-in alert
When a scheduled calendar read (the conflict check or the time-block check) fails because Google access has expired or was revoked, the system SHALL send `google_signin` once. It SHALL NOT send it again until a later scheduled calendar read succeeds. If the push can't be delivered, the next failing read SHALL try again. The check SHALL NOT involve the model.

#### Scenario: Sign-in expires
- **WHEN** the conflict check finds that Google access has expired
- **THEN** one `google_signin` push is sent, and tapping it opens Settings

#### Scenario: Still expired at the next check
- **WHEN** the next conflict check or time-block check still finds Google access expired
- **THEN** no further `google_signin` push is sent

#### Scenario: Signed in again
- **WHEN** I sign in to Google again, a scheduled calendar read succeeds, and access later expires again
- **THEN** one new `google_signin` push is sent

#### Scenario: Other calendar failures
- **WHEN** a scheduled calendar read fails because Google couldn't be reached or rate-limited the request
- **THEN** no `google_signin` push is sent

#### Scenario: Push not delivered
- **WHEN** the `google_signin` push fails to send
- **THEN** the next scheduled read that finds Google access expired sends it again

### Requirement: Atlas sign-in alert
When an Atlas sync, scheduled or started from the Tasks page, fails because the Atlas sign-in is gone (`auth_expired`), the system SHALL send `atlas_signin` once. It SHALL NOT send it again until a later Atlas sync succeeds. If the push can't be delivered, the next failing sync SHALL try again. The Atlas alert and the Google sign-in alert SHALL each keep their own state. The check SHALL NOT involve the model.

#### Scenario: Sign-in lost
- **WHEN** an Atlas sync fails with `auth_expired`
- **THEN** one `atlas_signin` push is sent, and tapping it opens the Tasks page

#### Scenario: Still lost at the next sync
- **WHEN** the next Atlas sync still fails with `auth_expired`
- **THEN** no further `atlas_signin` push is sent

#### Scenario: Signed in again
- **WHEN** I sign in to Atlas again, a sync succeeds, and the sign-in is later lost again
- **THEN** one new `atlas_signin` push is sent

#### Scenario: Other Atlas failures
- **WHEN** an Atlas sync fails because Atlas couldn't be reached or answered unexpectedly
- **THEN** no `atlas_signin` push is sent

#### Scenario: Push not delivered
- **WHEN** the `atlas_signin` push fails to send
- **THEN** the next sync that fails with `auth_expired` sends it again

#### Scenario: Separate from Google
- **WHEN** the Google sign-in alert has been sent and an Atlas sync succeeds
- **THEN** the Google alert stays suppressed, and the Atlas alert is unaffected by Google reads
