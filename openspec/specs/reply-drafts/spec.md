# reply-drafts Specification

## Purpose

Prepares Gmail reply drafts for mail that explicitly asks something of me, a few times a day, so I can review and send them myself. steward never sends.

## Requirements

### Requirement: Drafting schedule
The system SHALL run reply drafting on weekdays at the configured local times and IANA time zone (default 08:30, 12:30 and 16:30 Europe/Amsterdam), following daylight saving time changes. It SHALL NOT run on Saturdays or Sundays. A run missed because the app was down SHALL be skipped, not caught up.

#### Scenario: Weekday run
- **WHEN** the clock reaches 12:30 Europe/Amsterdam on a Tuesday
- **THEN** a drafting run starts

#### Scenario: Weekend
- **WHEN** the clock reaches 08:30 on a Saturday
- **THEN** no drafting run starts

#### Scenario: Missed run
- **WHEN** the app starts at 09:10 on a weekday and the 08:30 run did not happen
- **THEN** no run starts until 12:30

### Requirement: Manual run
The app SHALL offer a "Run now" action that starts a drafting run immediately, on any day. It SHALL NOT start a run while another drafting run is in progress.

#### Scenario: Run now
- **WHEN** I tap "Run now" and no run is in progress
- **THEN** a drafting run starts, and its summary appears when it finishes

#### Scenario: Run already in progress
- **WHEN** I tap "Run now" while a scheduled run is in progress
- **THEN** no second run starts, and the app shows that a run is in progress

### Requirement: Candidate threads
A drafting run SHALL consider only threads whose newest message arrived within the configured window (default 24 hours), lists my address in To or Cc, and was not sent by me. For each candidate, the gateway SHALL report whether that message @-tags me by name or address.

#### Scenario: Cc counts
- **WHEN** a message from 3 hours ago lists me only in Cc
- **THEN** its thread is a candidate

#### Scenario: Last message is mine
- **WHEN** the newest message in a thread was sent by me
- **THEN** the thread is not a candidate

#### Scenario: Not addressed to me
- **WHEN** I received a message only through a mailing list or Bcc, with my address in neither To nor Cc
- **THEN** its thread is not a candidate

### Requirement: Explicit request filter
The agent SHALL draft a reply only if the thread's newest message explicitly asks me for a reply, decision or action. An @-tag of me SHALL count as strong evidence but SHALL NOT be enough by itself. Every candidate not drafted SHALL get a one-line skip reason.

#### Scenario: Question to me
- **WHEN** the newest message is addressed to me and asks "Can you confirm by Friday?"
- **THEN** a draft is written

#### Scenario: Request aimed at someone else
- **WHEN** a group message to me and others says "Anna, can you send the deck?"
- **THEN** no draft is written, and the summary lists the thread with a reason such as "asks Anna, not you"

#### Scenario: Informational mail
- **WHEN** the newest message is an FYI with no request
- **THEN** no draft is written, and the summary lists the reason

### Requirement: Draft cap per run
A drafting run SHALL write at most the configured number of drafts (default 5), taking the newest candidates first. Candidates beyond the cap SHALL be listed as skipped with reason "cap reached".

#### Scenario: More candidates than the cap
- **WHEN** eight threads qualify for a draft and the cap is 5
- **THEN** drafts are written for the five newest, and the other three are listed with reason "cap reached"

### Requirement: One draft per thread state
The system SHALL write at most one steward draft per thread for a given newest message. A thread whose newest message already has a steward draft SHALL be skipped.

#### Scenario: Next run, nothing new
- **WHEN** the 12:30 run finds a thread whose newest message was already drafted at 08:30
- **THEN** no new draft is written for it, and it is not listed as skipped

#### Scenario: New message, untouched draft
- **WHEN** a new message arrives in a thread whose steward draft I haven't changed, and the new message qualifies
- **THEN** the steward draft is replaced by one that answers the new message

#### Scenario: New message, edited draft
- **WHEN** a new message arrives in a thread whose steward draft I have edited
- **THEN** my draft is left exactly as it is, and the summary lists the thread with reason "you're editing a draft"

#### Scenario: Draft deleted by me
- **WHEN** I deleted the steward draft for a thread and no new message has arrived
- **THEN** no new draft is written for that thread

### Requirement: Reply-only drafts
Every draft SHALL be a reply in an existing thread, addressed to the people that reply goes to. The agent SHALL supply only the body text. It SHALL NOT be able to set or add recipients, the subject, the thread or attachments. The draft constraints are specified in `mail-guard`.

#### Scenario: Agent tries to add a recipient
- **WHEN** the agent's draft call includes a recipient field
- **THEN** the call is denied as invalid arguments, and no draft is written

#### Scenario: Body mentions another address
- **WHEN** the body text the agent wrote contains an email address that isn't in the thread
- **THEN** the draft is still addressed only to the thread's participants

### Requirement: No sending
The system SHALL never send mail, send a draft or schedule a send. Sending a steward draft SHALL require me to send it from Gmail myself.

#### Scenario: Agent asks to send
- **WHEN** the agent asks to send a draft
- **THEN** no tool exists to do it, the request is refused, and the refusal is audited

### Requirement: Drafts written in my style and language
The agent SHALL write each draft using the current writing-style memory, and in the language of the message it answers unless a style rule says otherwise.

#### Scenario: Dutch mail
- **WHEN** the newest message is in Dutch and no rule covers language
- **THEN** the draft is in Dutch

### Requirement: Run summary
Each run SHALL store a summary in the app listing the drafts it wrote, each with sender, subject and a link that opens the draft in Gmail, and the threads it skipped with their reasons. A run that fails SHALL say so in its summary.

#### Scenario: Summary after a run
- **WHEN** a run writes two drafts and skips three threads
- **THEN** the app shows one summary with two draft entries and three skip entries with reasons

#### Scenario: Gmail unavailable
- **WHEN** the candidate search fails
- **THEN** the summary says mail could not be read, and no drafts are written

### Requirement: Google Chat replies
A drafting run SHALL also write replies for Google Chat, unless that is switched off in config. It SHALL consider direct messages where someone else wrote last, and threads in shared spaces that @mention me after my own last message, within the same window as mail. The explicit request filter, the cap and my writing style SHALL apply as they do for mail. Google Chat has no drafts, so steward SHALL store the reply and let me copy it and open the conversation. The replies SHALL be written by a model call without tools, and steward SHALL NOT write anything to Google Chat.

#### Scenario: Question in a direct message
- **WHEN** a colleague's last direct message asks me to send a file
- **THEN** the run summary shows a reply I can copy, and a link that opens the conversation

#### Scenario: Already answered
- **WHEN** I wrote the last message in a conversation
- **THEN** no reply is written for it

#### Scenario: Nothing new
- **WHEN** a conversation's newest message already has a steward reply
- **THEN** the next run leaves it out

#### Scenario: Chat unavailable
- **WHEN** Google Chat can't be read
- **THEN** the mail drafts are still written, and the summary says Google Chat could not be read

### Requirement: Draft feedback
Each draft entry in a run summary SHALL have a feedback box. Feedback I submit SHALL be saved to writing-style memory as specified in `writing-style-memory`.

#### Scenario: Give feedback
- **WHEN** I type "too formal, drop the greeting" on a draft entry and submit
- **THEN** the feedback is saved and appears in the style memory screen

### Requirement: Drafts-ready notification
After a run that wrote at least one draft, the system SHALL send the `drafts_ready` push template. A run that wrote no drafts SHALL send no push.

#### Scenario: Quiet run
- **WHEN** a run writes no drafts
- **THEN** no push is sent

### Requirement: Earlier runs
The drafts page SHALL list the 20 most recent finished runs, newest first. Each row SHALL show whether the run was scheduled or run by me, when it started, how many Gmail drafts and Google Chat replies it wrote, how many conversations it skipped, and whether it failed. Opening a row SHALL show that run's summary. A run in progress SHALL NOT be listed.

#### Scenario: Open the morning run in the afternoon
- **WHEN** the 08:30 and 12:30 runs have finished and I open the drafts page
- **THEN** the page shows the 12:30 summary, and the earlier runs list has a row for 08:30 that opens its summary with its Gmail drafts and Chat replies

#### Scenario: Failed run in the list
- **WHEN** an earlier run failed because mail could not be read
- **THEN** its row says it failed

#### Scenario: Only one run
- **WHEN** only one run has finished
- **THEN** no earlier runs list is shown

### Requirement: Earlier run summary
An earlier run's summary SHALL show which run it is and SHALL offer a way back to the latest run. It SHALL keep the feedback box on each draft entry and the Copy action on each Chat reply.

#### Scenario: Back to the latest run
- **WHEN** I am viewing the 08:30 summary and choose to go back to the latest run
- **THEN** the page shows the latest run's summary

#### Scenario: Copy a Chat reply from an earlier run
- **WHEN** I open an earlier run and tap Copy on a Chat reply
- **THEN** the reply text is copied

#### Scenario: Unknown run
- **WHEN** I open a run address that doesn't exist
- **THEN** the page says the run could not be found and offers the latest run

### Requirement: Gmail draft state in summaries
A Gmail draft entry SHALL show when steward knows the draft is gone: I sent it as written, I sent an edited version, or a newer steward draft replaced it. Such an entry SHALL open the conversation in Gmail instead of the draft.

#### Scenario: Draft I sent
- **WHEN** an earlier run's draft was sent from Gmail as written
- **THEN** its entry says it was sent and links to the conversation in Gmail

#### Scenario: Draft replaced by a newer one
- **WHEN** a later run replaced the draft because a new message arrived
- **THEN** the earlier run's entry says a newer draft replaced it and links to the conversation in Gmail

#### Scenario: Draft still waiting
- **WHEN** the draft has not been sent or replaced, including one steward stopped checking because the thread is old
- **THEN** its entry offers "Open draft in Gmail"
