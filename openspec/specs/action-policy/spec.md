# action-policy Specification

## Purpose

Decides, for every tool call the agent or scheduler requests, whether it is allowed, denied or needs my approval. It is a small, deterministic function whose core invariants are formally verified.

## Requirements

### Requirement: Deny by default
The policy SHALL deny any tool call whose tool is not in the configured tool registry, or whose arguments do not match that tool's declared schema.

#### Scenario: Unknown tool is denied
- **WHEN** a call names a tool that is not in the registry
- **THEN** the decision is `deny` with reason `unknown_tool`

#### Scenario: Malformed arguments are denied
- **WHEN** a call names a registered tool but its arguments fail the tool's schema
- **THEN** the decision is `deny` with reason `invalid_arguments`

### Requirement: Action classes
Every registered tool SHALL declare exactly one action class: `read`, `write_internal`, `send`, `delete` or `pay`. The policy SHALL treat `send`, `delete` and `pay` as outbound actions that require approval.

#### Scenario: Read tool is allowed
- **WHEN** a registered `read` tool is called with valid arguments
- **THEN** the decision is `allow`

#### Scenario: Outbound tool without approval
- **WHEN** a registered `send`, `delete` or `pay` tool is called and no matching unused approval exists
- **THEN** the decision is `needs_approval`, and the call is not executed

### Requirement: Session taint after untrusted reads
Every registered `read` tool SHALL declare whether its results contain untrusted content. Once such a tool returns results in a session, the session SHALL stay tainted until it ends.

#### Scenario: Mail read taints the session
- **WHEN** a session calls the Gmail read tool and it returns results
- **THEN** the session is marked tainted, and the taint is recorded in the audit log

#### Scenario: Tainted session attempts an outbound action
- **WHEN** a tainted session calls a `send`, `delete` or `pay` tool, or a `write_internal` tool that is marked outbound-capable, without a matching approval
- **THEN** the decision is `needs_approval`

#### Scenario: Calendar text is untrusted
- **WHEN** the tool registry is loaded
- **THEN** the Calendar, Gmail and Chat read tools are all marked as returning untrusted content

### Requirement: Single-use exact-action approvals
An approval SHALL be bound to one session and to the hash of a canonical encoding of the exact tool name and arguments. It SHALL allow at most one execution, and it SHALL expire after a configured time.

#### Scenario: Approval matches exactly
- **WHEN** a call's tool name and canonical arguments hash to an unused, unexpired approval for the same session
- **THEN** the decision is `allow`, and the approval is marked consumed

#### Scenario: Approval reuse is refused
- **WHEN** a second call matches an approval that is already consumed
- **THEN** the decision is `needs_approval`

#### Scenario: Different arguments are not covered
- **WHEN** a call differs from an approved action in any argument value
- **THEN** the approval does not match, and the decision is `needs_approval`

### Requirement: No approval channel in milestone 1
Until an approval channel exists, the system SHALL treat every `needs_approval` decision as a denial and tell the agent that the action was not performed.

#### Scenario: Outbound request in M1
- **WHEN** the policy returns `needs_approval` in milestone 1
- **THEN** the gateway returns a tool error saying approval is required and unavailable, and no external API is called

### Requirement: Pure and deterministic decision
The decision SHALL depend only on its explicit inputs: the call, the tool registry, the session state, the approvals and the current time passed in as a value. It SHALL perform no I/O and SHALL return the same output for the same inputs.

#### Scenario: Same inputs give the same decision
- **WHEN** the decision function is evaluated twice with identical inputs
- **THEN** both results are identical, including the reason and the updated session state
