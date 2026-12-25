# Proposal

## Why

Steward should answer "what's next?" from what is actually on my plate, and greet me each morning with a short brief, without ever being able to act on my behalf. Milestone 1 delivers that read-only value while putting the guardrails in place first (a credential-holding gateway, deny-by-default policy, taint tracking, an audit log and locked-down egress), so later milestones that add actions build on a proven boundary instead of retrofitting one.

## What Changes

- New TypeScript monorepo with three parts:
  - **steward app**: an installable PWA chat with its API, the scheduler and the Agent SDK runner, plus a SQLite database for chat and preferences.
  - **gateway**: an MCP server that holds every tool credential, runs the policy check, writes the audit log, acts as the egress proxy and sends web push.
  - **policy package**: a pure, dependency-free decision function.
- "What's next?" chat: the agent answers using read-only tools for Google Calendar, Gmail and Google Chat on one Workspace account.
- Morning brief at 07:00 Europe/Amsterdam (configurable). It covers today's calendar, plus unread Important mail and unread Chat DMs and @mentions from the last 24h. Web push says only that the brief is ready.
- Calendar conflict alert: a push when today has overlapping events, with no event details in the push.
- Guardrails, enforced from day one:
  - The agent has no built-in tools and loads no Claude Code settings. It sees only the gateway's MCP tools, never any tool credential.
  - Deny by default. Send, delete and pay actions are classified as needing approval. M1 has no approval UI, so they are denied. The data model already uses single-use approvals for one exact action.
  - Any read of external content (mail, chat and calendar event text) marks the session as tainted. A tainted session cannot take any outbound action without approval.
  - Agent pod egress is limited to the gateway (plus cluster DNS). The gateway's proxy forwards only to the model API hosts for the configured auth mode.
- Model credentials are swappable through config. The default is the subscription token from `claude setup-token`, with API key, Bedrock and Vertex supported.
- Retention: chat history, briefs and SDK session files are deleted after 90 days. The audit log is append-only and kept forever. Calendar, mail and chat data is fetched on demand and not cached. No backups in M1 (documented).
- Deployment to homelab-k3s through Argo CD: a new `workloads/steward/` folder with both pods on gVisor, default-deny NetworkPolicies, the `tailscale-only` Traefik ingress and secrets created by hand.

## Capabilities

### New Capabilities

- `agent-runtime`: how the Agent SDK runs. This covers the isolated configuration (no built-in tools, no setting sources, no telemetry), swappable model credentials and the egress path through the gateway.
- `tool-gateway`: the separate service that holds tool credentials, exposes MCP tools, writes the audit log, proxies model API egress by hostname and sends web push from fixed templates.
- `action-policy`: the pure decision function covering deny by default, action classes, session taint and single-use exact-action approvals.
- `workspace-reads`: the read-only Google Calendar, Gmail and Google Chat tools and the limits on what they return.
- `assistant-chat`: the installable chat app where I ask "what's next?", plus chat history and its retention.
- `morning-brief`: the scheduled daily brief, what it contains and how it is delivered.
- `proactive-notifications`: web push subscription, content-free push templates and the calendar conflict alert.

### Modified Capabilities

None. This is the first change in the project.

## Impact

- **New code** in this repo: `packages/policy`, `apps/gateway`, `apps/steward`, and GitHub Actions that build and push images to GHCR.
- **Dependencies:**
  - `@anthropic-ai/claude-agent-sdk`, which bundles a Claude Code CLI binary
  - `@modelcontextprotocol/sdk`
  - `@googleapis/calendar`, `@googleapis/gmail` and `@googleapis/chat` (per-API packages, instead of the `googleapis` monolith)
  - `web-push`
  - a SQLite driver
  - a cron library with IANA time zone support
  - a web UI framework
  - dev only: PDD Kit, LemmaScript (`lsc`) and Dafny, for proving the policy function in CI
- **Other repos:** a pull request to `cicdamen-infra/homelab-k3s` adding `workloads/steward/` and `apps/steward.yaml`, plus a Renovate digest-pinning rule.
- **Manual steps for me:**
  - Create a Google Cloud project in Personal (or Internal) mode with the Calendar, Gmail and Chat APIs enabled.
  - Get a one-time refresh token through a local CLI helper.
  - Generate VAPID keys and a model token.
  - Create the k8s Secrets.
  - Add the TransIP A record for `steward.casperdamen.eu`.
- **Risks I accept:**
  - Anthropic's terms say Agent SDK products should use API keys. A subscription token for a single-user personal app is a grey area, so API key mode is one config change away.
  - Gmail and Chat read scopes are Google "restricted" scopes, which is acceptable in Personal/Internal mode, but Workspace admin policy could block them.
  - The gateway's own internet egress cannot be limited by hostname on this cluster (no Cilium). Its outbound calls are fixed in code instead.
