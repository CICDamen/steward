# steward

A personal assistant that runs on my homelab. It tells me what's next, suggests what to pick up, and acts only within
rules I set.

steward is an agent with tools. Each tool reaches one outside system, like my calendar or mail. A small, proved policy
decides what the agent may do with each tool. New abilities come from adding tools, and the policy governs every one
of them the same way.

## What it does today (milestone 1)

- **"What's next?":** ask in the chat and it answers from my calendar, mail and chat.
- **Morning brief at 07:00 (Europe/Amsterdam):** today's events and conflicts, the first free hour, important unread
  mail, Chat messages that need me, the tasks that are overdue, due today or high priority, and one suggestion of what
  to pick up, which can be one of those tasks. Time steward planned for a task is marked as such and opens the task.
  On today's brief the tasks stay current, so a task I finish shows as done. A push notification says it's ready.
- **Conflict alerts:** every 30 minutes from 06:00 to 22:30 it checks today's calendar and sends one push per new
  overlap. This check never involves the model.

It can't send mail, delete or pay. It writes into my accounts only what I switched on: Gmail reply drafts while
drafting is on, private time blocks while time blocking is on, and my Atlas tasks while Atlas sync is on.

## On my phone and my Mac

steward is an installable web app, reachable only over my tailnet, so Tailscale has to be running on the device. It also
asks for a username and password once per device every 30 days.

- **iPhone:** open it in Safari, then Share › Add to Home Screen.
- **Mac:** open it in Safari (macOS 14 or later), then File › Add to Dock. Chrome works too: the install icon in the
  address bar. It opens in its own window. When the window is 900px or wider, a sidebar holds the sections and recent
  conversations.
- **Keyboard:** press `?` for the shortcut list. `n` starts a new chat, `/` jumps to the message box, `a` adds a task, `b` hides or shows the
  sidebar, and `g` then a letter opens a section (`g a` for Activity, `g s` for Settings).

## Time for tasks

Switch on "Block time" for a task and steward reserves private time for it in my calendar, and moves it when a meeting
lands on it. It's off by default. To turn it on:

1. Run the Google sign-in again (`auth:google`, see [apps/gateway/README.md](apps/gateway/README.md)), which asks for access to
   events on calendars I own.
2. Give both pods the same `STEWARD_APP_TOKEN`, different from the caller token.
3. Set `timeBlocks.enabled: true` and `publicUrl` in `steward.yaml`, and restart both pods.

When a check can't read or change the calendar, the Tasks page says why and what to do: for example "Google needs
a new sign-in", "Google couldn't be reached" or "steward couldn't reach its gateway". When Google access has expired,
the conflict check or time-block check also sends one "Google needs a new sign-in" notification, and no more until
a check reads the calendar again.

## Atlas tasks

With Atlas sync on, my tasks in Atlas, the project tool I use at work, show up on the Tasks page, and my edits go back.

- **Read:** my open Personal Tasks and the open project tasks assigned to me. Colleagues' tasks stay in Atlas.
- **Written:** only the fields I change and save on a linked task: title, notes, status, due date and priority.
- **Who sees it:** Personal Tasks are mine alone. Project board tasks are seen by the project team, so steward changes
  a board only as the direct result of my save, each change with its own single-use approval. "Share to Atlas board" is
  off for every task until I switch it on. The agent has no Atlas tool at all.
- **Off:** it's off by default. Turning it off leaves the imported tasks in steward.

To turn it on:

1. Run the Atlas sign-in (`auth:atlas`, see [apps/gateway/README.md](apps/gateway/README.md#atlas-tools)) and put the
   result in the `gateway-atlas` Secret.
2. Give both pods the same `STEWARD_APP_TOKEN`, as for time blocks.
3. Give both pods Atlas's address as `STEWARD_ATLAS_URL` from a Secret, set `atlas.enabled: true` in `steward.yaml`, and
   restart both pods.

When Atlas ends the sign-in, which has happened after about two days, the Tasks page says so and steward pushes
"Atlas needs a new sign-in" once. To fix it, run `auth:atlas` again, replace the `gateway-atlas` Secret and restart the
gateway, as in [apps/gateway/README.md](apps/gateway/README.md#atlas-tools). Why it ends:
[docs/spike-atlas-signin.md](docs/spike-atlas-signin.md#conclusion).

Details: [apps/steward/README.md](apps/steward/README.md#atlas-sync).

## Capabilities

### What the agent can use

The agent's only tools are the ones the gateway serves. Every tool call goes through the policy first.

| Tool | What it gives the agent | Action class | Untrusted |
| :- | :- | :- | :- |
| `calendar_events` | My events in a time window (default: today) | `read` | yes |
| `gmail_recent_important` | Unread Important inbox mail from the recent window: sender, subject, time, snippet. Never message bodies | `read` | yes |
| `chat_recent_mentions` | Unread Google Chat DMs and messages that @mention me | `read` | yes |
| `gmail_reply_candidates` | Recent threads where I'm in To or Cc and someone else wrote last. No bodies | `read` | yes |
| `gmail_thread` | One recent thread as plain text, quotes stripped | `read` | yes |
| `chat_reply_candidates` | Recent Chat conversations where someone else wrote last and I'm addressed, with their latest messages | `read` | yes |
| `gmail_draft_reply` | Puts a reply draft in a thread for me to review and send. Recipients come from the thread, never from the agent | `write_internal` | no |
| `gmail_sent_reply` | The text of my own reply in a thread steward drafted in | `read` | yes |

The four `gmail_*` reply tools and `chat_reply_candidates` exist only while `drafts.enabled` is on.

Details per tool, including the exact Google API calls: [apps/gateway/README.md](apps/gateway/README.md#tools).

### What the agent can't do

- **No built-in tools:** no shell, no file access, no web browsing. The agent's built-in tools are switched off, and
  a guard blocks any tool the gateway doesn't serve.
- **No credentials:** Google and Atlas tokens and push keys live only in the gateway. The agent's process gets a short
  allowlist of environment variables and nothing else.
- **No direct network access:** the agent can reach only the gateway. Its model traffic goes through the gateway's
  proxy, which allows only the Anthropic API hosts.
- **No outbound actions:** an approval comes only from a save of mine in the app, for a tool only the app can reach, so
  anything the agent tries that needs one is refused.
- **No sending mail:** steward can write drafts, but the gateway refuses every Gmail request other than reads and
  draft writes before it leaves the pod, and may only update drafts it created. I review and send each draft myself.
- **No Atlas:** the Atlas tools are served only to the app. The agent can't read my work tasks or change them.
- **No calendar changes:** the tools that write to my calendar are served only to the app, on an endpoint the agent has no
  token for. They keep private time blocks for my tasks, and the gateway refuses any change to an event steward didn't
  create, or one that would notify someone.

### How permissions work

Each tool declares what kind of action it is. On every call, the gateway asks the policy function
[`decide()`](packages/policy/src/policy.ts) and gets back one of three answers: `allow`, `deny` or `needs_approval`.

| Action class | Meaning | Rule |
| :- | :- | :- |
| `read` | Looks something up | Allowed |
| `write_internal` | Changes something only steward sees, like a task or a preference | Allowed. If the write can make something leave steward (`outboundCapable`), it needs an approval once the session is tainted |
| `send` | Something leaves steward: an email, a message, an invite reply, a change to an Atlas project board | Always needs an approval |
| `delete` | Removes something | Always needs an approval |
| `pay` | Spends money | Always needs an approval |

Rules that apply to every tool:

- **Deny by default:** an unknown tool, or arguments that don't match the tool's schema, are denied.
- **One approval, one action:** an approval is bound to one session, one tool and the exact arguments. It works
  once and then expires.
- **Untrusted content taints the session:** mail, chat and calendar text can contain instructions written by other
  people. After the agent reads any of it, nothing can leave steward without my approval for the rest of that
  session.
- **Everything is audited:** every decision, and whether the call then succeeded, goes into an append-only log in
  the gateway. Each record is linked into a hash chain, so an edited record shows up when the log is verified. The
  log never holds arguments or fetched content, only a hash of the arguments.

These rules aren't only tested, they're proved: [LemmaScript](https://github.com/midspiral/LemmaScript) and Dafny
check `decide()` against its contracts on every CI run. A mutation check breaks the code in 16 ways and confirms the
proof catches each one. Details and the trust boundary: [packages/policy/README.md](packages/policy/README.md).

### Seeing what it did

The **Activity** section of the app shows the whole audit trail, from both pods:

- **Overview:** today's (or the last 7 or 30 days') runs, tool calls, refusals, errors, tokens and cost, an
  activity strip, the latest refusals, and whether the gateway's log chain verifies.
- **Timeline:** every event, newest first, filterable by type, decision, tool, session and time, with live updates
  and a JSONL export. Each row expands to its reason, outcome, taint state and argument hash.
- **Refusals:** everything that was refused, grouped by reason. That covers policy denials, approvals that were
  needed, rejected requests, egress the proxy refused, tools the agent's guard blocked, and the SDK's own permission
  denials.
- **Session trace:** one conversation's runs and tool calls in order, with the point where it became tainted. Every
  chat thread links to its trace.

The steward app keeps its own append-only record of what only it sees: each agent run (trigger, model, outcome,
tokens, cost), each tool use, the guard's refusals and the scheduler's jobs. Like the gateway's log it holds no
prompts, replies, arguments or results, and it's kept forever. A red dot on "Activity" means something was refused
since you last looked. Details: [apps/steward/README.md](apps/steward/README.md#audit-trail) and
[apps/gateway/README.md](apps/gateway/README.md#hash-chain).

### Adding a capability

1. Write the tool in `apps/gateway/src/tools/` with `defineTool`. Give it a name, a description for the model, a
   zod input schema, and a handler that calls the outside API using the gateway's credentials.
2. Declare it honestly:
   - `actionClass`: one of the five classes above
   - `untrusted`: whether its results contain text written by someone else
   - `outboundCapable`: for `write_internal` only, whether the write can make something leave steward
   - `audience`: `app` for a tool only the steward app may call. The agent can't see or call it
3. Register it in `buildTools` in [apps/gateway/src/tools/index.ts](apps/gateway/src/tools/index.ts). The MCP tool
   list and the policy registry are both derived from that one list, so they can't drift apart.
4. If it needs new Google access, add the scope to `GOOGLE_SCOPES` and re-run the consent helper.

The policy itself doesn't change when you add a tool. The declaration in step 2 is what the proof relies on: a
payment tool labelled `read` would be allowed. Check the class on every new tool when reviewing.

Approved actions (`send`, `delete`, `pay`) need the approval screen, which is planned for a later milestone. Until
then, tools in those classes are refused.

## How it's built

Two pods on k3s, both sandboxed with gVisor:

```mermaid
flowchart LR
    user(["Phone / laptop"])

    subgraph k3s["k3s · gVisor"]
        direction LR
        subgraph app["steward pod · no credentials"]
            direction TB
            web["Web app (PWA)<br/>+ chat API"]
            agent["Agent<br/>Claude Agent SDK"]
            sched["Scheduler"]
            web --> agent
        end
        subgraph gw["gateway pod · holds every credential"]
            direction TB
            tools["Tools over MCP"]
            policy{{"Policy<br/>decide()"}}
            audit[("Audit log")]
            push["Push"]
            proxy["Model proxy"]
            tools --> policy --> audit
        end
    end

    google["Google APIs"]
    webpush["Web push"]
    anthropic["Anthropic API"]

    user -- tailnet --> web
    agent -- MCP --> tools
    sched -- MCP --> tools
    sched --> push
    agent -- model traffic --> proxy
    policy -- allow --> google
    push --> webpush
    proxy --> anthropic
```

- **`steward` pod:** the installable web app (PWA), the chat API, the agent (Claude Agent SDK) and the scheduler.
  It holds no tool credentials and can reach only the gateway.
- **`gateway` pod:** holds every credential, serves the tools over MCP, runs the policy, keeps the audit log, sends
  push notifications from fixed templates, and is the agent's only way to the model API.
- **Storage:** SQLite in each pod. Chat history is kept 90 days; the audit log is kept forever.
- **Access:** tailnet only, through Traefik, plus an app login (`STEWARD_APP_USERNAME`, `STEWARD_APP_PASSWORD`) with a 30-day session cookie.
- **Model auth:** a Claude subscription token (`claude setup-token`) or an API key, switched in config. See the
  terms note in [apps/steward/README.md](apps/steward/README.md#model-auth-modes).

Deployment lives in [cicdamen-infra/homelab-k3s](https://github.com/cicdamen-infra/homelab-k3s)
(`workloads/steward/`), synced by Argo CD. CI pushes `ghcr.io/cicdamen/steward-app` and `steward-gateway` on every
merge to `main`, and Renovate bumps the pinned digests there.

## Repository

| Path | What it is |
| :- | :- |
| [`apps/steward`](apps/steward) | The app: web UI, chat API, agent, scheduler, morning brief, run log and Activity console |
| [`apps/gateway`](apps/gateway) | The gateway: tools, policy enforcement, audit log and its hash chain, push, model proxy |
| [`packages/policy`](packages/policy) | The proved policy function `decide()` |
| [`packages/config`](packages/config) | The config schema (`steward.yaml`) |
| [`packages/shared`](packages/shared) | Time-zone helpers and calendar calculations (conflicts, free blocks) |
| [`openspec/`](openspec) | Specs and change proposals ([OpenSpec](https://github.com/Fission-AI/OpenSpec)) |
| [`docs/dependencies.md`](docs/dependencies.md) | Pinned versions and the docs each was checked against |

## Development

Requires Node 26 and pnpm (version pinned in `package.json`).

```bash
pnpm install
pnpm build
pnpm lint && pnpm typecheck && pnpm test

pnpm dev:gateway                             # terminal 1: gateway on :8080, proxy on :3128
CLAUDE_CODE_OAUTH_TOKEN=... pnpm dev:app     # terminal 2: app on http://localhost:3000
```

Proving the policy needs Dafny 4.11: `pnpm --filter @steward/policy verify`. More in each package's README.

`main` is protected: changes go through a pull request, and the `test` and `verify-policy` checks must pass.
