# Proposal

## Why

The morning brief knows nothing about my tasks. The brief run gets calendar facts and reads mail and chat, so "Pick up first" can only choose from those. It will suggest a wishlist email on a day when a task is overdue. Tasks are also the one part of my day the brief doesn't show: to see what's due I have to leave the brief for the Tasks page.

## What Changes

- **Tasks feed "Pick up first".** The brief run gets the tasks that need attention today: open tasks that are overdue, due today, or high or urgent priority. It gets them as data, next to the calendar facts, and can suggest one of them, for example in the free block.
- **A Tasks row in the brief.** It joins the folded card after Today, Mail and Chat, and follows the same rules:
  - Closed, it previews the counts, e.g. "2 overdue · 3 today", with the number of tasks.
  - Open, it lists those tasks, overdue first. Each opens the task in steward, and an "Open Tasks" link goes to `/tasks`.
  - It starts open on wide windows and folded on phones.
  - With nothing due, it stays a dimmed row that doesn't open, saying "Nothing due today."
- **Live on today's brief, a snapshot on older ones.** The brief stores the list as it was at 07:00. Today's brief shows the current list instead: a task finished during the day shows as done, and a task that became due or urgent appears. Older briefs show the stored list. Briefs stored before this change have no Tasks row.
- **Planned time is tied to its task.** A calendar event that is steward's planned time for a task is marked "task" in the agenda, and its title opens the task in steward instead of the event in Google Calendar.
- **Spec catch-up.** Since #67, the calendar heading no longer links to the day in Google Calendar. An "Open in Google Calendar" link inside the opened row does, and the spec now says so.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `morning-brief`:
  - "Brief contents" gains the tasks section, and the suggestion may pick a task.
  - "Open events in Google Calendar" now describes the opened row's link to the day, and planned task time linking to its task.
  - New requirements: "Tasks in the brief" (which tasks show), "Open tasks from the brief", and "Today's brief shows tasks as they are now" (live versus stored lists).

## Impact

- `apps/steward/src/server/brief.ts`: choose the tasks for the brief, add them to the prompt and to the stored brief, and map planned-time events to their task (`timeBlock` → `task_blocks.task_id`). `BriefDeps` gains the task store.
- `apps/steward/src/server/prompts.ts`: the brief system prompt says tasks are given, as data, and may be suggested.
- `apps/steward/src/server/index.ts`: pass the task store to the brief job.
- `apps/steward/src/server/routes.ts` (or `tasks-routes.ts`): a read-only `GET /api/briefs/today/tasks` that returns today's list, chosen by the same code as the stored one.
- `apps/steward/web/src/components/BriefView.tsx`: the Tasks row and the planned-time marking. On today's brief, it loads the live list from that endpoint.
- `apps/steward/web/src/types.ts`: `Brief.tasks` (optional, for older briefs) and `BriefEvent.taskId`.
- No database migration: the brief is stored as JSON in its message, and `task_blocks` already maps blocks to tasks.
- Tasks open with the existing `/tasks?task=<id>` link, which time-block events already use.
- Stored briefs now include the titles of the tasks due that day. Titles already live in the task store, and notes stay out.
