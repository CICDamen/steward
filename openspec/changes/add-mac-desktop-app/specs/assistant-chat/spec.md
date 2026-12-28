# Spec Delta

## MODIFIED Requirements

### Requirement: Installable PWA
The app SHALL be installable as a standalone web app on iOS (16.4 or later), Android and desktop browsers, including Safari's "Add to Dock" on macOS (14 or later) and Chrome's install on macOS. That means it has a web app manifest with standalone display mode, icons and a service worker.

#### Scenario: Add to Home Screen on iPhone
- **WHEN** I add the app to my iPhone Home Screen and open it
- **THEN** it opens in standalone mode, and it can ask for notification permission when I tap a button

#### Scenario: Add to Dock on Mac
- **WHEN** I choose File › Add to Dock in Safari on my Mac while connected to the tailnet, and open steward from the Dock
- **THEN** it opens in its own window without browser toolbars, with the steward icon and name, and links inside the app stay in that window
