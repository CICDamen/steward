// Shapes returned by the steward API (mirrors src/server).
export type Role = "user" | "assistant" | "brief" | "error";
export interface Thread {
  id: string;
  kind: "chat" | "brief";
  title: string;
  updatedAt: number;
}
export interface Message {
  id: number;
  threadId: string;
  role: Role;
  content: string;
  createdAt: number;
  /** Tools the turn used, in call order (assistant replies only). */
  tools?: { name: string; ok: boolean }[];
}
export type PartOfDay = "morning" | "afternoon" | "evening" | "night";
export interface HomeContext {
  partOfDay: PartOfDay;
  firstName: string | null;
  brief: { status: "ready" | "failed" | "pending"; threadId: string | null };
}
export interface BriefEntry {
  /** YYYY-MM-DD */
  date: string;
  status: "ready" | "failed";
  threadId: string;
}
export interface BriefEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  conflict: boolean;
  declined: boolean;
  free: boolean;
  /** Opens the event in Google Calendar. Not every stored brief has it. */
  link?: string | null;
  /** The task this event is steward's planned time for. Not every stored brief has it. */
  taskId?: string | null;
}
/** A task as the brief shows it. */
export interface BriefTask {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: "low" | "medium" | "high" | "urgent" | null;
  done: boolean;
}
export interface BriefTasks {
  items: BriefTask[];
  /** Qualifying open tasks left out of `items`. */
  more: number;
}
export interface Brief {
  date: string;
  timezone: string;
  generatedAt: string;
  events: BriefEvent[];
  conflicts: { a: string; b: string; aTitle: string; bTitle: string }[];
  firstFreeBlock: { start: string; end: string; minutes: number } | null;
  /** Not every stored brief has links. */
  mail: { sender: string; gist: string; link?: string | null }[];
  chat: { sender: string; space: string; gist: string; link?: string | null }[];
  suggestion: string;
  sourceErrors: ("calendar" | "mail" | "chat")[];
  /** The tasks that needed attention when it was written. Briefs stored before tasks were added have none. */
  tasks?: BriefTasks;
}
export interface ConflictEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  link?: string | null;
}
export interface ConflictPair {
  pairKey: string;
  a: ConflictEvent;
  b: ConflictEvent;
}
export interface Device {
  id: string;
  service: string;
  createdAt: string;
}
export { type ToolIcon, toolMeta } from "@steward/shared/tools";

export interface DraftItem {
  id: number;
  channel: "mail" | "chat";
  threadId: string;
  sender: string;
  subject: string;
  receivedAt: string;
  outcome: "created" | "replaced" | "skipped";
  reason: string;
  link: string | null;
  body: string | null;
  /** What became of a Gmail draft, once steward knows: sent as written, sent edited, replaced by a newer draft, or no longer checked. */
  sentState: "accepted" | "edited" | "superseded" | "expired" | null;
}

export interface DraftRun {
  id: string;
  trigger: "schedule" | "manual";
  startedAt: number;
  finishedAt: number | null;
  status: "running" | "ok" | "failed";
  error: "mail_unreadable" | "model_auth" | "failed" | null;
  chat: "ok" | "unreadable" | "no_self" | "failed" | null;
  items: DraftItem[];
}

/** An earlier run in the drafts page's list. */
export interface DraftRunRow {
  id: string;
  trigger: DraftRun["trigger"];
  startedAt: number;
  status: DraftRun["status"];
  error: DraftRun["error"];
  chat: DraftRun["chat"];
  /** Gmail drafts written. */
  mail: number;
  /** Google Chat replies written. */
  chats: number;
  skipped: number;
}

export interface DraftsLatest {
  enabled: boolean;
  running: boolean;
  run: DraftRun | null;
  /** When the next scheduled run starts, in ms; null while drafting is off. */
  nextRunAt: number | null;
}

export interface StyleRule {
  id: number;
  text: string;
  source: "manual" | "feedback" | "proposal";
  draftItemId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StyleExample {
  id: number;
  draftItemId: number | null;
  draft: string;
  sent: string;
  createdAt: number;
}

export interface StyleProposal {
  id: number;
  text: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: number;
}

export interface StyleMemory {
  rules: StyleRule[];
  examples: StyleExample[];
  proposals: StyleProposal[];
}

export interface Project {
  id: number;
  name: string;
  archived: boolean;
}

export interface Label {
  id: number;
  name: string;
  color: string;
}

/** The fields I can edit on a task; also what a capture suggests. */
export interface TaskDraft {
  title: string;
  notes: string;
  projectId: number | null;
  labelIds: number[];
  /** YYYY-MM-DD */
  dueDate: string | null;
  priority: "low" | "medium" | "high" | "urgent" | null;
  estimateMinutes: number | null;
  /** steward plans calendar time for it. */
  blockTime?: boolean;
}

/** A free time, ISO 8601 in the configured zone. */
export interface Slot {
  start: string;
  end: string;
}

export interface Task extends TaskDraft {
  id: string;
  status: "todo" | "in_progress" | "done";
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
  /** Its link to Atlas: null when it has none, absent while Atlas sync is off. */
  atlas?: AtlasLink | null;
}

export type AtlasError = "auth_expired" | "not_found" | "not_allowed" | "rejected" | "unexpected_result" | "unavailable" | "approval_required";

export interface AtlasLink {
  /** not_synced: a change of mine hasn't reached Atlas. gone: no longer mine in Atlas. */
  state: "synced" | "not_synced" | "gone";
  error: AtlasError | null;
  /** My values that a change in Atlas replaced. */
  replaced: Partial<Pick<Task, "title" | "notes" | "status" | "dueDate" | "priority">>;
  /** On a project board, which the project team sees. */
  board: boolean;
}

/** Null while Atlas sync is off. */
export type AtlasStatus = {
  /** ISO time of the last sync that read Atlas. */
  lastSyncAt: string | null;
  problem: AtlasError | null;
  /** Projects linked to an Atlas project; only their tasks can be shared. */
  linkedProjects: number[];
} | null;

export interface AtlasProject {
  id: string;
  name: string;
  /** The steward project it is linked to. */
  linkedTo: number | null;
}

/** Calendar time steward planned for a task. */
export interface PlannedTime {
  blocks: Slot[];
  note: "late" | "no_slot" | "used_up" | null;
}

/** Why a time-block check couldn't read or change the calendar, when steward could tell. */
export type CalendarFailure = "auth_expired" | "permission_denied" | "rate_limited" | "unavailable" | "gateway_unreachable" | "app_token_missing";

/** Null while time blocking is off. */
export type TimeBlockStatus = { outcome: "ok" | "calendar_error" | "write_error"; reason: CalendarFailure | null; tasks: Record<string, PlannedTime> } | null;
