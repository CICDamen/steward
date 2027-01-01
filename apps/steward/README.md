# steward app

The installable web app and the agent. One Node process:

- the chat API and the PWA (React and Vite, `web/`)
- the agent turns (Claude Agent SDK; tools come only from the gateway over MCP)
- the scheduler: morning brief, conflict check, reply drafting and retention

It holds no Google or push credentials. Those live in the gateway (`apps/gateway`). Its network egress is limited to the gateway: model traffic goes through the gateway's CONNECT proxy.

## Routes

| Route | Purpose |
|---|---|
| `GET /healthz` | Liveness |
| `GET /readyz` | 503 `{ready:false, missing:[names]}` while a credential or the caller token is missing |
| `GET/POST /api/threads`, `GET /api/threads/:id` | Threads and their messages |
| `POST /api/threads/:id/messages` | Sends a message. Returns an SSE stream of the events below |
| `POST /api/threads/:id/retry` | Re-runs the last user message after a failed turn |
| `GET /api/home` | `{partOfDay: morning\|afternoon\|evening\|night, firstName, brief: {status, threadId}}` for the intro chat, computed in `timezone` from `owner.name`. No model call |
| `GET /api/briefs/today` | `{date, status: ready\|failed\|pending, threadId}` |
| `GET /api/conflicts/today` | Today's overlapping events, read live from the gateway |
| `GET /api/drafts/latest` | `{enabled, running, run}`: the latest finished drafting run's summary, and whether a run is in progress |
| `GET /api/drafts/runs`, `GET /api/drafts/runs/:id` | The 20 most recent finished runs with trigger, Chat state and counts (Gmail drafts, Chat replies, skipped), and one run's summary (404 `not_found` for an unknown run) |
| `POST /api/drafts/run` | "Run now": 202 when a run starts; 409 while a run is in progress or drafting is off |
| `POST /api/drafts/items/:id/feedback` | `{text}` on a draft entry: saved straight away as a style rule linked to that draft |
| `GET /api/style` | `{rules, examples, proposals}` (pending proposals only) |
| `POST /api/style/rules`, `PUT`/`DELETE /api/style/rules/:id`, `DELETE /api/style/examples/:id` | Add, edit and delete rules; delete examples |
| `POST /api/style/proposals/:id/accept` (optional `{text}`), `POST /api/style/proposals/:id/reject` | Decide a proposal. Accepting with `text` saves my wording |
| `GET /api/tasks` | `{today, tasks, timeBlocks, atlas}`: open tasks by due date, priority and age. Filters: `project` (an ID or `none`), `label`, `status` (`open`, `todo`, `in_progress`, `done`, or `gone` for tasks no longer mine in Atlas). Tasks of an archived project show only when it is asked for. `timeBlocks` is null while time blocking is off, otherwise `{outcome, tasks}` with the planned times and a note per task. `atlas` is null while Atlas sync is off, otherwise `{lastSyncAt, problem, linkedProjects}`, and each task has `atlas`: its link (`{state, error, replaced, board}`) or null |
| `POST /api/tasks`, `GET`/`PATCH`/`DELETE /api/tasks/:id` | Add, read, edit (only the given fields change) and delete a task. `share: true` shares it to its project's Atlas board (400 `not_shareable` outside a linked project). A linked task can't be deleted (409 `linked`), and a board task can't be unshared or moved (409 `shared`). An edit of a linked task is sent to Atlas straight away |
| `POST /api/tasks/:id/atlas/retry` | Sends a linked task's unsynced change again. The only way a failed board change is repeated. 502 with the task when it fails again |
| `POST /api/atlas/sync` | Syncs with Atlas now, recorded as an `atlas_sync` job; with `{ifOlderThanMinutes}` only when the last good sync is older. Answers the sync state |
| `GET /api/atlas/projects`, `PUT /api/projects/:id/atlas` | My Atlas projects, each with the project it is linked to; and `{atlasProjectId}` to link a project (409 `already_linked` when either side is linked) |
| `GET /api/time-blocks`, `DELETE /api/time-blocks` | `{enabled, upcoming}`; and remove every future time block and switch "Block time" off for its task. 502 when some are still in the calendar |
| `GET /api/tasks/slots?minutes=N` | `{slots: [{start, end}]}`: up to 4 free times of that length (5 to 480 minutes) in the next two weeks, on weekdays within `brief.workdayStart` and `brief.workdayEnd`. 502 when the calendar can't be read |
| `POST /api/tasks/capture` | `{text, images}` (base64) to `{drafts}`. Stores nothing. 400 names the limit that was hit; 502 has the kind and a message when the model run fails |
| `POST /api/tasks/batch` | Saves up to 20 reviewed drafts, or none if one is invalid |
| `GET`/`POST /api/projects`, `PATCH /api/projects/:id` | List, add, rename, archive and restore projects |
| `GET`/`POST /api/labels`, `PATCH`/`DELETE /api/labels/:id` | List, add, edit and delete labels. Deleting one leaves its tasks |
| `GET /api/push/vapid-public-key`, `GET/POST /api/push/devices`, `DELETE /api/push/devices/:id`, `POST /api/push/test` | Pass-through to the gateway's push API |
| `GET /api/audit/events` | The merged audit trail (gateway records plus this app's runs, tool uses, refusals and jobs), newest first. Filters: `since`, `until`, `type`, `decision`, `tool` (comma lists), `session`, `refusal=1`. Paging: `limit` (1–200) and the opaque `cursor` from `next`. When the gateway can't be reached, returns this app's records with `partial: true` |
| `GET /api/audit/summary?window=today\|7d\|30d` | Counts for the window in the configured time zone: runs, jobs, tool calls by decision, refusals by source and reason, errors, tokens, cost, tainted sessions, and hourly (today) or daily buckets |
| `GET /api/audit/sessions/:id` | Everything recorded for one session, oldest first (at most 2,000 events), with the first tainting decision and whether the chat thread still exists |
| `GET /api/audit/verify` | The gateway's hash-chain check, or `{ok: null, reason: "gateway_unreachable"}` |
| `GET /api/audit/unseen`, `POST /api/audit/seen` | Refusals since Activity was last opened, and marking it opened |
| `GET /api/audit/stream` | SSE feed of new and updated audit events (`audit`), plus a `ping` every 20 s |
| `GET /api/audit/export` | The filtered trail as a JSONL download (same filters as `events`, at most 50,000 lines) |
| anything else | The PWA (client routes: `/t/:id`, `/brief/today`, `/tasks`, `/conflicts`, `/settings`, `/activity`, `/activity/timeline`, `/activity/refusals`, `/activity/session/:id`) |

### Chat stream events

| Event | Data |
|---|---|
| `text` | `{delta}` |
| `tool` | `{id, name, label, icon}`: a tool call started. `icon` is a key (`calendar`, `mail`, `chat`, `tool`), never markup |
| `tool_result` | `{id, ok}`: the call with that id returned; `ok: false` for an error or a policy denial |
| `done` | `{message}`: the stored reply, with `tools: [{name, ok}]` in call order when the turn used any |
| `error` | `{kind, retryable: true, message}` |

Tool events carry the tool's identity and outcome only, never its arguments or results. Labels and icon keys come from `TOOLS` in `packages/shared/src/tools.ts`; a tool missing there gets `Using <name>` and the generic `tool` icon.

## UI

- **Header:** menu button, brand, settings (gear) and new-chat buttons, icons only. The menu button shows a dot while refusals are unseen. The menu is a native modal `<dialog>` drawer. At the top are the brand, which opens the home page, and new chat. Then come Today's brief, Tasks and Reply drafts (with the number of proposed style rules), the recent chats, and a row of icons for Activity (with the unseen count) and Settings. Escape, a backdrop tap or picking an entry closes it and returns focus to the menu button.
- **Sidebar (windows 900px and wider):** the menu's contents shown all the time, in place of the header, with a `?` button in the bottom row that opens the shortcut list. A button in its corner, or `b`, hides it; the view then takes the whole window, with a button top left to bring it back. The open conversation or section is marked. CSS switches between the two layouts, so a resize never remounts the view or loses a typed message. In this layout conversations and pages keep a 760px column, and Activity uses the full width.
- **Recent chats:** the latest seven, with "Show all" for up to 50, plus the open chat when it is older. Briefs are listed at `/briefs` instead. One shared list (`web/src/threads-store.ts`) for the drawer and the sidebar. It refreshes on start, on every navigation, when the window becomes visible, when the drawer opens and after each reply. The "Recent" heading folds the list. That choice and the hidden sidebar are kept per device in `localStorage` (`web/src/ui-prefs.ts`).
- **Keyboard shortcuts (`web/src/shortcuts.ts`):** single keys, ignored while typing in a field, while a dialog is open and with ⌘, Ctrl or Alt held, so browser shortcuts keep working. `n` new chat, `/` focus the message box, `Esc` leave it, `a` add a task (from any page: it opens Tasks and focuses the box), `b` hide or show the sidebar, `g` then `b`, `t`, `d`, `w`, `c`, `a` or `s` for Today's brief, Tasks, Reply drafts, Writing style, Conflicts, Activity or Settings, and `?` for the list. The list also opens from the sidebar and from Settings.
- **Window title:** `steward · <view>`, so the Mac's Window menu and app switcher show the open conversation or section.
- **Home (`/`):** an intro chat. A scripted greeting from `/api/home`, suggestion chips (What's next?, Today's brief, Any conflicts today?, Anything urgent in mail or chat?) and a composer. A chip or typed message creates a thread and opens `/t/:id` with the prompt in `history.state.autoSend`; the thread view sends it once and clears it, so a reload does not resend. The brief chip opens today's brief thread, and is disabled until it exists.
- **Tasks (`/tasks`):** open tasks grouped by when they are due, or by project, with finish and Undo, a line that adds a task from its title (pinned to the bottom on phones, under the filters in wide windows, where Undo shows at the bottom instead), a form for every field, filters kept in the address, and project and label management. Pasting text or an image anywhere on the page, outside a field, opens the capture box. So does dropping image files or text from elsewhere on the page or on the New task form, which keeps what I typed; a frame over the window shows it while I drag. The form, the capture box and the review are native dialogs, so single-key shortcuts are off while one is open.
- **Links to Google:** in the brief, event titles, mail and chat senders and the section headings open Google Calendar, Gmail and Google Chat. So do events on the Conflicts page and skipped threads on Reply drafts. The addresses come from the tools: for mail and chat the model only copies an item's `ref`, and an unknown one gets no link. In chat replies the model writes links itself, from the `link` field of tool results.
- **Morning briefs (`/briefs`):** every kept brief, newest first, linked as "Previous briefs" from each brief.
- **Conflicts (`/conflicts`):** today's overlapping events, read live. The conflict badges on today's brief, the conflict notification and `g` `c` open it.
- **Book time:** the calendar button on a task lists free times that fit its estimate. Each opens Google Calendar with the title and time filled in, and I save the event there. steward writes nothing and doesn't know whether I saved it. While time blocking is on, the same dialog offers "Plan it for me" (see [Time blocks](#time-blocks)).
- **Reply drafts (`/drafts/latest`, `/drafts/:runId`):** the latest run's summary. Drafts list sender, subject, what the reply does, an "Open draft in Gmail" link and a feedback box. Skipped threads list their reason. A failed run says why. "Run now" starts a run, and the page checks every few seconds until its summary is stored. "Earlier runs", folded under the summary, lists the 20 most recent runs with their counts and opens any of them at `/drafts/:runId`, which offers "Back to latest run". A Gmail draft that steward knows I sent, or that a newer draft replaced, says so and links to the conversation, since the draft itself is gone. The `drafts_ready` notification opens this page.
- **Writing style (`/style`):** a tab next to the drafts, with a count of proposals waiting. It shows proposals waiting for a decision (accept, edit then accept, reject), rules (add, edit, delete, with where each came from) and example pairs (delete).
- **Tool steps:** while a reply streams, each tool call shows as an icon, a label and a running, done or failed state. A finished reply keeps a compact row of the tool icons it used, with failures in red.
- **Replies:** assistant text renders a markdown subset with `web/src/markdown.tsx`: paragraphs, headings, nested bullet and numbered lists, code, **bold**, *italic* and http(s) links. It builds React elements only, never raw HTML, and leaves unclosed markers literal while a reply streams.
- **Styling:** design tokens in `web/src/styles.css` (light and dark), system fonts, inline SVG icons in `web/src/icons.tsx`. Nothing loads from another origin.

The app is reachable only over the tailnet (Traefik `tailscale-only`). On top of that, when `STEWARD_APP_USERNAME` and `STEWARD_APP_PASSWORD` are set,
every `/api` route except `/api/auth/*` needs a session: the app opens on a sign-in screen, and signing in sets an HTTP-only, `Secure`, `SameSite=Strict` cookie that lasts 30 days.
The cookie is an expiry signed with HMAC-SHA256. Its key mixes the username and password with a random secret in `STEWARD_DATA/session.key`, so changing either
or deleting that file signs every device out. Five failed sign-ins lock sign-in for 15 minutes. **Sign out** in Settings ends the session on that device.
With neither variable the app opens without signing in and logs a warning at startup. Setting only one stops the app at startup.

## Audit trail

Besides the gateway's audit log, this app records what only it can see, in append-only tables (`agent_runs`,
`agent_events`, `job_runs`; triggers refuse deletes, and a run or job can be closed once):

- every agent run (chat turn, retry, brief attempt, drafting run, style learning call, task capture): trigger, session, model, start and end, outcome, error kind,
  tokens, cost and tool calls, as reported by the SDK's result message
- each tool use the agent starts, by name
- refusals: tools the `PreToolUse` guard blocks (`guard`) and the result's `permission_denials` (`sdk_permission`)
- scheduler jobs: morning brief, conflict check, reply drafting, retention

None of it holds prompts, messages, replies, tool arguments or results. Retention never deletes it. Runs left open
by a crash are closed as `aborted` at startup. A resumed chat session reports a running cost total, so each run
stores what it added to it.

## Agent transcripts

The SDK keeps a transcript of an agent session on disk, under the agent's config directory. It holds every tool
result, so it is where the text of mail and messages the agent read ends up. Only chats and briefs keep one, because
a follow-up continues the session. Reply drafting, Chat drafting, style learning and task capture are never
continued and keep none.

A thread's transcript is deleted once the thread has been quiet for `retention.transcriptDays`, or was started more
than `retention.chatDays` ago. Its messages stay. On the thread's next message the agent gets the earlier messages as
context, up to 40,000 characters, newest first, and calls tools again for anything it needs.

## Tasks

Tasks live in this app's database: `tasks`, `projects`, `labels` and `task_labels`. Project and label names are unique,
ignoring case. The agent has no tool that reads or changes them. Retention never deletes them; they stay until I do.

**There is no backup.** Losing the `STEWARD_DATA` volume loses every task.

### Time blocks

With `timeBlocks.enabled` on, a task with "Block time" gets private, busy events in my primary calendar that add up to its
estimate (30 minutes when it has none). The planner is plain code (`planBlocks` in `packages/shared`), no model.

- **When:** every 15 minutes in working hours, at startup, and 5 seconds after a task or project changes.
- **Where:** the earliest free time within my working hours, by due date, priority and age. A block stays where it is until
  a meeting lands on it. One that has started, or starts within 15 minutes, never moves.
- **My changes win:** a block I drag stays at my time, and the estimate follows its new length. Deleting a block, or
  adding a guest, switches "Block time" off for its task.
- **Notes on the task:** it doesn't fit before the due date, no free time was found, or the planned time is used.
- **Turning it off:** "Remove all future blocks" in Settings clears the calendar. Do that before setting
  `timeBlocks.enabled: false`, which stops the job and leaves the events where they are.

The table `task_blocks` holds each block's task, time and title, and whether the calendar has confirmed it. Changes are
stored before they are sent, so a restart finishes the plan. A failed calendar read changes nothing.

### Atlas sync

With `atlas.enabled` on, my tasks in Atlas, the project tool I use at work, show up here, and my edits go back. The app
reaches Atlas only through the gateway's app-only Atlas tools ([apps/gateway/README.md](../gateway/README.md#atlas-tools));
the agent has no Atlas tool.

- **What is read:** my open Personal Tasks and the open project tasks assigned to me, with title, status, due date,
  priority, label names and notes, and the columns, priorities and team of their projects. A colleague's task isn't read
  into steward. Done tasks aren't imported unless steward already has them.
- **When:** at `atlas.syncTimes` on weekdays (09:00, 13:00 and 17:00 by default), at startup, when I open the Tasks page and the last
  good sync is over 2 minutes old, and from "Sync with Atlas now". The scheduled sync never changes a project board; it
  only sends a failed Personal Task change again.
- **What is written:** only what I change and save. The title, notes, status, due date and priority of a linked task, and
  only the fields that changed. Status goes as its category, so a custom column survives; a priority the board doesn't
  have stays in steward. Time blocks, estimates and later label changes stay in steward.
- **Who sees it:** a Personal Task is mine alone. A task on a project board is seen by the project team, so a board
  change needs a single-use approval that only my save creates (design D3 of `add-atlas-sync`). "Share to Atlas board"
  is off by default and offered only in a project linked to an Atlas project; it creates the task there, assigned to me.
- **When both changed:** Atlas wins, and the task shows the value of mine it replaced. Notes are read again before mine
  are sent.
- **When a change fails:** the task is marked "Not synced" with the reason. A board change is sent again only when I tap
  Retry. When a task leaves my Atlas list, steward marks it done if it is done there, and otherwise moves it to "No
  longer yours in Atlas" without its planned time. It deletes nothing.
- **Turning it off:** set `atlas.enabled: false` and restart both pods. Imported tasks stay in steward. To end steward's
  access in Atlas itself, remove it under Settings, Connected apps.

The table `atlas_links` holds each linked task's Atlas IDs, the field values of the last sync, its state and error, and
the replaced values. My people ID on a project comes from matching `owner.emails` with the project's team.

### Capture

Capture turns pasted text and images into draft tasks that I review before saving.

- **Limits:** 20,000 characters and 5 images of at most 5 MB, as JPEG, PNG, GIF or WebP. The server checks the type from
  the file's first bytes. The browser scales images to 2,576 px on the longest edge.
- **The run:** one model call without tools. The prompt holds today's date and my project and label names. The pasted
  material goes in as data, so an instruction inside it can at most become a draft.
- **Checks in code:** at most 20 drafts, only projects and labels I already have, and only dates that exist.
- **Nothing is kept:** the text and images go to the model provider for that one call. The run stores no session, and the
  CLI's own files go to a directory under `capture/` that is deleted when the run ends and swept at startup. The audit
  trail records only that a capture ran and its figures.

## Reply drafts

On weekdays at `drafts.times`, steward prepares Gmail reply drafts that I review and send myself. It never sends.
A run missed while the app was down is skipped, not caught up. Only one run goes at a time, including "Run now".

1. **Learn** from earlier drafts (below).
2. **Find candidates** without the model: threads from the last `drafts.windowHours` where I'm in To or Cc and someone
   else wrote last. If Gmail can't be read, the run stops here and its summary says so.
3. **Draft:** an agent run with only the thread read and draft tools. Its prompt holds the rules for when to draft
   (the newest message must explicitly ask me for a reply, decision or action; an @-tag alone isn't enough), the
   language rule, my style rules and the most recent example pairs. It answers with a decision and reason per thread.
   Which drafts exist comes from the gateway's own answers to the draft tool, not from the model.
4. **Google Chat:** Chat has no drafts, so steward writes the reply text and keeps it. The gateway finds conversations that
   address me, and one model call without tools decides and writes, at most `drafts.maxPerRun` replies. I copy a reply and
   paste it in Chat. A problem here is shown on the page and doesn't fail the run. Learning from sent replies covers mail only.
5. **Store** the summary and each draft's text, and push `drafts_ready` if at least one draft was written.

Recipients, subject and threading always come from the thread; the gateway builds them and refuses everything but
reads and draft writes. See [apps/gateway/README.md](../gateway/README.md#gmail-guard).

### Writing-style memory

Memory is rules and example pairs, stored in this app's database and shown on the Writing style screen. The drafting
agent only reads it, in its prompt; it has no tool to change it. It changes in these ways:

- **Feedback** I type on a draft becomes a rule straight away, worded as I typed it and linked to the draft.
- **My edits** to the rules, examples and proposals on the Writing style screen.
- **Learning:** at the start of each run, steward asks the gateway (no model) whether I replied in each thread it
  drafted in, and gets back only my own text with quotes stripped. A reply identical to the draft counts as accepted.
  A different one is stored as an example pair. A model call with no tools then sees only that pair and the current
  rules, and returns up to three proposed rules. Proposals wait for me: they aren't used until I accept them, and a
  rejected text is never proposed again. Proposals that mention addresses, links or copying people are dropped.

Other people's mail never reaches the learning step, so an instruction planted in an email can't become a rule.
Rules stay until I delete them; examples and rejected proposals expire after `drafts.retentionDays`.

### Turning it off

Set `drafts.enabled: false` and restart both pods. No runs are scheduled, "Run now" is refused, and the gateway stops
offering the reply tools. Drafts already in Gmail stay there as ordinary drafts. Memory is kept.

## Configuration

Both apps read `steward.yaml` from `STEWARD_CONFIG` (default `/etc/steward/steward.yaml`). The schema with its defaults is in `packages/config/src/schema.ts`. The keys this app uses:

| Key | Default | Meaning |
|---|---|---|
| `timezone` | `Europe/Amsterdam` | All schedules and displayed times |
| `brief.time` | `07:00` | Daily brief time (follows DST) |
| `brief.catchUpCutoff` | `12:00` | A missed brief is made on startup only before this time |
| `brief.retries` | `3` | Retries after a failed brief, with 30 s, 60 s and 120 s backoff |
| `brief.workdayStart` / `workdayEnd` | `08:00` / `18:00` | Window searched for the first free block |
| `brief.freeBlockMinutes` | `60` | Minimum free block length |
| `conflicts.schedule` | `*/30 6-22 * * *` | Conflict check (cron, in `timezone`) |
| `retention.chatDays` | `90` | Messages and briefs older than this are deleted daily at 03:15 |
| `retention.transcriptDays` | `14` | Agent transcripts of chats and briefs are deleted once their thread has been quiet this long (a value above `chatDays` acts as `chatDays`) |
| `owner.name` | unset | My name, so the agent recognises my own mail, invites and notifications and addresses me as "you" |
| `owner.emails` | `[]` | My addresses (usually from `STEWARD_OWNER_EMAILS`). Required when drafting is on. Atlas sync finds me on a project team by them |
| `publicUrl` | unset | Where I open steward. Used in links back to it, such as in a time block's description |
| `timeBlocks.enabled` | `false` | Calendar time for tasks. While on, both pods need `STEWARD_APP_TOKEN` |
| `timeBlocks.days`, `.start`, `.end` | `[1, 2, 3, 4, 5]`, `09:00`, `17:30` | Working days (1 is Monday) and hours, in `timezone`, that blocks stay inside |
| `timeBlocks.horizonDays` | `10` | How many working days ahead blocks may be placed |
| `timeBlocks.maxBlockMinutes` | `120` | Longer tasks are split into blocks of at most this length |
| `atlas.enabled` | `false` | Atlas sync on or off. While on, both pods need `STEWARD_APP_TOKEN` and the gateway needs `ATLAS_CREDENTIAL` |
| `atlas.syncTimes` | `["09:00", "13:00", "17:00"]` | Local times on weekdays for the scheduled Atlas sync. Each sync refreshes the Atlas sign-in, and Atlas has ended sign-ins at a refresh, so the schedule stays sparse; opening the Tasks page and "Sync with Atlas now" cover the rest |
| `atlas.url` | unset | Atlas's MCP address. Required while Atlas sync is on. Usually from `STEWARD_ATLAS_URL`, never kept in this repo |
| `drafts.chat` | `true` | Also write replies for Google Chat while drafting is on. Needs `google.chat.enabled` and `google.chat.selfUserId` |
| `drafts.enabled` | `false` | Reply drafting on or off. Off also removes the gateway's reply tools |
| `drafts.times` | `08:30`, `12:30`, `16:30` | Drafting times, Monday to Friday, in `timezone` |
| `drafts.windowHours` | `24` | Candidate threads: newest message within this window |
| `drafts.maxPerRun` | `5` | Drafts per run, enforced by the gateway |
| `drafts.examplesInPrompt` | `5` | Recent example pairs given to a drafting run |
| `drafts.threadMaxAgeDays` | `14` | Threads older than this aren't read, and a draft with no reply after this long stops being checked |
| `drafts.bodyMaxChars` | `4000` | Per-message text length the thread tool returns |
| `drafts.retentionDays` | `90` | Run summaries, draft bodies, example pairs and rejected proposals older than this are deleted daily |
| `model.id` | `claude-sonnet-5-5` | Model |
| `model.auth` | `oauth` | `oauth`, `api_key`, `bedrock` or `vertex` (below) |
| `gateway.url` | required | For example `http://gateway:8080` |
| `gateway.proxyUrl` | required | For example `http://gateway:3128` |

Environment:

| Variable | Default | Meaning |
|---|---|---|
| `STEWARD_DATA` | `/data` | `steward.db`, `claude/` (`CLAUDE_CONFIG_DIR`), `capture/` (one config directory per running capture) and `work/` (empty CLI working directory) |
| `STEWARD_CALLER_TOKEN` | required | Shared secret for the gateway's MCP and push API |
| `STEWARD_APP_TOKEN` | unset | Shared secret for the gateway's app-only tools. Required while `timeBlocks.enabled` or `atlas.enabled` is on. The agent never gets it |
| `STEWARD_ATLAS_URL` | unset | Atlas's MCP address (overrides `atlas.url`). Comes from a Secret so the address stays out of the public config repo. The gateway reads it too |
| `STEWARD_OWNER_EMAILS` | unset | My email addresses, comma-separated (overrides `owner.emails`). Comes from a Secret so the addresses stay out of the public config repo. The gateway reads it too |
| `STEWARD_APP_USERNAME` | unset | Username for the sign-in screen. Comes from a Secret, with the password |
| `STEWARD_APP_PASSWORD` | unset | Password for the sign-in screen. With both unset, the app is open to anyone on the tailnet |
| `PORT` | `3000` | HTTP port |
| `STEWARD_UI_DIR` | `public/` next to `dist/` | Built PWA |
| the selected auth mode's credential | required | See below |

## Model auth modes

Set `model.auth` and provide only that mode's variables. The agent's environment gets only the selected mode's credential. The gateway proxy's allowlist follows the same setting.

| `model.auth` | Variables | Egress allowlist |
|---|---|---|
| `oauth` | `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) | `api.anthropic.com`, `platform.claude.com` |
| `api_key` | `ANTHROPIC_API_KEY` | `api.anthropic.com` |
| `bedrock` | `AWS_REGION`, optionally `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` or `AWS_BEARER_TOKEN_BEDROCK` | `model.providerHosts` |
| `vertex` | `CLOUD_ML_REGION`, `ANTHROPIC_VERTEX_PROJECT_ID`, optionally `GOOGLE_APPLICATION_CREDENTIALS` | `model.providerHosts` |

To switch modes:

1. Change `model.auth` in the ConfigMap.
2. Replace the `steward-model` Secret with the new variables.
3. Restart both pods; the gateway rebuilds its proxy allowlist at startup.

**Terms note:** `oauth` uses a Claude subscription token. Anthropic's terms say products built on the Agent SDK should use API keys rather than subscription logins. steward is a single-user personal tool, and subscription use is a deliberate choice that may stop working. Switching to `api_key` needs no code change.

## Local development

Requirements: Node 26 and pnpm 12 (see the repo root).

```sh
pnpm install
pnpm build                      # all packages; the PWA builds to apps/steward/public
pnpm dev:gateway                # terminal 1: gateway on :8080, proxy on :3128
CLAUDE_CODE_OAUTH_TOKEN=... pnpm dev:app   # terminal 2: app on http://localhost:3000
```

Both use `config/steward.dev.yaml`, data in `.dev/`, and the caller token `dev-token` unless `STEWARD_CALLER_TOKEN` is set.

- **Test mode:** without Google credentials, the gateway starts with no tools. `/readyz` lists the missing secrets, and chat still works end to end, with answers that say the calendar is unavailable.
- **Google tools locally:** export `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` for `dev:gateway` (see `apps/gateway/README.md`, `auth:google`).
- **Push locally:** also export the `VAPID_*` variables. Browsers allow push on `http://localhost`.
- **UI work:** run `pnpm --filter @steward/app dev:ui` for Vite with hot reload on :5173. It proxies `/api` to :3000, or to `STEWARD_API` when set.

Tests: `pnpm --filter @steward/app test`.

- Server tests use a stubbed SDK and a fake gateway that speaks real MCP (`src/test/fake-gateway.ts`).
- UI tests render the components to static HTML.
- `src/server/agent/isolation.test.ts` runs the real bundled CLI against that fake gateway. It checks that only gateway tools are loaded and that the headers arrive.
