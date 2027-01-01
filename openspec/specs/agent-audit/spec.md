# agent-audit Specification

## Purpose

What steward records about agent activity beyond the gateway's tool pipeline, and how those records are kept, joined and queried. Together with the gateway audit log, this is the full account of what the agent did, what it was refused, and what that cost.

## Requirements

### Requirement: Agent run record
The steward app SHALL record one run record for every agent invocation: chat turns, chat retries and morning brief attempts. Each record SHALL hold:
- a run ID
- the trigger (`chat`, `chat_retry`, `brief`)
- the gateway session ID
- the thread ID
- the model ID
- start and end times
- the outcome (`ok`, `error`, `aborted`)
- the error kind, if any
- input, output and cache token counts
- the cost in USD as reported by the SDK
- the number of model turns
- the number of tool calls

#### Scenario: Successful chat turn
- **WHEN** a chat turn completes with a result message
- **THEN** one run record exists with trigger `chat`, outcome `ok`, the thread's session ID, and the token and cost figures from the result message

#### Scenario: Model unreachable
- **WHEN** a chat turn ends with error kind `model_unreachable`
- **THEN** the run record has outcome `error` and error kind `model_unreachable`, and its end time is set

#### Scenario: Run interrupted by shutdown
- **WHEN** the app starts and finds a run record with no end time
- **THEN** it closes that record with outcome `aborted`

### Requirement: Scheduler job record
The steward app SHALL record each scheduled job execution (morning brief, conflict check, retention) with its job name, start and end time, outcome, and the gateway session it used, if any.

#### Scenario: Conflict check without the model
- **WHEN** the conflict check runs and sends one push
- **THEN** a job record exists with job `conflict_check`, outcome `ok`, its session ID, and no run record, because no model was called

### Requirement: Agent-side refusals are recorded
Every tool call refused inside the steward pod SHALL produce an event in the app's agent event log. Each event SHALL hold the run ID, session ID, tool name, source (`guard` or `sdk_permission`) and a reason code.

#### Scenario: Built-in tool blocked by the guard
- **WHEN** the `PreToolUse` guard denies a tool whose name lacks the gateway prefix
- **THEN** an event with type `refusal`, source `guard`, the tool name and reason `not_gateway_tool` is recorded for the current run

#### Scenario: SDK permission denial
- **WHEN** a result message lists entries in `permission_denials`
- **THEN** one `refusal` event with source `sdk_permission` is recorded per entry, holding the tool name only

### Requirement: Tool use indicators recorded
Each tool use the agent starts SHALL be recorded as an event of type `tool_use` with the run ID, the tool name and the time. It SHALL NOT hold the tool input.

#### Scenario: Calendar read during a turn
- **WHEN** the agent starts a `calendar_events` tool use
- **THEN** a `tool_use` event with tool `calendar_events` is recorded, and its row has no column holding arguments

### Requirement: No content in audit records
Run records, job records and agent events SHALL NOT contain prompts, user messages, model output, tool arguments, tool results or any text taken from calendar, mail or chat. Free-text fields SHALL be limited to fixed reason and error codes.

#### Scenario: Database scan after a turn
- **WHEN** a chat turn reads mail, and the app database's audit tables are then scanned for the mail's subject and snippet
- **THEN** neither string is found

### Requirement: Append-only and kept forever
The run, job and agent event tables SHALL be append-only, with update and delete refused at the database level. The only exception is setting the end-time fields of an open run or job record once. These tables SHALL be exempt from the chat retention job.

#### Scenario: Retention leaves audit records
- **WHEN** the retention job deletes threads older than 90 days
- **THEN** no run, job or agent event records are deleted

#### Scenario: Completed record cannot change
- **WHEN** code attempts to update a run record that already has an end time
- **THEN** the database aborts the update

### Requirement: Unified audit query
The steward app SHALL offer a read-only query over the combined audit trail. That trail is the gateway's audit log plus the app's run, job and agent event records, merged in time order. The query SHALL support filtering by time range, event type, decision, tool and session, and SHALL page with a cursor.

#### Scenario: Session trace
- **WHEN** the audit trail is queried for one session ID
- **THEN** the result contains that session's run records, tool use events, gateway decisions and outcomes, and any refusals, in time order

#### Scenario: Gateway unreachable
- **WHEN** the gateway's audit API cannot be reached
- **THEN** the query returns the app's own records, marked as partial, with the reason `gateway_unreachable`

### Requirement: Summary metrics
The steward app SHALL provide summary metrics over a time window:
- runs by outcome
- tool calls by decision
- refusals by source and reason
- error outcomes by category
- total tokens and cost
- the number of sessions that became tainted

#### Scenario: Today's summary
- **WHEN** metrics are requested for today in the configured time zone
- **THEN** the counts equal the number of matching records in the combined trail for that local day

### Requirement: Task runs and jobs are recorded
A task capture SHALL be recorded as an agent run with trigger `capture`. Each time block check and each Atlas sync SHALL be recorded as a scheduler job, with its outcome and a fixed code or count as detail. None of these records SHALL contain task, project or label text, or pasted content.

#### Scenario: Capture recorded
- **WHEN** a capture finishes
- **THEN** one run record exists with trigger `capture`, its outcome, tokens and cost, and no pasted text or task title

#### Scenario: Time block check without the model
- **WHEN** a scheduled time block check finishes
- **THEN** one job record exists with its outcome, and no run record, because no model was called

#### Scenario: Sync without the model
- **WHEN** a scheduled Atlas sync finishes
- **THEN** one job record exists with its outcome, and no run record, because no model was called
