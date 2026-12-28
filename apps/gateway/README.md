# steward gateway

The only component that holds tool credentials and the only way out of steward.
It exposes tools over MCP, decides every call with `@steward/policy`, keeps the append-only
audit log, tunnels the agent's model traffic to allowlisted hosts, and sends web push.

## Ports and routes

| Port | Route | Auth | What it does |
| :- | :- | :- | :- |
| 8080 | `POST /mcp` | `Authorization: Bearer $STEWARD_CALLER_TOKEN` and `X-Steward-Session` | MCP over Streamable HTTP, stateless, JSON responses |
| 8080 | `GET`/`DELETE /mcp` | — | 405 (there are no server-side MCP sessions) |
| 8080 | `GET /healthz` | — | Liveness: always 200 while the process runs |
| 8080 | `GET /readyz` | — | 200 when ready. Otherwise 503 with `{"ready":false,"missing":[...]}`, listing setting **names**, never values |
| 8080 | `GET /push/vapid-public-key` | Bearer | The VAPID public key browsers subscribe with |
| 8080 | `GET`/`POST /push/subscriptions`, `DELETE /push/subscriptions/:id` | Bearer | List, add and remove devices. Endpoints must be a known push service over HTTPS |
| 8080 | `POST /push/send` | Bearer | Send one fixed template (`brief_ready`, `calendar_conflict`, `test`) to every device. Any other field is rejected |
| 8080 | `GET /audit/events` | Bearer | Audit records, newest first. Filters: `since`, `until` (ISO 8601), `kind`, `decision`, `tool` (comma lists), `session`, `refusal=1` (refusals only: non-allow tool calls, rejected requests, refused egress). Paging: `limit` (1–200, default 50) and `before=<id>`; the response's `nextBefore` is the next cursor. `after=<id>` instead returns newer records oldest first, for tailing |
| 8080 | `GET /audit/summary` | Bearer | Counts over `since`/`until`: by kind, tool-call decision, refusal reason and outcome category, plus distinct tainted sessions and the highest record ID. With `edges` (comma list of ascending ISO times), also tool calls and refusals per bucket |
| 8080 | `GET /audit/verify` | Bearer | Hash-chain check: `{"ok":true,"count":n}` or `{"ok":false,"count":n,"firstBadId":id}` |
| 3128 | `CONNECT host:443` | — (network policy limits callers) | Egress proxy for the agent. Only allowlisted hosts on port 443; anything else gets 403 and an audit record. Plain HTTP requests get 405 |

The push routes answer 503 `push_not_configured` until the VAPID keys are set. The audit routes are read-only: any
method other than `GET` gets 405. They are plain HTTP routes for the steward pod, not MCP tools, so the agent can't
reach them.

## Tools

All tools are `read` and `untrusted`, so using them taints the session. Google content is fetched per call and never stored.

| Tool | Returns | Google call |
| :- | :- | :- |
| `calendar_events` | Events in a window (default: today in `timezone`, at most `google.calendarMaxWindowDays`). Each has start/end in local time, all-day, `declined`, `free`, `videoCall`, and a truncated description | `events.list` per calendar in `google.calendars` |
| `gmail_recent_important` | Unread Important Inbox mail from the window (default 24h, at most 15): sender, subject, time, Gmail snippet | `messages.list` with `is:unread is:important in:inbox newer_than:Nd`, then `messages.get` with `format=metadata` only (never `full` or `raw`) |
| `chat_recent_mentions` | Unread direct messages and messages that @mention me, from the window | `spaces.list`, then per recently active space `users/me/spaces/*/spaceReadState` and `spaces.messages.list` |

**"Unread" in Chat (design open question, resolved):** a message counts as unread when it is newer than the
space's `lastReadTime` from the read-state API (scope `chat.users.readstate.readonly`). Mentions are
detected from `USER_MENTION` annotations naming `google.chat.selfUserId` (`users/<google id>`). The Chat API
has no `users/me` alias for that comparison. The `auth:google` helper prints the id. Without it, mention
detection is off and the tool says so. *Assumption to confirm in the live check:* the Chat user id equals
the account's Google id (OpenID `sub`).

Google errors are reported only as `auth_expired`, `permission_denied`, `rate_limited` or `unavailable`.

### Tool calls

Every `tools/call` goes through the same pipeline (`src/executor.ts`):

1. Validate the arguments against the tool's zod schema and hash them canonically (`src/canonical.ts`).
2. Run `decide()` from `@steward/policy` with the session's taint and any approvals. Then, in one
   SQLite transaction, persist the new taint and approval consumption and append a `tool_call` audit record.
3. Only on `allow`, run the handler. Then append a `tool_outcome` record (`ok` or `error:<category>`).

`needs_approval` is returned to the agent as an error: approvals are not available in milestone 1,
and the action is not performed. Taint is stored per `X-Steward-Session` value, which steward sets to
the chat thread id.

### Egress allowlist

| `model.auth` | Allowed hosts |
| :- | :- |
| `oauth` | `api.anthropic.com`, `platform.claude.com` |
| `api_key` | `api.anthropic.com` |
| `bedrock`, `vertex` | `model.providerHosts` from the config |

## Configuration

`steward.yaml` (path from `STEWARD_CONFIG`, default `/etc/steward/steward.yaml`) is shared with the app.
See `packages/config/src/schema.ts`. The gateway uses `model`, `google`, `timezone` and `approvals`.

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
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | `gateway-google` | Read-only Google Workspace access |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | `gateway-vapid` | Web push |

If any is missing, the gateway still starts but is not ready. Without a caller token, every MCP
request is rejected.

## Data (`GATEWAY_DB`)

| Table | Contents |
| :- | :- |
| `audit_log` | Append-only: triggers abort every `UPDATE` and `DELETE`. Never pruned |
| `audit_chain` | One entry per `audit_log` record: `audit_id`, `prev_hash`, `hash`. Append-only, never pruned |
| `sessions` | `id`, `tainted` (0/1), timestamps |
| `approvals` | Single-use exact-action approvals: `session_id`, `tool`, `args_hash`, `expires_at` (epoch ms), `consumed`. Empty in milestone 1 |
| `push_subscriptions` | Browser push endpoints and keys |

`audit_log` columns:

| Column | Meaning |
| :- | :- |
| `ts` | ISO 8601 UTC |
| `kind` | `tool_call`, `tool_outcome`, `request_rejected`, `egress_refused`, `push_subscribed`, `push_unsubscribed` or `push_sent` |
| `session_id`, `tool` | Who and what (the tool is null when unknown) |
| `args_hash` | SHA-256 of the canonical `{tool, args}`. Arguments themselves are never stored |
| `decision` | `allow`, `deny`, `needs_approval` or `reject` |
| `reason` | The policy reason (`allowed`, `unknown_tool`, `invalid_arguments`, `approval_required`, `approved`) or the rejection reason (`unauthenticated`, `missing_session`, `host_not_allowed`, `port_not_allowed`, `bad_target`, `not_connect`) |
| `tainted` | The session's taint after the decision |
| `outcome` | `ok` or `error:<category>` |
| `detail` | Non-sensitive detail, e.g. the refused egress target |

Google content is never written here or anywhere else on disk.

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
