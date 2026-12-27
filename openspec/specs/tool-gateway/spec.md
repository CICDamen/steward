# tool-gateway Specification

## Purpose

A separate service that is the only holder of tool credentials and the only path from steward to the outside world. It exposes tools over MCP, enforces the action policy, writes the audit log, forwards model API traffic by hostname and sends content-free web push.

## Requirements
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

