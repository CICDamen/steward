# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
