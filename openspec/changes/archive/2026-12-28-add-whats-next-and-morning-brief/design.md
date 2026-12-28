# Design

## Context

- The repo is empty apart from the OpenSpec scaffolding. The motivation is in proposal.md, and the behaviour contracts are in `specs/`.
- The target cluster is `cicdamen-infra/homelab-k3s`:
  - Argo CD runs app-of-apps over plain Kustomize, with one `apps/<name>.yaml` and one `workloads/<name>/` folder per app.
  - The CNI is flannel with kube-router network policy. No Cilium, so egress cannot be filtered by hostname.
  - Namespaces start from default-deny plus `allow-dns`. Traefik reaches pods from `10.42.0.1/32`.
  - Ingress goes through Traefik on the host's Tailscale IP, with a per-namespace `tailscale-only` middleware (100.64.0.0/10) and Let's Encrypt via TransIP DNS-01.
  - Storage is `local-path-retain` (RWO). Secrets are created by hand with `kubectl`.
  - Images are pinned on GHCR as `main@sha256` and updated by Renovate digest PRs.
  - RuntimeClass `gvisor` exists. kube-router applies policy a few seconds after pod start, which the repo handles with a `netpol-gate` init container (decision D25).
- Facts checked against current docs on 2026-12-25 (Agent SDK `@anthropic-ai/claude-agent-sdk` 0.3.x):
  - `query()` spawns a bundled `claude` CLI binary.
  - `tools: []` removes all built-in tools.
  - If `settingSources` is left out, the SDK loads user, project and local settings and CLAUDE.md; `settingSources: []` disables that.
  - `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` disables auto memory, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` disables telemetry, auto-update and feature flags.
  - Remote MCP servers are configured as `{type:"http", url, headers}`, with tools named `mcp__<server>__<tool>`.
  - The `env` option replaces the child process's environment rather than adding to it.
  - Structured output uses `outputFormat: {type:"json_schema"}` with a draft-07 schema.
  - Sessions are written as JSONL under `$CLAUDE_CONFIG_DIR/projects/`, so that directory must be writable.
  - OAuth token refresh goes to `platform.claude.com`.
- Google facts:
  - Gmail read scopes and `chat.messages.readonly` are restricted scopes.
  - A "Personal" OAuth audience avoids verification and the 7-day refresh-token expiry when only the project creator signs in.
  - The Chat API with user sign-in requires a Workspace account.

## Goals / Non-Goals

**Goals:**
- A security boundary that later milestones can add actions to without redesign: the gateway is the only place that holds credentials, decides and talks to the outside.
- A policy function small and pure enough to be verified with PDD Kit (LemmaScript), with its core guardrail invariants proved and re-checked in CI in M1.
- One-person operations: two pods, SQLite, manual secrets and GitOps.

**Non-Goals:**
- Any outbound action, approval UI, task source, preferences UI, backups or multi-user support.
- Hostname-filtered egress for the gateway itself (it needs Cilium, which the homelab treats as high risk).
- High availability: both Deployments are single replica with `Recreate`.

## Decisions

### D1. Two pods: `steward` (app + agent) and `gateway`

```
 phone/laptop ──tailnet──▶ Traefik (tailscale-only) ──▶ steward pod
                                                         │  web UI + API + scheduler
                                                         │  Agent SDK → claude CLI (child process)
                                                         │  SQLite: chat, briefs, prefs, conflict dedupe
                                                         ▼  (egress: gateway + DNS only)
                                                      gateway pod
                                                         │  MCP (Streamable HTTP) :8080
                                                         │  internal API (push) :8080
                                                         │  CONNECT proxy :3128 → api.anthropic.com[, platform.claude.com]
                                                         │  SQLite: audit log, session taint, approvals, push subs
                                                         ▼  (egress: public 443)
                                           Google APIs · Anthropic API · Web Push services
```

**Why:** The agent processes untrusted content, so the process that runs it gets neither tool credentials nor general egress. The web server and scheduler live alongside the agent because they need the same restricted egress anyway: web push sending moves to the gateway, which already holds the VAPID key.

**Alternatives considered:**
- A third pod for the agent alone. That isolates the web server from the CLI, but adds a hop and session handling for no M1 benefit.
- Push sent from the app pod. That would need public egress there.

### D2. Model egress through a hostname-allowlisting CONNECT proxy in the gateway

- The steward pod sets `HTTPS_PROXY=http://gateway:3128` and `NO_PROXY=gateway` in the env passed to `query()`, plus an allowlist of harmless variables from `process.env` (PATH, HOME, locale, TZ, NODE_EXTRA_CA_CERTS). `env` replaces the CLI's environment, so an allowlist rather than a spread keeps stray Secrets (for example the caller token) out of the CLI.
- The proxy accepts only `CONNECT <host>:443` for hosts in the allowlist for the current auth mode:
  - `oauth`: `api.anthropic.com` and `platform.claude.com`
  - `api_key`: `api.anthropic.com`
  - `bedrock` and `vertex`: the provider endpoints configured explicitly
- It tunnels without inspecting TLS. Refused CONNECTs are written to the audit log.
- NetworkPolicy limits the steward pod's egress to the gateway pod's ports and kube-dns.

**Why:** It is enforceable with plain NetworkPolicy, and the audit log shows any unexpected host the CLI tries, which in turn checks the "nonessential traffic disabled" requirement.

**Alternatives considered:**
- Pinning Anthropic's IP ranges in NetworkPolicy. This is brittle.
- A separate proxy pod. One more thing to run.
- A reverse proxy that injects the model credential through `ANTHROPIC_BASE_URL`. This would keep the model key out of the agent pod too, but replaying subscription OAuth headers is fragile.

**Note:** The model credential stays in the steward pod. It is not a tool credential, and with `tools: []` the agent has no way to read its environment. Moving it behind the gateway is a later option.

### D3. Agent SDK configuration

`query()` options in a single factory:
- `tools: []` and `settingSources: []`
- `mcpServers: { steward: { type: "http", url: "http://gateway:8080/mcp", headers: { Authorization: "Bearer <caller token>", "X-Steward-Session": <threadId> } } }`
- `allowedTools: ["mcp__steward__*"]` and `permissionMode: "dontAsk"`
- `model` from config, and `resume: <sdkSessionId>` for follow-ups
- env includes:
  - `CLAUDE_CONFIG_DIR=/data/claude`
  - `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`
  - `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`
  - `ENABLE_CLAUDEAI_MCP_SERVERS=false`
  - `DISABLE_AUTOUPDATER=1`
  - only the credential variable for the selected auth mode

A `PreToolUse` hook rejects anything not prefixed `mcp__steward__`, as defence in depth. The gateway remains the enforcement point.

**Why:** These match the documented options for a locked-down agent.

**Alternative considered:** the `canUseTool` callback alone. Auto-approved calls bypass it, so a hook is more reliable.

### D4. The policy package is pure TypeScript, written contract-first with PDD Kit (LemmaScript)

`packages/policy` exports `decide(input): Decision`, where:
- `input` = `{ call: {tool, argsValid, argsHash, sessionId}, registry, session: {tainted}, approvals: Approval[], now: number }`
- `Decision` = `{ verdict: "allow" | "deny" | "needs_approval", reason, session', consumedApprovalId? }`

Rules for the package:
- No dependencies, no I/O, no classes, no exceptions, no `Date.now()`; the clock is passed in.
- Plain records, string-literal unions and arrays. No closures: scans are index recursion with `//@ decreases`, because PDD Kit's Lean translation refuses closures that capture parameters (Dafny accepted them, Lean does not).
- Contracts quantify over the inputs directly and never call the implementation's helpers, so a bug in a helper cannot hide inside the spec.
- Argument schema checks stay outside `decide`. The gateway validates arguments with zod and passes `argsValid: boolean` plus a canonical argument hash (sorted-key JSON, then SHA-256), so `decide` has no hashing or parsing. Proofs treat `argsHash` as an opaque string compared for equality.

**PDD workflow in M1:**
1. Use PDD Kit's planning step to write the signatures and `//@ requires`/`//@ ensures` contracts from the `action-policy` spec before writing the body of `decide`. You approve the contracts.
2. Use "Prove the plan" to complete the body and proofs in the same file.
3. Run `lsc check` in CI on every change to `packages/policy`, failing the build when a proof breaks.

Unit and property tests stay. They cover the code around `decide` (hashing, validation, gateway wiring) and the scenarios as examples.

Invariants to prove, starting with I1–I3, which carry the guardrails:

| # | Invariant |
| :- | :- |
| I1 | An unregistered tool or `argsValid = false` ⇒ `deny` |
| I2 | An outbound class (`send`, `delete`, `pay`, outbound-capable `write_internal` in a tainted session) gives `allow` only if an unconsumed approval for the same session, tool and `argsHash` exists that is unexpired at `now`. That approval is the one returned as consumed |
| I3 | Taint is monotone: once tainted, `session'.tainted` stays true. A call to an `untrusted` read tool that is allowed yields `session'.tainted = true` |
| I4 | A non-outbound `read` call with valid arguments ⇒ `allow`, and approvals are never consumed |
| I5 | The result is total: every input yields exactly one verdict with a reason |

Backend: Dafny, LemmaScript's default and the one with the widest TypeScript coverage. `lsc` (0.6.24) and Dafny (4.11.0) are pinned in `docs/dependencies.md`.

**PDD Kit's role (decided 2026-12-25).** PDD Kit's own LemmaScript backend proves through Lean, not Dafny. We keep Dafny for the proofs and use PDD Kit for planning. Concretely, `pdd-kit tool backend` must accept `policy.ts`, which is what drove the closure-free style. The contracts follow its practice of independent specs. Because PDD Kit's `mutate` and `spec-quality` tools run on the Lean path, the package has its own Dafny mutation test (`pnpm --filter @steward/policy mutate`). Every mutant must be killed, and CI runs it.

**Why now rather than in a later change:** LemmaScript is a Tech Preview, and its supported subset isn't fully documented. Settling the shape of `decide` under the prover before the gateway is built around it avoids rewriting both later.

**Alternative considered:** proofs in a separate change after M1. Rejected, because if `decide` didn't translate, both it and the gateway code calling it would have to change.

### D5. Gateway as an MCP server

- Built with `@modelcontextprotocol/sdk` over Streamable HTTP in stateless mode. The session ID comes from the `X-Steward-Session` header, and the caller token is compared in constant time.
- Each tool is declared once in a registry: name, action class, `untrusted` flag, zod arg schema and handler. The registry generates both the MCP tool list and the policy registry, so the two cannot drift.
- Per call:
  1. validate the arguments
  2. load the session's taint state and approvals
  3. run `decide`
  4. append to the audit log
  5. if the verdict is allow, run the handler
  6. persist the new taint state
  7. append the outcome to the audit log
- Session taint is stored in the gateway's SQLite. It is policy state, not Workspace content.

### D6. Google access

- One OAuth client in a Google Cloud project with the **Personal** audience, or Internal if Personal turns out to be unavailable on Workspace.
- Scopes:
  - `calendar.events.readonly`
  - `calendar.calendarlist.readonly`
  - `gmail.readonly`, used for `q` searches like `is:unread is:important in:inbox newer_than:1d` with `format=metadata` so bodies are never fetched; snippet comes from metadata
  - `chat.spaces.readonly`
  - `chat.messages.readonly`
  - `chat.users.readstate.readonly`, if read state is needed (see Open Questions)
- The refresh token comes from a local CLI helper (`pnpm --filter gateway auth:google`) using the loopback redirect flow on my laptop. I put the token into a k8s Secret by hand, so the gateway never exposes an OAuth callback.

**Alternative considered:** `gmail.metadata`. It is equally restricted, it forbids `q` searches, and it may not return snippets.

### D7. Steward app stack

- Node 26 LTS (Node 24 at planning time; 26 became the active LTS) on a Debian slim image. The bundled CLI binary needs glibc or musl, so the image uses glibc and does not install with `--omit=optional`.
- Hono for the HTTP API, with server-sent events (SSE) streaming replies to the UI.
- React and Vite for the UI, with `vite-plugin-pwa` providing the manifest and service worker.
- `better-sqlite3` with plain SQL migrations.
- `croner` for cron schedules in IANA time zones.
- `zod` for config and API validation.
- pnpm workspaces for the monorepo.

**Why:** These are small, well-known libraries.

**Alternatives considered:**
- Next.js: heavier, and its server model doesn't add anything here.
- `node:sqlite`: still flagged unstable in some Node lines.

Exact versions get pinned and their docs re-checked at implementation time.

### D8. Brief generation

- The scheduler starts one agent run per day in a new thread of kind `brief`, with a fixed system prompt.
- Before the agent run, the job reads today's calendar directly through the gateway (session = the brief thread's id) and computes events, conflicts and the first free block in code. The free block is searched between the later of now and `brief.workdayStart` (default 08:00) and `brief.workdayEnd` (default 18:00), for at least `brief.freeBlockMinutes` (default 60).
- Those facts go into the prompt. The model then reads mail and chat and returns, through `outputFormat` with a draft-07 JSON schema:
  - mail[≤5]
  - chat
  - suggestion
  - sourceErrors
- The stored brief merges the computed facts with the model's output, so the model never copies or recomputes times.
- The UI renders the structured brief. Replies continue that thread with `resume`.
- One brief per date is enforced by a unique key on the local date in the `briefs` table.

### D9. Conflict alerts

- A croner job, `*/30 6-22 * * *` in Europe/Amsterdam, calls the gateway's calendar tool directly through an MCP client, with session `scheduler:conflicts`.
- It computes overlaps after excluding all-day, declined and transparent ("free") events.
- It dedupes on `(date, sorted event-id pair)` in SQLite.
- It sends `calendar_conflict` through the gateway's push API.
- The model is not involved.

### D10. Web push in the gateway

- Uses the `web-push` library with VAPID.
- Endpoints:
  - `POST /push/subscriptions`: the app forwards the browser's subscription
  - `DELETE /push/subscriptions/:id`
  - `POST /push/send {template}`: the body is a template ID only, and any other field is rejected
- The templates are compiled into the gateway.
- A 404 or 410 from the push service removes that subscription.

### D11. Configuration and secrets

- A ConfigMap holds `steward.yaml`, validated by zod at startup in both pods. It sets:
  - time zone and brief time
  - conflict schedule
  - retention days
  - model
  - auth mode
  - selected calendars
  - truncation limits
  - provider endpoints for bedrock and vertex
- Secrets are created by hand, following the homelab README pattern:
  - `steward-model`: one of `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`; mounted only in steward
  - `steward-caller`: the shared MCP caller token; in both pods
  - `gateway-google`: client ID, client secret and refresh token; gateway only
  - `gateway-vapid`: VAPID key pair; gateway only, with the public key also exposed to the app through the gateway API

### D12. Deployment (homelab-k3s PR)

`workloads/steward/` contains:
- the namespace (PSA `restricted`)
- two Deployments, both with `runtimeClassName: gvisor`, `replicas: 1`, `Recreate`, non-root, read-only root filesystem, all capabilities dropped, seccomp `RuntimeDefault`, `automountServiceAccountToken: false` and `enableServiceLinks: false`
- two PVCs on `local-path-retain`
- Services, the ConfigMap and the Ingress with the `tailscale-only` middleware for `steward.casperdamen.eu`
- NetworkPolicies:
  - default-deny
  - allow-dns
  - Traefik → steward
  - steward → gateway on ports 8080 and 3128
  - gateway → public 443, excluding private and CGNAT ranges, matching existing apps
- a `netpol-gate` init container on steward that checks the policy is active before the app starts

The PR also adds `apps/steward.yaml`, a README with the manual secret commands, and a Renovate `packageRules` entry for both images.

## Risks / Trade-offs

- **Subscription token use may violate Anthropic's terms for SDK-built products.** → It is accepted as my choice. `api_key` mode is a config and Secret swap, and the README documents it.
- **The gateway's own egress is open to any public 443.** → Its outbound calls are fixed in code (googleapis, the push library, the proxy allowlist). Hostname filtering waits for a future Cilium decision.
- **Prompt injection through calendar, mail or chat text.** → M1 has no outbound tools, the taint state is enforced at the gateway, push is template-only, and the agent has no built-in tools.
- **gVisor compatibility of the bundled CLI binary and `better-sqlite3`.** → An early spike runs both under `runsc` in the cluster before building features.
- **kube-router policy lag at pod start.** → The `netpol-gate` init container, plus a `tests/netcheck`-style check in the homelab PR.
- **Workspace admin policy blocking restricted scopes.** → Verified during the Google setup step, before gateway tools are built. If Chat is blocked, the Chat tool and brief section become config-disabled.
- **No backups.** → Accepted for M1 and documented. Google is the source of truth, and losing chat history is tolerable. The audit log is the most valuable data.
- **LemmaScript is a Tech Preview whose semantics may change between versions, and a proof can stall.** → Pin `lsc` and Dafny versions. Run the trial translation in task 3.2 before writing the body of `decide`. If a proof stalls, ship with I1–I3 proved and the rest covered by property tests, and record the gap in `packages/policy/README.md`. A stalled proof doesn't block M1, but a failing proof check in CI does.
- **SDK patch releases can break things.** → Pin the exact version and update only through reviewed Renovate PRs.

## Migration Plan

This is a greenfield deployment:
1. Build images in CI.
2. Create the Google project and Secrets by hand.
3. Merge the homelab PR so Argo syncs it.
4. Add the TransIP A record.
5. Install the PWA on my phone and enable push.

**Rollback:** revert the homelab PR. Argo prunes the workloads, and the PVs remain because of the Retain policy.

## Open Questions

- Whether the Chat API's read-state endpoint (`spaceReadState`, needing `chat.users.readstate.readonly`) is the most practical way to get "unread" DMs, or whether "DMs and mentions since the last brief" is close enough. This only changes the Chat tool's internals.
- Whether the Personal OAuth audience is available on this Workspace account, with Internal as the fallback. This only affects a setup step.
