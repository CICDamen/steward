# Design

## Context

See proposal.md for motivation. What shapes the approach:

- **Two pods, one boundary.** The app pod holds chat data, the scheduler and the agent, and no credentials. The gateway holds every credential, runs `decide()` on each tool call and audits it.
- **One token today.** The scheduler and the agent call the same `/mcp` endpoint with the same caller token, so every registered tool is visible to the agent.
- **`decide()` is proved** and works on tool names and action classes. The `approvals` table and the matching logic exist, but nothing creates approvals.
- **`add-reply-drafts` set the pattern** for a write scope that is broader than needed: a proved gate on the exact method and URL, one guarded transport, and a CI test that it's the only path.
- **Atlas** is an internal tool at work, reached over MCP. From its tool list and read-only calls:
  - `list_my_tasks` returns Personal Tasks and assigned project tasks, open and recently done. It has no "changed at" field and no description, which only `get_task` returns.
  - Writes take an `external_id`, which makes a repeated create an update.
  - Writing labels replaces the whole list and needs a colour for each label, while task lists are documented to return label names only.
  - Tasks can't be deleted or moved to another project.
- **Not confirmed:** how a background service signs in to Atlas. An interactive client on my laptop connects, but a service has not been tried.

- **The Mac layout is live.** `MenuPanel` renders both the phone drawer and the sidebar shown from 900px. Shortcuts come from the `SHORTCUTS` table, window titles from `sectionLabel`, and pages sit in a 760px column.

## Goals / Non-Goals

**Goals:**
- Keep the agent's reach exactly as it is: no new tool and no new way to change anything.
- Make "changes only its own events, notifies nobody" a proved property.
- Let the parts ship one at a time: tasks and capture, then time blocks, then Atlas.

**Non-Goals:**
- Defending against a compromised app pod. Code running there with the app token can write tasks to Atlas and move steward's own blocks. It still can't touch other events or send mail.
- An optimal schedule. The planner is greedy and stable.

## Decisions

### D1. Tasks live in the app's database

New tables in `steward.db`:

| Table | Holds |
| :- | :- |
| `projects` | name, archived, Atlas project ID (unique, optional) |
| `labels`, `task_labels` | name (unique, case-insensitive), colour from Atlas's 12-colour set |
| `tasks` | the spec's fields, plus `block_time`, `share`, `origin` |
| `task_blocks` | block ID, task, start, end, state (`pending`, `placed`, `removing`, `past`) |
| `atlas_links` | task, Atlas task ID, Atlas project ID, last synced field values, sync state, replaced value |

The UI, capture, planner and sync all run in the app, and none of them needs a credential to read tasks.

**Alternative considered:** tasks in the gateway, exposed as tools. Rejected, because it would grow the security boundary with ordinary app data, and nothing in this change lets the agent use tasks.

### D2. App-only tools on a second endpoint

Each tool gets an `audience`: `agent` (the default) or `app`. `/mcp` serves agent tools with the existing caller token. `/app/mcp` serves every tool with a new `STEWARD_APP_TOKEN`. Each endpoint has its own executor over its own registry, so an app tool called on `/mcp` is `unknown_tool` by the proved rule I1, not by a filter.

The agent's options and environment never contain the app token, and a test asserts it. A missing app token makes the gateway unready only when time blocking or Atlas is enabled.

**Alternative considered:** one endpoint with a header saying who's calling. Rejected, because the agent process holds the token that would make that claim.

### D3. Tool classes

| Tool | Class | Untrusted | Audience |
| :- | :- | :- | :- |
| `time_block_put`, `time_block_remove` | `write_internal` | no | app |
| `time_blocks_state` | `read` | no | app |
| `atlas_my_tasks`, `atlas_task`, `atlas_projects` | `read` | yes | app |
| `atlas_personal_task_update` | `write_internal` | no | app |
| `atlas_board_task_write` | `send` | no | app |

Blocks are private, have no guests and belong to steward, so they reach nobody else. That includes removing them, which is why `time_block_remove` isn't `delete`: it can only remove what steward made. A project board is read by colleagues, so writing to it is `send`. `decide()` and its proofs don't change.

### D4. Saving is the approval

For a board write, the app's save handler does two things in one request: `POST /approvals` with session, tool and arguments, then the tool call with the same three. The gateway validates the arguments and computes the hash. The approval lasts `approvals.ttlSeconds` and is used once.

Only route handlers for my requests may create approvals. The function takes the request context, and a CI test fails if the scheduler, sync job, planner or capture modules import it. A failed board write has used up its approval, so repeating it needs a new click. That is why Retry is manual for boards, while Personal Task updates can repeat at the next sync.

**Alternative considered:** a queue that keeps retrying board writes. Rejected, because an approval would then have to outlive the action it stands for.

### D5. Capture is a tool-less model run

`POST /api/tasks/capture` takes text and base64 images and returns drafts. It uses the existing `noTools` run option with an output schema, and gets my project and label names in the prompt. `runTurn` accepts an `AsyncIterable<SDKUserMessage>` prompt as well as a string, because that is how the Agent SDK takes image blocks.

- **Nothing kept:** the run sets `persistSession: false`. The SDK docs say some session files are still written, so the run also gets its own temporary `CLAUDE_CONFIG_DIR`, deleted in a `finally` block and swept at startup.
- **Image size:** the browser scales images to at most 2,576 px on the long edge, the size above which the API downscales anyway. The server accepts at most 5 MB per image and checks the file signature, not the declared type.
- **Checks in code:** project and label names the model returns are matched against mine, and anything unknown is dropped. Dates must be valid. The count is capped at 20.
- Drafts live only in the browser until I save.

### D6. A proved calendar guard

`packages/policy/src/calendar-guard.ts` exports `gateCalendarRequest(method, url, blockEventIds)`, under the same rules as `mail-guard.ts`:

| # | Invariant |
| :- | :- |
| C1 | Only allowlisted method and path shapes are allowed: listing any calendar's events, reading one event on the primary calendar, and the writes below |
| C2 | A write is allowed only on `/calendar/v3/calendars/primary/events` |
| C3 | PATCH and DELETE are allowed only for an event ID in `blockEventIds` |
| C4 | A write is allowed only with the query `sendUpdates=none` |

Encoded characters are allowed only in the calendar ID of a list, because real calendar IDs contain `@`. An encoded dot or slash is refused there too, because URL parsers treat an encoded `..` as a step up. Event IDs are limited to `a`–`v` and digits. All Calendar traffic, reads included, moves to a guarded transport next to the Gmail one. The two share the fetch wrapper, including its refusal of method-override headers. `guard-paths.test.ts` covers both.

The scope is `calendar.events.owned`.

**Alternative considered:** `calendar.app.created`, which limits steward to a calendar it made itself. It's the narrower grant, but free/busy for colleagues is based on my main calendar, so the blocks wouldn't protect my time.

### D7. Blocks are safe to repeat

The app creates the block ID and stores the row as `pending` before calling the gateway. The gateway derives the event ID from it (Google accepts client IDs made of `a`–`v` and digits), stores that ID in a new `time_blocks` table, then creates the event. A repeated create gets a 409, reads the event and treats it as done. The gateway stores IDs only, no titles or times.

Before a PATCH or DELETE, the gateway reads the event. If it has guests or lacks steward's private marker, the gateway leaves it alone and returns `not_steward`. A cancelled or missing event returns `deleted`.

### D8. A greedy, stable planner

`planBlocks` in `packages/shared` is a pure function of busy events, existing blocks, tasks, working hours and the current time. It returns blocks to keep, move, create and remove, and a note per task.

1. Take over times I changed in Google Calendar.
2. Keep every block that still fits. Mark the rest to move.
3. Place what's missing, in order of due date, priority and age, in the earliest slot.

It treats all-day busy events as full days, unlike `blocksTime`, which ignores them. A stable plan means a new urgent task doesn't push out a block that is already placed. I can drag blocks to change that.

The planner runs every 15 minutes in working hours, and 5 seconds after the last task change. A lock keeps it to one run at a time. If any calendar read fails, it changes nothing.

`findConflicts` skips events marked as time blocks, so the conflict push, the conflict page and the brief agree.

### D9. Atlas sync compares with the last synced values

Atlas gives no change time, so `atlas_links` keeps the field values from the last sync. For each field:

| Atlas since last sync | Mine since last sync | Result |
| :- | :- | :- |
| same | same | nothing |
| changed | same | take Atlas's |
| same | changed | keep mine, still "Not synced" |
| changed | changed | take Atlas's, keep mine as the replaced value |

- **Status** is compared by category (to do, in progress, done). A write sends `done: true` or `false`, or a column of the target category, and only when the category changed. Custom columns survive.
- **Priority** maps by name. A level the board doesn't have is left out.
- **Notes** come from `get_task` at import and when I open the task. Before my change to notes is sent, they are read again and compared the same way.
- **Labels** are sent when a task is first shared, and imported by name once. After that they're separate, because replacing a list without knowing its colours could recolour colleagues' labels.
- **Creates** use the steward task ID as `external_id`.
- **Assignee** is my people ID, found by matching `owner.emails` with the project's team.

### D10. The Tasks page fits both layouts

- One new entry in `MenuPanel` covers the drawer and the sidebar. `g` then `t` is one row in `SHORTCUTS`, and the title is one line in `sectionLabel`.
- The page keeps the 760px column and needs no wide variant. Its layout has to follow the main view's width, not the window's: a 900px window leaves only 620px beside the sidebar.
- A page-level paste listener starts a capture only when `isTypingTarget` is false, the same test the shortcuts use. The capture box handles its own pastes.
- The task form, the capture box and the capture review are native `<dialog>`s, so single-key shortcuts are off while one is open, wherever the focus is. Losing focus halfway through typing can't turn letters into shortcuts.

### D11. Atlas connection

The gateway uses the MCP SDK's client with an `OAuthClientProvider`. A local helper, `auth:atlas`, mirrors `auth:google`: browser sign-in with a loopback redirect, and the result written to a file for a Kubernetes Secret. Refreshed credentials go to a gateway table and win over the Secret, until the Secret changes. The address comes from `atlas.url` in the private deployment config, never from this public repo; Atlas can't be enabled without it. Allowed Atlas operations are a constant list, checked in the one function that calls them.

Task 8.1 tests this before anything else is built for Atlas. It uses an honest client name. If Atlas refuses the client or gives no lasting sign-in, I ask the Atlas team for a supported way in, and groups 8 and 9 wait. Groups 1 to 7 don't depend on them.

## Risks / Trade-offs

- **[Risk] Atlas sign-in for a service isn't possible.** → D11: tested first, and the rest ships without it.
- **[Risk] The Google token can change any event on calendars I own.** → D6. The token stays in the gateway pod.
- **[Risk] Someone with edit access to my calendar can read private titles.** → I accept this. Ordinary colleagues see only busy.
- **[Risk] Tasks have no backup.** Losing the volume loses steward-only tasks. → Called out in the README. A backup of the volume belongs in `homelab-k3s` and should come before I rely on this.
- **[Risk] Client data on my homelab and in captures.** → Off by default for Atlas. I should check that this fits my employer's rules before I enable it.
- **[Risk] The Atlas tools change shape.** → Results are parsed with strict schemas for the fields used. A mismatch fails the sync without changing tasks.
- **[Trade-off] Two caller tokens** to manage instead of one.
- **[Trade-off] Up to 15 minutes** before a block moves away from a new meeting.

## Migration Plan

1. Archive `add-reply-drafts` and `add-mac-desktop-app`, so that the scope requirement and the `desktop-app` changes here build on them.
2. Ship groups 1 to 3. No new credentials are needed.
3. Ship groups 4 to 7 with `timeBlocks.enabled: false`. Add the app token Secret to both pods, run `auth:google` again, replace the `gateway-google` Secret, then enable it.
4. Ship groups 8 and 9 with `atlas.enabled: false`. Run `auth:atlas`, create its Secret, then enable it.

Database migrations only add tables, except `agent_runs` and `job_runs`. Their `CHECK` lists can't be altered, so they are rebuilt the way the reply-drafts migration does it.

Rollback: turn the flag off. Turning time blocking off leaves existing events in place. Settings gets a "Remove all future blocks" button to run first.
