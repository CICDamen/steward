# tool-gateway Specification

## Purpose

A separate service that is the only holder of tool credentials and the only path from steward to the outside world. It exposes tools over MCP, enforces the action policy, writes the audit log, forwards model API traffic by hostname and sends content-free web push.

## Requirements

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

### Requirement: Tamper-evident audit chain
Every audit log record SHALL be linked into a hash chain. The hash of each record SHALL cover its fields and the previous record's hash. The chain SHALL be stored in an append-only table and written in the same transaction as the record. Records that existed before the chain was introduced SHALL be backfilled once, in ID order.

#### Scenario: Chain grows with the log
- **WHEN** an audit record is written
- **THEN** exactly one chain entry for that record ID exists, whose previous hash equals the hash of the preceding record's chain entry

#### Scenario: Verification detects an edit
- **WHEN** a record's stored fields are changed outside the application (for example, by editing the SQLite file with the triggers dropped) and verification runs
- **THEN** verification reports the ID of the first record whose hash no longer matches

### Requirement: Read-only audit API
The gateway SHALL serve a read-only audit API, protected by the caller token, with:
- `GET /audit/events`: filter by time range, kind, decision, tool and session, with cursor paging by record ID
- `GET /audit/summary`: counts over a time window
- `GET /audit/verify`: the chain verification result

The API SHALL NOT expose a way to change or delete records, and SHALL NOT be listed as an MCP tool.

#### Scenario: Missing caller token
- **WHEN** a request to `/audit/events` lacks the caller token
- **THEN** the gateway responds 401

#### Scenario: Paging
- **WHEN** `/audit/events` is called with `before=<id>` and `limit=50`
- **THEN** it returns at most 50 records with IDs lower than `<id>`, newest first, and a cursor for the next page if more exist

#### Scenario: Agent cannot read the audit log
- **WHEN** the agent lists its tools
- **THEN** no tool gives access to audit records

### Requirement: App-only tools
The gateway SHALL serve some tools only to the steward app and not to the agent. They SHALL be reachable only through a separate endpoint with its own caller token, which SHALL NOT be present in the agent's process. Policy checks and audit SHALL apply to them as to every other tool.

#### Scenario: Agent lists its tools
- **WHEN** the agent lists its tools
- **THEN** no calendar write tool and no Atlas tool is in the list

#### Scenario: Agent calls an app-only tool
- **WHEN** a call to an app-only tool arrives on the agent's endpoint
- **THEN** it is denied with reason `unknown_tool` and audited

#### Scenario: Agent token on the app endpoint
- **WHEN** a request to the app endpoint carries the agent's caller token
- **THEN** the gateway responds 401 and executes nothing

#### Scenario: Same token for both
- **WHEN** the app token is set to the same value as the agent's caller token
- **THEN** the app endpoint doesn't exist, and readiness names the problem without showing the token

### Requirement: Creating approvals
The gateway SHALL let the app, with the app token, create an approval for one session, one app-only tool and its exact arguments. The gateway SHALL compute the argument hash itself, apply the configured expiry and record the creation in the audit log. It SHALL refuse an approval for an unknown tool, for arguments that don't match the tool's schema, or for a tool the agent can call.

#### Scenario: Approval created
- **WHEN** the app requests an approval for a valid board change
- **THEN** one unused approval exists for exactly those arguments, and the audit log has a record of it without the arguments

#### Scenario: Changed arguments
- **WHEN** the app then calls the tool with a different title
- **THEN** the call is not executed

#### Scenario: Agent token
- **WHEN** a request to create an approval carries the agent's caller token
- **THEN** the gateway responds 401 and creates nothing

### Requirement: Atlas credential
The gateway SHALL be the only component that holds the Atlas credential. If Atlas issues a new credential when the current one is refreshed, the gateway SHALL store it so that a restart doesn't need a new sign-in. The stored credential SHALL NOT appear in tool results, logs or audit records.

#### Scenario: Restart after a refresh
- **WHEN** Atlas replaced the credential during a refresh and the gateway restarts
- **THEN** the next Atlas call works without me signing in again

#### Scenario: Atlas not connected
- **WHEN** Atlas is enabled and no valid credential is present
- **THEN** the gateway stays ready, all other tools work, and Atlas tools return the error category `auth_expired`

### Requirement: Fixed set of Atlas operations
The gateway SHALL call only the Atlas operations that sync needs: reading my tasks, one task, my projects and one project, and creating and updating tasks. It SHALL NOT call any other Atlas operation, including comments, meetings and transcripts.

#### Scenario: Other operation
- **WHEN** gateway code attempts an Atlas operation outside this set
- **THEN** no request is made, and the attempt is audited
