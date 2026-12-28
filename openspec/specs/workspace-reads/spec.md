# workspace-reads Specification

## Purpose

Read-only access to my Google Workspace calendar, mail and chat, exposed by the gateway as tools. The tools return only what is needed to answer "what's next?" and to build the brief.

## Requirements

### Requirement: Read-only Google scopes
The gateway SHALL request only read-only Google scopes: calendar event read, calendar list read, Gmail read, Chat spaces read, Chat messages read, and Chat read-state read if it is needed.

#### Scenario: No write scope granted
- **WHEN** the stored Google grant's scopes are inspected
- **THEN** none of them permits creating, modifying, sending or deleting data

### Requirement: Calendar events tool
The gateway SHALL provide a `read` tool that lists events in a time window across my selected calendars. Each event SHALL include its start, end, all-day flag, title, location, my response status and whether it is a video call. Descriptions SHALL be truncated to a configured length.

#### Scenario: Today's events
- **WHEN** the tool is called for today in Europe/Amsterdam
- **THEN** it returns today's events ordered by start time, with times in that zone

#### Scenario: Window too large
- **WHEN** the requested window exceeds the configured maximum (default 14 days)
- **THEN** the tool returns an error and makes no API call

#### Scenario: Declined events
- **WHEN** I have declined an event
- **THEN** the event is marked as declined in the result

### Requirement: Recent important mail tool
The gateway SHALL provide a `read` tool that returns unread Inbox messages marked Important from a recent window (default 24 hours), capped at a configured count (default 15). It SHALL return sender, subject, received time and Gmail's snippet only, never message bodies or attachments.

#### Scenario: Brief mail lookup
- **WHEN** the tool is called with default arguments
- **THEN** it returns at most 15 unread Important Inbox messages from the last 24 hours, newest first, without bodies

#### Scenario: Mail is not modified
- **WHEN** the tool reads messages
- **THEN** no message's read state or labels change

### Requirement: Recent chat mentions tool
The gateway SHALL provide a `read` tool that returns Google Chat messages from a recent window (default 24 hours), capped at a configured count. It SHALL include unread messages in direct messages and messages that @mention me, with sender, space name, time and text truncated to a configured length.

#### Scenario: Brief chat lookup
- **WHEN** the tool is called with default arguments
- **THEN** it returns unread DMs and @mentions of me from the last 24 hours, newest first, capped at the configured count

### Requirement: No caching of Workspace content
The gateway SHALL NOT persist calendar, mail or chat content. It SHALL fetch on each call and keep content only in memory for the duration of the request.

#### Scenario: Gateway storage after a read
- **WHEN** the gateway's database and files are inspected after a mail read
- **THEN** they contain the audit record (with an argument hash) but no message content

### Requirement: Google errors surfaced safely
When a Google API call fails, the tool SHALL return an error category (auth expired, permission denied, rate limited or unavailable) without raw tokens or response headers.

#### Scenario: Revoked grant
- **WHEN** the refresh token has been revoked
- **THEN** the tool returns `auth_expired`, and the app tells me that Google access needs to be re-authorized
