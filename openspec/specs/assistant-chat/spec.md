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
- **THEN** the app is served, and its API needs a session when an app login is set

### Requirement: App login
When an app username and password are set, the app SHALL refuse every API request without a valid session, except the sign-in routes, and SHALL show a sign-in screen until I sign in. A session SHALL last 30 days, live in an HTTP-only, Secure, SameSite=Strict cookie, and end on every device when the username or password changes. Five failed sign-ins within 15 minutes SHALL lock sign-in for the rest of that window.

#### Scenario: Not signed in
- **WHEN** I open the app without a session
- **THEN** it shows the sign-in screen, and API requests get 401

#### Scenario: Right login
- **WHEN** I enter the right username and password
- **THEN** the app opens and stays signed in on that device for 30 days

#### Scenario: Repeated failed sign-ins
- **WHEN** five failed sign-ins arrive within 15 minutes
- **THEN** further sign-in attempts are refused with 429 until the window has passed

#### Scenario: Session ends
- **WHEN** an API request is refused for want of a session while the app is open
- **THEN** the app shows the sign-in screen again

#### Scenario: No login set
- **WHEN** neither an app username nor a password is set
- **THEN** the app opens without signing in

### Requirement: Installable PWA
The app SHALL be installable as a standalone web app on iOS (16.4 or later), Android and desktop browsers, including Safari's "Add to Dock" on macOS (14 or later) and Chrome's install on macOS. That means it has a web app manifest with standalone display mode, icons and a service worker.

#### Scenario: Add to Home Screen on iPhone
- **WHEN** I add the app to my iPhone Home Screen and open it
- **THEN** it opens in standalone mode, and it can ask for notification permission when I tap a button

#### Scenario: Add to Dock on Mac
- **WHEN** I choose File › Add to Dock in Safari on my Mac while connected to the tailnet, and open steward from the Dock
- **THEN** it opens in its own window without browser toolbars, with the steward icon and name, and links inside the app stay in that window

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
Assistant replies SHALL stream into the chat as they are generated. Every tool call during a turn SHALL appear as a step with an icon for the tool and a short label, in call order. A step shows only the tool's identity and outcome, never its arguments or results.

#### Scenario: Tool use shown
- **WHEN** the agent calls the calendar tool during a turn
- **THEN** the chat shows a step with a calendar icon and the label "Checking calendar" while the call runs

#### Scenario: Several tools in one turn
- **WHEN** the agent calls the calendar tool and then the mail tool in one turn
- **THEN** both steps are shown in that order, each with its own icon

#### Scenario: Unknown tool
- **WHEN** the agent calls a tool the app has no icon or label for
- **THEN** the step shows a generic tool icon and the tool's name

### Requirement: Conversations persist
Chat threads SHALL persist across app restarts, and a follow-up message SHALL continue the same conversation context. When the agent's session transcript for a thread has been deleted, a follow-up SHALL still continue the conversation from the thread's earlier messages. Results of tools the agent called in earlier turns MAY be gone; the agent can call the tools again.

#### Scenario: Follow-up question
- **WHEN** I ask "and after that?" right after a what's next answer
- **THEN** the reply builds on the previous answer in the same thread

#### Scenario: Follow-up after the transcript expired
- **WHEN** I return to a thread whose transcript was deleted three weeks ago and ask "and what did they say about the budget?"
- **THEN** the reply knows what the thread was about from its earlier messages, and the agent reads the mail again if it needs the content

### Requirement: Chat retention
Chat messages and briefs SHALL be deleted when they are older than the configured chat retention period (default 90 days). The agent's session transcripts for chats and briefs SHALL be deleted when their thread has had no activity for the configured transcript retention period (default 14 days), and when the thread was started longer ago than the chat retention period. A transcript retention period longer than the chat retention period SHALL act as the chat retention period.

#### Scenario: Old thread pruned
- **WHEN** the daily retention job runs and a message is 91 days old
- **THEN** the message and the matching agent session data are deleted

#### Scenario: Quiet thread loses its transcript
- **WHEN** the daily retention job runs and a thread's last message is 15 days old
- **THEN** the thread's transcript is deleted, and its messages stay visible

#### Scenario: Thread in use keeps its transcript
- **WHEN** the daily retention job runs and a thread was started 30 days ago but its last message is from yesterday
- **THEN** the thread's transcript is kept

### Requirement: Recoverable errors
When the model or gateway is unavailable, the chat SHALL show a plain error and let me retry, without losing my message.

#### Scenario: Model API down
- **WHEN** a turn fails because the model API cannot be reached
- **THEN** the chat shows that steward could not reach the model and offers a retry button with my message preserved

### Requirement: Tool step outcome
Each tool step SHALL show its state: running while the call is in progress, done when it returns a result, and failed when it returns an error, including a policy denial. The running state SHALL be animated, unless the device asks for reduced motion.

#### Scenario: Call completes
- **WHEN** the calendar tool returns a result
- **THEN** its step changes from running to done

#### Scenario: Call denied
- **WHEN** the gateway refuses a tool call
- **THEN** its step is shown as failed, and the reply continues streaming

#### Scenario: Reduced motion
- **WHEN** the device has reduced motion enabled and a tool step is running
- **THEN** the running state is shown without animation

### Requirement: Tool record on replies
A finished assistant reply SHALL keep a compact row of icons for the tools used in its turn, in call order, with failed calls marked. The row SHALL persist with the message and stay the same after the app reloads. Replies that used no tools show no row.

#### Scenario: Reload after a tool-backed answer
- **WHEN** a reply used the calendar and mail tools and I reopen the thread later
- **THEN** the reply still shows a calendar icon and a mail icon beneath it

#### Scenario: No tools used
- **WHEN** a reply was answered without any tool call
- **THEN** no tool row is shown

### Requirement: Hamburger navigation
The header SHALL show only a menu button, the steward brand, a settings button with a gear icon and a new-chat button, with no text links. The menu button SHALL open a drawer that holds the steward brand, New chat, Today's brief, Tasks, Reply drafts, the recent chats, Activity and Settings. The drawer SHALL close when I pick an entry, tap outside it, or press Escape.

#### Scenario: Open a recent conversation
- **WHEN** I tap the menu button and then a recent conversation
- **THEN** the drawer closes and that conversation opens

#### Scenario: Dismiss the drawer
- **WHEN** the drawer is open and I tap outside it or press Escape
- **THEN** the drawer closes and focus returns to the menu button

#### Scenario: Accessible menu button
- **WHEN** a screen reader reads the menu button
- **THEN** it announces a "Menu" label and whether the drawer is expanded

#### Scenario: Open tasks
- **WHEN** I open the menu and tap "Tasks"
- **THEN** the drawer closes and the Tasks page opens without a full page reload

### Requirement: Intro chat on the home page
The home page SHALL open as a conversation. It shows a greeting from steward that fits the time of day in the configured time zone, and uses the owner's first name when one is configured. Under the greeting are tappable suggestions and a message composer. Showing the greeting SHALL NOT call the model.

#### Scenario: Morning greeting
- **WHEN** I open the home page at 08:30 in the configured time zone and the owner name is "Casper Damen"
- **THEN** steward greets me with "Good morning, Casper", and no model request is made

#### Scenario: No owner name
- **WHEN** no owner name is configured
- **THEN** the greeting leaves out the name

### Requirement: Suggestion chips
The intro chat SHALL offer suggestions for "What's next?", today's brief, today's conflicts, and urgent mail or chat. Tapping a prompt suggestion SHALL start a new conversation and send that prompt. Typing in the composer SHALL start a new conversation with my text.

#### Scenario: Tap what's next
- **WHEN** I tap "What's next?"
- **THEN** a new conversation opens with "What's next?" as my first message, and the reply streams in

#### Scenario: Brief ready
- **WHEN** today's brief is ready and I tap "Today's brief"
- **THEN** today's brief thread opens, and no new conversation is created

#### Scenario: Brief not ready
- **WHEN** today's brief has not been generated yet
- **THEN** the brief suggestion is shown as unavailable and cannot be tapped

#### Scenario: Type instead
- **WHEN** I type "Am I free at 3?" in the home composer and send it
- **THEN** a new conversation opens with that message, and the reply streams in

### Requirement: Visual theme
The app SHALL follow the device's light or dark preference, use only system fonts, and load no fonts, icons or styles from third-party hosts. Tap targets in the header, drawer, chips and composer SHALL be at least 44 by 44 CSS pixels.

#### Scenario: Dark mode
- **WHEN** the device is set to dark mode
- **THEN** the header, drawer, bubbles, chips and tool steps all use the dark palette

#### Scenario: No third-party requests
- **WHEN** the app loads
- **THEN** every font, icon and stylesheet request goes to the app's own origin
