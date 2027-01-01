# steward gateway

The only component that holds tool credentials and the only way out of steward.
It exposes tools over MCP, decides every call with `@steward/policy`, keeps the append-only
audit log, tunnels the agent's model traffic to allowlisted hosts, and sends web push.

## Ports and routes

| Port | Route | Auth | What it does |
| :- | :- | :- | :- |
| 8080 | `POST /mcp` | `Authorization: Bearer $STEWARD_CALLER_TOKEN` and `X-Steward-Session` | MCP over Streamable HTTP, stateless, JSON responses |
| 8080 | `POST /app/mcp` | `Authorization: Bearer $STEWARD_APP_TOKEN` and `X-Steward-Session` | The same, for the steward app only. Also serves tools with `audience: "app"`, which don't exist on `/mcp`. The route exists only when the token is set |
| 8080 | `POST /approvals` | `Authorization: Bearer $STEWARD_APP_TOKEN` | Creates one approval for `{sessionId, tool, args}`, answering `201 {approvalId, expiresAt}`. Only for tools with `audience: "app"`: an unknown tool, a tool the agent can call (403 `agent_tool`) or arguments that fail the tool's schema are refused. The gateway hashes the arguments itself and applies `approvals.ttlSeconds`. Exists only when the app token is set |
| 8080 | `GET`/`DELETE /mcp`, `/app/mcp` | — | 405 (there are no server-side MCP sessions) |
| 8080 | `GET /healthz` | — | Liveness: always 200 while the process runs |
| 8080 | `GET /readyz` | — | 200 when ready. Otherwise 503 with `{"ready":false,"missing":[...]}`, listing setting **names**, never values |
| 8080 | `GET /push/vapid-public-key` | Bearer | The VAPID public key browsers subscribe with |
| 8080 | `GET`/`POST /push/subscriptions`, `DELETE /push/subscriptions/:id` | Bearer | List, add and remove devices. Endpoints must be a known push service over HTTPS |
| 8080 | `POST /push/send` | Bearer | Send one fixed template (`brief_ready`, `drafts_ready`, `calendar_conflict`, `google_signin`, `atlas_signin`, `test`) to every device. Any other field is rejected |
| 8080 | `GET /audit/events` | Bearer | Audit records, newest first. Filters: `since`, `until` (ISO 8601), `kind`, `decision`, `tool` (comma lists), `session`, `refusal=1` (refusals only: non-allow tool calls, rejected requests, refused egress). Paging: `limit` (1–200, default 50) and `before=<id>`; the response's `nextBefore` is the next cursor. `after=<id>` instead returns newer records oldest first, for tailing |
| 8080 | `GET /audit/summary` | Bearer | Counts over `since`/`until`: by kind, tool-call decision, refusal reason and outcome category, plus distinct tainted sessions and the highest record ID. With `edges` (comma list of ascending ISO times), also tool calls and refusals per bucket |
| 8080 | `GET /audit/verify` | Bearer | Hash-chain check: `{"ok":true,"count":n}` or `{"ok":false,"count":n,"firstBadId":id}` |
| 3128 | `CONNECT host:443` | — (network policy limits callers) | Egress proxy for the agent. Only allowlisted hosts on port 443; anything else gets 403 and an audit record. Plain HTTP requests get 405 |

The push routes answer 503 `push_not_configured` until the VAPID keys are set. The audit routes are read-only: any
method other than `GET` gets 405. They are plain HTTP routes for the steward pod, not MCP tools, so the agent can't
reach them.

## Tools

Every Google tool except `gmail_draft_reply` and the time block tools is `read` and `untrusted`, so using it taints the session. Google content is
fetched per call and never stored. The reply-draft tools exist only while `drafts.enabled` is on, and `chat_reply_candidates` also needs `drafts.chat`.

| Tool | Returns | Google call |
| :- | :- | :- |
| `calendar_events` | Events in a window (default: today in `timezone`, at most `google.calendarMaxWindowDays`). Each has start/end in local time, all-day, `declined`, `free`, `videoCall`, a truncated description, a `link` to the event in Google Calendar and, for steward's own time blocks, `timeBlock` with the block's ID | `events.list` per calendar in `google.calendars` |
| `gmail_recent_important` | Unread Important Inbox mail from the window (default 24h, at most 15): sender, subject, time, Gmail snippet, `ref` and a `link` to the thread | `messages.list` with `is:unread is:important in:inbox newer_than:Nd`, then `messages.get` with `format=metadata` only (never `full` or `raw`) |
| `chat_recent_mentions` | Unread direct messages and messages that @mention me, from the window, each with a `ref` and a `link` to the conversation | `spaces.list`, then per recently active space `users/me/spaces/*/spaceReadState` and `spaces.messages.list` |
| `gmail_reply_candidates` | Threads from the last `drafts.windowHours` where I'm in To or Cc and the newest message isn't mine: thread and message IDs, sender, subject, time, whether I'm in To or Cc, and whether the newest message @-tags me. No bodies | `messages.list` with `newer_than:Nd {to:me cc:me} -in:sent -in:drafts -in:chats -in:spam -in:trash`, then `threads.get` with `format=metadata` |
| `gmail_thread` | One thread as plain text, oldest first, with quoted history and drafts removed and each body truncated to `drafts.bodyMaxChars`. No attachments. Threads whose newest message is older than `drafts.threadMaxAgeDays` are refused with `thread_too_old` | `threads.get` with `format=metadata`, then (only inside the age limit) `format=full` |
| `chat_reply_candidates` | Conversations from the last `drafts.windowHours` that may need a reply from me: direct messages where someone else wrote last, and threads in shared spaces that @mention me after my own last message. Each has its latest 10 messages of at most 1,000 characters. Messages from apps don't count. Without `google.chat.selfUserId` it returns `selfKnown: false` and no items | `spaces.list`, then `spaces.messages.list` per recently active space |
| `gmail_draft_reply` | `write_internal`, trusted, not outbound-capable. Takes `{threadId, answersMessageId, body}` only (strict). Puts a reply-all draft in the thread, or replaces steward's own untouched draft there. Recipients, subject and threading headers come from the thread, never from the arguments. Returns `{outcome, link}` or `{outcome: "skipped", reason}`; reasons are `thread changed`, `already drafted`, `you're editing a draft`, `another draft exists in this thread`, `no one to reply to` and `cap reached` (more than `drafts.maxPerRun` drafts in one session) | `threads.get`, `drafts.list`, `drafts.get`, then `drafts.create` or `drafts.update` |
| `gmail_sent_reply` | Whether I replied in a thread steward drafted in, and if so the text of my first reply after the answered message, quotes stripped. Other people's messages are never returned. Marks the draft record resolved | `threads.get` with `format=full` |

The time block tools have `audience: "app"`, so they are served only on `/app/mcp`, and only while `timeBlocks.enabled`
is on:

| Tool | What it does | Google call |
| :- | :- | :- |
| `time_block_put` | `write_internal`. Takes `{blockId, taskId, title, start, end}` only (strict). Creates the block's event, or moves or renames it. The event is private, busy and without guests; its description links to the task when `publicUrl` is set. Returns `{outcome}`: `placed`, `deleted` (I deleted it) or `not_steward` (it has guests or lost steward's marker; nothing is changed). Safe to repeat: the event ID comes from the block ID | `events.get`, `events.insert`, `events.patch` |
| `time_block_remove` | `write_internal`. Deletes the block's event. Returns `removed` or `not_steward` | `events.get`, `events.delete` |
| `time_blocks_state` | `read`, trusted: no text from the event. For up to 100 blocks: `active` with its time, `deleted`, `not_steward` or `absent` | `events.get` |

**"Unread" in Chat (design open question, resolved):** a message counts as unread when it is newer than the
space's `lastReadTime` from the read-state API (scope `chat.users.readstate.readonly`). Mentions are
detected from `USER_MENTION` annotations naming `google.chat.selfUserId` (`users/<google id>`). The Chat API
has no `users/me` alias for that comparison. The `auth:google` helper prints the id. Without it, mention
detection is off and the tool says so. *Assumption to confirm in the live check:* the Chat user id equals
the account's Google id (OpenID `sub`).

Google errors are reported only as `auth_expired`, `permission_denied`, `rate_limited` or `unavailable`.

### Atlas tools

Atlas is the project tool I use at work, reached over MCP at `atlas.url` (usually from `STEWARD_ATLAS_URL`, a Secret). Its five tools have `audience: "app"`, so only
the app reaches them, on `/app/mcp`, and they exist only while `atlas.enabled` is on. Results keep only the fields sync
uses, parsed strictly: activity, meetings and other people's details are dropped.

| Tool | Class | What it does | Atlas operation |
| :- | :- | :- | :- |
| `atlas_my_tasks` | `read`, untrusted | My Personal Tasks and the project tasks assigned to me, open and recently done: ID, project, external ID, title, status, priority, due date, label names, assignees | `list_my_tasks` |
| `atlas_task` | `read`, untrusted | One task with its notes | `get_task` |
| `atlas_projects` | `read`, untrusted | My projects; with `projectId`, its columns, priorities, label names and team (people ID and email) | `list_projects`, `get_project` |
| `atlas_personal_task_update` | `write_internal` | Changes fields of one of my Personal Tasks. No project is ever sent, so it can't reach a board | `update_tasks` |
| `atlas_board_task_write` | `send` | Creates or changes one task on a project board, which the project team sees. A create carries steward's task ID as `external_id`, so a repeat updates the same task. Needs an approval from `POST /approvals` | `create_tasks`, `update_tasks` |

The client calls no other Atlas operation: the allowed list is a constant in `src/atlas/client.ts`, and anything else is
refused before it leaves the pod, with an `egress_refused` audit record (reason `atlas_operation_refused`). Atlas errors
are reported only as `auth_expired`, `not_found`, `not_allowed`, `rejected`, `unexpected_result` or `unavailable`; Atlas's
own text never leaves the client. Atlas can't delete tasks or move them between projects, and neither can steward.

**Sign-in:** `auth:atlas` (`ATLAS_URL=… pnpm --filter @steward/gateway auth:atlas` on a laptop) signs in in the browser
with a loopback redirect, asking for `atlas:read offline_access`, and writes `atlas-credential.json` (mode 0600) for the
`gateway-atlas` Secret. Atlas lists the client as "steward (self-hosted personal assistant, single user)". Refresh
tokens rotate, so the gateway keeps the newest in `atlas_credential` and uses it until the Secret changes. To revoke
steward's access, remove it in Atlas under Settings, Connected apps.

Automatic replies (`Auto-Submitted: auto-replied` or `X-Autoreply`, such as an out-of-office message) are left out of
every reply tool's view of a thread: they don't count as my answer, aren't returned as thread text, and aren't taken
for the reply I sent after a draft.

### Gmail guard

The `gmail.compose` scope can also send mail, so the gateway, not Google, makes sure steward never sends. Every
Gmail request goes through one client, built in `src/tools/google/gmail-transport.ts` with an injected `fetch`. Before
any I/O, that `fetch` asks `gateGmailRequest` from `@steward/policy` whether the method and URL are allowed:

- `GET` on message, thread and draft lists and reads.
- `POST` to create a draft.
- `PUT` to update a draft only when its ID is one steward recorded in `reply_drafts`.

Anything else is refused: every send, import, trash, modify, label or settings path, every other method, and any
request carrying a method-override header (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`). A refusal
fails the tool call with `mail_guard_denied` and appends an `egress_refused` audit record with reason
`mail_guard_denied`. The gate and the reply envelope builder are proved in Dafny; see
[packages/policy/README.md](../../packages/policy/README.md#mail-guard). A test (`src/guard-paths.test.ts`) fails
if any other file constructs a Gmail client, imports `googleapis` for Gmail, or names a send method.

### Calendar guard

The `calendar.events.owned` scope covers every event on calendars I own, so the gateway limits steward to its own time
blocks. Every Calendar request, reads included, goes through one client, built in
`src/tools/google/calendar-transport.ts`. It shares its `fetch` wrapper (`guarded-fetch.ts`) with Gmail and asks
`gateCalendarRequest` first:

- `GET` on a calendar's event list, and on one event of my primary calendar.
- `POST` to create an event on my primary calendar.
- `PATCH` and `DELETE` only for an event recorded in `time_blocks`.
- Every write must carry exactly `sendUpdates=none`, so nobody gets an invitation or update.

A refusal fails the tool call with `calendar_guard_denied` and appends an `egress_refused` audit record with that
reason, without the URL. See [packages/policy/README.md](../../packages/policy/README.md#calendar-guard).

To check edit detection against real drafts, run `node dist/cli/check-drafts.js` in the gateway pod. It prints each
open draft record's thread ID with `match`, `differs`, `gone` or `error`, and no mail content. `--fixture <threadId>`
prints that draft's content hash and MIME structure with body data, without addresses, subject or other headers, as a
test fixture. It reads drafts through the guarded client, so it can only do what the guard allows.

The Google OAuth scopes are `calendar.events.readonly`, `calendar.calendarlist.readonly`,
`calendar.events.owned`, `gmail.readonly`, `gmail.compose`, `chat.spaces.readonly`, `chat.messages.readonly` and `chat.users.readstate.readonly`.
The `auth:google` helper flags any broader grant.

### Tool calls

Every `tools/call` goes through the same pipeline (`src/executor.ts`):

1. Validate the arguments against the tool's zod schema and hash them canonically (`src/canonical.ts`).
2. Run `decide()` from `@steward/policy` with the session's taint and any approvals. Then, in one
   SQLite transaction, persist the new taint and approval consumption and append a `tool_call` audit record.
3. Only on `allow`, run the handler. Then append a `tool_outcome` record (`ok` or `error:<category>`).

`needs_approval` without a matching approval is returned as an error, and the action is not performed.
The agent can never get an approval: only the app creates them, on `POST /approvals` with its own
token, as the direct result of something I saved (design D3 of `add-atlas-sync`). The app then calls
the tool on `/app/mcp` with the same session, tool and arguments, which uses the approval up. Taint is
stored per `X-Steward-Session` value, which steward sets to the chat thread id.

### Egress allowlist

| `model.auth` | Allowed hosts |
| :- | :- |
| `oauth` | `api.anthropic.com`, `platform.claude.com` |
| `api_key` | `api.anthropic.com` |
| `bedrock`, `vertex` | `model.providerHosts` from the config |

## Configuration

`steward.yaml` (path from `STEWARD_CONFIG`, default `/etc/steward/steward.yaml`) is shared with the app.
See `packages/config/src/schema.ts`. The gateway uses `model`, `google`, `timezone`, `approvals`, `timeBlocks`, `atlas` and `publicUrl`.

| Env var | Default | Purpose |
| :- | :- | :- |
| `GATEWAY_DB` | `/data/gateway.db` | SQLite file on the gateway's PVC |
| `PORT` | `8080` | HTTP (MCP, health, push) |
| `PROXY_PORT` | `3128` | Egress proxy |

### Secrets

These come from k8s Secrets (created by hand; see the homelab README). They are read from the
environment and never logged or returned.

| Env var | Secret | Used for |
| :- | :- | :- |
| `STEWARD_CALLER_TOKEN` | `steward-caller` | Authenticating steward's MCP calls (shared with the app) |
| `STEWARD_APP_TOKEN` | `steward-app` | Authenticating the app on `/app/mcp`. Never given to the agent, and refused when it equals the caller token. Required while `timeBlocks.enabled` or `atlas.enabled` is on |
| `ATLAS_CREDENTIAL` | `gateway-atlas` | The Atlas sign-in from `auth:atlas`: client ID, refresh token and redirect URL, as JSON. Only while `atlas.enabled` is on; a malformed value is logged without its content and the Atlas tools answer `auth_expired` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | `gateway-google` | Google Workspace reads, and Gmail drafts and time blocks through their guards |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | `gateway-vapid` | Web push |

If a required one is missing, the gateway still starts but is not ready. Without a caller token, every MCP
request is rejected.

The Google client gets a new access token from `GOOGLE_REFRESH_TOKEN` by itself, so a sign-in lasts until Google
ends the refresh token. It does that when the OAuth app's consent screen is in Testing mode (after 7 days: publish
it or make it Internal), when I revoke access or change my password, or after six months unused. Then every
Google tool answers `auth_expired`, steward pushes "Google needs a new sign-in", and `auth:google` has to run again.

## Data (`GATEWAY_DB`)

| Table | Contents |
| :- | :- |
| `audit_log` | Append-only: triggers abort every `UPDATE` and `DELETE`. Never pruned |
| `audit_chain` | One entry per `audit_log` record: `audit_id`, `prev_hash`, `hash`. Append-only, never pruned |
| `sessions` | `id`, `tainted` (0/1), timestamps |
| `approvals` | Single-use exact-action approvals: `session_id`, `tool`, `args_hash`, `expires_at` (epoch ms), `consumed`, created only through `POST /approvals` |
| `push_subscriptions` | Browser push endpoints and keys |
| `reply_drafts` | One row per thread steward drafted in: `thread_id`, `answered_message_id`, `draft_id`, `content_hash` (SHA-256 of the normalised body), `created_at`, `resolved`. No bodies, subjects or addresses |
| `time_blocks` | One row per calendar event steward created: `block_id`, `event_id`, `placed`, `created_at`. The calendar guard allows changes to these events only. No titles or times |
| `atlas_credential` | One row: the hash of the `gateway-atlas` Secret it came from, the client ID and the current tokens. A new Secret replaces it |

`audit_log` columns:

| Column | Meaning |
| :- | :- |
| `ts` | ISO 8601 UTC |
| `kind` | `tool_call`, `tool_outcome`, `request_rejected`, `egress_refused`, `approval_created`, `push_subscribed`, `push_unsubscribed` or `push_sent` |
| `session_id`, `tool` | Who and what (the tool is null when unknown) |
| `args_hash` | SHA-256 of the canonical `{tool, args}`. Arguments themselves are never stored |
| `decision` | `allow`, `deny`, `needs_approval` or `reject` |
| `reason` | The policy reason (`allowed`, `unknown_tool`, `invalid_arguments`, `approval_required`, `approved`), `approval_created`, or the rejection reason (`unauthenticated`, `missing_session`, `host_not_allowed`, `port_not_allowed`, `bad_target`, `not_connect`, `mail_guard_denied`, `calendar_guard_denied`, `atlas_operation_refused`, and for `POST /approvals` with `detail` `approval`: `invalid_request`, `invalid_session`, `unknown_tool`, `agent_tool`, `invalid_arguments`) |
| `tainted` | The session's taint after the decision |
| `outcome` | `ok` or `error:<category>` |
| `detail` | Non-sensitive detail, e.g. the refused egress target |

Google and Atlas content is never written here or anywhere else on disk.

### Hash chain

Each audit record is linked into a hash chain, written in the same transaction as the record:
`hash = sha256(prev_hash + JSON of [id, ts, kind, session_id, tool, args_hash, decision, reason, tainted, outcome, detail])`.
The first entry's `prev_hash` is 64 zeros. `GET /audit/verify` walks the log in ID order and reports the first record
whose link or hash doesn't match, or a chain entry whose record is gone.

The chain catches edits to single records made outside the gateway. It can't catch someone who rewrites the whole
file, chain included; for that, the head hash would need to be stored somewhere else as well.

## Development

```sh
pnpm --filter @steward/gateway test
pnpm --filter @steward/gateway build && STEWARD_CONFIG=./steward.yaml GATEWAY_DB=./gw.db node apps/gateway/dist/index.js
```
