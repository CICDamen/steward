# Spec Delta

## MODIFIED Requirements

### Requirement: Fixed notification templates
Notifications SHALL use only these templates:
- `brief_ready`: "Your morning brief is ready"
- `calendar_conflict`: "You have overlapping events today"
- `drafts_ready`: "New reply drafts are ready"
- `test`: "Notifications are working"

No template SHALL include event titles, names, senders, subjects, draft counts or model output.

#### Scenario: Lock screen privacy
- **WHEN** a `calendar_conflict` notification appears on my lock screen
- **THEN** it reveals neither which events overlap nor who is involved

#### Scenario: Drafts ready
- **WHEN** a `drafts_ready` notification appears and I tap it
- **THEN** it shows no sender, subject or count, and opens the latest run summary in the app
