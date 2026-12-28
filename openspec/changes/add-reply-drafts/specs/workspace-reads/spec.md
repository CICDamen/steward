# Spec Delta

## MODIFIED Requirements

### Requirement: Read-only Google scopes
The gateway SHALL request only these Google scopes: calendar event read, calendar list read, Gmail read, Gmail compose, Chat spaces read, Chat messages read, and Chat read-state read if it is needed. Gmail compose SHALL be used only to create and update drafts through the request gate specified in `mail-guard`. No other write scope SHALL be requested.

#### Scenario: No write scope granted
- **WHEN** the stored Google grant's scopes are inspected
- **THEN** none of them permits creating, modifying, sending or deleting data, except Gmail compose

#### Scenario: Compose scope is gated
- **WHEN** the gateway holds a grant with Gmail compose
- **THEN** its only Gmail write requests are draft creates and updates that the request gate allowed

#### Scenario: Unexpected scope
- **WHEN** the consent helper receives a grant with any scope not on this list, such as Gmail send or Gmail modify
- **THEN** it refuses to store the grant and names the unexpected scope

## ADDED Requirements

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
