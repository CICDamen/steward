## MODIFIED Requirements

### Requirement: Activity section in the app
The PWA SHALL have an Activity section at `/activity`, reachable from an Activity entry with its own icon in the menu drawer, and from an Activity icon in each conversation's head that opens that conversation's session trace. Its routes SHALL be served by the app shell like the other client routes, and it SHALL work in the installed standalone app on phone and desktop widths.

#### Scenario: Open from navigation
- **WHEN** I open the menu and tap "Activity"
- **THEN** the app shows the Activity overview without a full page reload, and the drawer closes

#### Scenario: Deep link
- **WHEN** I open `/activity/session/<id>` directly
- **THEN** the app shell loads and shows that session's trace

## ADDED Requirements

### Requirement: Unseen refusal indicator
While refusals are unseen since Activity was last opened, the menu button SHALL show a dot and the drawer's Activity entry SHALL show their count. Both SHALL name the count to screen readers. Opening any Activity page SHALL mark the refusals seen.

#### Scenario: Unseen refusals
- **WHEN** the agent was refused twice since I last opened Activity
- **THEN** the menu button shows a dot and is announced as "Menu, 2 new refusals in Activity", and the drawer's Activity entry shows "2"

#### Scenario: Seen after opening
- **WHEN** I open `/activity`
- **THEN** the dot and the count disappear
