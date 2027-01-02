# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
