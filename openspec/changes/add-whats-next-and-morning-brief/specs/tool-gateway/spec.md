# Spec Delta

## Purpose

A separate service that is the only holder of tool credentials and the only path from steward to the outside world. It exposes tools over MCP, enforces the action policy, writes the audit log, forwards model API traffic by hostname and sends content-free web push.

## ADDED Requirements

### Requirement: Credential custody
The gateway SHALL be the only component that holds the Google OAuth refresh token, the VAPID private key and any future tool credential. These SHALL NOT be present in the steward app's environment, files or tool results.

#### Scenario: Tool results carry no credentials
- **WHEN** any gateway tool returns a result
- **THEN** the result contains no access tokens, refresh tokens, client secrets or keys

#### Scenario: App deployment has no tool credentials
- **WHEN** the steward app's pod spec and mounted Secrets are inspected
- **THEN** none of them contains a Google credential or the VAPID private key

### Requirement: Authenticated MCP endpoint
The gateway SHALL expose its tools over MCP via HTTP. It SHALL reject requests that lack a valid caller token or a session identifier.

#### Scenario: Missing caller token
- **WHEN** an MCP request arrives without the shared caller token
- **THEN** the gateway responds 401 and executes nothing

#### Scenario: Session identifier required
- **WHEN** a tool call arrives without a session identifier header
- **THEN** the gateway rejects it, and the attempt is recorded in the audit log

### Requirement: Policy enforcement on every call
The gateway SHALL evaluate the action policy before executing any tool call and SHALL execute only calls whose decision is `allow`.

#### Scenario: Denied call is not executed
- **WHEN** the policy returns `deny` or `needs_approval`
- **THEN** the gateway calls no external API and returns a tool error that states the reason

### Requirement: Append-only audit log
The gateway SHALL record every tool request in an append-only audit log, including denied ones. Each record SHALL hold the time, session, tool, a hash of the arguments, the decision, the reason, the taint state and the outcome. The log SHALL NOT be updated or deleted.

#### Scenario: Allowed read is audited
- **WHEN** an allowed calendar read completes
- **THEN** one audit record exists with decision `allow`, the outcome and the session's taint state after the call

#### Scenario: Audit records are never removed
- **WHEN** retention jobs run
- **THEN** no audit records are deleted or modified

### Requirement: Model API egress proxy
The gateway SHALL provide an HTTPS CONNECT proxy for the agent. The proxy SHALL tunnel only to hosts on an allowlist derived from the configured model auth mode, and only on port 443.

#### Scenario: Allowed model host
- **WHEN** the agent sends CONNECT to `api.anthropic.com:443`
- **THEN** the proxy opens the tunnel

#### Scenario: Disallowed host
- **WHEN** the agent sends CONNECT to any host not on the allowlist, or to a port other than 443
- **THEN** the proxy refuses with 403, and the attempt is recorded in the audit log

#### Scenario: OAuth mode adds the token host
- **WHEN** model auth mode is `oauth`
- **THEN** the allowlist is `api.anthropic.com` and `platform.claude.com`; in `api_key` mode it is `api.anthropic.com` only

### Requirement: Content-free web push
The gateway SHALL send web push only from a fixed set of templates, identified by template ID. Push payloads SHALL contain no data taken from calendar, mail, chat or model output.

#### Scenario: Known template
- **WHEN** the app asks the gateway to send push template `brief_ready`
- **THEN** every registered subscription receives a notification with the template's fixed title and body and a link into the app

#### Scenario: Free text is refused
- **WHEN** a push request includes any field other than a known template ID
- **THEN** the gateway rejects it and sends nothing

### Requirement: Network isolation of the gateway
The gateway SHALL accept connections only from the steward app pod.

#### Scenario: Other pods cannot reach the gateway
- **WHEN** a pod in another namespace connects to the gateway's ports
- **THEN** the connection is blocked by network policy
