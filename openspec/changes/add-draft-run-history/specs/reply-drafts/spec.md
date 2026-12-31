# Spec Delta

## ADDED Requirements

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
