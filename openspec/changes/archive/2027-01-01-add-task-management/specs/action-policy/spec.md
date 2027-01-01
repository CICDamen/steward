# Spec Delta

## ADDED Requirements

### Requirement: Writes only I can see are internal
A tool SHALL be declared `write_internal` only if its effect reaches nobody but me: data in steward, my own private items in another system, or items steward itself created there, including removing those. A write that other people can read SHALL be declared `send`.

#### Scenario: Time block
- **WHEN** the tool registry is loaded
- **THEN** the tools that create, move and remove steward's own private calendar blocks are `write_internal`
