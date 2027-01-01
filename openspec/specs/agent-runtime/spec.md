# agent-runtime Specification

## Purpose

Defines how steward runs the Claude agent: isolated from local Claude Code configuration, limited to the gateway's tools, reachable to the internet only through the gateway, and with model credentials chosen by configuration.

## Requirements

### Requirement: Gateway tools only
The agent SHALL have no built-in tools such as shell, file access, web fetch or web search. Its only tools SHALL be those the gateway offers to the agent over MCP, plus the SDK's `StructuredOutput` tool on runs that set an output schema. `StructuredOutput` runs nothing; it only returns the run's JSON to steward.

#### Scenario: Built-in tool unavailable
- **WHEN** the model attempts to call a built-in tool such as Bash, Read, WebFetch or WebSearch
- **THEN** the tool is not available, and nothing executes

#### Scenario: Structured output on a brief run
- **WHEN** a morning brief run, which sets an output schema, calls `StructuredOutput`
- **THEN** the guard allows it and the run's JSON is returned to steward

#### Scenario: Structured output outside a schema run
- **WHEN** a chat turn, which sets no output schema, calls `StructuredOutput`
- **THEN** the guard denies it and records the refusal

#### Scenario: Gateway tools available
- **WHEN** a chat session starts
- **THEN** the agent's tool list contains exactly the tools the gateway offers to the agent, and none of its app-only tools

#### Scenario: Capture run
- **WHEN** a task capture run starts
- **THEN** it isn't connected to the gateway's tools, and it can only return its structured output

### Requirement: No ambient configuration
The agent SHALL NOT load user, project or local Claude Code settings, CLAUDE.md files, auto memory, plugins, claude.ai connectors or `.mcp.json`.

#### Scenario: Stray settings are ignored
- **WHEN** a `.claude/settings.json` or CLAUDE.md exists in the agent's home or working directory
- **THEN** the agent's behaviour and tool set are unaffected

### Requirement: Nonessential traffic disabled
The agent runtime SHALL disable telemetry, error reporting, auto-update and feature-flag traffic.

#### Scenario: Only model traffic leaves the agent
- **WHEN** a chat turn completes
- **THEN** the gateway proxy has received CONNECT requests only for allowlisted model hosts

### Requirement: Egress only through the gateway
The agent pod SHALL be able to open network connections only to the gateway (MCP, proxy and internal API ports) and cluster DNS. All model API traffic SHALL go through the gateway proxy.

#### Scenario: Direct internet access blocked
- **WHEN** a process in the agent pod connects directly to a public IP address
- **THEN** the connection is blocked by network policy

#### Scenario: Policy active before start
- **WHEN** the agent pod starts
- **THEN** the application container starts only after egress isolation has been verified to be in effect

### Requirement: Swappable model credentials
The model credential mode SHALL be chosen by configuration from `oauth` (subscription token from `claude setup-token`), `api_key`, `bedrock` and `vertex`, with `oauth` as the default. Switching modes SHALL require only config and Secret changes.

#### Scenario: Switch to API key
- **WHEN** config sets the auth mode to `api_key` and the API key Secret is present
- **THEN** the agent authenticates with the API key, ignores any OAuth token, and the proxy allowlist drops `platform.claude.com`

#### Scenario: Missing credential
- **WHEN** the configured mode's credential is absent at startup
- **THEN** the app fails readiness with a log message naming the missing setting, without printing any secret

### Requirement: Configurable model
The model used for chat and briefs SHALL be set in configuration.

#### Scenario: Model override
- **WHEN** config sets a model identifier
- **THEN** chat turns and brief generation use that model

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

### Requirement: No transcripts for one-off runs
Agent runs that are never continued SHALL NOT save a session transcript to disk. These are reply drafting, Google Chat reply drafting, style learning and capture from dropped images or text. What such a run writes to steward's database, such as draft text, example pairs and proposals, is unaffected.

#### Scenario: Drafting run leaves no transcript
- **WHEN** a reply-drafting run reads three mail threads and writes two drafts
- **THEN** no session transcript of that run exists on disk afterwards, and both drafts appear in the run summary

#### Scenario: Learning still works
- **WHEN** the learning job finds that I sent an edited version of a draft
- **THEN** the example pair and any proposals are stored as before, and no session transcript of the learning call exists on disk
