# task-time-blocking Specification

## Purpose

Reserves time in my Google Calendar for the tasks I choose, and keeps those blocks right as meetings and tasks change.

## Requirements

### Requirement: Opt in per task
steward SHALL block time only for open tasks where I switched on "Block time". Switching it on SHALL require an estimate, prefilled with 30 minutes when the task has none. The option SHALL be offered only while time blocking is enabled in config, which is off by default.

#### Scenario: Switched on
- **WHEN** I switch on "Block time" for a task with a 60-minute estimate
- **THEN** a 60-minute block appears in my calendar, and the task shows its date and time

#### Scenario: Not switched on
- **WHEN** a task has a due date and an estimate but "Block time" is off
- **THEN** no calendar event is created for it

### Requirement: Private block on my main calendar
A block SHALL be an event on my primary calendar that shows me as busy, has the task's title and a link to the task, is marked private and has no guests. Creating, moving or removing a block SHALL NOT notify anyone.

#### Scenario: Colleague's view
- **WHEN** a colleague with ordinary access to my calendar looks at a time block
- **THEN** they see that I'm busy, without the task's title

### Requirement: Slot choice
Blocks SHALL be placed inside my configured working days and hours (default Monday to Friday, 09:00 to 17:30), within the next 10 working days, and never over an event that takes up time. An all-day event that isn't marked free SHALL count as taking up the whole day. A new block SHALL start on a quarter hour and at least 15 minutes from now.

#### Scenario: Around meetings
- **WHEN** today is full except for 14:00 to 15:00 and I block 60 minutes
- **THEN** the block is placed today from 14:00 to 15:00

#### Scenario: Day off
- **WHEN** I have an all-day event marked busy on Friday
- **THEN** no block is placed on Friday

#### Scenario: Declined meeting
- **WHEN** a slot is covered only by an event I declined or one marked free
- **THEN** the slot can be used

### Requirement: Order and deadlines
Tasks SHALL get the earliest slots in order of due date, then priority, then age. A block SHALL end no later than the end of the working hours on the task's due date, if such a slot exists. If none does, the block SHALL go in the earliest slot after it, and the task SHALL say that it doesn't fit before its due date.

#### Scenario: Deadline can't be met
- **WHEN** a task is due tomorrow and there is no free slot before then
- **THEN** its block is placed in the first free slot after that, and the task is marked "Doesn't fit before the due date"

#### Scenario: No slot at all
- **WHEN** there is no free slot in the next 10 working days
- **THEN** no block is created, and the task says no free time was found

### Requirement: Long tasks are split
A task estimated at more than 120 minutes SHALL be split into blocks of at most 120 and at least 30 minutes that add up to the estimate.

#### Scenario: Four-hour task
- **WHEN** I block time for a task estimated at 240 minutes
- **THEN** its blocks add up to 240 minutes, and none is longer than 120

### Requirement: Blocks follow my calendar
steward SHALL check the blocks every 15 minutes during working hours and after every task change. When an event that takes up time overlaps a future block, the block SHALL move to a new slot. Blocks that still fit SHALL stay where they are. A block that has started or starts within 15 minutes SHALL NOT be moved.

#### Scenario: Meeting lands on a block
- **WHEN** I accept a meeting that overlaps tomorrow's block
- **THEN** by the next check the block is in another free slot, and all other blocks are where they were

#### Scenario: About to start
- **WHEN** a meeting is booked over a block that starts in 10 minutes
- **THEN** the block stays

### Requirement: My changes in Google Calendar win
If I move or resize a block in Google Calendar, steward SHALL keep my time for it, and the task's estimate SHALL change by the difference in length. If I delete a block, or add a guest to it, steward SHALL switch off "Block time" for that task and remove its other future blocks.

#### Scenario: Moved by hand
- **WHEN** I drag a block from 10:00 to 16:00
- **THEN** the next check keeps it at 16:00, and the task shows 16:00

#### Scenario: Made longer by hand
- **WHEN** I stretch the only block of a 60-minute task to 90 minutes
- **THEN** the block stays 90 minutes, and the task's estimate is 90 minutes

#### Scenario: Deleted by hand
- **WHEN** I delete a block in Google Calendar
- **THEN** no new block is created for that task until I switch "Block time" on again

### Requirement: Blocks follow the task
Marking a task done, deleting it, archiving its project or switching off "Block time" SHALL remove its future blocks. Changing its title or estimate SHALL update them. Past blocks SHALL stay in the calendar.

#### Scenario: Done early
- **WHEN** I mark a task done that has one past and two future blocks
- **THEN** the two future blocks are removed, and the past one stays

### Requirement: Time used up
Time in past blocks SHALL count as used. When a task's estimate is used up and it's still open, steward SHALL NOT book more time by itself. The task SHALL say that its time is used, and offer to add more.

#### Scenario: Still open afterwards
- **WHEN** a task's only 60-minute block has passed and the task is still open
- **THEN** no new block is created, and the task shows "Planned time used" with an option to add time

### Requirement: Works without the model
Slot choice and block updates SHALL be computed by deterministic code. When the calendar can't be read or written, steward SHALL leave existing blocks alone, show on the Tasks page that time blocking isn't up to date, and try again at the next check.

#### Scenario: Calendar unavailable
- **WHEN** the calendar can't be read during a check
- **THEN** no block is created, moved or removed, and the Tasks page says the calendar couldn't be read

#### Scenario: Interrupted run
- **WHEN** steward restarts halfway through placing blocks
- **THEN** the next check finishes the plan without creating a block twice

### Requirement: Remove all blocks at once
Settings SHALL offer to remove all future time blocks in one action, after confirming. It SHALL switch off "Block time" for their tasks and leave all other events alone.

#### Scenario: Clear my calendar
- **WHEN** I choose "Remove all future blocks" and confirm
- **THEN** steward's future blocks are gone, no new ones are created, and my other events haven't changed

### Requirement: Why time blocking isn't up to date
When a time-block check can't read or change the calendar, the Tasks page SHALL say why and what to do, using the cause the gateway reported: Google needs a new sign-in, Google refused access, Google rate-limited or couldn't be reached, steward couldn't reach the gateway, or the app token is missing. When the cause is unknown, it SHALL show the general message. The Activity page SHALL show the same cause for the check.

#### Scenario: Sign-in expired
- **WHEN** a time-block check fails because Google access has expired
- **THEN** the Tasks page says Google needs a new sign-in and that I should run `auth:google` and update the gateway's Google Secret

#### Scenario: Access refused
- **WHEN** a time-block check fails because Google refused access to calendar events
- **THEN** the Tasks page says Google refused access and that signing in again grants the calendar-events access

#### Scenario: Temporary outage
- **WHEN** a time-block check fails because Google couldn't be reached or rate-limited the request
- **THEN** the Tasks page says Google couldn't be reached and that steward tries again at the next check

#### Scenario: Gateway down
- **WHEN** steward can't reach the gateway during a time-block check
- **THEN** the Tasks page says steward couldn't reach the gateway

#### Scenario: Unknown cause
- **WHEN** a time-block check fails for a reason steward doesn't recognise
- **THEN** the Tasks page shows the general "calendar couldn't be read" message

#### Scenario: Cause in the activity log
- **WHEN** I open the failed time-block check on the Activity page
- **THEN** it says both that the calendar couldn't be read and the cause, without any event content

#### Scenario: Check succeeds again
- **WHEN** the next time-block check succeeds
- **THEN** the Tasks page no longer shows the message
