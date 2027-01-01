# calendar-guard Specification

## Purpose

A proved, pure check on every request the gateway makes to Google Calendar, so that steward can change only the events it created itself and can never notify anyone. It is verified with Dafny the same way the mail guard is.

## Requirements

### Requirement: Calendar request gate
The gateway SHALL make only Calendar requests that the gate allows, on `https://www.googleapis.com`. The gate SHALL allow only these, and deny every other request:
- list a calendar's events (GET)
- read one event on my primary calendar (GET)
- create an event on my primary calendar (POST)
- change or delete an event on my primary calendar (PATCH, DELETE), only for an event ID in the set of blocks steward created

#### Scenario: Read allowed
- **WHEN** the gate checks a GET of the event list of a configured calendar
- **THEN** it allows the request

#### Scenario: Someone else's event
- **WHEN** the gate checks a PATCH or DELETE for an event ID that isn't in steward's set
- **THEN** it denies the request

#### Scenario: Other endpoints
- **WHEN** the gate checks an event move, import, quick add or watch, an access rule, a calendar or calendar list change, or a batch request
- **THEN** it denies the request

#### Scenario: Path tricks
- **WHEN** a write uses an encoded separator, a `..` segment, a trailing segment, another calendar ID, or a different host or scheme
- **THEN** the gate denies it

#### Scenario: One event on another calendar
- **WHEN** the gate checks a GET of one event on a calendar other than my primary one
- **THEN** it denies the request

### Requirement: Nobody is notified
The gate SHALL allow a write only when its query is exactly `sendUpdates=none`.

#### Scenario: Notifications requested
- **WHEN** the gate checks an event create with `sendUpdates=all`, or with no `sendUpdates`
- **THEN** it denies the request

### Requirement: Fixed event shape
The gateway SHALL build every block event itself from a title, a start, an end and a task link. The event SHALL be private and busy, carry a marker that it is steward's, and SHALL NOT have guests, a meeting link, attachments or a recurrence. Callers SHALL NOT be able to supply any other event field.

#### Scenario: Extra field
- **WHEN** a caller passes a guest list to the block tool
- **THEN** the call is denied as `invalid_arguments`, and no request is made

#### Scenario: Guests added by hand
- **WHEN** I added a guest to a block in Google Calendar and steward wants to change or remove that block
- **THEN** the gateway makes no change to it and reports that the block isn't steward's any more

### Requirement: Gate is the only Calendar path
The gateway SHALL have exactly one way to send HTTP requests to Google Calendar, and it SHALL go through the gate. Every denial SHALL be written to the audit log with reason `calendar_guard_denied`, without the URL or event content.

#### Scenario: Denied request is audited
- **WHEN** gateway code attempts a request the gate denies
- **THEN** no network request is made, the tool call fails, and an audit record with reason `calendar_guard_denied` exists

#### Scenario: No unguarded client
- **WHEN** CI finds a Calendar client built outside the guarded transport
- **THEN** the build fails

### Requirement: Calendar guard is proved
The gate SHALL be a pure function whose contracts state each guarantee of the request gate and notification requirements. The contracts SHALL be proved in CI on every change, and a mutation check SHALL confirm that the proofs catch seeded faults.

#### Scenario: Broken guard fails CI
- **WHEN** a change makes the gate allow a DELETE for any event ID
- **THEN** the proof fails and CI blocks the merge

#### Scenario: Mutants are killed
- **WHEN** the mutation check runs
- **THEN** every mutant, including dropping the event ID check, dropping the `sendUpdates` check and allowing another calendar, makes the proof fail
