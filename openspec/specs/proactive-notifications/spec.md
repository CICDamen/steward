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
- `test`: "Notifications are working"

No template SHALL include event titles, names, senders, subjects, draft counts or model output.

#### Scenario: Lock screen privacy
- **WHEN** a `calendar_conflict` notification appears on my lock screen
- **THEN** it reveals neither which events overlap nor who is involved

#### Scenario: Drafts ready
- **WHEN** a `drafts_ready` notification appears and I tap it
- **THEN** it shows no sender, subject or count, and opens the latest run summary in the app

### Requirement: Calendar conflict alert
The system SHALL check today's calendar for overlapping events on a configured schedule (default every 30 minutes, 06:00 to 22:00 local time). It SHALL send `calendar_conflict` when it finds a conflict that has not yet been notified. All-day events, declined events and events marked free SHALL be excluded.

#### Scenario: New conflict
- **WHEN** a newly accepted meeting overlaps an existing meeting today
- **THEN** one `calendar_conflict` push is sent at the next check

#### Scenario: Same conflict again
- **WHEN** the same pair of events still overlaps at the next check
- **THEN** no further push is sent for that pair today

#### Scenario: Declined overlap
- **WHEN** an overlapping event is one I declined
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
