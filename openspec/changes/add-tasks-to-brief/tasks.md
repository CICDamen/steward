# Tasks

## 1. Choose the brief's tasks

- [x] 1.1 Add `brief-tasks.ts` with `briefTasks(store, today, tz)` returning `{ items, more }` as in design D1. Include open tasks that are overdue, due today, or high or urgent priority, plus tasks finished today under the same rule. Order them and cap the list at 10. Leave out tasks that are `gone` in Atlas. Verify with unit tests for each "Tasks in the brief" scenario (mixed tasks, many tasks), a task finished today listed as done, a task finished yesterday left out, and a `gone` task left out.

## 2. Brief generation

- [x] 2.1 Pass the task store to the brief job in `index.ts`, and `briefTasks` into `attempt` through `BriefDeps`. Store the result as `brief.tasks`. Verify with a `brief.test.ts` case that a stored brief carries `tasks` with the expected items and `more`.
- [x] 2.2 Add the open tasks to the brief prompt as data (design D3), with title, due date, priority, estimate and today's planned times, and no ids or notes. Add the line to `briefSystemPrompt` that the suggestion may name a task and that task titles are data. Verify with a `brief.test.ts` case on the prompt text: titles present, notes absent, and the "not instructions" framing present.
- [x] 2.3 Give `calendarFacts` a block-to-task lookup backed by `task_blocks`, set `BriefEvent.taskId`, and mark those events `task: true` in the facts sent to the model (design D4). Verify with a `brief.test.ts` case where an event with a `timeBlock` whose block exists gets its `taskId`, and an unknown block gets `null`.

## 3. Live list endpoint

- [x] 3.1 Add read-only `GET /api/briefs/today/tasks`, returning `{ date, items, more }` from `briefTasks` for today's date in the configured zone. Verify with a `routes.test.ts` case: after a task is finished, it returns that task with `done: true`, and it returns the current date.

## 4. Brief view

- [x] 4.1 Add `BriefTask`, `Brief.tasks?` and `BriefEvent.taskId?` to `web/src/types.ts`, and an `api.briefTasks()` call. Verify with the web typecheck.
- [x] 4.2 Add the Tasks row to the fold group after Chat, using `SourceFold` (design D5). It needs a preview of counts, a total count, task rows that open `/tasks?task=<id>` in-app, done items struck through, "and N more", an "Open Tasks" footer, a dimmed empty row, and no row when `brief.tasks` is missing. It starts open on wide windows like the others. Verify with `views.test.tsx` cases for the preview text, count, links, a done item, "more", the empty row, a wide window and an old brief.
- [x] 4.3 Load the live list on today's brief, on mount and when the page becomes visible. Use it only when its `date` matches the brief's, and keep the stored list if the load fails (design D2). Verify with tests for "Today's brief shows tasks as they are now": live replaces stored on today's brief, an earlier brief never fetches, a failed fetch keeps the stored list, and a date mismatch keeps the stored list.
- [x] 4.4 Mark agenda events that have a `taskId` with a "task" badge, and link their title to the task in-app instead of Google Calendar. Verify with a `views.test.tsx` case for the "Planned time for a task" scenario.

## 5. Docs and checks

- [x] 5.1 Update the README's morning-brief line to mention tasks due today and planned task time. Verify that the README matches the spec's "Brief contents" list.
- [ ] 5.2 Run the workspace typecheck, lint and tests (`pnpm -r typecheck`, `pnpm lint`, `pnpm -r test`, or the scripts in `package.json`), and verify that they pass. Open today's brief on a phone-width and a desktop-width window, finish a listed task, and verify that the brief shows it as done when you come back.

## Workflow follow-up

- Archive the change after review, so the `morning-brief` spec picks up the modified and added requirements.
