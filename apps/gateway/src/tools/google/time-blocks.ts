import type { StewardConfig } from "@steward/config";
import { formatInZone } from "@steward/shared";
import { z } from "zod";
import type { DB } from "../../db.js";
import { defineTool } from "../../registry.js";
import type { CalendarApi, NewEvent, RawEvent } from "./adapters.js";
import { httpStatus, toToolError } from "./errors.js";

/** The private property that marks an event as steward's, with the block's ID as its value. */
export const BLOCK_MARKER = "stewardTimeBlock";

/** The Google event ID of a block. Google accepts `a`–`v` and digits, which the hex of a UUID fits. */
export const eventIdOf = (blockId: string): string => `b10c${blockId.replaceAll("-", "").toLowerCase()}`;

/** Which events steward created. IDs only: no titles or times. */
export function createBlockStore(db: DB, now: () => number = Date.now) {
  const ids = db.prepare("SELECT event_id FROM time_blocks");
  const one = db.prepare("SELECT event_id, placed FROM time_blocks WHERE block_id = ?");
  const byEvent = db.prepare("SELECT block_id FROM time_blocks WHERE event_id = ?");
  const insert = db.prepare("INSERT INTO time_blocks (block_id, event_id, placed, created_at) VALUES (?, ?, 0, ?)");
  const placed = db.prepare("UPDATE time_blocks SET placed = 1 WHERE block_id = ?");
  const remove = db.prepare("DELETE FROM time_blocks WHERE block_id = ?");
  return {
    /** The only events the calendar guard lets steward change. */
    eventIds: (): string[] => (ids.all() as { event_id: string }[]).map((r) => r.event_id),
    get(blockId: string): { eventId: string; placed: boolean } | undefined {
      const r = one.get(blockId) as { event_id: string; placed: number } | undefined;
      return r && { eventId: r.event_id, placed: r.placed === 1 };
    },
    blockOf: (eventId: string): string | null => (byEvent.get(eventId) as { block_id: string } | undefined)?.block_id ?? null,
    add: (blockId: string) => void insert.run(blockId, eventIdOf(blockId), new Date(now()).toISOString()),
    markPlaced: (blockId: string) => void placed.run(blockId),
    /** steward gives the event up: from here on the guard refuses to touch it. */
    forget: (blockId: string) => void remove.run(blockId),
  };
}
export type BlockStore = ReturnType<typeof createBlockStore>;

const blockId = z.uuid();
const instant = z.iso.datetime({ offset: true });
const PutInput = z
  .strictObject({
    blockId,
    taskId: z.uuid(),
    title: z.string().trim().min(1).max(200),
    start: instant,
    end: instant,
  })
  .refine((b) => Date.parse(b.end) > Date.parse(b.start), "end must be after start");

/** Whether an event is still the private, guest-free block steward made. */
function isSteward(e: RawEvent, id: string): boolean {
  return e.extendedProperties?.private?.[BLOCK_MARKER] === id && !e.attendees?.length && !!e.start?.dateTime && !!e.end?.dateTime;
}

/** The event, or null when it was deleted: Google answers a deleted event as `cancelled`, 404 or 410. */
async function readEvent(api: CalendarApi, eventId: string): Promise<RawEvent | null> {
  try {
    const e = await api.getEvent(eventId);
    return e.status === "cancelled" ? null : e;
  } catch (e) {
    if ([404, 410].includes(httpStatus(e) ?? 0)) return null;
    throw toToolError(e);
  }
}

const guarded = async <T>(f: () => Promise<T>): Promise<T> => {
  try {
    return await f();
  } catch (e) {
    throw toToolError(e);
  }
};

/** App-only tools that keep steward's own private events. Everything about the event but its title and time is fixed here. */
export function timeBlockTools(config: StewardConfig, api: CalendarApi, store: BlockStore) {
  const tz = config.timezone;
  const link = (taskId: string) => (config.publicUrl ? `${config.publicUrl.replace(/\/+$/, "")}/tasks?task=${taskId}` : null);
  const times = (e: RawEvent) => ({ start: formatInZone(Date.parse(e.start!.dateTime!), tz), end: formatInZone(Date.parse(e.end!.dateTime!), tz) });

  const put = defineTool({
    name: "time_block_put",
    description: "Creates, moves or renames one of steward's private time blocks on my primary calendar. Never notifies anyone.",
    actionClass: "write_internal",
    untrusted: false,
    audience: "app",
    input: PutInput,
    handler: async (b) => {
      const url = link(b.taskId);
      const moved = { summary: b.title, start: { dateTime: b.start }, end: { dateTime: b.end } };
      const known = store.get(b.blockId);
      const eventId = known?.eventId ?? eventIdOf(b.blockId);
      if (!known) store.add(b.blockId);
      if (!known?.placed) {
        const event: NewEvent = {
          id: eventId,
          ...moved,
          visibility: "private",
          transparency: "opaque",
          description: `Planned by steward.${url ? `\n${url}` : ""}`,
          extendedProperties: { private: { [BLOCK_MARKER]: b.blockId } },
        };
        try {
          await api.createEvent(event);
          store.markPlaced(b.blockId);
          return { outcome: "placed" };
        } catch (e) {
          // 409: an earlier attempt created it and was cut off before it could say so.
          if (httpStatus(e) !== 409) throw toToolError(e);
          store.markPlaced(b.blockId);
        }
      }
      const event = await readEvent(api, eventId);
      if (!event) return { outcome: "deleted" };
      if (!isSteward(event, b.blockId)) return { outcome: "not_steward" };
      const same = event.summary === b.title && Date.parse(event.start!.dateTime!) === Date.parse(b.start) && Date.parse(event.end!.dateTime!) === Date.parse(b.end);
      if (!same) await guarded(() => api.updateEvent(eventId, moved));
      return { outcome: "placed" };
    },
  });

  const remove = defineTool({
    name: "time_block_remove",
    description: "Removes one of steward's own time blocks from my primary calendar. Never notifies anyone.",
    actionClass: "write_internal",
    untrusted: false,
    audience: "app",
    input: z.strictObject({ blockId }),
    handler: async ({ blockId: id }) => {
      const known = store.get(id);
      if (!known) return { outcome: "removed" };
      const event = await readEvent(api, known.eventId);
      if (event && !isSteward(event, id)) {
        store.forget(id);
        return { outcome: "not_steward" };
      }
      if (event) await guarded(() => api.deleteEvent(known.eventId));
      store.forget(id);
      return { outcome: "removed" };
    },
  });

  const state = defineTool({
    name: "time_blocks_state",
    description: "Whether each of steward's time blocks still exists, and when it is.",
    actionClass: "read",
    untrusted: false,
    audience: "app",
    input: z.strictObject({ blockIds: z.array(blockId).max(100) }),
    handler: async ({ blockIds }) => {
      const blocks = [];
      for (const id of blockIds) {
        const known = store.get(id);
        const event = known ? await readEvent(api, known.eventId) : null;
        if (!known?.placed && !event) blocks.push({ blockId: id, state: "absent" });
        else if (!event) blocks.push({ blockId: id, state: "deleted" });
        else if (!isSteward(event, id)) blocks.push({ blockId: id, state: "not_steward" });
        else blocks.push({ blockId: id, state: "active", ...times(event) });
      }
      return { blocks };
    },
  });
  return [put, remove, state];
}
