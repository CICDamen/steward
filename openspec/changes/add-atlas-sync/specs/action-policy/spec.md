# Spec Delta

## REMOVED Requirements

### Requirement: No approval channel in milestone 1
**Reason**: Saving a change in the app is an approval channel for app-only tools. For the agent and the scheduler nothing changes: they still can't get an approval.
**Migration**: "Approvals come only from my own actions" replaces it and keeps the denial for every call without a matching approval.

## ADDED Requirements

### Requirement: Approvals come only from my own actions
An approval SHALL exist only as the direct result of something I saved or confirmed in the app, for exactly that action. The agent, the scheduler and model output SHALL NOT be able to create one. A `needs_approval` decision without a matching approval SHALL be treated as a denial, and the caller SHALL be told that the action was not performed.

#### Scenario: Outbound request by the agent
- **WHEN** the policy returns `needs_approval` for a call made by the agent
- **THEN** the gateway returns a tool error saying approval is required and unavailable, and no external API is called

#### Scenario: I save a shared task
- **WHEN** I press Save on a task with "Share to Atlas board" on
- **THEN** one approval is created for that exact change, and the change uses it up

#### Scenario: Scheduled job
- **WHEN** a scheduled job calls a `send` tool
- **THEN** no approval exists, and the call is not executed

## MODIFIED Requirements

### Requirement: Writes only I can see are internal
A tool SHALL be declared `write_internal` only if its effect reaches nobody but me: data in steward, my own private items in another system, or items steward itself created there, including removing those. A write that other people can read SHALL be declared `send`.

#### Scenario: Time block
- **WHEN** the tool registry is loaded
- **THEN** the tools that create, move and remove steward's own private calendar blocks are `write_internal`

#### Scenario: Project board
- **WHEN** the tool registry is loaded
- **THEN** the tool that writes to Atlas project boards is `send`, and the one that writes to my Atlas Personal Tasks is `write_internal`
