// Thin adapters over the Google client libraries: the only code that talks to Google.
// Tools depend on these interfaces, so tests can replay recorded fixtures.
import type { calendar_v3 } from "@googleapis/calendar";
import { chat_v1 } from "@googleapis/chat";
import { gmail_v1 } from "@googleapis/gmail";
import { OAuth2Client } from "google-auth-library";

export type RawEvent = calendar_v3.Schema$Event;
export type RawMessageMeta = gmail_v1.Schema$Message;
export type RawMessagePart = gmail_v1.Schema$MessagePart;
export type RawThread = gmail_v1.Schema$Thread;

/** A draft as listed: its ID and the thread its message belongs to. */
export interface DraftRef {
  id: string;
  messageId: string;
  threadId: string;
}
export type RawSpace = chat_v1.Schema$Space;
export type RawChatMessage = chat_v1.Schema$Message;

/** The fields steward sets on an event. No guests, meeting link, attachment or recurrence. */
export type EventTimes = Required<Pick<RawEvent, "summary" | "start" | "end">>;
export type NewEvent = EventTimes & Required<Pick<RawEvent, "id" | "visibility" | "transparency" | "description" | "extendedProperties">>;

/** Reads of any calendar, and writes to my primary one that never notify anyone. */
export interface CalendarApi {
  listEvents(calendarId: string, timeMin: string, timeMax: string, timeZone: string): Promise<RawEvent[]>;
  getEvent(eventId: string): Promise<RawEvent>;
  createEvent(event: NewEvent): Promise<void>;
  updateEvent(eventId: string, patch: EventTimes): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
}

export interface GmailApi {
  /** Message ids matching a search, newest first. */
  searchIds(q: string, max: number): Promise<string[]>;
  /** Headers + snippet only. Implementations must never request `full` or `raw`. */
  getMetadata(id: string): Promise<RawMessageMeta>;
  /** Message and thread ids matching a search, newest first. */
  searchMessageRefs(q: string, max: number): Promise<{ id: string; threadId: string }[]>;
  /** One thread. `metadata` returns the reply headers only; `full` includes bodies. */
  getThread(id: string, format: "metadata" | "full"): Promise<RawThread>;
  /** Every draft in the mailbox (up to 500), with its thread. */
  listDrafts(): Promise<DraftRef[]>;
  /** One draft's message, with its body. */
  getDraftMessage(id: string): Promise<RawMessageMeta>;
  /** Creates a draft in a thread from a raw (base64url) message. */
  createDraft(raw: string, threadId: string): Promise<{ id: string; messageId: string }>;
  /** Replaces a draft's message. */
  updateDraft(id: string, raw: string, threadId: string): Promise<{ id: string; messageId: string }>;
}

/** Headers the reply tools read from a thread's messages. */
export const GMAIL_REPLY_HEADERS = ["From", "Reply-To", "To", "Cc", "Subject", "Date", "Message-ID", "References", "Auto-Submitted", "X-Autoreply"];

export interface ChatApi {
  listSpaces(): Promise<RawSpace[]>;
  listMessagesSince(space: string, sinceIso: string, max: number): Promise<RawChatMessage[]>;
  /** RFC 3339 time up to which the calling user has read the space, or null. */
  lastReadTime(space: string): Promise<string | null>;
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  // Creates steward's time blocks. It covers every event on calendars I own, so every Calendar request
  // goes through the calendar guard (calendar-transport.ts), which allows changes only to steward's own events.
  "https://www.googleapis.com/auth/calendar.events.owned",
  "https://www.googleapis.com/auth/gmail.readonly",
  // Creates and updates reply drafts. It can also send, so every Gmail request goes through the
  // mail guard (gmail-transport.ts), which never allows a send.
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.messages.readonly",
  "https://www.googleapis.com/auth/chat.users.readstate.readonly",
] as const;

export function oauthClient(clientId: string, clientSecret: string, refreshToken: string): OAuth2Client {
  const c = new OAuth2Client({ clientId, clientSecret });
  c.setCredentials({ refresh_token: refreshToken });
  return c;
}

/** Calendar access over a client from `calendarClient` (calendar-transport.ts), which routes every request through the calendar guard. */
export function calendarApi(cal: calendar_v3.Calendar): CalendarApi {
  const mine = { calendarId: "primary", sendUpdates: "none" } as const;
  return {
    async listEvents(calendarId, timeMin, timeMax, timeZone) {
      const out: RawEvent[] = [];
      let pageToken: string | undefined;
      do {
        const res = await cal.events.list({
          calendarId,
          timeMin,
          timeMax,
          timeZone,
          singleEvents: true,
          orderBy: "startTime",
          maxResults: 250,
          ...(pageToken ? { pageToken } : {}),
        });
        out.push(...(res.data.items ?? []));
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken && out.length < 1000);
      return out;
    },
    getEvent: async (eventId) => (await cal.events.get({ calendarId: "primary", eventId })).data,
    async createEvent(event) {
      await cal.events.insert({ ...mine, requestBody: event });
    },
    async updateEvent(eventId, patch) {
      await cal.events.patch({ ...mine, eventId, requestBody: patch });
    },
    async deleteEvent(eventId) {
      await cal.events.delete({ ...mine, eventId });
    },
  };
}

export const GMAIL_METADATA_HEADERS = ["From", "Subject", "Date"];

/** Gmail reads over a client from `gmailClient` (gmail-transport.ts), which routes every request through the mail guard. */
export function gmailApi(gmail: gmail_v1.Gmail): GmailApi {
  return {
    async searchIds(q, max) {
      const res = await gmail.users.messages.list({ userId: "me", q, maxResults: max });
      return (res.data.messages ?? []).map((m) => m.id).filter((id): id is string => !!id);
    },
    async getMetadata(id) {
      const res = await gmail.users.messages.get({
        userId: "me",
        id,
        format: "metadata",
        metadataHeaders: GMAIL_METADATA_HEADERS,
      });
      return res.data;
    },
    async searchMessageRefs(q, max) {
      const res = await gmail.users.messages.list({ userId: "me", q, maxResults: max });
      return (res.data.messages ?? []).flatMap((m) => (m.id && m.threadId ? [{ id: m.id, threadId: m.threadId }] : []));
    },
    async getThread(id, format) {
      const res = await gmail.users.threads.get(
        format === "metadata" ? { userId: "me", id, format, metadataHeaders: GMAIL_REPLY_HEADERS } : { userId: "me", id, format },
      );
      return res.data;
    },
    async listDrafts() {
      const out: DraftRef[] = [];
      let pageToken: string | undefined;
      do {
        const res = await gmail.users.drafts.list({ userId: "me", maxResults: 100, ...(pageToken ? { pageToken } : {}) });
        for (const d of res.data.drafts ?? []) {
          if (d.id && d.message?.id && d.message.threadId) out.push({ id: d.id, messageId: d.message.id, threadId: d.message.threadId });
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken && out.length < 500);
      return out;
    },
    async getDraftMessage(id) {
      const res = await gmail.users.drafts.get({ userId: "me", id, format: "full" });
      return res.data.message ?? {};
    },
    async createDraft(raw, threadId) {
      const res = await gmail.users.drafts.create({ userId: "me", requestBody: { message: { raw, threadId } } });
      return { id: res.data.id ?? "", messageId: res.data.message?.id ?? "" };
    },
    async updateDraft(id, raw, threadId) {
      const res = await gmail.users.drafts.update({ userId: "me", id, requestBody: { id, message: { raw, threadId } } });
      return { id: res.data.id ?? id, messageId: res.data.message?.id ?? "" };
    },
  };
}

export function chatApi(auth: OAuth2Client): ChatApi {
  const chat = new chat_v1.Chat({ auth });
  return {
    async listSpaces() {
      const out: RawSpace[] = [];
      let pageToken: string | undefined;
      do {
        const res = await chat.spaces.list({ pageSize: 1000, ...(pageToken ? { pageToken } : {}) });
        out.push(...(res.data.spaces ?? []));
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken && out.length < 5000);
      return out;
    },
    async listMessagesSince(space, sinceIso, max) {
      const res = await chat.spaces.messages.list({
        parent: space,
        filter: `createTime > "${sinceIso}"`,
        orderBy: "createTime desc",
        pageSize: Math.min(max, 1000),
      });
      return res.data.messages ?? [];
    },
    async lastReadTime(space) {
      const id = space.replace(/^spaces\//, "");
      const res = await chat.users.spaces.getSpaceReadState({ name: `users/me/spaces/${id}/spaceReadState` });
      return res.data.lastReadTime ?? null;
    },
  };
}
