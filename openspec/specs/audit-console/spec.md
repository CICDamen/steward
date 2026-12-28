# audit-console Specification

## Purpose

The Activity section of the steward PWA, where I review what the agent did, what was refused and why, and whether the audit log is intact. It is read-only and shows codes, hashes and counts, never content.

## Requirements
### Requirement: Activity section in the app
The PWA SHALL have an Activity section at `/activity`, reachable from an Activity entry with its own icon in the menu drawer, and from an Activity icon in each conversation's head that opens that conversation's session trace. Its routes SHALL be served by the app shell like the other client routes, and it SHALL work in the installed standalone app on phone and desktop widths.

#### Scenario: Open from navigation
- **WHEN** I open the menu and tap "Activity"
- **THEN** the app shows the Activity overview without a full page reload, and the drawer closes

#### Scenario: Deep link
- **WHEN** I open `/activity/session/<id>` directly
- **THEN** the app shell loads and shows that session's trace

### Requirement: Overview
The overview SHALL show, for a selectable window (today, 7 days, 30 days):
- counts of runs, tool calls, refusals and errors
- token and cost totals
- a per-hour or per-day activity strip, with refusals marked
- the latest refusals
- the log integrity status

#### Scenario: Refusals stand out
- **WHEN** at least one refusal happened in the selected window
- **THEN** the refusal count is shown in the warning colour and links to the refusals view filtered to that window

#### Scenario: Quiet day
- **WHEN** no agent activity happened in the window
- **THEN** the overview says so plainly instead of showing empty charts

### Requirement: Event timeline
The console SHALL show the combined audit trail as a reverse-chronological timeline. Filters SHALL cover event type, decision, tool, session and time range, and SHALL be reflected in the URL query string. Each entry SHALL show the time, the event type, the tool, the decision or outcome, the reason code in plain words, and the session's taint state where known. Expanding an entry SHALL show its remaining fields, including the argument hash.

#### Scenario: Filter by decision
- **WHEN** I filter the timeline to decision `deny`
- **THEN** only gateway `deny` events are listed, and the URL holds the filter so a reload keeps it

#### Scenario: Reason in plain words
- **WHEN** an entry has reason `unknown_tool`
- **THEN** the entry shows a short human description of that reason together with the code

#### Scenario: Load more
- **WHEN** I scroll to the end of the loaded entries and more exist
- **THEN** the next page loads using the cursor, without duplicates

### Requirement: Session trace
For one session, the console SHALL show its runs and events in time order, grouped by run, with:
- the point where the session became tainted marked
- a link to the chat thread while the thread exists
- "thread expired" once retention has removed the thread

#### Scenario: Taint marker
- **WHEN** a session's first untrusted read is allowed
- **THEN** the trace marks that event as the point the session became tainted, and later events show the tainted state

#### Scenario: From a chat thread
- **WHEN** I open "Activity for this conversation" from a thread view
- **THEN** the session trace for that thread's session opens

### Requirement: Refusals view
The console SHALL list all refusals in one place:
- gateway `deny`, `needs_approval` and `reject` decisions
- refused egress attempts
- guard refusals
- SDK permission denials

The list SHALL be grouped by reason, with counts, and each refusal SHALL link to its session trace.

#### Scenario: Egress refusal shown
- **WHEN** the proxy refused a CONNECT to a non-allowlisted host
- **THEN** the refusals view lists it under `host_not_allowed`, with the refused host from the record's detail field

### Requirement: Integrity indicator
The console SHALL show the result of the gateway chain verification: verified with the number of records, broken with the ID of the first bad record, or unavailable.

#### Scenario: Broken chain
- **WHEN** verification reports a broken link at record 1234
- **THEN** the overview shows a warning naming record 1234 instead of the verified badge

### Requirement: Live updates
While an Activity view is open, new events SHALL appear without a manual reload, and updates SHALL stop when the view is closed.

#### Scenario: Turn in another tab
- **WHEN** the timeline is open and a chat turn runs in another tab
- **THEN** the turn's run and tool events appear at the top of the timeline within a few seconds

### Requirement: Export
The console SHALL export the currently filtered events as a JSONL file download, using the same fields the API returns.

#### Scenario: Export a filtered view
- **WHEN** I export while the timeline is filtered to one session
- **THEN** the downloaded file contains exactly that session's events, one JSON object per line

### Requirement: No content displayed
The console SHALL NOT display tool arguments, tool results, prompts, messages or model output. Links to chat threads are the only way from the console to conversation content.

#### Scenario: Expanded tool call
- **WHEN** I expand a tool call entry
- **THEN** I see the argument hash, decision, reason and outcome, but no argument values

### Requirement: Visual consistency
The console SHALL use the app's existing design tokens (colours, spacing, radius, type) in light and dark mode, and SHALL stay usable at a 360px viewport width.

#### Scenario: Dark mode
- **WHEN** the device uses a dark colour scheme
- **THEN** all Activity views render with the dark tokens and keep text contrast of at least 4.5:1

### Requirement: Unseen refusal indicator
While refusals are unseen since Activity was last opened, the menu button SHALL show a dot and the drawer's Activity entry SHALL show their count. Both SHALL name the count to screen readers. Opening any Activity page SHALL mark the refusals seen.

#### Scenario: Unseen refusals
- **WHEN** the agent was refused twice since I last opened Activity
- **THEN** the menu button shows a dot and is announced as "Menu, 2 new refusals in Activity", and the drawer's Activity entry shows "2"

#### Scenario: Seen after opening
- **WHEN** I open `/activity`
- **THEN** the dot and the count disappear
