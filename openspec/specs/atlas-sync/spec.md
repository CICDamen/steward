# atlas-sync Specification

## Purpose

Keeps my tasks in steward and in Atlas, the project tool I use at work, in step, without colleagues seeing anything I didn't choose to share.

## Requirements

### Requirement: Import my Atlas tasks
While Atlas sync is enabled in config (off by default), steward SHALL import my open Atlas Personal Tasks and the open project tasks assigned to me: title, status, due date, priority and label names. A task SHALL be imported once, however often sync runs. Done tasks SHALL NOT be imported unless steward already has them.

#### Scenario: First sync
- **WHEN** Atlas has two open Personal Tasks, one open project task assigned to me and thirty done tasks
- **THEN** steward shows three new tasks

#### Scenario: Colleague's task
- **WHEN** a project board has a task that isn't assigned to me
- **THEN** it doesn't appear in steward

### Requirement: Linked projects
A steward project SHALL be linkable to at most one Atlas project, and an Atlas project to at most one steward project. Importing a task from an Atlas project with no linked project SHALL create a linked steward project with that name. Imported Personal Tasks SHALL have no project until I choose one, and that choice stays in steward.

#### Scenario: New Atlas project
- **WHEN** I'm assigned a task on an Atlas project steward doesn't know
- **THEN** steward creates a project with that name, linked to it, holding the task

#### Scenario: Link an existing project
- **WHEN** I link my steward project "Acme" to an Atlas project
- **THEN** tasks from that Atlas project appear under "Acme", and tasks already there aren't shared

### Requirement: Share per task
In a linked project, a task SHALL have a "Share to Atlas board" switch, off by default, that says the project team will see the task. Saving with it on SHALL create the task on that board, assigned to me, with its title, notes, status, due date, priority and labels. A shared task SHALL NOT be unshared or moved to another project in steward.

#### Scenario: Default
- **WHEN** I save a new task in a linked project without touching the switch
- **THEN** nothing is sent to Atlas

#### Scenario: Share a task
- **WHEN** I switch on "Share to Atlas board" and save
- **THEN** the task is on that Atlas board, assigned to me, exactly once, even if the request had to be repeated

#### Scenario: Project without a link
- **WHEN** a task has no project, or its project isn't linked
- **THEN** the switch isn't offered

### Requirement: My edits go back
When I change the title, notes, status, due date or priority of a linked task in steward, steward SHALL send only the changed fields to Atlas, straight away. Time blocks, estimates and later label changes SHALL stay in steward. The app SHALL show that project board changes are visible to the team.

#### Scenario: Mark done
- **WHEN** I mark a linked task done in steward
- **THEN** it is closed in Atlas

#### Scenario: Custom column
- **WHEN** a task is in a custom Atlas column that counts as in progress and I change only its due date
- **THEN** its column in Atlas doesn't change

### Requirement: Board changes need my action
steward SHALL change a project board only as the direct result of something I saved in the app. If such a change fails, steward SHALL mark the task "Not synced" and offer Retry, and SHALL NOT repeat it by itself. A failed change to a Personal Task MAY be repeated at the next sync.

#### Scenario: Atlas is down
- **WHEN** I mark a board task done while Atlas can't be reached
- **THEN** the task is done in steward and marked "Not synced", and tapping Retry sends the change

#### Scenario: Scheduled sync
- **WHEN** the scheduled sync runs
- **THEN** it reads from Atlas and makes no change to any project board

### Requirement: Atlas changes come in
steward SHALL sync at a few configured times on weekdays (09:00, 13:00 and 17:00 by default), when I open the Tasks page and the last sync is over 2 minutes old, and when I ask for it. Fields changed in Atlas since the last sync SHALL be updated in steward. If the same field also has an unsynced change of mine, the Atlas value SHALL win and the task SHALL show the value it replaced.

#### Scenario: Due date moved in Atlas
- **WHEN** a colleague moves the due date of a task assigned to me
- **THEN** the next sync shows the new date in steward

#### Scenario: Both changed
- **WHEN** my new title for a task isn't synced yet and a colleague changes the title in Atlas
- **THEN** steward shows the colleague's title and says what mine was

### Requirement: Tasks that leave my list
When an open linked task is no longer in my Atlas list, steward SHALL look it up. If it's done, it SHALL be marked done. If it's reassigned or can't be found, it SHALL leave the open list, marked "No longer yours in Atlas", and lose its future time blocks. steward SHALL NOT delete it.

#### Scenario: Reassigned
- **WHEN** a colleague takes over a task of mine in Atlas
- **THEN** it leaves my open tasks, and I can still find it as "No longer yours in Atlas"

#### Scenario: Atlas returns an error
- **WHEN** Atlas can't be read during a sync
- **THEN** no task changes, and the Tasks page shows when the last successful sync was

### Requirement: Atlas sign-in state
The Tasks page SHALL say when Atlas needs me to sign in again or doesn't allow a change, and name what to do. Tasks SHALL keep working in steward in the meantime.

#### Scenario: Sign-in expired
- **WHEN** Atlas no longer accepts steward's sign-in
- **THEN** the page says Atlas needs a new sign-in, and I can still add, edit and finish tasks

#### Scenario: Editing not allowed in Atlas
- **WHEN** Atlas refuses a change because AI tools may not edit my Project Tasks
- **THEN** the task is marked "Not synced", and the app points me to that setting in Atlas
