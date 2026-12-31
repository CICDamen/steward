# Spec Delta

## MODIFIED Requirements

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
