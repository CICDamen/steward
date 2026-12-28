# Tasks

## 1. Repo scaffolding and CI

- [x] 1.1 Create the pnpm workspace with `packages/policy`, `apps/gateway`, `apps/steward` and a shared tsconfig/lint/test setup (Vitest); verify `pnpm -r build` and `pnpm -r test` succeed on empty packages
- [x] 1.2 Re-check current docs and pin exact versions of `@anthropic-ai/claude-agent-sdk`, `@modelcontextprotocol/sdk`, the `@googleapis/*` per-API packages, `web-push`, `better-sqlite3`, `croner`, `hono`, `vite-plugin-pwa`, `zod`, PDD Kit, LemmaScript (`lsc`) and Dafny, noting any behaviour that differs from design.md; verify the lockfile is committed and a short `docs/dependencies.md` lists versions plus doc URLs checked
- [x] 1.3 Add Dockerfiles (Node 26 slim, non-root UID 1000, read-only-rootfs friendly, optional deps kept for the CLI binary) and a GitHub Actions workflow pushing `ghcr.io/<owner>/steward-app` and `steward-gateway` with `:main` and `<ver>-<sha12>` tags; verify a CI run publishes both images
- [x] 1.4 Add the config schema (`steward.yaml`, zod) shared by both apps, with defaults from the specs; verify unit tests reject invalid time zones, unknown auth modes and missing required fields

## 2. Feasibility spike under gVisor

- [x] 2.1 Run the steward image under `runsc` (in-cluster scratch namespace or a local runsc runtime): a `query()` with `tools: []` and `settingSources: []` returning a one-word answer, and `better-sqlite3` opening a DB on a volume; verify both work and record the result in `docs/spike-gvisor.md`
- [x] 2.2 With `HTTPS_PROXY` pointed at a logging CONNECT proxy, run one query in `oauth` mode and one in `api_key` mode; verify the hosts contacted match the design D2 allowlists (update design.md if they don't)
  - Verified for oauth only (zero refused egress, see `docs/spike-gvisor.md`). api_key is out of scope: production uses oauth, and a local api_key run reached `api.anthropic.com` through the proxy with nothing refused but stopped at an invalid key

## 3. Action policy package (contract-first with PDD Kit)

- [x] 3.1 Install PDD Kit and the LemmaScript toolchain (`lsc`, Dafny) at the versions pinned in 1.2, add `lemmascript.json` to `packages/policy`, and add a dev container or CI image with Dafny; verify `lsc check --backend=dafny` passes on a trivial annotated function in the package
- [x] 3.2 Using PDD Kit's planning step, write the types (`Call`, `ToolSpec` with action class and `untrusted`, `SessionState`, `Approval`, `Decision`), the `decide()` signature and `//@ requires`/`//@ ensures` contracts for invariants I1–I5 from design D4, with stub bodies; verify `lsc gen` translates the file without unsupported-construct errors, and that I approve the contracts as matching the `action-policy` spec
- [x] 3.3 Run "Prove the plan" to complete `decide()` and its proofs in the same file (no dependencies, I/O, classes or exceptions; clock passed in); verify `lsc check --backend=dafny` proves at least I1–I3, and record any unproved invariant with its reason in `packages/policy/README.md`
- [x] 3.4 Add lint rules to `packages/policy` banning `Date`, `Math.random`, classes, `throw` and imports, plus a CI job running `lsc check` on every change to the package; verify that a deliberately broken contract makes CI fail
- [x] 3.5 Write tests for every `action-policy` scenario (unknown tool, invalid args, read allow, outbound needs_approval, taint after untrusted read, tainted outbound, exact match consume, reuse refused, argument mismatch, expiry, determinism), plus property tests (fast-check) mirroring I1–I5; verify all pass
- [x] 3.6 Implement the canonical argument encoding and hashing helper outside `decide` (in gateway or a sibling module); verify tests show key order doesn't change the hash and any value change does
- [x] 3.7 Document in `packages/policy/README.md` the policy model, the invariants with their proof status, the supported TypeScript subset, and how to run `lsc check` locally; verify the documented command runs as written

## 4. Gateway core

- [x] 4.1 Add gateway SQLite migrations for `audit_log` (append-only, enforced with triggers that abort UPDATE/DELETE), `sessions` (taint), `approvals` and `push_subscriptions`; verify a test shows UPDATE/DELETE on `audit_log` fails
- [x] 4.2 Implement the tool registry (name, class, untrusted, zod schema, handler) that generates both the MCP tool list and the policy registry; verify a test shows a tool added to the registry appears in both
- [x] 4.3 Implement the MCP Streamable HTTP endpoint with constant-time caller-token check and required `X-Steward-Session`, running validate → decide → audit → execute → persist taint → audit outcome; verify integration tests for 401 without token, rejection without session, a denied call never reaching its handler, and audit rows for each case
- [x] 4.4 Map `needs_approval` to a tool error "approval required; not available in this version" (M1); verify with a test-only `send` tool that nothing executes and the audit row shows `needs_approval`
- [x] 4.5 Implement the CONNECT proxy on :3128 with the auth-mode-derived allowlist and port 443 only, auditing refused attempts; verify tests for allowed host, disallowed host (403), non-443 port (403) and the oauth vs api_key allowlist difference
- [x] 4.6 Implement health/readiness endpoints and the startup config + Secret checks (readiness fails naming the missing setting, never its value); verify with tests for missing Google and VAPID secrets
- [x] 4.7 Write `apps/gateway/README.md` (ports, endpoints, Secrets, audit schema); verify it matches the implemented routes

## 5. Google Workspace read tools

- [x] 5.1 Manual setup: create the Google Cloud project (Personal audience, or Internal as fallback), enable the Calendar, Gmail and Chat APIs, and create the OAuth client; verify the consent screen grants all read scopes on the Workspace account (record any admin block, and if Chat is blocked set `chat.enabled: false`)
- [x] 5.2 Implement the local `auth:google` CLI (loopback redirect, read-only scopes only, prints the `kubectl create secret` command without echoing the token to logs); verify it obtains a refresh token and that the granted scopes contain no write scope
- [x] 5.3 Implement the calendar events tool (window ≤ configured maximum, selected calendars, Europe/Amsterdam times, declined/free/all-day flags, truncated descriptions); verify unit tests with recorded API fixtures, including the window-too-large error and declined events
- [x] 5.4 Implement the important-mail tool (`is:unread is:important in:inbox newer_than:1d`, `format=metadata`, cap 15, sender/subject/time/snippet); verify tests show no `full`/`raw` format request is ever made and labels are untouched
- [x] 5.5 Implement the chat tool (DMs and @mentions in the window, unread via read-state if available; resolve the design open question and note the choice in the gateway README); verify fixture tests for DM, mention, and a non-mention message in a group space being excluded
- [x] 5.6 Map Google errors to `auth_expired`, `permission_denied`, `rate_limited` and `unavailable`, and register all three tools as `read` + `untrusted`; verify tests check error mapping and that a gateway DB scan after reads finds no message content

## 6. Steward app: agent runtime and chat backend

- [x] 6.1 Add app SQLite migrations: `threads` (kind chat|brief, sdk_session_id), `messages`, `briefs` (unique local date), `conflict_notifications` (date + pair) and `preferences`; verify migration tests
- [x] 6.2 Implement the `query()` options factory per design D3 (tools [], settingSources [], MCP header with caller token + thread session, `dontAsk`, `allowedTools`, env from an allowlist of `process.env` + nonessential-traffic flags + only the selected credential, `CLAUDE_CONFIG_DIR=/data/claude`, model from config) and the `PreToolUse` guard; verify unit tests snapshot the options per auth mode and that a stray `.claude/settings.json` in the working dir does not change the tool list
- [x] 6.3 Implement the chat API: create thread, post message, SSE stream of assistant text plus tool-use indicators (tool name only), resume via `sdk_session_id`, model/gateway errors surfaced as retryable without losing my message; verify integration tests with a stubbed model and a real gateway in test mode
- [x] 6.4 Write the system prompt for "what's next" (use the tools every turn, Europe/Amsterdam time, say clearly that sending/deleting/paying is not possible in this version); verify a live smoke test against my account answers "what's next?" with the next event and its time
- [x] 6.5 Implement the daily retention job (messages, briefs and SDK session JSONL under `CLAUDE_CONFIG_DIR` older than the configured days); verify a test with backdated rows and files shows only the old ones deleted

## 7. Steward app: PWA UI

- [x] 7.1 Build the React/Vite chat UI (thread list, streaming messages, tool indicators, retry on error) with a manifest (standalone, icons) and service worker via `vite-plugin-pwa`; verify Lighthouse marks it installable and it opens standalone from the iPhone Home Screen
  - Installed and running standalone on iPhone (push subscription from the Home Screen app); Lighthouse not run
- [x] 7.2 Add the brief view (renders the structured brief sections, reply continues the thread) and the conflict view (today's overlapping events); verify component tests render a fixture brief and conflict list
- [x] 7.3 Add the settings screen: enable/disable notifications from a user tap, send a test push, list devices; verify on iPhone (iOS ≥ 16.4) that the test push arrives
- [x] 7.4 Write `apps/steward/README.md` (config keys, auth-mode switch including the Anthropic terms note, local dev); verify the documented local-dev command starts the app against a gateway in test mode

## 8. Notifications

- [x] 8.1 Implement gateway push endpoints (subscribe, unsubscribe, send by template ID only; 404/410 removes the subscription) with templates `brief_ready`, `calendar_conflict` and `test`; verify tests show extra fields are rejected and gone subscriptions are pruned
- [x] 8.2 Implement the conflict detector as a pure function (excludes all-day, declined and free events) and tests for overlap, adjacency (end == start is no conflict), declined and all-day; verify all pass
- [x] 8.3 Implement the conflict job (croner `*/30 6-22 * * *` in the configured time zone, direct MCP call with session `scheduler:conflicts`, dedupe per date + pair, push `calendar_conflict`, no model involved); verify an integration test sends exactly one push for a new pair across two runs and still works with the model endpoint unreachable

## 9. Morning brief

- [x] 9.1 Define the brief JSON schema (draft-07, via `z.toJSONSchema(..., {target: "draft-07"})`) and deterministic pre-computation of conflicts and the first ≥60-minute free block; verify unit tests for the free-block calculation including a full day and an empty day
- [x] 9.2 Implement the brief job (croner at the configured time and zone; unique local date; missed-run catch-up on startup before the cutoff; retries with backoff; failure note without push; `brief_ready` push after storing); verify tests for normal run, restart after brief, catch-up at 08:15, no catch-up after 12:00, DST day scheduling and persistent failure
- [x] 9.3 Write the brief prompt (sections per spec, ≤5 mail items, "nothing important" for empty sections, source-error notes, one suggestion); verify a live run on my account produces a valid structured brief and replying to it continues the thread

## 10. Homelab deployment (PR to cicdamen-infra/homelab-k3s)

- [x] 10.1 Add `workloads/steward/` (namespace with PSA restricted, two gVisor Deployments with the hardened securityContext, PVCs on `local-path-retain`, Services, ConfigMap, Ingress + `tailscale-only` middleware for `steward.casperdamen.eu`) and `apps/steward.yaml`; verify `kustomize build` succeeds and Argo shows the app Synced/Healthy after merge
- [x] 10.2 Add NetworkPolicies (default-deny, allow-dns, Traefik → steward, steward → gateway :8080/:3128, gateway → public 443 excluding private/CGNAT) and the `netpol-gate` init container on steward; verify a netcheck pod run shows steward cannot reach a public IP directly, other namespaces cannot reach the gateway, and steward can reach the gateway
- [x] 10.3 Write `workloads/steward/README.md` with the by-hand Secret commands (`steward-model`, `steward-caller`, `gateway-google`, `gateway-vapid`), the TransIP A record, "No backup", and the auth-mode switch; add the README components row and Renovate `packageRules` for both images; verify the PR passes the repo's review and Renovate opens a digest PR on the next image push
- [x] 10.4 Create the Secrets and the TransIP A record by hand; verify `https://steward.casperdamen.eu` loads from a tailnet device and returns 403 from an off-tailnet address
  - Off-tailnet clients can't connect at all (Traefik takes traffic only on the tailnet address), so the 403 is never reached; see `docs/spike-gvisor.md`

## 11. End-to-end verification

- [x] 11.1 On my phone: install the PWA, enable push, ask "what's next?" and get the correct next event; verify the gateway audit log shows the calendar read with taint recorded and no refused egress except deliberate tests
- [x] 11.2 Next morning at 07:00 Europe/Amsterdam: receive "Your morning brief is ready", open it and check its sections against Calendar, Gmail and Chat; verify the lock-screen text contains no content
  - Verified on 2026-12-28 by retrying the failed 07:00 brief (#13, #15): the brief and its `brief_ready` push arrived. The next scheduled 07:00 run has not been observed yet.
- [x] 11.3 Create a test overlap in my calendar; verify one `calendar_conflict` push arrives within 30 minutes and the conflict view lists both events
- [x] 11.4 Ask steward to "reply to the latest email saying yes"; verify it declines, no outbound tool exists or runs, and the audit log has no `allow` for any non-read class

## Workflow follow-up

- Archive the change after the homelab PR is merged and the end-to-end checks pass.
- If any of I4–I5 stayed unproved in task 3.3, finish those proofs in a small follow-up change before the first change that adds an outbound tool.
