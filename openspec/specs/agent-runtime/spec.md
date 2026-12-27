# agent-runtime Specification

## Purpose

Defines how steward runs the Claude agent: isolated from local Claude Code configuration, limited to the gateway's tools, reachable to the internet only through the gateway, and with model credentials chosen by configuration.

## Requirements
### Requirement: Runs are observable
Every `query()` steward makes SHALL go through one recording wrapper. The wrapper opens a run record before the first message and closes it on the result message, on an error, or when the run is aborted. The record's figures SHALL come from the SDK result message: `usage`, `total_cost_usd`, `num_turns` and `permission_denials`.

#### Scenario: Every query recorded
- **WHEN** a chat turn and a brief attempt each run one query
- **THEN** two run records exist, one with trigger `chat` and one with trigger `brief`

#### Scenario: Recording failure does not break the turn
- **WHEN** writing the run record fails
- **THEN** the turn still completes for the user, and the failure is logged without content

### Requirement: Guard refusals recorded
The `PreToolUse` guard SHALL record each denial it issues as an agent-side refusal before returning the deny decision.

#### Scenario: Guard denial
- **WHEN** the guard denies `Bash`
- **THEN** a refusal event for `Bash` with source `guard` exists for the current run, and the tool does not run

### Requirement: Model sign-in failures are named
A run that fails because the model credential is missing, invalid, expired or revoked SHALL end with error kind `model_auth`, distinct from other failures. The chat SHALL say that steward isn't signed in to the model and name the setting to set for the configured auth mode, never its value. Such a failure SHALL NOT be offered as retryable, and the morning brief SHALL NOT retry it.

#### Scenario: Token missing in oauth mode
- **WHEN** a chat turn runs without `CLAUDE_CODE_OAUTH_TOKEN` and the agent reports "Not logged in"
- **THEN** the thread shows "Steward isn't signed in to the model. Set CLAUDE_CODE_OAUTH_TOKEN (model.auth: oauth) and restart steward.", the stream's error has `retryable: false`, and the run record has error kind `model_auth`

#### Scenario: Brief without a credential
- **WHEN** the morning brief's first attempt fails with `model_auth`
- **THEN** no further attempts are made, and the stored failure note says steward isn't signed in to the model

