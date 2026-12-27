# Design

## Context

- **The gateway already records a lot:**
  - `apps/gateway/src/db.ts` defines `audit_log`, with update and delete triggers that abort.
  - Its kinds are `tool_call`, `tool_outcome`, `request_rejected`, `egress_refused`, `push_subscribed`, `push_unsubscribed` and `push_sent`.
  - `executor.ts` writes `tool_call` (decision, reason, taint after the decision) inside the same transaction as `decide()`, then writes `tool_outcome` after the handler runs.
  - `proxy.ts` reports refused CONNECTs through `onRefused`.
  - Nothing reads the log except tests (`auditRows`).
- **Sessions map to threads:**
  - The gateway session ID is the chat thread ID for chat turns and briefs, because `queryOptions` sets `X-Steward-Session: threadId`.
  - Direct calls with no model use fixed IDs, like `ui:conflicts`, and the scheduler's IDs.
  - So the session ID is the join key between the two pods.
- **Nothing is recorded in the steward pod:**
  - `agent/runner.ts` sees every SDK message, including the `result` message. That message carries `usage`, `total_cost_usd`, `num_turns`, `duration_ms` and `permission_denials` (`SDKPermissionDenial[]`: tool name, tool use ID, input).
  - `runTurn` passes on text, tool names and done or error, and drops everything else.
  - `gatewayOnlyGuard` in `agent/options.ts` denies non-gateway tools silently.
  - SDK docs: denials from a `PreToolUse` hook are not covered by the auto-deny event, so the guard must record its own denials.
- **The UI:**
  - React 19 + Vite PWA with a hand-rolled router in `App.tsx` (`usePath`, `navigate`, `link`).
  - Plain CSS with design tokens in `styles.css` (`--bg`, `--fg`, `--muted`, `--line`, `--accent`, `--warn`, light and dark).
  - The layout is a 720px column.
  - SSE is already used for chat (`readSSE` in `api.ts`).
  - The steward server relays push calls to the gateway with the caller token (`routes.ts`); the audit relay copies that pattern.
- **Constraints carried over from M1:**
  - The audit log never holds arguments or content.
  - The agent must not gain any new capability.
  - Access is tailnet-only with no app login.
  - No new runtime dependencies without a reason.

## Goals / Non-Goals

**Goals:**

- One place to see what the agent did, what was refused and why, and what each run cost, across both pods.
- Make refusals impossible to miss, including those that never reach the gateway.
- Tamper evidence for the gateway log that I can check from the UI.
- A console that feels like part of the app (same tokens, same navigation, mobile-first) and is good enough to use daily.

**Non-Goals:**

- Shipping telemetry to external backends (OpenTelemetry, Loki, Grafana). The record shapes should map cleanly onto them later, but nothing is exported now.
- Alerting or push notifications on refusals.
- Showing arguments or content, even redacted.
- An approvals UI. That is milestone 2, but the event model already covers `needs_approval` and the approval kinds to come.

## Decisions

### D1. Two stores, joined at read time, not one central log

- **Decision:**
  - The gateway keeps owning `audit_log`.
  - The steward app gets its own append-only tables: `agent_runs`, `agent_events` (`tool_use`, `refusal`) and `job_runs`.
  - The app merges both sources at query time.
- **Why:**
  - Each pod records what only it can observe. The policy decisions and egress are in the gateway, and runs, cost and guard denials are in the app.
  - Writing app events into the gateway would add a write API to the credential-holding service. That API could be called by anything holding the caller token, which includes the agent's MCP header.
- **Alternative considered:** a gateway `POST /audit/events` endpoint. Rejected because it widens the gateway's write surface and lets the agent's process, which has the token, forge entries.

### D2. Run recording wraps `runTurn`

- **Decision:**
  - A `recordRun(store, meta, events)` wrapper around `runTurn` opens the `agent_runs` row before the first message.
  - It writes a `tool_use` event for each tool event.
  - On the result message it closes the row with usage, cost, number of turns, tool count, outcome and error kind, and writes one `refusal` per `permission_denials` entry, tool name only.
  - `runTurn` passes the result message's metadata out through its `done` and `error` events instead of dropping it.
- **Run ID and guard:**
  - The run ID is created by the wrapper.
  - The guard learns the run ID through a closure: `queryOptions` takes an `onRefusal(toolName)` callback, bound per run.
  - This keeps `gatewayOnlyGuard` pure and testable.
- **Failure handling:**
  - Recording failures are caught and logged as codes, never content.
  - A failure to record never fails the turn. Availability for the user wins over completeness. A missing run shows up as a gap in the trail.
- **Startup:** any `agent_runs` row with `ended_at IS NULL` is closed as `aborted`.
- **Sign-in failures:**
  - Without a model credential, the agent quits in under a second with "Not logged in · Please run /login". Before this change that showed up only as a generic `failed`, with nothing in the gateway's log.
  - `classifyError` checks for sign-in failures first and returns `model_auth`. The chat names the setting to set for the configured auth mode, and the brief doesn't retry.
- **Cost of resumed runs:**
  - The SDK's `total_cost_usd` is a running total for a resumed session, and chat follow-ups resume the thread's session.
  - So each run stores the reported total (`cost_reported_usd`) and marks whether it resumed.
  - Its own `cost_usd` is the reported total minus the previous run's reported total for the same session.
  - Token counts come from `usage`, which covers only the main loop of this query.

### D3. Append-only in the app enforced by triggers, with a single "close" update

- **Decision:**
  - `agent_events` and `job_runs` closures follow the same rule as runs.
  - The `BEFORE DELETE` triggers abort.
  - The `BEFORE UPDATE` triggers abort unless `OLD.ended_at IS NULL` and only the closing columns change.
- **Retention:** `retention.ts` must not touch these tables. A test asserts the delete trigger fires if it ever does.
- **Alternative considered:** separate "start" and "end" event rows, insert-only. Rejected because it makes summary queries and the UI's per-run view clumsier. The one-time close keeps the rows simple.

### D4. Hash chain in a side table

- **Decision:** a new table `audit_chain(audit_id INTEGER PRIMARY KEY REFERENCES audit_log(id), prev_hash TEXT, hash TEXT)`, with abort triggers on update and delete.
- **Hash:** `hash = sha256(prev_hash || canonical_json(row))` over every `audit_log` column.
- **When it is written:** inside `audit()` in the same transaction as the insert. `audit()` becomes a transaction, and it already runs inside the executor's `decideAndRecord` transaction for tool calls; better-sqlite3 nests these as savepoints.
- **Backfill:** a migration step after the table exists, in ID order.
- **Verification:** `verifyChain(db)` walks the rows and returns `{ ok: true, count } | { ok: false, firstBadId }`. It streams with `iterate()`, so memory stays constant.
- **Why a side table:** `audit_log` cannot be altered row by row because of its triggers. Adding columns and filling them would need `UPDATE`, which the triggers forbid, and that is the point.
- **What it protects against:** accidental or casual edits. It does not stop an attacker who can rewrite the whole file, including the chain. That limit is documented. Anchoring the head hash elsewhere (for example, printing it to the pod log every day) is noted as a follow-up.

### D5. Gateway audit API and app relay

- **Gateway routes** (caller token required, GET only):
  - `GET /audit/events?since&until&kind&decision&tool&session&before&limit`: newest first, `limit` at most 200, cursor `before=<id>`.
  - `GET /audit/summary?since&until`: counts grouped by kind, decision, reason and outcome category, plus distinct tainted sessions.
  - `GET /audit/verify`
- **App routes** under `/api/audit`:
  - `events`: merges gateway events with app events in time order, cursor-paged by an opaque `{gwBefore, appBefore}` cursor.
  - `summary`: combines both sources and adds tokens and cost.
  - `sessions/:id`: the full trace for one session, not paged, capped at 2,000 events.
  - `verify`: relayed from the gateway.
  - `stream`: SSE.
  - `export`: JSONL, the same filters, streamed.
- **Gateway outage:** if the gateway fails, `events` and `summary` return the app's data with `partial: true, reason: "gateway_unreachable"`.
- **Why merge in the app:** the UI already only talks to the steward server, and this keeps a single tailnet-facing origin.

### D6. Live updates by polling inside an SSE stream

- **Decision:**
  - `/api/audit/stream` keeps an SSE connection open.
  - The server polls both sources every 2 s for rows newer than the last IDs it sent, and pushes them as `event` messages.
  - It sends a heartbeat every 20 s and stops when the client disconnects.
- **Why:** the gateway has no push channel to the app, and adding one is not worth it for a single user. Polling SQLite by ID is cheap.
- **Alternative considered:** client-side polling of `/events`. Rejected because SSE reuses the existing `readSSE` helper and avoids refetching filtered pages.

### D7. Normalised event shape for the UI

Both sources are mapped to one TypeScript type in `web/src/types.ts`:

```ts
type AuditEvent = {
  id: string;            // "gw:123" | "app:run:abc" | "app:ev:456"
  ts: string;            // ISO UTC
  source: "gateway" | "app";
  type: "run" | "job" | "tool_use" | "tool_call" | "tool_outcome"
      | "refusal" | "request_rejected" | "egress_refused" | "push";
  sessionId: string | null;
  runId: string | null;
  tool: string | null;
  decision: "allow" | "deny" | "needs_approval" | "reject" | null;
  reason: string | null;           // code; UI maps to words
  outcome: string | null;          // ok | error:<category> | aborted
  tainted: boolean | null;
  argsHash: string | null;
  detail: string | null;           // non-sensitive, e.g. refused host
  run?: { trigger: string; model: string; tokensIn: number; tokensOut: number;
          cacheRead: number; costUsd: number; turns: number; toolCalls: number;
          endedAt: string | null; errorKind: string | null };
};
```

- **What counts as a refusal:** gateway `tool_call` with a decision other than `allow`, `request_rejected`, `egress_refused`, and app `refusal`.
- **Where that rule lives:** once, in `isRefusal()` on the server, so summary and UI agree.

### D8. Console UX

- **Navigation:**
  - "Activity" sits in the header nav next to Conflicts and Settings.
  - A dot badge appears when there were refusals since I last opened it. "Last opened" is a timestamp in `preferences`.
- **Routes:** `/activity` (overview), `/activity/timeline`, `/activity/refusals` and `/activity/session/:id`. Filters live in the query string.
- **Overview:**
  - a row of stat tiles: runs, tool calls, refusals in `--warn` when above zero, errors, and tokens and cost
  - a small inline-SVG activity strip: bars per hour for today, per day for 7 or 30 days, with refusal ticks
  - "Latest refusals"
  - an integrity badge
- **Timeline:**
  - compact rows with the time (tabular numbers), a type icon or label, the tool, and a decision chip (allow in muted text, deny and reject in warn, needs_approval in accent)
  - a taint dot
  - tap a row to expand it and see the hash, reason in words plus the code, the outcome, the session link and the run link
  - a sticky filter bar with chips. On narrow screens it collapses into a "Filters" sheet.
- **Session trace:**
  - a vertical rail grouped by run
  - each run header shows the trigger, model, duration, tokens and cost, and the outcome
  - a "became tainted here" marker
  - a link to `/t/:id`, or "thread expired"
  - `ThreadView` gets an "Activity" link to this trace
- **Refusals view:** grouped by reason with counts, then a list. The reason glossary (code to sentence) lives in `web/src/audit-reasons.ts`.
- **Charts:** hand-written SVG, not a chart library. They are small, themeable through CSS variables, and add no dependency.
- **Contrast:** measured contrast is at least 4.97:1. That lowest value is muted text on the surface colour; warning chips are 5.70:1 in light mode and 8.82:1 in dark, and accent chips are 7.53:1 and 6.38:1.
- **Styling:** new rules go in `styles.css` using the existing tokens. A max width of 720px is kept on phones, and Activity pages may widen to 960px on desktop through a page modifier class, because tables benefit from it.

### D9. Export

- **Decision:** `/api/audit/export` streams JSONL with the same filters as `events`, and the UI triggers it as a download.
- **Content:** only the normalised fields, so no content can leak through export.

## Risks / Trade-offs

- **Joining at read time costs some latency** → The tables are small (single user) and indexed on `ts` and `session_id`. The merge is O(page size).
- **Cost and usage figures come from the SDK and may be estimates** → They are labelled "as reported by the SDK" in the UI, not used for billing.
- **The hash chain cannot stop a whole-file rewrite** → This is documented. Daily anchoring of the head hash is a follow-up.
- **The caller token gives read access to the audit API** → It is read-only and holds no content. The agent has no HTTP tool to use it with, because its built-in tools are disabled and egress is proxied to model hosts only.
- **A recording failure could hide a run** → Failures are logged as codes. Startup closes orphaned runs, and a gap shows as a session with gateway events but no run.
- **No login on the console** → The same boundary as the rest of the app (tailnet). The audit data holds no content, which limits exposure.

## Migration Plan

1. Gateway migration 2: `audit_chain` table, its triggers and the backfill. It is idempotent through `schema_migrations`.
2. App migration: `agent_runs`, `agent_events`, `job_runs` and their triggers and indexes.
3. Deploy the gateway first. The app handles a 404 from `/audit/*` as gateway unavailable, so the deploy order is not critical.
4. Rollback: older images ignore the new tables. Nothing needs undoing.

## Open Questions

- Should the integrity badge also check that the chain head has not gone backwards between visits (store the last seen head ID and hash in `preferences`)? Proposed: yes, cheap, decide during implementation.
- Should Activity show gateway `push_*` events by default, or hide them behind a filter as noise? Proposed: hidden by default.
