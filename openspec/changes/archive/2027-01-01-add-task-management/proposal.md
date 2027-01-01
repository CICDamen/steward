# Proposal

## Why

steward can tell me what's on my calendar and in my mail, but not what I have to do. My tasks live in Atlas, in screenshots, in chat messages and in my head, and nothing reserves time to do them. I want one task list where I can paste anything and get clean tasks, with time for them in my calendar. Keeping it in step with Atlas is planned separately in `add-atlas-sync`.

## What Changes

- **Task list:** a Tasks page with tasks grouped by when they are due, or by project, with optional labels, due date, priority, time estimate and notes. I can filter by project and label.
- **Paste to capture:** I paste raw text or images into the Tasks page. The model turns them into clean draft tasks and suggests a project, labels, a due date and an estimate. I review, fix or drop drafts, then save. Nothing is stored before I save, and the pasted text and images are never stored.
- **Book time:** each open task offers free times that fit its estimate. Picking one opens Google Calendar with the event filled in, and I save it there. steward needs no calendar write access for this.
- **Time blocking:** I switch on "Block time" per task. steward finds free slots in my working hours, puts private events on my main Google Calendar, moves them when a meeting lands on top, and removes them when the task is done. Slot choice is deterministic code, not the model.
- **Calendar guard:** steward gets permission to write to my calendar for the first time. A second proved request guard, like the one for Gmail, lets it create events and change only the events it created, and never notify anyone.
- Time blocking is off by default in config.

Out of scope:
- The chat agent and the morning brief reading or changing tasks. Time blocks do show up there, because they're calendar events.
- Atlas sync, and the single-use approvals that board writes need. They moved to `add-atlas-sync`, so this change can ship and be archived while the Atlas sign-in is unproven.
- Recurring tasks and reminders.

## Capabilities

### New Capabilities
- `task-management`: tasks, projects and labels, and the page where I work with them.
- `task-capture`: turning pasted text and images into reviewed tasks.
- `task-time-blocking`: which tasks get calendar time, how slots are chosen, and how blocks follow changes.
- `calendar-guard`: the proved check on every request the gateway makes to Google Calendar.

### Modified Capabilities
- `action-policy`: writes only I can see count as internal.
- `tool-gateway`: tools reserved for the app that the agent can't reach.
- `workspace-reads`: the Google grant gains a calendar write scope, and calendar events say whether they are steward's own time blocks.
- `agent-runtime`: the agent sees only agent tools, and capture runs have no tools at all.
- `agent-audit`: capture runs and planning jobs are recorded.
- `proactive-notifications`: a time block never causes a conflict alert.
- `assistant-chat`: the menu gains a Tasks entry.
- `desktop-app`: the Mac sidebar gains Tasks, `g` then `t` opens it, and the window title names it.

## Impact

- **Code:**
  - `apps/steward`: task tables, API, capture run, planner job, and the Tasks page
  - `apps/gateway`: app-only tool endpoint and calendar write tools
  - `packages/policy`: `calendar-guard` with proofs and mutants. `decide()` doesn't change.
  - `packages/shared` (slot planning) and `packages/config` (`timeBlocks`)
- **Dependencies:** none added.
- **Order:** `add-reply-drafts` changes the same Google scope requirement, and `add-mac-desktop-app` introduces the `desktop-app` spec. Both have to be archived first.
- **Other repos:** `homelab-k3s` needs a new Secret for app-only calls, and config flags.
- **Manual steps for me:** sign in to Google again with the new scope.
- **Risks I accept:**
  - **Client data:** pasted screenshots go to the model provider.
  - **No backup:** tasks are the first data in steward that can't be fetched again.
