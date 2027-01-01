# Spec Delta

## MODIFIED Requirements

### Requirement: Read-only Google scopes
The gateway SHALL request only these Google scopes: calendar event read, calendar list read, write access to events on calendars I own, Gmail read, Gmail compose, Chat spaces read, Chat messages read, and Chat read-state read if it is needed. Gmail compose SHALL be used only to create and update drafts through the request gate specified in `mail-guard`. Calendar event write SHALL be used only through the request gate specified in `calendar-guard`. No other write scope SHALL be requested.

#### Scenario: No write scope granted
- **WHEN** the stored Google grant's scopes are inspected
- **THEN** none of them permits creating, modifying, sending or deleting data, except Gmail compose and write access to events on calendars I own

#### Scenario: Compose scope is gated
- **WHEN** the gateway holds a grant with Gmail compose
- **THEN** its only Gmail write requests are draft creates and updates that the request gate allowed

#### Scenario: Calendar write scope is gated
- **WHEN** the gateway holds a grant with calendar event write
- **THEN** its only Calendar write requests are the ones the calendar request gate allowed

#### Scenario: Grant without calendar write
- **WHEN** time blocking is enabled and the stored grant lacks calendar event write
- **THEN** calendar reads keep working, and the block tools return the error category for a missing permission

#### Scenario: Unexpected scope
- **WHEN** the consent helper receives a grant with any scope not on this list, such as Gmail send or Gmail modify
- **THEN** it refuses to store the grant and names the unexpected scope

### Requirement: Calendar events tool
The gateway SHALL provide a `read` tool that lists events in a time window across my selected calendars. Each event SHALL include its start, end, all-day flag, title, location, my response status, whether it is a video call and whether it is one of steward's time blocks. Descriptions SHALL be truncated to a configured length.

#### Scenario: Today's events
- **WHEN** the tool is called for today in Europe/Amsterdam
- **THEN** it returns today's events ordered by start time, with times in that zone

#### Scenario: Window too large
- **WHEN** the requested window exceeds the configured maximum (default 14 days)
- **THEN** the tool returns an error and makes no API call

#### Scenario: Declined events
- **WHEN** I have declined an event
- **THEN** the event is marked as declined in the result

#### Scenario: Time block
- **WHEN** the window contains a block steward created
- **THEN** that event is marked as a time block, and other events are not
