# workspace-reads Specification

## Purpose

Read-only access to my Google Workspace calendar, mail and chat, exposed by the gateway as tools. The tools return only what is needed to answer "what's next?" and to build the brief.

## Requirements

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

### Requirement: Recent important mail tool
The gateway SHALL provide a `read` tool that returns unread Inbox messages marked Important from a recent window (default 24 hours), capped at a configured count (default 15). It SHALL return sender, subject, received time, Gmail's snippet and a link to the thread only, never message bodies or attachments.

#### Scenario: Brief mail lookup
- **WHEN** the tool is called with default arguments
- **THEN** it returns at most 15 unread Important Inbox messages from the last 24 hours, newest first, without bodies

#### Scenario: Mail is not modified
- **WHEN** the tool reads messages
- **THEN** no message's read state or labels change

### Requirement: Recent chat mentions tool
The gateway SHALL provide a `read` tool that returns Google Chat messages from a recent window (default 24 hours), capped at a configured count. It SHALL include unread messages in direct messages and messages that @mention me, with sender, space name, time, a link to the conversation and text truncated to a configured length.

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

### Requirement: Reply candidates tool
The gateway SHALL provide a `read` tool that returns threads whose newest message arrived in a recent window (default 24 hours), lists my address in To or Cc, and wasn't sent by me. It SHALL return, per thread: thread ID, newest message ID, sender, subject, received time, whether I'm in To or only Cc, and whether that message @-tags me. It SHALL return no message bodies, and its results are untrusted.

#### Scenario: Candidates lookup
- **WHEN** the tool is called with default arguments
- **THEN** it returns the qualifying threads from the last 24h, newest first, without bodies

#### Scenario: @-tag detected
- **WHEN** the newest message's text contains `@` or `+` followed by my configured name, or my email address
- **THEN** the thread's entry is marked as tagging me

### Requirement: Thread read tool
The gateway SHALL provide a `read` tool that returns the text of one thread's messages, newest last: sender, recipients, time and plain-text body truncated to a configured length, with quoted earlier text removed where it can be detected. It SHALL NOT return attachments or their content. Its results are untrusted.

#### Scenario: Read a candidate thread
- **WHEN** the tool is called with a thread ID returned by the candidates tool
- **THEN** it returns the thread's messages as plain text, without attachments

#### Scenario: Thread outside the window
- **WHEN** the tool is called with a thread ID whose newest message is older than the configured maximum age (default 14 days)
- **THEN** it returns an error and makes no body request

#### Scenario: Mail is not modified
- **WHEN** the tool reads a thread
- **THEN** no message's read state or labels change

### Requirement: Draft reply tool
The gateway SHALL provide a `write_internal` tool, not marked outbound-capable, that takes a thread ID, the newest message ID it answers and a body text, and nothing else. It SHALL build the envelope, decide create, replace or skip, and write the draft, as specified in `mail-guard`. It SHALL return the outcome and the draft's Gmail link, never the envelope's addresses.

#### Scenario: Draft created
- **WHEN** the tool is called for a thread with no steward draft
- **THEN** a draft reply exists in Gmail in that thread, and the tool returns `created` with a link

#### Scenario: Stale call
- **WHEN** the given newest message ID is no longer the thread's newest message
- **THEN** the tool writes nothing and returns `skipped` with reason "thread changed"

### Requirement: Sent reply tool
The gateway SHALL provide a `read` tool that, for a thread with a steward draft, returns the plain-text body of the first message I sent after the message the draft answered, with quoted earlier text removed, or nothing if I haven't replied. It SHALL return only my own message, never other people's. Its results are untrusted, because quote removal can miss quoted text.

#### Scenario: I replied
- **WHEN** the tool is called for a thread where I sent a reply after steward drafted one
- **THEN** it returns only the text I wrote in that reply

#### Scenario: Not replied yet
- **WHEN** I haven't sent anything in the thread since the drafted message
- **THEN** it returns that there is no reply
