# Spec Delta

## MODIFIED Requirements

### Requirement: Sidebar contents
The sidebar SHALL hold the same destinations as the menu drawer: New chat, Today's brief, Tasks, Reply drafts, Writing style, Conflicts, Activity and Settings, followed by recent conversations newest first. The Activity entry SHALL carry the unseen-refusals badge and accessible name under the same rule as the drawer.

#### Scenario: Unseen refusal
- **WHEN** something was refused since I last opened Activity
- **THEN** the sidebar's Activity entry shows the count, and its accessible name says how many refusals are new

#### Scenario: Open tasks from the sidebar
- **WHEN** I press "Tasks" in the sidebar
- **THEN** the Tasks page opens, and its sidebar entry is marked as current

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

### Requirement: Window title per view
The document title SHALL name the current view: "steward" on the intro chat, "steward · <conversation title>" in a conversation (falling back to "Morning brief" or "New chat" as the sidebar does), and "steward · <section>" in Tasks, Reply drafts, Writing style, Conflicts, Activity and Settings.

#### Scenario: Window menu
- **WHEN** I open the Activity timeline in the installed Mac app
- **THEN** the window title, and its entry in the Window menu, read "steward · Activity"

#### Scenario: Tasks window title
- **WHEN** I open the Tasks page, with or without filters
- **THEN** the window title reads "steward · Tasks"
