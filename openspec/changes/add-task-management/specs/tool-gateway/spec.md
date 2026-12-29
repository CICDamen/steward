# Spec Delta

## ADDED Requirements

### Requirement: App-only tools
The gateway SHALL serve some tools only to the steward app and not to the agent. They SHALL be reachable only through a separate endpoint with its own caller token, which SHALL NOT be present in the agent's process. Policy checks and audit SHALL apply to them as to every other tool.

#### Scenario: Agent lists its tools
- **WHEN** the agent lists its tools
- **THEN** no calendar write tool is in the list

#### Scenario: Agent calls an app-only tool
- **WHEN** a call to an app-only tool arrives on the agent's endpoint
- **THEN** it is denied with reason `unknown_tool` and audited

#### Scenario: Agent token on the app endpoint
- **WHEN** a request to the app endpoint carries the agent's caller token
- **THEN** the gateway responds 401 and executes nothing

#### Scenario: Same token for both
- **WHEN** the app token is set to the same value as the agent's caller token
- **THEN** the app endpoint doesn't exist, and readiness names the problem without showing the token
