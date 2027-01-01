# Spec Delta

## MODIFIED Requirements

### Requirement: Task runs and jobs are recorded
A task capture SHALL be recorded as an agent run with trigger `capture`. Each time block check and each Atlas sync SHALL be recorded as a scheduler job, with its outcome and a fixed code or count as detail. None of these records SHALL contain task, project or label text, or pasted content.

#### Scenario: Capture recorded
- **WHEN** a capture finishes
- **THEN** one run record exists with trigger `capture`, its outcome, tokens and cost, and no pasted text or task title

#### Scenario: Time block check without the model
- **WHEN** a scheduled time block check finishes
- **THEN** one job record exists with its outcome, and no run record, because no model was called

#### Scenario: Sync without the model
- **WHEN** a scheduled Atlas sync finishes
- **THEN** one job record exists with its outcome, and no run record, because no model was called
