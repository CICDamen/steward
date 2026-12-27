# Tasks

## 1. Gateway: tamper-evident log and audit API

- [x] 1.1 Add gateway migration 2: `audit_chain` (audit_id PK, prev_hash, hash) with update/delete abort triggers, and a backfill over existing `audit_log` rows in ID order; verify a test on a DB with pre-existing rows produces a contiguous chain and that UPDATE/DELETE on `audit_chain` fails
- [x] 1.2 Make `audit()` in `apps/gateway/src/db.ts` insert the row and its chain entry in one transaction (nesting safely inside `decideAndRecord`); verify a test shows each new record gets exactly one chain entry linked to the previous hash
- [x] 1.3 Implement `verifyChain(db)` using `iterate()` returning `{ ok, count } | { ok: false, firstBadId }`; verify a test that drops the triggers, edits one row, and gets that row's ID back
- [x] 1.4 Add `GET /audit/events`, `/audit/summary` and `/audit/verify` to `app.ts` behind `bearerMatches`, with zod-validated query params, `limit` ≤ 200 and `before` cursor; verify tests for 401, filters, paging without overlap, and that no non-GET method exists on `/audit/*`
- [x] 1.5 Add a test asserting `registry.mcpToolList()` exposes no audit access, and document the audit API and chain in `apps/gateway/README.md`; verify the README matches the routes

## 2. Steward app: run log and refusal capture

- [x] 2.1 Add app migration for `agent_runs`, `agent_events`, `job_runs` with indexes on `ts` and `session_id`, delete-abort triggers and close-once update triggers; verify tests that a closed run cannot be updated and no row can be deleted
- [x] 2.2 Extend `runTurn` events so `done`/`error` carry the result metadata (`usage`, `total_cost_usd`, `num_turns`, `permission_denials` tool names); verify existing runner tests still pass and new ones cover the metadata
- [x] 2.3 Implement `recordRun` around `runTurn` (open row, `tool_use` events, close with figures, one `refusal` per permission denial, recording errors swallowed and logged as codes); verify tests with a stubbed `queryFn` for success, model error, and a failing store that does not break the turn
- [x] 2.4 Give `queryOptions` an `onRefusal` callback bound per run and call it from `gatewayOnlyGuard` before denying; verify a test that a `Bash` PreToolUse input yields a deny and one `refusal` event with source `guard`
- [x] 2.5 Route chat turns, retries and brief attempts through `recordRun` (`chat.ts`, `brief.ts`) and record `job_runs` for morning brief, conflict check and retention in `scheduler.ts`; verify each trigger produces the expected run/job rows in tests
- [x] 2.6 Close orphaned runs as `aborted` at startup in `index.ts`; verify with a test that seeds an open run
- [x] 2.7 Confirm `retention.ts` leaves audit tables alone, and add a content-scan test (read fixture mail through a turn, then search the audit tables for its subject/snippet); verify both pass
- [x] 2.8 Classify model sign-in failures ("Not logged in", invalid key, 401, expired or revoked OAuth token) as error kind `model_auth`: name the setting to set in the chat error, mark it not retryable, stop brief retries, and add it to the reason glossary; verify runner, chat and brief tests

## 3. Steward app: audit API

- [x] 3.1 Add `isRefusal()` and the normaliser that maps gateway rows and app rows into `AuditEvent` (design D7); verify unit tests per row kind
- [x] 3.2 Add a gateway-client method for `/audit/*` with the caller token and timeout; verify a test against the fake gateway in `src/test/fake-gateway.ts`
- [x] 3.3 Implement `/api/audit/events` (merged, opaque two-part cursor), `/summary` (both sources, tokens/cost, tainted sessions), `/sessions/:id`, `/verify`, and `partial: true` on gateway failure; verify integration tests for merge order, paging, filters and the partial case
- [x] 3.4 Implement `/api/audit/stream` (SSE, 2 s poll by last-seen IDs, 20 s heartbeat, cleanup on disconnect) and `/api/audit/export` (JSONL, same filters); verify tests that a new row appears on the stream and the export line count matches the filter
- [x] 3.5 Add the client-side `/activity*` routes to the app shell fallback comment and docs in `apps/steward/README.md`; verify a deep link to `/activity/session/x` returns the shell

## 4. PWA: Activity console

- [x] 4.1 Add `AuditEvent` types, `api.audit*` methods and `web/src/audit-reasons.ts` (reason code → sentence for every policy, proxy, guard and error code); verify a test that every reason code emitted by gateway and app has a sentence
- [x] 4.2 Add "Activity" to the header nav with an unseen-refusals dot (last-opened timestamp in preferences) and route `/activity*` in `App.tsx`; verify component tests for navigation and the dot
- [x] 4.3 Build the overview (stat tiles, window switcher, inline-SVG activity strip with refusal ticks, latest refusals, integrity badge, quiet-day state); verify component tests with fixture summaries including a broken chain and an empty window
- [x] 4.4 Build the timeline (URL-synced filter chips, collapsible filter sheet under 480px, expandable rows showing hash/reason/outcome, infinite "load more", live prepend from the stream); verify component tests for filtering, expansion showing no argument values, and paging without duplicates
- [x] 4.5 Build the session trace (grouped by run with run header figures, taint marker, thread link or "thread expired") and add an "Activity" link in `ThreadView`; verify component tests for the taint marker and expired thread
- [x] 4.6 Build the refusals view (grouped by reason with counts, links to traces) and the JSONL export button; verify component tests with mixed gateway/app refusals
- [x] 4.7 Add styles using existing tokens (chips, stat tiles, rail, 960px wide modifier for Activity pages) and check light/dark and 360px width; verify manually in the browser and record contrast of warn/accent chips ≥ 4.5:1

## 5. Wrap-up

- [x] 5.1 Update the root `README.md` ("Everything is audited" and Capabilities) to describe the run log, refusal capture, chain and Activity console; verify links resolve
- [x] 5.2 Run `pnpm lint && pnpm typecheck && pnpm test` and `openspec validate add-agent-audit-console --strict`; verify all pass
- [x] 5.3 Smoke test against the dev gateway: ask "what's next?", trigger a guard refusal with a test hook, and check overview, timeline, session trace, refusals and export reflect it; verify by screenshot
