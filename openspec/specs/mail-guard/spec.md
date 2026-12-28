# mail-guard Specification

## Purpose

Proved, pure checks that the gateway's Gmail client depends on: no request can send mail, drafts go only to a thread's own participants, and a draft I've edited is never overwritten. They are verified with Dafny the same way the action policy is.

## Requirements

### Requirement: Gmail request gate
Every HTTP request the gateway makes to Gmail SHALL first be checked by the request gate, and the gateway SHALL make only requests the gate allows. The gate SHALL allow only these, on host `gmail.googleapis.com` over HTTPS for user `me`:
- message list, message get and thread get (GET)
- draft list and draft get (GET)
- draft create (POST)
- draft update (PUT), only for a draft ID in the set of drafts steward wrote

It SHALL deny every other request.

#### Scenario: Draft create allowed
- **WHEN** the gate checks `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts`
- **THEN** it allows the request

#### Scenario: Message send denied
- **WHEN** the gate checks `POST .../gmail/v1/users/me/messages/send` or the upload form `.../upload/gmail/v1/users/me/messages/send`
- **THEN** it denies the request, and no request is made

#### Scenario: Draft send denied
- **WHEN** the gate checks `POST .../gmail/v1/users/me/drafts/send`
- **THEN** it denies the request

#### Scenario: Other writes denied
- **WHEN** the gate checks a message insert, import, modify, trash or delete, a draft delete, a label change, or any settings or forwarding endpoint
- **THEN** it denies the request

#### Scenario: Updating a draft steward didn't write
- **WHEN** the gate checks a draft update for a draft ID that isn't in steward's set of drafts
- **THEN** it denies the request

#### Scenario: Path tricks
- **WHEN** a request path uses encoded separators, `..` segments, a different user ID, a trailing segment, or a different host or scheme
- **THEN** the gate denies it

### Requirement: Gate is the only Gmail path
The gateway SHALL have exactly one way to send HTTP requests to Gmail, and it SHALL go through the request gate. Every denial SHALL be written to the audit log with reason `mail_guard_denied`.

#### Scenario: Denied request is audited
- **WHEN** gateway code attempts a request the gate denies
- **THEN** no network request is made, the tool call fails, and an audit record with reason `mail_guard_denied` exists

#### Scenario: No unguarded client
- **WHEN** the gateway's source is checked in CI
- **THEN** no Gmail client is constructed outside the guarded transport, and the check fails the build otherwise

### Requirement: Reply envelope from the thread
The guard SHALL build every draft's envelope from the thread, not from the agent's input:
- the thread ID
- `In-Reply-To` and `References` from the newest message
- the subject: the newest message's subject with one `Re:` prefix
- the recipients: reply-all to the newest message (its Reply-To, or else From, in To; its other To and Cc addresses in Cc), minus my own addresses

The agent's only input SHALL be the body text.

#### Scenario: Reply-all recipients
- **WHEN** the newest message is from A, to me and B, cc C
- **THEN** the draft is to A and cc B and C, and not addressed to me

#### Scenario: Reply-To honoured
- **WHEN** the newest message has a Reply-To address R
- **THEN** the draft's To is R instead of the From address

#### Scenario: Recipients are only participants
- **WHEN** any envelope is built
- **THEN** every recipient is an address that appears in the newest message's From, Reply-To, To or Cc

#### Scenario: No recipients left
- **WHEN** removing my own addresses leaves no recipient
- **THEN** no envelope is built, and the thread is skipped with reason "no one to reply to"

### Requirement: No header injection or attachments
Every header value in the envelope SHALL contain no CR or LF characters. Header values from the thread that contain them SHALL make the guard refuse to build the envelope. The draft SHALL have exactly one text body part and no attachments.

#### Scenario: Crafted subject
- **WHEN** the newest message's subject contains `\r\nBcc: x@example.com`
- **THEN** no envelope is built, and the thread is skipped with reason "malformed headers"

#### Scenario: Body only
- **WHEN** a draft is created
- **THEN** its MIME message has one text body part and no attachments

### Requirement: Draft replacement decision
For each candidate thread, the guard SHALL decide `create`, `replace` or `skip` from the stored draft record and the current Gmail state. It SHALL return `replace` only if steward wrote the current draft and its content still hashes to what steward wrote, and the target SHALL be the recorded draft ID. It SHALL return `skip` if steward already drafted a reply to the newest message, whether or not that draft still exists, or if I've edited the current draft; otherwise `create`.

#### Scenario: Deleted draft, then a new message
- **WHEN** I deleted the steward draft for an earlier message, and a newer qualifying message has arrived
- **THEN** the decision is `create`

#### Scenario: Edited draft
- **WHEN** the current content of the recorded draft differs from the hash steward stored
- **THEN** the decision is `skip` with reason "you're editing a draft"

#### Scenario: Someone else's draft in the thread
- **WHEN** the thread has a draft that steward has no record of
- **THEN** the decision is `skip`, and that draft is not touched

#### Scenario: Untouched draft, new message
- **WHEN** steward's recorded draft is unchanged and the thread's newest message is newer than the one it answered
- **THEN** the decision is `replace` with the recorded draft ID

### Requirement: Mail guard is proved
The request gate, envelope builder and replacement decision SHALL be pure functions whose contracts state every guarantee of the requirements above. The contracts SHALL be proved in CI on every change, and a mutation check SHALL confirm the proofs catch seeded faults.

#### Scenario: Every guarantee has a contract
- **WHEN** the guard's contracts are reviewed
- **THEN** each of these has one: allowed requests are on the allowlist; no send, import, insert, delete, trash, modify or settings endpoint is allowed; draft updates only for steward draft IDs; recipients are participants of the newest message, minus me; thread and reply headers come from the newest message; no CR or LF in header values; `replace` only for an unchanged steward draft, at its recorded ID

#### Scenario: Broken guard fails CI
- **WHEN** a change makes the gate allow `drafts/send`
- **THEN** the proof fails and CI blocks the merge

#### Scenario: Mutants are killed
- **WHEN** the mutation check runs
- **THEN** every mutant, including allowing a send path, dropping the draft-ID check, adding an agent-supplied recipient and skipping the edit-hash comparison, makes the proof fail
