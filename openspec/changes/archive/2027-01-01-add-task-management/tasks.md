# Tasks

## 1. Task storage and API

- [x] 1.1 Add the app migration for `projects`, `labels`, `task_labels` and `tasks` (design D1). Verify with migration tests on an empty and an existing database, including case-insensitive unique names.
- [x] 1.2 Implement the task store: create, edit, finish, reopen and delete tasks; create, rename and archive projects; create, edit and delete labels. Verify with tests for each scenario in `task-management` that isn't about the page, including that `runRetention` leaves old tasks alone.
- [x] 1.3 Add `/api/tasks`, `/api/projects` and `/api/labels` with strict input schemas and filters for project, label and status. Verify with route tests for valid input, an empty title, a duplicate project name and an unknown ID.
- [x] 1.4 Document the tables, the routes and the missing backup in `apps/steward/README.md`. Verify that the documented routes match `routes.ts`.

## 2. Tasks page

- [x] 2.1 Add the `/tasks` route, a Tasks entry with its own icon in `MenuPanel`, `g` then `t` in `SHORTCUTS`, and "Tasks" in `sectionLabel` (design D10). Verify with tests for the entry in the drawer and the sidebar, the shortcut, the title, and a deep link to `/tasks` returning the app shell.
- [x] 2.2 Build the grouped list with ordering, the overdue mark, finish with Undo, and filters kept in the address. Verify with component tests for grouping, ordering, overdue in the configured time zone, and filters after a reload.
- [x] 2.3 Build the task form (all fields, project and label pickers, delete with confirmation) and project and label management. Verify with component tests, and by hand at 360, 900 and 1280 px in light and dark mode, and in the installed Mac app.
- [x] 2.4 Group the list by when tasks are due, with a switch to projects, and add a task from its title alone. Verify with tests for the group edges, the row's project and the address.
- [x] 2.5 Suggest free times for a task and open Google Calendar with the event filled in. Verify with tests for gaps, weekends, days off, a clock change, the due date and an unreadable calendar.

## 3. Capture

- [x] 3.1 Let `runTurn` and `QueryFn` take an async iterable of user messages as well as a string. Verify that existing runner tests pass and a new one sends a text and an image block.
- [x] 3.2 Add `capture` to the run triggers and `time_blocks` and `atlas_sync` to the job names, rebuilding `agent_runs` and `job_runs`. Verify with a migration test that existing rows survive and the append-only triggers still refuse updates and deletes.
- [x] 3.3 Implement the capture run (design D5): prompt, output schema, no tools, `persistSession: false`, temporary config directory removed afterwards and at startup, and checks on projects, labels, dates and count. Verify with stubbed runs for messy notes, no tasks, an unknown project, a relative date, over 20 drafts and an embedded instruction.
- [x] 3.4 Add `POST /api/tasks/capture` with limits on size, count and image signature, and `POST /api/tasks/batch` to save reviewed drafts in one transaction. Verify with route tests for each limit, each error kind, and a failed save that stores nothing.
- [x] 3.5 Add a test that searches the data directory, database and logs for the text and image bytes of a capture, after both a success and a failure. Verify that it finds nothing.
- [x] 3.6 Build the capture box (paste, drop, file and camera picker, scaling in the browser) and the review list. Verify with component tests that failed captures keep the input and both switches start off, with a unit test that a paste into a field starts no capture, and by hand with a real screenshot on a phone and in the installed Mac app.
- [x] 3.7 Run ten real captures (Dutch and English, text and screenshots) and tune the prompt. Verify that no draft has an invented due date or project, and document capture in `apps/steward/README.md`.

## 4. App-only tools in the gateway

- [x] 4.1 Add `audience` to `ToolDef`, build one registry and executor per endpoint, and serve `/app/mcp` with `STEWARD_APP_TOKEN` (design D2). Verify with tests that an app tool on `/mcp` is `unknown_tool` and audited, and that each token gets 401 on the other endpoint.

## 5. Calendar guard and block tools

- [x] 5.1 Write the signature and contracts C1 to C4 of `gateCalendarRequest` (design D6) and have me review them before the body is written. Verify that `lsc check` accepts the file.
- [x] 5.2 Implement and prove the gate, add its scenario and property tests, and add it to `verify` and `mutate`. Verify that both pass locally and in CI with every mutant killed, and add it to `packages/policy/README.md`.
- [x] 5.3 Move all Calendar traffic to a guarded transport that shares the fetch wrapper with Gmail, and extend `guard-paths.test.ts`. Verify that existing calendar tests pass, and that a denied request makes no network call and is audited as `calendar_guard_denied`.
- [x] 5.4 Add the `calendar.events.owned` scope to `GOOGLE_SCOPES` and the consent helper. Verify with scope tests, and check in Google's reference that PATCH, DELETE and GET of one event accept the scope.
- [x] 5.5 Add the gateway's `time_blocks` table and the tools `time_block_put`, `time_block_remove` and `time_blocks_state` (design D7), registered only when `timeBlocks.enabled` is on. Verify with fixture tests for create, a repeated create, move, remove, an event with guests, a deleted event and a missing scope.
- [x] 5.6 Mark time blocks in `calendar_events` and skip them in `findConflicts`. Verify with tests that a meeting over a block gives no conflict in the push, the page or the brief.

## 6. Planner

- [x] 6.1 Add `timeBlocks` to the config schema: enabled, working days, start and end, horizon and longest block. Verify with config tests for the defaults and for an end before the start.
- [x] 6.2 Implement `planBlocks` in `packages/shared` (design D8). Verify with a test per planning scenario in `task-time-blocking`, daylight saving days, and property tests: no overlap with busy time, always inside working hours, block time equals the estimate, and a second run changes nothing.
- [x] 6.3 Add the `task_blocks` table and the job that reads the calendar, takes over my changes, plans and applies. Run it on schedule and after task changes, one run at a time, recorded as a `time_blocks` job. Verify with fake-gateway tests for a failed read, a restart halfway, and a block moved or deleted by hand.

## 7. Time blocks in the app

- [x] 7.1 Add the "Block time" switch, the estimate prefill, the planned times and the notes ("Doesn't fit before the due date", "Planned time used", no free time found, calendar not up to date). Verify with component tests for each state.
- [x] 7.2 Add "Remove all future blocks" to Settings. Verify with a test that it removes only steward's blocks and switches "Block time" off for those tasks.
- [x] 7.3 Document time blocking in the root, app and gateway READMEs, including the new scope and what steward can write. Verify that the documented config keys match the schema.

## 8. Rollout

- [x] 8.1 Add the app token Secret and the `timeBlocks` config to `homelab-k3s`, and deploy with time blocking off. Verify that `/readyz` is OK on both pods, and that adding and capturing tasks works on my phone.
- [x] 8.2 Run `auth:google` again, replace the Secret and enable time blocking. Verify over two working days that blocks avoid meetings, that one moves when I accept a meeting over it, that a colleague sees only "busy", and that no one gets an invitation or update.

## Workflow follow-up

- Archive `add-reply-drafts` (same Google scope requirement) and `add-mac-desktop-app` (introduces the `desktop-app` spec) before this change. Done on 2026-12-28.
- Atlas sync and the approvals it needs moved to `add-atlas-sync`. Archive this change before that one, because its deltas modify requirements introduced here.
- Archive this change after the first week looks right, and sync the specs.
