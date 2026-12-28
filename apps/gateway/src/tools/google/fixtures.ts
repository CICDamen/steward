// Recorded-shape fixtures (trimmed real API response shapes, synthetic content).
import type { RawChatMessage, RawEvent, RawMessageMeta, RawSpace } from "./adapters.js";

export const NOW = Date.parse("2026-12-25T07:00:00Z"); // 08:00 in Amsterdam

export const events: RawEvent[] = [
  {
    id: "e3",
    status: "confirmed",
    summary: "Lunch with Sam",
    start: { dateTime: "2026-12-25T12:00:00+01:00" },
    end: { dateTime: "2026-12-25T13:00:00+01:00" },
    transparency: "transparent",
    attendees: [
      { email: "me@example.com", self: true, responseStatus: "tentative" },
      { email: "sam@example.com", responseStatus: "accepted" },
    ],
  },
  {
    id: "e1",
    status: "confirmed",
    summary: "Standup",
    start: { dateTime: "2026-12-25T08:30:00Z" },
    end: { dateTime: "2026-12-25T08:45:00Z" },
    htmlLink: "https://www.google.com/calendar/event?eid=e1",
    hangoutLink: "https://meet.google.com/abc-defg-hij",
    description: "Agenda:\n\n" + "x".repeat(1000),
    attendees: [{ email: "me@example.com", self: true, responseStatus: "accepted" }],
  },
  {
    id: "e2",
    status: "confirmed",
    summary: "Vendor pitch",
    start: { dateTime: "2026-12-25T10:00:00+01:00" },
    end: { dateTime: "2026-12-25T11:00:00+01:00" },
    location: "Room 4",
    attendees: [{ email: "me@example.com", self: true, responseStatus: "declined" }],
  },
  { id: "e0", status: "confirmed", summary: "Christmas", start: { date: "2026-12-25" }, end: { date: "2026-12-26" } },
  {
    id: "ex",
    status: "cancelled",
    summary: "Cancelled sync",
    start: { dateTime: "2026-12-25T15:00:00+01:00" },
    end: { dateTime: "2026-12-25T16:00:00+01:00" },
  },
];

const hdrs = (from: string, subject: string) => ({
  headers: [
    { name: "From", value: from },
    { name: "Subject", value: subject },
    { name: "Date", value: "Thu, 25 Dec 2026 06:00:00 +0000" },
  ],
});

export const mail: Record<string, RawMessageMeta> = {
  m1: { threadId: "t1", id: "m1", internalDate: String(NOW - 1 * 3_600_000), snippet: "Can you review the Q1 plan before Friday?", payload: hdrs("Ana <ana@example.com>", "Q1 plan review") },
  m2: { id: "m2", internalDate: String(NOW - 5 * 3_600_000), snippet: "Your invoice is attached", payload: hdrs("billing@vendor.example", "Invoice December") },
  m3: { id: "m3", internalDate: String(NOW - 30 * 3_600_000), snippet: "Old news", payload: hdrs("old@example.com", "Older than a day") },
};

export const SELF = "users/1001";

export const spaces: RawSpace[] = [
  { name: "spaces/dm1", spaceType: "DIRECT_MESSAGE", lastActiveTime: "2026-12-25T06:30:00Z" },
  { name: "spaces/dm2", spaceType: "DIRECT_MESSAGE", lastActiveTime: "2026-12-25T05:00:00Z" },
  { name: "spaces/team", spaceType: "SPACE", displayName: "Team", spaceUri: "https://chat.google.com/room/team?cls=11", lastActiveTime: "2026-12-25T06:00:00Z" },
  { name: "spaces/stale", spaceType: "SPACE", displayName: "Stale", lastActiveTime: "2026-12-01T00:00:00Z" },
];

export const readState: Record<string, string | null> = {
  "spaces/dm1": "2026-12-25T05:00:00Z", // message at 06:30 is unread
  "spaces/dm2": "2026-12-25T06:00:00Z", // message at 05:00 was read
  "spaces/team": "2026-12-25T06:59:00Z",
};

export const chatMessages: Record<string, RawChatMessage[]> = {
  "spaces/dm1": [
    { name: "spaces/dm1/messages/a", createTime: "2026-12-25T06:30:00Z", text: "Are we still on for 10?", sender: { name: "users/2002", displayName: "Jo" } },
    { name: "spaces/dm1/messages/b", createTime: "2026-12-25T06:31:00Z", text: "my own reply", sender: { name: SELF, displayName: "Me" } },
  ],
  "spaces/dm2": [
    { name: "spaces/dm2/messages/c", createTime: "2026-12-25T05:00:00Z", text: "thanks!", sender: { name: "users/3003", displayName: "Kim" } },
  ],
  "spaces/team": [
    {
      name: "spaces/team/messages/d",
      createTime: "2026-12-25T06:00:00Z",
      text: "@Me can you check the deploy?",
      sender: { name: "users/4004", displayName: "Lee" },
      annotations: [{ type: "USER_MENTION", userMention: { user: { name: SELF }, type: "MENTION" } }],
    },
    { name: "spaces/team/messages/e", createTime: "2026-12-25T06:10:00Z", text: "general chatter", sender: { name: "users/4004", displayName: "Lee" } },
  ],
  "spaces/stale": [],
};
