# desktop-app Specification

## Purpose

How steward behaves in a wide desktop window, such as the installed app on my Mac: a sidebar layout that keeps conversations and sections in reach, keyboard shortcuts that are easy to discover, and window titles. Phones and narrow windows keep the single-column layout with the menu drawer.

## Requirements

### Requirement: Sidebar layout in wide windows
When the window is at least 900 CSS pixels wide, the app SHALL show a sidebar, unless I have hidden it, beside the current view, in place of the top bar and its menu drawer. Below that width it SHALL show the top bar and drawer, with no sidebar. Resizing across the threshold SHALL switch layouts without a reload and without losing the open view or a typed message.

#### Scenario: Mac window
- **WHEN** I open steward in a 1280px-wide window
- **THEN** the sidebar is shown on the left, the top bar is hidden, and the current view fills the rest of the window

#### Scenario: Phone
- **WHEN** I open steward on my phone at 390px wide
- **THEN** it shows the top bar and menu button, and no sidebar

#### Scenario: Window narrowed while typing
- **WHEN** I have typed a message without sending it and narrow the window below 900px
- **THEN** the layout switches to single column and the typed message is still in the message box

### Requirement: Hide the sidebar
In the sidebar layout, a button in the sidebar and the `b` key SHALL hide it, giving the current view the full window. While it is hidden, a button in the window's top left corner and the `b` key SHALL bring it back, and that button SHALL show when refusals are unseen. The choice SHALL be remembered on the device. In narrow windows `b` SHALL do nothing.

#### Scenario: Hide and reopen
- **WHEN** I hide the sidebar, close steward and open it again in a wide window
- **THEN** the sidebar is still hidden, and the button in the top left corner brings it back

#### Scenario: Toggle from the keyboard
- **WHEN** I press `b` twice in a wide window
- **THEN** the sidebar hides and then shows again, and the open view and any typed message are kept

### Requirement: Fold recent conversations
The "Recent" heading, in the sidebar and in the drawer, SHALL fold and unfold the list of recent conversations. The choice SHALL be shared by both and remembered on the device. The list SHALL hold chats only, the latest seven until I press "Show all", plus the open chat when it is older. Conversations in the list SHALL be set smaller than the destinations above it.

#### Scenario: Fold
- **WHEN** I press "Recent" and reload the app
- **THEN** the conversations are hidden and the heading stays, ready to unfold them

#### Scenario: Many conversations
- **WHEN** I have twelve chats
- **THEN** the latest seven are listed, and "Show all" lists the rest

### Requirement: Sidebar contents
The sidebar SHALL hold the same entries as the menu drawer. The top SHALL hold the steward brand, which opens the home page, and a new-chat button. The destinations SHALL be Today's brief, Tasks and Reply drafts, followed by recent chats and then a row of labelled icons for Activity and Settings. Writing style SHALL be a tab of Reply drafts, and Conflicts SHALL open from the conflict badges on today's brief. Reply drafts SHALL show how many proposed style rules wait for my decision. The Activity icon SHALL carry the unseen-refusals badge and accessible name under the same rule as the drawer.

#### Scenario: Unseen refusal
- **WHEN** something was refused since I last opened Activity
- **THEN** the sidebar's Activity entry shows the count, and its accessible name says how many refusals are new

#### Scenario: Back to the home page
- **WHEN** I press "steward" at the top of the sidebar
- **THEN** the home page opens

#### Scenario: Proposed rules waiting
- **WHEN** two proposed style rules wait for my decision
- **THEN** the Reply drafts entry and its Writing style tab show "2", and their accessible names say what is counted

#### Scenario: Open tasks from the sidebar
- **WHEN** I press "Tasks" in the sidebar
- **THEN** the Tasks page opens, and its sidebar entry is marked as current

### Requirement: Current view marked in sidebar
The sidebar SHALL mark the entry for the current view: the open conversation, or the section I am in, including its sub-pages. Today's brief SHALL be marked for any open brief, the list of briefs and Conflicts, and Reply drafts for Writing style.

#### Scenario: Open conversation
- **WHEN** I open a conversation from the sidebar
- **THEN** that conversation's entry is marked as current and no other entry is

#### Scenario: Activity sub-page
- **WHEN** I am on the Activity timeline
- **THEN** the sidebar's Activity entry is marked as current

### Requirement: Sidebar stays current
The sidebar's conversation list SHALL update without a page reload when navigation happens, when a conversation gets its title, and when the window becomes visible again. A failed refresh SHALL keep the last list shown.

#### Scenario: New conversation
- **WHEN** I send a message from the intro chat, which starts a conversation
- **THEN** the conversation appears at the top of the sidebar list

#### Scenario: Title arrives
- **WHEN** the reply to the first message in a conversation finishes
- **THEN** the sidebar shows the conversation's title in place of "New chat"

### Requirement: Readable width in the main view
In the sidebar layout, conversations, the message box and other pages SHALL be limited to a readable column (at most 760 CSS pixels) centred in the main view, while Activity pages SHALL use the full width of the main view.

#### Scenario: Wide window chat
- **WHEN** I read a conversation in a 1600px-wide window
- **THEN** the messages sit in a column no wider than 760px, not stretched across the window

### Requirement: Keyboard shortcuts
The app SHALL respond to these keys when focus is not in a text field, no dialog is open and no modifier key (⌘, Ctrl, Alt) is held: `n` opens a new chat, `/` focuses the message box when one is shown, `b` hides or shows the sidebar in a wide window, `?` opens the shortcut list, and `g` followed within 1.5 seconds by `b`, `t`, `d`, `w`, `c`, `a` or `s` opens Today's brief, Tasks, Reply drafts, Writing style, Conflicts, Activity or Settings.

#### Scenario: New chat from keyboard
- **WHEN** I press `n` while reading a conversation
- **THEN** the intro chat opens with the message box focused

#### Scenario: Typing is not a shortcut
- **WHEN** I type "n" in the message box
- **THEN** the letter goes into the message and nothing else happens

#### Scenario: Browser shortcut untouched
- **WHEN** I press ⌘N
- **THEN** steward does not handle it, and the browser's own behaviour applies

#### Scenario: Go to Activity
- **WHEN** I press `g` and then `a`
- **THEN** the Activity overview opens

#### Scenario: Sequence times out
- **WHEN** I press `g`, wait two seconds, and press `a`
- **THEN** nothing happens

#### Scenario: Go to Tasks
- **WHEN** I press `g` and then `t`
- **THEN** the Tasks page opens

#### Scenario: Typing in a task
- **WHEN** I type "n" in the capture box or a task field
- **THEN** the letter goes into that field and nothing else happens

### Requirement: Leave the message box
Pressing `Esc` in the message box SHALL move focus out of it without clearing the typed text, so the single-key shortcuts work again.

#### Scenario: Escape then shortcut
- **WHEN** I press `Esc` in the message box and then `g` `s`
- **THEN** Settings opens

### Requirement: Shortcuts are discoverable
Shortcuts SHALL be findable without knowing any of them, without cluttering the navigation. In the sidebar layout the bottom row SHALL have a `?` button labelled "Keyboard shortcuts", and Settings SHALL have a "Keyboard shortcuts" button. Both SHALL open the shortcut list. Sidebar destinations SHALL show no key hints.

#### Scenario: Found in the sidebar
- **WHEN** I press `?` at the bottom of the sidebar
- **THEN** the shortcut list opens

#### Scenario: Found from Settings
- **WHEN** I press "Keyboard shortcuts" in Settings
- **THEN** the shortcut list opens

### Requirement: Shortcut list
The shortcut list SHALL be a dialog listing every shortcut. `Esc` or a click outside SHALL close it and return focus to where it was.

#### Scenario: Open and close
- **WHEN** I press `?` and then `Esc`
- **THEN** the shortcut list opens, then closes, and focus returns to the element that had it

### Requirement: Window title per view
The document title SHALL name the current view: "steward" on the intro chat, "steward · <conversation title>" in a conversation (falling back to "Morning brief" or "New chat" as the sidebar does), and "steward · <section>" in Tasks, Reply drafts, Writing style, Conflicts, Activity and Settings.

#### Scenario: Window menu
- **WHEN** I open the Activity timeline in the installed Mac app
- **THEN** the window title, and its entry in the Window menu, read "steward · Activity"

#### Scenario: Tasks window title
- **WHEN** I open the Tasks page, with or without filters
- **THEN** the window title reads "steward · Tasks"
