# steward app

The installable web app and the agent. One Node process:

- the chat API and the PWA (React and Vite, `web/`)
- the agent turns (Claude Agent SDK; tools come only from the gateway over MCP)
- the scheduler: morning brief, conflict check and retention

It holds no Google or push credentials. Those live in the gateway (`apps/gateway`). Its network egress is limited to the gateway: model traffic goes through the gateway's CONNECT proxy.

## Routes

| Route | Purpose |
|---|---|
| `GET /healthz` | Liveness |
| `GET /readyz` | 503 `{ready:false, missing:[names]}` while a credential or the caller token is missing |
| `GET/POST /api/threads`, `GET /api/threads/:id` | Threads and their messages |
| `POST /api/threads/:id/messages` | Sends a message. Returns an SSE stream of the events below |
| `POST /api/threads/:id/retry` | Re-runs the last user message after a failed turn |
| `GET /api/home` | `{partOfDay: morning\|afternoon\|evening\|night, firstName, brief: {status, threadId}}` for the intro chat, computed in `timezone` from `owner.name`. No model call |
| `GET /api/briefs/today` | `{date, status: ready\|failed\|pending, threadId}` |
| `GET /api/conflicts/today` | Today's overlapping events, read live from the gateway |
| `GET /api/push/vapid-public-key`, `GET/POST /api/push/devices`, `DELETE /api/push/devices/:id`, `POST /api/push/test` | Pass-through to the gateway's push API |
| `GET /api/audit/events` | The merged audit trail (gateway records plus this app's runs, tool uses, refusals and jobs), newest first. Filters: `since`, `until`, `type`, `decision`, `tool` (comma lists), `session`, `refusal=1`. Paging: `limit` (1–200) and the opaque `cursor` from `next`. When the gateway can't be reached, returns this app's records with `partial: true` |
| `GET /api/audit/summary?window=today\|7d\|30d` | Counts for the window in the configured time zone: runs, jobs, tool calls by decision, refusals by source and reason, errors, tokens, cost, tainted sessions, and hourly (today) or daily buckets |
| `GET /api/audit/sessions/:id` | Everything recorded for one session, oldest first (at most 2,000 events), with the first tainting decision and whether the chat thread still exists |
| `GET /api/audit/verify` | The gateway's hash-chain check, or `{ok: null, reason: "gateway_unreachable"}` |
| `GET /api/audit/unseen`, `POST /api/audit/seen` | Refusals since Activity was last opened, and marking it opened |
| `GET /api/audit/stream` | SSE feed of new and updated audit events (`audit`), plus a `ping` every 20 s |
| `GET /api/audit/export` | The filtered trail as a JSONL download (same filters as `events`, at most 50,000 lines) |
| anything else | The PWA (client routes: `/t/:id`, `/brief/today`, `/conflicts`, `/settings`, `/activity`, `/activity/timeline`, `/activity/refusals`, `/activity/session/:id`) |

### Chat stream events

| Event | Data |
|---|---|
| `text` | `{delta}` |
| `tool` | `{id, name, label, icon}`: a tool call started. `icon` is a key (`calendar`, `mail`, `chat`, `tool`), never markup |
| `tool_result` | `{id, ok}`: the call with that id returned; `ok: false` for an error or a policy denial |
| `done` | `{message}`: the stored reply, with `tools: [{name, ok}]` in call order when the turn used any |
| `error` | `{kind, retryable: true, message}` |

Tool events carry the tool's identity and outcome only, never its arguments or results. Labels and icon keys come from `TOOLS` in `packages/shared/src/tools.ts`; a tool missing there gets `Using <name>` and the generic `tool` icon.

## UI

- **Header:** menu button, brand, settings (gear) and new-chat buttons, icons only. The menu button shows a dot while refusals are unseen. The menu is a native modal `<dialog>` drawer with New chat, Today's brief, Conflicts, Activity (with the unseen count), Settings and the recent threads (fetched each time it opens). Escape, a backdrop tap or picking an entry closes it and returns focus to the menu button.
- **Home (`/`):** an intro chat. A scripted greeting from `/api/home`, suggestion chips (What's next?, Today's brief, Any conflicts today?, Anything urgent in mail or chat?) and a composer. A chip or typed message creates a thread and opens `/t/:id` with the prompt in `history.state.autoSend`; the thread view sends it once and clears it, so a reload does not resend. The brief chip opens today's brief thread, and is disabled until it exists.
- **Tool steps:** while a reply streams, each tool call shows as an icon, a label and a running, done or failed state. A finished reply keeps a compact row of the tool icons it used, with failures in red.
- **Replies:** assistant text renders a markdown subset with `web/src/markdown.tsx`: paragraphs, headings, nested bullet and numbered lists, code, **bold**, *italic* and http(s) links. It builds React elements only, never raw HTML, and leaves unclosed markers literal while a reply streams.
- **Styling:** design tokens in `web/src/styles.css` (light and dark), system fonts, inline SVG icons in `web/src/icons.tsx`. Nothing loads from another origin.

There is no login: the app is reachable only over the tailnet (Traefik `tailscale-only`).

## Audit trail

Besides the gateway's audit log, this app records what only it can see, in append-only tables (`agent_runs`,
`agent_events`, `job_runs`; triggers refuse deletes, and a run or job can be closed once):

- every agent run (chat turn, retry, brief attempt): trigger, session, model, start and end, outcome, error kind,
  tokens, cost and tool calls, as reported by the SDK's result message
- each tool use the agent starts, by name
- refusals: tools the `PreToolUse` guard blocks (`guard`) and the result's `permission_denials` (`sdk_permission`)
- scheduler jobs: morning brief, conflict check, retention

None of it holds prompts, messages, replies, tool arguments or results. Retention never deletes it. Runs left open
by a crash are closed as `aborted` at startup. A resumed chat session reports a running cost total, so each run
stores what it added to it.

## Configuration

Both apps read `steward.yaml` from `STEWARD_CONFIG` (default `/etc/steward/steward.yaml`). The schema with its defaults is in `packages/config/src/schema.ts`. The keys this app uses:

| Key | Default | Meaning |
|---|---|---|
| `timezone` | `Europe/Amsterdam` | All schedules and displayed times |
| `brief.time` | `07:00` | Daily brief time (follows DST) |
| `brief.catchUpCutoff` | `12:00` | A missed brief is made on startup only before this time |
| `brief.retries` | `3` | Retries after a failed brief, with 30 s, 60 s and 120 s backoff |
| `brief.workdayStart` / `workdayEnd` | `08:00` / `18:00` | Window searched for the first free block |
| `brief.freeBlockMinutes` | `60` | Minimum free block length |
| `conflicts.schedule` | `*/30 6-22 * * *` | Conflict check (cron, in `timezone`) |
| `retention.chatDays` | `90` | Messages, briefs and agent transcripts older than this are deleted daily at 03:15 |
| `owner.name` | unset | My name, so the agent recognises my own mail, invites and notifications and addresses me as "you" |
| `model.id` | `claude-sonnet-5-5` | Model |
| `model.auth` | `oauth` | `oauth`, `api_key`, `bedrock` or `vertex` (below) |
| `gateway.url` | required | For example `http://gateway:8080` |
| `gateway.proxyUrl` | required | For example `http://gateway:3128` |

Environment:

| Variable | Default | Meaning |
|---|---|---|
| `STEWARD_DATA` | `/data` | `steward.db`, `claude/` (`CLAUDE_CONFIG_DIR`) and `work/` (empty CLI working directory) |
| `STEWARD_CALLER_TOKEN` | required | Shared secret for the gateway's MCP and push API |
| `STEWARD_OWNER_EMAILS` | unset | My email addresses, comma-separated (overrides `owner.emails`). Comes from a Secret so the addresses stay out of the public config repo |
| `PORT` | `3000` | HTTP port |
| `STEWARD_UI_DIR` | `public/` next to `dist/` | Built PWA |
| the selected auth mode's credential | required | See below |

## Model auth modes

Set `model.auth` and provide only that mode's variables. The agent's environment gets only the selected mode's credential. The gateway proxy's allowlist follows the same setting.

| `model.auth` | Variables | Egress allowlist |
|---|---|---|
| `oauth` | `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) | `api.anthropic.com`, `platform.claude.com` |
| `api_key` | `ANTHROPIC_API_KEY` | `api.anthropic.com` |
| `bedrock` | `AWS_REGION`, optionally `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` or `AWS_BEARER_TOKEN_BEDROCK` | `model.providerHosts` |
| `vertex` | `CLOUD_ML_REGION`, `ANTHROPIC_VERTEX_PROJECT_ID`, optionally `GOOGLE_APPLICATION_CREDENTIALS` | `model.providerHosts` |

To switch modes:

1. Change `model.auth` in the ConfigMap.
2. Replace the `steward-model` Secret with the new variables.
3. Restart both pods; the gateway rebuilds its proxy allowlist at startup.

**Terms note:** `oauth` uses a Claude subscription token. Anthropic's terms say products built on the Agent SDK should use API keys rather than subscription logins. steward is a single-user personal tool, and subscription use is a deliberate choice that may stop working. Switching to `api_key` needs no code change.

## Local development

Requirements: Node 26 and pnpm 12 (see the repo root).

```sh
pnpm install
pnpm build                      # all packages; the PWA builds to apps/steward/public
pnpm dev:gateway                # terminal 1: gateway on :8080, proxy on :3128
CLAUDE_CODE_OAUTH_TOKEN=... pnpm dev:app   # terminal 2: app on http://localhost:3000
```

Both use `config/steward.dev.yaml`, data in `.dev/`, and the caller token `dev-token` unless `STEWARD_CALLER_TOKEN` is set.

- **Test mode:** without Google credentials, the gateway starts with no tools. `/readyz` lists the missing secrets, and chat still works end to end, with answers that say the calendar is unavailable.
- **Google tools locally:** export `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` for `dev:gateway` (see `apps/gateway/README.md`, `auth:google`).
- **Push locally:** also export the `VAPID_*` variables. Browsers allow push on `http://localhost`.
- **UI work:** run `pnpm --filter @steward/app dev:ui` for Vite with hot reload on :5173. It proxies `/api` to :3000, or to `STEWARD_API` when set.

Tests: `pnpm --filter @steward/app test`.

- Server tests use a stubbed SDK and a fake gateway that speaks real MCP (`src/test/fake-gateway.ts`).
- UI tests render the components to static HTML.
- `src/server/agent/isolation.test.ts` runs the real bundled CLI against that fake gateway. It checks that only gateway tools are loaded and that the headers arrive.
