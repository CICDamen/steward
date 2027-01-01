# Spec Delta

## MODIFIED Requirements

### Requirement: Delete a task
I SHALL be able to delete a task that isn't linked to Atlas, after confirming. A task linked to Atlas SHALL NOT be deletable in steward, because Atlas doesn't let tools delete tasks and it would come back.

#### Scenario: Delete after confirming
- **WHEN** I delete a task that isn't linked to Atlas and confirm
- **THEN** the task and its future time blocks are gone

#### Scenario: Linked task
- **WHEN** I open a task linked to Atlas
- **THEN** no delete action is offered, and I can mark it done instead
