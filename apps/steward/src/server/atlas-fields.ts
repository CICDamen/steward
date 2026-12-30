// The field comparison of design D4. Atlas gives no change time, so each side is compared with the
// values of the last sync: whichever side differs from them changed. Pure: no database, no Atlas.
import { PRIORITIES, type Priority, type TaskStatus } from "./tasks.js";

export const SYNC_FIELDS = ["title", "notes", "status", "dueDate", "priority"] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];

/** The synced fields in steward's terms. Status is the category, never an Atlas column. */
export interface SyncValues {
  title: string;
  notes: string;
  status: TaskStatus;
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: Priority | null;
}

/**
 * - none: neither side changed.
 * - take_atlas: only Atlas changed.
 * - keep_mine: only mine changed; it still has to be sent.
 * - replace_mine: both changed; Atlas wins and mine is kept as the replaced value.
 */
export type FieldOutcome = "none" | "take_atlas" | "keep_mine" | "replace_mine";

export interface Comparison {
  outcomes: Record<SyncField, FieldOutcome>;
  /** The values steward keeps. */
  task: SyncValues;
  /** The values to store as last synced. A field of mine that is still unsent keeps its old value. */
  synced: SyncValues;
  /** The fields of mine to send to Atlas, with their values. */
  send: Partial<SyncValues>;
  /** My values that an Atlas change won over. */
  replaced: Partial<SyncValues>;
}

/**
 * Compares one task. `atlas` holds only what Atlas told this sync: a field it left out (notes outside
 * `get_task`, a priority steward has no level for) counts as unchanged in Atlas.
 */
export function compareFields(synced: SyncValues, atlas: Partial<SyncValues>, mine: SyncValues): Comparison {
  const outcomes = {} as Record<SyncField, FieldOutcome>;
  const task = { ...mine };
  const nextSynced = { ...synced };
  const send: Partial<SyncValues> = {};
  const replaced: Partial<SyncValues> = {};
  for (const f of SYNC_FIELDS) {
    const theirs = f in atlas ? atlas[f] : synced[f];
    const atlasChanged = theirs !== synced[f];
    const mineChanged = mine[f] !== synced[f];
    if (atlasChanged && mineChanged && theirs === mine[f]) {
      outcomes[f] = "none";
      set(nextSynced, f, theirs);
    } else if (atlasChanged && mineChanged) {
      outcomes[f] = "replace_mine";
      set(replaced, f, mine[f]);
      set(task, f, theirs);
      set(nextSynced, f, theirs);
    } else if (atlasChanged) {
      outcomes[f] = "take_atlas";
      set(task, f, theirs);
      set(nextSynced, f, theirs);
    } else if (mineChanged) {
      outcomes[f] = "keep_mine";
      set(send, f, mine[f]);
    } else {
      outcomes[f] = "none";
    }
  }
  return { outcomes, task, synced: nextSynced, send, replaced };
}

function set<K extends SyncField>(target: Partial<SyncValues>, field: K, value: SyncValues[K] | undefined): void {
  target[field] = value as SyncValues[K];
}

export interface AtlasColumn {
  key: string;
  name: string;
  category: TaskStatus;
}

/** The category of an Atlas status: a board's column key or name, or a category for a task without columns. */
export function statusCategory(status: string, columns: readonly AtlasColumn[]): TaskStatus | undefined {
  const column = columns.find((c) => c.key === status) ?? columns.find((c) => c.name.toLowerCase() === status.toLowerCase());
  if (column) return column.category;
  return (["todo", "in_progress", "done"] as const).find((s) => s === status);
}

/**
 * What a write sends for a new status category. Nothing when the category didn't change, so a task in a
 * custom column stays there. Done closes the task; otherwise the board's first column of that category.
 */
export function statusWrite(
  from: TaskStatus,
  to: TaskStatus,
  columns: readonly AtlasColumn[],
): { done: boolean } | { status: string } | undefined {
  if (from === to) return undefined;
  if (to === "done") return { done: true };
  const column = columns.find((c) => c.category === to);
  if (column) return { status: column.key };
  return from === "done" ? { done: false } : undefined;
}

/** steward's priority for an Atlas priority name; undefined for a level steward doesn't have. */
export function priorityFromAtlas(name: string | null): Priority | null | undefined {
  if (name === null) return null;
  return PRIORITIES.find((p) => p === name.trim().toLowerCase());
}

/** The board's name for a steward priority; undefined when the board has no such level, so it is left out. */
export function priorityToAtlas(priority: Priority | null, boardPriorities: readonly string[]): string | null | undefined {
  if (priority === null) return null;
  return boardPriorities.find((p) => p.trim().toLowerCase() === priority);
}
