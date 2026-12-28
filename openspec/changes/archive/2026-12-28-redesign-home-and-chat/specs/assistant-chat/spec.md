# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
The header SHALL show only a menu button, the steward brand, a settings button with a gear icon and a new-chat button, with no text links. The menu button SHALL open a drawer that holds New chat, Today's brief, Conflicts, Activity, Settings and the recent conversations. The drawer SHALL close when I pick an entry, tap outside it, or press Escape.

#### Scenario: Open a recent conversation
- **WHEN** I tap the menu button and then a recent conversation
- **THEN** the drawer closes and that conversation opens

#### Scenario: Dismiss the drawer
- **WHEN** the drawer is open and I tap outside it or press Escape
- **THEN** the drawer closes and focus returns to the menu button

#### Scenario: Accessible menu button
- **WHEN** a screen reader reads the menu button
- **THEN** it announces a "Menu" label and whether the drawer is expanded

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
