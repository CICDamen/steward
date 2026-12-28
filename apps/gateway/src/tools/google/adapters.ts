// Thin adapters over the Google client libraries: the only code that talks to Google.
// Tools depend on these interfaces, so tests can replay recorded fixtures.
import { calendar_v3 } from "@googleapis/calendar";
import { chat_v1 } from "@googleapis/chat";
import { gmail_v1 } from "@googleapis/gmail";
import { OAuth2Client } from "google-auth-library";

export type RawEvent = calendar_v3.Schema$Event;
export type RawMessageMeta = gmail_v1.Schema$Message;
export type RawSpace = chat_v1.Schema$Space;
export type RawChatMessage = chat_v1.Schema$Message;

export interface CalendarApi {
  listEvents(calendarId: string, timeMin: string, timeMax: string, timeZone: string): Promise<RawEvent[]>;
}

export interface GmailApi {
  /** Message ids matching a search, newest first. */
  searchIds(q: string, max: number): Promise<string[]>;
  /** Headers + snippet only. Implementations must never request `full` or `raw`. */
  getMetadata(id: string): Promise<RawMessageMeta>;
}

export interface ChatApi {
  listSpaces(): Promise<RawSpace[]>;
  listMessagesSince(space: string, sinceIso: string, max: number): Promise<RawChatMessage[]>;
  /** RFC 3339 time up to which the calling user has read the space, or null. */
  lastReadTime(space: string): Promise<string | null>;
}

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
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

export function calendarApi(auth: OAuth2Client): CalendarApi {
  const cal = new calendar_v3.Calendar({ auth });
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
