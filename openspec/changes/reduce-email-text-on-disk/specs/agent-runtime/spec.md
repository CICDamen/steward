# Spec Delta

## ADDED Requirements

### Requirement: No transcripts for one-off runs
Agent runs that are never continued SHALL NOT save a session transcript to disk. These are reply drafting, Google Chat reply drafting, style learning and capture from dropped images or text. What such a run writes to steward's database, such as draft text, example pairs and proposals, is unaffected.

#### Scenario: Drafting run leaves no transcript
- **WHEN** a reply-drafting run reads three mail threads and writes two drafts
- **THEN** no session transcript of that run exists on disk afterwards, and both drafts appear in the run summary

#### Scenario: Learning still works
- **WHEN** the learning job finds that I sent an edited version of a draft
- **THEN** the example pair and any proposals are stored as before, and no session transcript of the learning call exists on disk
