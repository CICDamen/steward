# Proposal

## Why

The milestone 1 UI works, but it feels like a prototype. The home page is one oversized "What's next?" button above a plain list. The header crowds text links next to the brand. Tool use shows only as a short italic label that disappears once the reply finishes, so I can't see what steward actually looked at. Steward is a chat assistant, so the home page should open as a conversation, and the chrome should stay out of the way.

## What Changes

- **Modern visual refresh** of the whole PWA: a design token set (colour, spacing, radius, elevation, type scale) in light and dark, softer message bubbles, and a sticky, rounded composer. It keeps system fonts and makes no third-party requests.
- **Hamburger menu**: the header shows only a menu button, the brand, a gear button for Settings and a "new chat" button, all as icons. The menu opens a slide-in drawer with New chat, Today's brief, Conflicts, Activity, Settings and the recent conversations list. Unseen refusals show as a dot on the menu button and a count on the Activity entry. The recent list moves off the home page.
- **Intro chat replaces the "What's next?" button**:
  - The home page opens with a greeting from steward that fits the time of day, followed by a few tappable suggestion chips: "What's next?", "Today's brief" (or "Brief not ready yet", disabled), "Any conflicts today?" and "Anything urgent in mail or chat?".
  - Tapping a chip starts a new conversation and sends that prompt. A composer under the greeting lets me type my own question instead.
  - The greeting is scripted in the app. It costs no model call.
- **Tool activity with icons**:
  - Each tool call during a turn shows as a step with an icon (calendar, mail, chat, or a generic tool icon) and a label.
  - Each step has a visible state: running (animated), done, or failed. Failed covers denied by policy or an error.
  - Finished replies keep a compact row of the tool icons used, so I can still see after a reload what the answer was based on.
- **Morning brief layout**: the brief opens on a readable date ("Monday 28 December") with "Pick up first" as a callout. Today's events form an agenda with all-day pills, start and end times stacked in a fixed column, durations, and the first free block slotted in at its time. On the brief's own day, a "now" line marks the current time and finished events are dimmed. Mail and chat items show the sender with an initial avatar. The brief's presentation changes, not its content.
- Server support for the above:
  - The chat stream gains a tool-result event, and tool events carry a call id.
  - Assistant messages store the tools they used.
  - A small endpoint returns the greeting context: the configured time zone's part of day, the brief status and the owner's display name if one is configured.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-chat`:
  - Streaming responses now show icon-labelled tool steps with a running, done or failed state, and replies keep their tool record. This replaces "by tool name only".
  - New requirements cover the hamburger navigation, the intro chat with suggestion chips and the visual theme.
- `audit-console`: Activity is reached from the menu drawer instead of a header text link. The unseen-refusal dot moves to the menu button, and each conversation links to its trace with an icon.

## Impact

- **Code:**
  - `apps/steward/web/src/`: `App.tsx`, `ThreadView.tsx`, `MessageView.tsx` and `styles.css`, plus new `Menu`, `IntroChat`, `ToolSteps` and `icons` components.
  - `apps/steward/src/server/agent/runner.ts`: emits tool results with an id and an ok/error flag.
  - `chat.ts`: new SSE event and stored tool list.
  - `db.ts`: migration adding `messages.tools`.
  - `routes.ts`: greeting context endpoint.
- **API:**
  - The SSE `tool` event gains `id` and `icon` fields. This is additive.
  - New `tool_result` event.
  - The `Message` JSON gains an optional `tools` array.
  - New `GET /api/home`.
  - There are no breaking changes for the only client, which is this PWA.
- **Dependencies:** none. Icons are inline SVG components.
- **Security/privacy:** no change to the gateway, the policy or egress.
  - Tool steps show only the tool name, an icon and the outcome, never tool arguments or results.
  - The greeting runs locally with no model call.
- **OpenSpec ordering:** `assistant-chat` exists only as a delta in the unarchived `add-whats-next-and-morning-brief` change. That change must be archived before this one, so the MODIFIED requirement has a main spec to apply to.
