# morning-brief Specification

## Purpose

A short daily summary, ready when I wake up, of today's calendar and of what needs my attention in mail and chat. It is delivered into the app, with a content-free push.

## Requirements

### Requirement: Daily schedule
The system SHALL generate one morning brief per day at the configured local time and IANA time zone (default 07:00 Europe/Amsterdam), following daylight saving time changes.

#### Scenario: Normal morning
- **WHEN** the clock reaches 07:00 Europe/Amsterdam
- **THEN** generation of today's brief starts

#### Scenario: DST change
- **WHEN** the day is a daylight saving transition day
- **THEN** the brief still runs at 07:00 local time

### Requirement: At most one brief per day
The system SHALL produce at most one brief per local date. If the app was down at the scheduled time, it SHALL produce the missed brief once on startup, as long as it is still that same date and before a configured cutoff (default 12:00).

#### Scenario: Restart after brief
- **WHEN** the app restarts at 09:00 and today's brief already exists
- **THEN** no second brief is generated

#### Scenario: Missed schedule
- **WHEN** the app starts at 08:15 and today's brief does not exist
- **THEN** today's brief is generated once

### Requirement: Brief contents
The brief SHALL contain these sections:
- today's events in time order, with conflicts marked
- the first free block of at least 60 minutes
- up to 5 notable unread Important emails from the last 24h, as sender and a one-line gist
- unread Chat DMs and @mentions from the last 24h, as sender, space and gist
- the open tasks that need attention today
- one suggested first thing to pick up, which may be one of those tasks

#### Scenario: Busy day
- **WHEN** today has six events, two of which overlap
- **THEN** the brief lists all six in order and marks the overlapping pair as a conflict

#### Scenario: Empty source
- **WHEN** there is no qualifying mail
- **THEN** the mail section says there is nothing important, rather than being omitted

#### Scenario: Source unavailable
- **WHEN** one source's tool returns an error
- **THEN** the brief is still produced, and that section says the source could not be read

#### Scenario: A task comes first
- **WHEN** a task is due today, the morning has a free block, and no mail or chat is urgent
- **THEN** the suggestion may name that task, for example to do in the free block

#### Scenario: No tasks due
- **WHEN** no open task needs attention today
- **THEN** the tasks section says nothing is due today, rather than being omitted

### Requirement: Open events in Google Calendar
Each event in the brief SHALL link to that event in Google Calendar, and the calendar section SHALL offer a link that opens the brief's day there. The Conflicts page SHALL link its events the same way. Links SHALL come from Google's calendar data, never from the model. An event without a link SHALL show as plain text. An event that is steward's planned time for a task SHALL instead be marked as a task and open that task in steward.

#### Scenario: Open a meeting
- **WHEN** I press a meeting's title in the brief
- **THEN** that meeting opens in Google Calendar, and the brief stays open

#### Scenario: Brief stored without links
- **WHEN** I open a brief whose events were stored without links
- **THEN** its titles are plain text, and the calendar section still opens that day

#### Scenario: Planned time for a task
- **WHEN** the agenda shows a block steward planned for a task
- **THEN** the block is marked as a task, and pressing its title opens that task in steward

### Requirement: Open mail and chat items
Each mail and chat item in the brief SHALL link to its thread in Gmail or its conversation in Google Chat, and the section headings SHALL open those apps. The addresses SHALL come from the tool results, never from the model. An item that can't be matched to a tool result SHALL show as plain text.

#### Scenario: Open an email
- **WHEN** I press the sender of a mail item in the brief
- **THEN** that thread opens in Gmail, and the brief stays open

#### Scenario: Unknown item
- **WHEN** the model names an item that no tool returned
- **THEN** the item has no link

### Requirement: Tasks in the brief
The brief's tasks section SHALL list my open tasks that are overdue, due today, or high or urgent priority, overdue first, then due today, then by priority. Finished tasks and tasks that are no longer mine in Atlas SHALL NOT count as open. It SHALL list at most 10 and say how many more there are. The open ones among them SHALL be given to the brief run, as data rather than instructions, with titles but no notes.

#### Scenario: Mixed tasks
- **WHEN** I have one overdue task, two due today, one urgent task due next week, and one low-priority task due tomorrow
- **THEN** the section lists the overdue task, then the two due today, then the urgent one, and leaves out the low-priority task

#### Scenario: Many tasks
- **WHEN** 14 tasks qualify
- **THEN** the section lists 10 and says there are 4 more, with a link to the Tasks page

#### Scenario: Notes stay out
- **WHEN** a task due today has notes
- **THEN** the brief run gets its title, due date and priority, and not its notes

### Requirement: Open tasks from the brief
Each task in the brief SHALL open that task in steward, and the tasks section SHALL link to the Tasks page. A task that no longer exists SHALL open the Tasks page, which says it can't be found.

#### Scenario: Open a task
- **WHEN** I press a task's title in the brief
- **THEN** that task opens in steward

#### Scenario: Deleted task on an older brief
- **WHEN** I press a task on an older brief that I have since deleted
- **THEN** the Tasks page opens and says the task can't be found

### Requirement: Today's brief shows tasks as they are now
On the brief for today's date in the configured time zone, the tasks section SHALL show the tasks that qualify now, not as they were when the brief was written. A task finished since then SHALL stay listed, marked done, until the day ends. A brief from an earlier day SHALL show the tasks as stored when it was written. A brief stored without tasks SHALL show no tasks section.

#### Scenario: Task finished during the day
- **WHEN** I finish a task at 10:00 and open today's brief
- **THEN** the task is still listed, marked done, and no longer counts as open

#### Scenario: Task becomes due
- **WHEN** at 11:00 I set a task's due date to today and open today's brief
- **THEN** the task appears in the tasks section

#### Scenario: Yesterday's brief
- **WHEN** I open yesterday's brief after finishing one of its tasks
- **THEN** the section lists the tasks as they were at the time of that brief

#### Scenario: Tasks can't be loaded
- **WHEN** the current tasks can't be loaded for today's brief
- **THEN** the section shows the tasks stored with the brief

#### Scenario: Brief from before tasks
- **WHEN** I open a brief stored before the brief included tasks
- **THEN** it has no tasks section

### Requirement: Delivery in app with content-free push
The brief SHALL appear in the app as a dedicated brief message. After it is stored, the system SHALL send the `brief_ready` push template, which contains no brief content.

#### Scenario: Brief ready notification
- **WHEN** today's brief has been stored
- **THEN** a push "Your morning brief is ready" is sent, and tapping it opens the brief in the app

### Requirement: Previous briefs
The app SHALL list every kept brief, newest first, on a page linked from each brief. Briefs SHALL NOT appear among the recent chats.

#### Scenario: Find an earlier brief
- **WHEN** I press "Previous briefs" on today's brief
- **THEN** the app lists the briefs by date, and picking one opens it with its follow-up conversation

### Requirement: Brief follow-up
I SHALL be able to reply to a brief and continue the conversation with the brief as context.

#### Scenario: Ask about a brief item
- **WHEN** I reply "tell me more about the second email" to the brief
- **THEN** the agent answers in the same thread using the brief's context and read tools

### Requirement: Brief failure handling
If brief generation fails, the system SHALL retry up to a configured count with backoff. If it still fails, it SHALL store a short failure note in the app instead of a brief and send no push. I SHALL be able to retry today's failed brief from its failure note: the note is removed and the brief job runs again, with the same retries, delivery and push as the scheduled run. A brief that is ready, or a failure note from an earlier day, SHALL NOT be retried.

#### Scenario: Persistent model failure
- **WHEN** all retries fail
- **THEN** the app shows "Morning brief could not be generated" with the time, and no push is sent

#### Scenario: Retry today's failed brief
- **WHEN** I tap Retry on today's failure note
- **THEN** the note is replaced by a newly generated brief, or by a new failure note if it fails again, and the app opens it when it is stored

#### Scenario: Nothing to retry
- **WHEN** today's brief is ready, or the failure note is from an earlier day
- **THEN** no Retry is offered and the brief job does not run
