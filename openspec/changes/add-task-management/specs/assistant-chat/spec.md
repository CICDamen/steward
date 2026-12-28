# Spec Delta

## MODIFIED Requirements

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
