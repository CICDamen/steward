# Proposal

## Why

Steward's guardrails already produce evidence, but none of it is visible. The gateway writes every policy decision, tool outcome, rejected request and refused egress attempt to an append-only log, but nothing reads that log. And some things are not recorded at all:

- refusals that happen inside the steward pod, from the `PreToolUse` guard and the SDK's own permission denials
- what each agent run cost and how it ended (model, tokens, duration, errors)
- which runs the scheduler started

Without this, I can't answer basic questions. What did the agent touch today? Was anything refused, and why? When did a session become tainted? Is the log intact? Did this morning's brief fail at the model or at a tool? Milestone 2 adds outbound actions and approvals, so this record has to be readable and trustworthy before that work starts.

## What Changes

- **Agent run log in the steward app:** an append-only record of each agent run (chat turn, morning brief, conflict check). It records what triggered the run, the gateway session, the model, start and end time, the outcome, the error kind, token usage, cost and the number of tool calls. No prompts, replies or tool results are stored.
- **Refusals recorded where they happen:**
  - The steward pod's `PreToolUse` guard records every tool it blocks.
  - The SDK result's `permission_denials` are recorded per run, by tool name only.
  - Gateway refusals (`deny`, `needs_approval`, `reject`, refused egress) stay in the gateway log, unchanged.
- **Tamper-evident gateway log:** a hash chain over `audit_log` rows, kept in a separate append-only table and backfilled for existing rows. A verify routine reports the first broken link, if any.
- **Read-only audit API:**
  - The gateway serves `/audit/*` behind the caller token: a filtered, paginated event list, summary counts and chain verification.
  - The steward app relays it under `/api/audit/*`. It also serves its own run log and joins the two by session ID.
- **Audit console in the PWA:** a new "Activity" section reached from the header nav. It has:
  - an overview with today's counts, refusals called out and a "log verified" badge
  - a filterable timeline of events (type, decision, tool, session, time range)
  - a session view that shows one thread's runs, tool calls, taint changes and refusals in order, linked to the chat thread while that thread still exists
  - a refusals view
  - an export of the visible events as JSONL
  - live updates while the console is open
- **Privacy rule kept:** audit data never holds tool arguments, fetched content, prompts or model output, only the argument hash, categories and reasons. The console shows the hash and reason codes, never content.
- **Retention:** the gateway log and its chain are kept forever, as today. The run log is kept forever too, since it holds no content. Links to chat threads older than the 90-day chat retention show as "thread expired".

## Capabilities

### New Capabilities

- `agent-audit`: what the system records about agent activity outside the gateway's tool pipeline (runs, guard refusals, SDK permission denials), the event types and fields, the no-content rule, retention, and how gateway and app records are joined and queried.
- `audit-console`: the Activity section of the PWA (overview, timeline, session trace, refusals, export, live updates) and what it may and may not display.

### Modified Capabilities

The `tool-gateway` and `agent-runtime` capabilities are still in the unarchived change `add-whats-next-and-morning-brief`, so `openspec/specs/` has no main spec for them yet. Their deltas here only add requirements and change none:

- `tool-gateway`: adds the tamper-evident hash chain and the authenticated, read-only audit query API.
- `agent-runtime`: adds that every agent run and every guard refusal is recorded in the run log.

## Impact

- **Code:**
  - `apps/gateway`: a migration (`audit_chain` table plus triggers), chain writing inside `audit()`, a verify routine, and `/audit/*` routes in `app.ts`.
  - `apps/steward`:
    - a migration for `agent_runs` and `agent_events`
    - recording in `agent/runner.ts`, `agent/options.ts` (guard), `chat.ts`, `brief.ts`, `conflicts.ts`
    - audit routes next to `routes.ts`
    - an SSE feed
    - new `web/src/components/Activity*.tsx` views and styles
- **Dependencies:** none new. Charts are small inline SVG, and hashing uses `node:crypto`.
- **Security surface:**
  - The audit API is read-only, sits behind the existing caller token on the gateway, and is reachable from the app only over the tailnet, like the rest of the UI.
  - It is not an MCP tool, so the agent can't read it.
- **Ops:** the gateway migration backfills the chain once at startup. That costs time proportional to the size of the log, which is small at this stage.
- **Out of scope:**
  - exporting to external observability backends (OpenTelemetry, Loki)
  - alerting on refusals through push
  - multi-user access control
  - approvals UI (milestone 2), though the console is built to show approval events when they exist
