# Spec Delta

## MODIFIED Requirements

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
