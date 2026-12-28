# assistant-chat Specification

## Purpose

The installable chat app, reachable only on my tailnet, where I ask steward what's next and get answers grounded in my calendar, mail and chat. It also covers how long conversations are kept.

## Requirements

### Requirement: Tailnet-only access
The app SHALL be served over HTTPS only to clients with a tailnet address. Requests from other source addresses SHALL be refused.

#### Scenario: Off-tailnet request
- **WHEN** a request arrives from an address outside 100.64.0.0/10
- **THEN** the ingress refuses it with 403

#### Scenario: Tailnet request
- **WHEN** a request arrives from a tailnet address over HTTPS
- **THEN** the app is served with no extra login step

### Requirement: Installable PWA
The app SHALL be installable as a standalone web app on iOS (16.4 or later), Android and desktop browsers. That means it has a web app manifest with standalone display mode, icons and a service worker.

#### Scenario: Add to Home Screen on iPhone
- **WHEN** I add the app to my iPhone Home Screen and open it
- **THEN** it opens in standalone mode, and it can ask for notification permission when I tap a button

### Requirement: Ask what's next
When I ask what's next, the agent SHALL answer from the read tools. It names the next relevant calendar item with its time, plus any time-sensitive items from mail or chat, and says when there is nothing scheduled.

#### Scenario: Upcoming meeting
- **WHEN** I ask "what's next?" and my next event starts in 40 minutes
- **THEN** the answer names that event and its start time, based on a calendar tool call made during this turn

#### Scenario: Free afternoon
- **WHEN** I ask "what's next?" and nothing remains on my calendar today
- **THEN** the answer says so, and it can mention tomorrow's first event and recent important mail or mentions

#### Scenario: Asked to act
- **WHEN** I ask steward to send, reply to, delete or pay something
- **THEN** it says it cannot do that in this version, and no outbound tool is executed

### Requirement: Streaming responses
Assistant replies SHALL stream into the chat as they are generated, and the app SHALL show when a tool is being used, by tool name only.

#### Scenario: Tool use shown
- **WHEN** the agent calls the calendar tool during a turn
- **THEN** the chat shows a "checking calendar" indicator until the reply continues

### Requirement: Conversations persist
Chat threads SHALL persist across app restarts, and a follow-up message SHALL continue the same conversation context.

#### Scenario: Follow-up question
- **WHEN** I ask "and after that?" right after a what's next answer
- **THEN** the reply builds on the previous answer in the same thread

### Requirement: Chat retention
Chat messages, briefs and the agent's session transcripts SHALL be deleted when they are older than the configured retention period (default 90 days).

#### Scenario: Old thread pruned
- **WHEN** the daily retention job runs and a message is 91 days old
- **THEN** the message and the matching agent session data are deleted

### Requirement: Recoverable errors
When the model or gateway is unavailable, the chat SHALL show a plain error and let me retry, without losing my message.

#### Scenario: Model API down
- **WHEN** a turn fails because the model API cannot be reached
- **THEN** the chat shows that steward could not reach the model and offers a retry button with my message preserved
