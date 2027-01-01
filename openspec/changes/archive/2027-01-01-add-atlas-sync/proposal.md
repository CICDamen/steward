# Proposal

## Why

My work tasks live in Atlas, the project tool I use at work, so the steward task list from `add-task-management` is incomplete without them. This change was split out of `add-task-management` so that the task list, capture and time blocking can ship and be archived while the Atlas sign-in for a background service is still unproven.

## What Changes

- **Atlas sync:**
  - Tasks assigned to me in Atlas, and my Atlas Personal Tasks, appear in steward. My edits to them go back to Atlas.
  - A steward project can be linked to an Atlas project. A new task there stays in steward unless I switch on "Share to Atlas board" for that task, because my colleagues can see the board.
- **Approvals from my own clicks:** a write that colleagues can see (an Atlas board) runs only with a single-use approval, which steward creates when I press Save. The agent can't create approvals and can't see the Atlas tools.
- Atlas sync is off by default in config.

Out of scope:
- The chat agent and the morning brief reading or changing Atlas tasks.
- Sending new steward tasks to Atlas Personal Tasks.
- Atlas subtasks, comments, milestones, dependencies, workstreams and meeting action items.

## Capabilities

### New Capabilities
- `atlas-sync`: the Atlas connection, what is imported, what is written back and how differences are resolved.

### Modified Capabilities
- `action-policy`: approvals can come from my direct actions in the app. Writing to a project board is `send`, writing to my Personal Tasks is `write_internal`.
- `tool-gateway`: Atlas tools are app-only, an endpoint creates approvals, and the gateway keeps the Atlas credential.
- `agent-audit`: Atlas sync jobs are recorded.
- `task-management`: a task linked to Atlas can't be deleted in steward.
- `task-capture`: "Share to Atlas board" is off on every draft.

## Impact

- **Code:**
  - `apps/steward`: the sync job, approvals from the save handler, and the Atlas parts of the Tasks page
  - `apps/gateway`: the approvals endpoint, an Atlas client and the Atlas tools
  - `packages/config` (`atlas`)
  - Already in place from `add-task-management`: `projects.atlas_project_id`, `tasks.share` and `tasks.origin`, label colours from Atlas's set, the `atlas_sync` job name, and the app-only `/app/mcp` endpoint.
- **Dependencies:** none added. The gateway talks to Atlas with the MCP SDK it already uses.
- **Order:** `add-task-management` has to be archived first. This change modifies requirements it introduces.
- **Other repos:** `homelab-k3s` needs a Secret for Atlas and the `atlas` config.
- **Manual steps for me:** sign in to Atlas once, and let AI tools edit Personal and Project Tasks in Atlas under Settings, Connected apps.
- **Risks I accept:**
  - **Unproven Atlas sign-in:** Atlas has to allow a background service to stay signed in. That isn't confirmed yet, so it's checked first, before anything else is built.
  - **Client data:** Atlas task titles will be stored on my homelab.
