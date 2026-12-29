# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
