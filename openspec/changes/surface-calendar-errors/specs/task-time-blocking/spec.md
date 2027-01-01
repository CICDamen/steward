# Spec Delta

## ADDED Requirements

### Requirement: Why time blocking isn't up to date
When a time-block check can't read or change the calendar, the Tasks page SHALL say why and what to do, using the cause the gateway reported: Google needs a new sign-in, Google refused access, Google rate-limited or couldn't be reached, steward couldn't reach the gateway, or the app token is missing. When the cause is unknown, it SHALL show the general message. The Activity page SHALL show the same cause for the check.

#### Scenario: Sign-in expired
- **WHEN** a time-block check fails because Google access has expired
- **THEN** the Tasks page says Google needs a new sign-in and that I should run `auth:google` and update the gateway's Google Secret

#### Scenario: Access refused
- **WHEN** a time-block check fails because Google refused access to calendar events
- **THEN** the Tasks page says Google refused access and that signing in again grants the calendar-events access

#### Scenario: Temporary outage
- **WHEN** a time-block check fails because Google couldn't be reached or rate-limited the request
- **THEN** the Tasks page says Google couldn't be reached and that steward tries again at the next check

#### Scenario: Gateway down
- **WHEN** steward can't reach the gateway during a time-block check
- **THEN** the Tasks page says steward couldn't reach the gateway

#### Scenario: Unknown cause
- **WHEN** a time-block check fails for a reason steward doesn't recognise
- **THEN** the Tasks page shows the general "calendar couldn't be read" message

#### Scenario: Cause in the activity log
- **WHEN** I open the failed time-block check on the Activity page
- **THEN** it says both that the calendar couldn't be read and the cause, without any event content

#### Scenario: Check succeeds again
- **WHEN** the next time-block check succeeds
- **THEN** the Tasks page no longer shows the message
