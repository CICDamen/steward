# Spec Delta

## Purpose

Defines how steward runs the Claude agent: isolated from local Claude Code configuration, limited to the gateway's tools, reachable to the internet only through the gateway, and with model credentials chosen by configuration.

## ADDED Requirements

### Requirement: Gateway tools only
The agent SHALL have no built-in tools such as shell, file access, web fetch or web search. Its only tools SHALL be those the gateway exposes over MCP, plus the SDK's `StructuredOutput` tool on runs that set an output schema. `StructuredOutput` runs nothing; it only returns the run's JSON to steward.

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
- **THEN** the agent's tool list contains exactly the gateway's registered tools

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
