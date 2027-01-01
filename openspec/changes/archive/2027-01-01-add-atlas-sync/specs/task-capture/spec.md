# Spec Delta

## MODIFIED Requirements

### Requirement: Review before saving
Drafts SHALL be shown for review, and I SHALL be able to edit any field, drop drafts and save the rest in one action. No task SHALL be stored before I save. "Share to Atlas board" and "Block time" SHALL be off on every draft.

#### Scenario: Drop one, save the rest
- **WHEN** a capture gives four drafts, I drop one and save
- **THEN** exactly three tasks are stored, with my edits

#### Scenario: Leave without saving
- **WHEN** I close the review without saving
- **THEN** no task is stored
