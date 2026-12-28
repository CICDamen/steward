# Spec Delta

## MODIFIED Requirements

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
