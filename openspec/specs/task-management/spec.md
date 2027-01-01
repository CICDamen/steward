# task-management Specification

## Purpose

My task list in steward: tasks organised by project, with optional labels, and the page where I add, edit, filter and finish them.

## Requirements

### Requirement: Task fields
A task SHALL have a title and a status (`todo`, `in_progress` or `done`). It MAY have a project, labels, notes, a due date, a priority (Low, Medium, High or Urgent) and a time estimate in minutes. Only the title SHALL be required to save a task.

#### Scenario: Title only
- **WHEN** I add a task with only the title "Call the notary"
- **THEN** it is saved with status `todo` and no project, labels, due date, priority or estimate

#### Scenario: Empty title
- **WHEN** I save a task whose title is empty or only spaces
- **THEN** the task is not saved, and the app says a title is needed

### Requirement: Projects
I SHALL be able to create, rename and archive projects. A task belongs to at most one project. Archiving a project SHALL hide it and its tasks from the default list without deleting them.

#### Scenario: Archive a project
- **WHEN** I archive a project that has open tasks
- **THEN** the project and its tasks leave the default list, its future time blocks are removed, and restoring the project brings the tasks back

#### Scenario: Duplicate project name
- **WHEN** I create a project with the name of an existing project, ignoring case
- **THEN** no second project is created, and the app says the name is taken

### Requirement: Labels
A task SHALL be able to have zero or more labels. A label has a unique name, ignoring case, and a colour. Deleting a label SHALL remove it from its tasks and leave the tasks in place.

#### Scenario: Label across projects
- **WHEN** I add the label "waiting" to tasks in two projects and filter on it
- **THEN** both tasks are listed, each under its own project

#### Scenario: Delete a label
- **WHEN** I delete a label used by three tasks
- **THEN** the three tasks remain, without that label

### Requirement: Tasks page
The app SHALL have a Tasks page at `/tasks` that lists open tasks grouped by when they are due: Overdue, Today, Next 7 days, Later and No date. I SHALL be able to group them by project instead, with tasks without a project in their own group. In a group, tasks SHALL be ordered by due date, then priority, then age. Overdue tasks SHALL be marked. The page SHALL work at phone and desktop widths.

#### Scenario: Grouped list
- **WHEN** I group by project with tasks in two projects and one task without a project
- **THEN** I see three groups, and the task without a project is under "No project"

#### Scenario: Grouped by when
- **WHEN** I open `/tasks` with an overdue task and a task without a due date in different projects
- **THEN** the overdue task comes first, under "Overdue", and each row names its project

#### Scenario: Overdue task
- **WHEN** a task's due date is before today in the configured time zone
- **THEN** it is marked overdue in words as well as colour

### Requirement: Quick add
The Tasks page SHALL let me add a task by typing its title and pressing Enter. The task SHALL get the project and label the list is filtered on, and I SHALL be offered to book time for it right after.

#### Scenario: Add while filtered
- **WHEN** the list is filtered on the project "House" and I add "Paint the door"
- **THEN** the task is saved in "House", and "Book time" is offered

### Requirement: Book time from a task
Every open task SHALL offer to book time. steward SHALL suggest free times that fit the task's estimate, or 30 minutes without one, on weekdays in my working hours, and mark those after its due date. Choosing one SHALL open Google Calendar with the task's title and the time filled in, and no other task data. Saving the event there is up to me: steward SHALL NOT write to the calendar for this. The suggestions SHALL be computed without the model.

#### Scenario: Pick a free time
- **WHEN** I book time for a 60-minute task and my first free hour today is 14:00 to 15:00
- **THEN** that time is suggested first, and pressing it opens Google Calendar with the title and that time filled in

#### Scenario: Calendar unavailable
- **WHEN** the calendar can't be read
- **THEN** the app says so, and still offers to open Google Calendar with the title filled in

### Requirement: Filter tasks
I SHALL be able to filter the list by project, label and status. The filters SHALL be kept in the page's address, so that a reload or the back button keeps them.

#### Scenario: Reload keeps the filter
- **WHEN** I filter on one project and one label and reload the page
- **THEN** the same filtered list is shown

### Requirement: Finish and reopen
I SHALL be able to mark a task done in one tap from the list, undo it right after, and find and reopen done tasks later.

#### Scenario: Undo
- **WHEN** I mark a task done and tap Undo
- **THEN** the task returns to its earlier status

### Requirement: Delete a task
I SHALL be able to delete a task that isn't linked to Atlas, after confirming. A task linked to Atlas SHALL NOT be deletable in steward, because Atlas doesn't let tools delete tasks and it would come back.

#### Scenario: Delete after confirming
- **WHEN** I delete a task that isn't linked to Atlas and confirm
- **THEN** the task and its future time blocks are gone

#### Scenario: Linked task
- **WHEN** I open a task linked to Atlas
- **THEN** no delete action is offered, and I can mark it done instead

### Requirement: Tasks are kept
Tasks, projects and labels SHALL be kept until I delete them. The chat retention job SHALL NOT remove them.

#### Scenario: Retention run
- **WHEN** the retention job runs and a task is older than the chat retention period
- **THEN** the task is still there
