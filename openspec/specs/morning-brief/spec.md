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
- one suggested first thing to pick up

#### Scenario: Busy day
- **WHEN** today has six events, two of which overlap
- **THEN** the brief lists all six in order and marks the overlapping pair as a conflict

#### Scenario: Empty source
- **WHEN** there is no qualifying mail
- **THEN** the mail section says there is nothing important, rather than being omitted

#### Scenario: Source unavailable
- **WHEN** one source's tool returns an error
- **THEN** the brief is still produced, and that section says the source could not be read

### Requirement: Open events in Google Calendar
Each event in the brief SHALL link to that event in Google Calendar, and the calendar section's heading SHALL link to the brief's day there. The Conflicts page SHALL link its events the same way. Links SHALL come from Google's calendar data, never from the model. An event without a link SHALL show as plain text.

#### Scenario: Open a meeting
- **WHEN** I press a meeting's title in the brief
- **THEN** that meeting opens in Google Calendar, and the brief stays open

#### Scenario: Brief stored without links
- **WHEN** I open a brief whose events were stored without links
- **THEN** its titles are plain text, and the heading still opens that day

### Requirement: Open mail and chat items
Each mail and chat item in the brief SHALL link to its thread in Gmail or its conversation in Google Chat, and the section headings SHALL open those apps. The addresses SHALL come from the tool results, never from the model. An item that can't be matched to a tool result SHALL show as plain text.

#### Scenario: Open an email
- **WHEN** I press the sender of a mail item in the brief
- **THEN** that thread opens in Gmail, and the brief stays open

#### Scenario: Unknown item
- **WHEN** the model names an item that no tool returned
- **THEN** the item has no link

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
