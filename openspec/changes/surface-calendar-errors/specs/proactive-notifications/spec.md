# Spec Delta

## MODIFIED Requirements

### Requirement: Fixed notification templates
Notifications SHALL use only these templates:
- `brief_ready`: "Your morning brief is ready"
- `calendar_conflict`: "You have overlapping events today"
- `drafts_ready`: "New reply drafts are ready"
- `google_signin`: "Google needs a new sign-in"
- `test`: "Notifications are working"

No template SHALL include event titles, names, senders, subjects, draft counts or model output.

#### Scenario: Lock screen privacy
- **WHEN** a `calendar_conflict` notification appears on my lock screen
- **THEN** it reveals neither which events overlap nor who is involved

#### Scenario: Drafts ready
- **WHEN** a `drafts_ready` notification appears and I tap it
- **THEN** it shows no sender, subject or count, and opens the latest run summary in the app

## ADDED Requirements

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
