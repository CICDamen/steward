# Design

## Context

See proposal.md for motivation. What shapes the approach:

- **Built by `add-task-management`:** tasks, projects and labels in `steward.db`, already with `projects.atlas_project_id`, `tasks.share`, `tasks.origin` and label colours from Atlas's 12-colour set. The `atlas_sync` job name exists. App-only tools are served on `/app/mcp` with `STEWARD_APP_TOKEN`, and the agent's endpoint answers `unknown_tool` for them.
- **`decide()` is proved** and works on tool names and action classes. The `approvals` table and the matching logic exist, but nothing creates approvals yet.
- **Atlas** is an internal tool at work, reached over MCP. From its tool list and read-only calls:
  - `list_my_tasks` returns Personal Tasks and assigned project tasks, open and recently done. It has no "changed at" field and no description, which only `get_task` returns.
  - Writes take an `external_id`, which makes a repeated create an update.
  - Writing labels replaces the whole list and needs a colour for each label, while task lists are documented to return label names only.
  - Tasks can't be deleted or moved to another project.
- **Not confirmed:** how a background service signs in to Atlas. An interactive client on my laptop connects, but a service has not been tried.

## Goals / Non-Goals

**Goals:**
- Keep the agent's reach exactly as it is: no new tool and no new way to change anything.
- Never change what colleagues see without a click from me.

**Non-Goals:**
- Defending against a compromised app pod. Code running there with the app token can write tasks to Atlas. It still can't send mail or touch calendar events other than steward's own.

## Decisions

### D1. Sync state lives in the app's database

One new table in `steward.db`:

| Table | Holds |
| :- | :- |
| `atlas_links` | task, Atlas task ID, Atlas project ID, last synced field values, sync state, replaced value |

Sync runs in the app, next to the tasks, and reads Atlas only through the gateway's app-only tools.

### D2. Tool classes

| Tool | Class | Untrusted | Audience |
| :- | :- | :- | :- |
| `atlas_my_tasks`, `atlas_task`, `atlas_projects` | `read` | yes | app |
| `atlas_personal_task_update` | `write_internal` | no | app |
| `atlas_board_task_write` | `send` | no | app |

A project board is read by colleagues, so writing to it is `send`. Personal Tasks are mine alone. `decide()` and its proofs don't change.

### D3. Saving is the approval

For a board write, the app's save handler does two things in one request: `POST /approvals` with session, tool and arguments, then the tool call with the same three. The gateway validates the arguments and computes the hash. The approval lasts `approvals.ttlSeconds` and is used once.

Only route handlers for my requests may create approvals. The function takes the request context, and a CI test fails if the scheduler, sync job, planner or capture modules import it. A failed board write has used up its approval, so repeating it needs a new click. That is why Retry is manual for boards, while Personal Task updates can repeat at the next sync.

**Alternative considered:** a queue that keeps retrying board writes. Rejected, because an approval would then have to outlive the action it stands for.

### D4. Sync compares with the last synced values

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

### D5. Atlas connection

The gateway uses the MCP SDK's client with an `OAuthClientProvider`. A local helper, `auth:atlas`, mirrors `auth:google`: browser sign-in with a loopback redirect, and the result written to a file for a Kubernetes Secret. Refreshed credentials go to a gateway table and win over the Secret, until the Secret changes. The address is `atlas.url`, supplied by the `STEWARD_ATLAS_URL` Secret because the deployment config repo is public too; it is never in a repo, and Atlas can't be enabled without it. Allowed Atlas operations are a constant list, checked in the one function that calls them.

Task 1.1 tests this before anything else is built. It uses an honest client name. If Atlas refuses the client or gives no lasting sign-in, I ask the Atlas team for a supported way in, and the rest of this change waits.

## Risks / Trade-offs

- **[Risk] Atlas sign-in for a service isn't possible.** → D5: tested first, before any other work.
- **[Risk] Client data on my homelab.** → Off by default. I should check that this fits my employer's rules before I enable it.
- **[Risk] The Atlas tools change shape.** → Results are parsed with strict schemas for the fields used. A mismatch fails the sync without changing tasks.

## Migration Plan

1. Archive `add-task-management`, so that the requirements this change modifies are in the main specs.
2. Ship with `atlas.enabled: false`. Run `auth:atlas`, create its Secret, then enable it.

The only migration adds `atlas_links`.

Rollback: turn the flag off. Tasks already imported stay in steward.
