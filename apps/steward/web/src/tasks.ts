import type { AtlasError, AtlasLink, CalendarFailure, Label, PlannedTime, Project, Slot, Task, TaskDraft, TimeBlockStatus } from "./types.js";
import { isTypingTarget } from "./shortcuts.js";

/** The list's filters, kept in the page's address. */
export interface TaskFilters {
  project: string;
  label: string;
  status: string;
  /** "" groups by when tasks are due, "project" by project. */
  group: string;
}

export const STATUS_LABEL = { todo: "To do", in_progress: "In progress", done: "Done" } as const;
export const PRIORITY_LABEL = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" } as const;
export const LABEL_COLORS = ["gray", "blue", "purple", "green", "red", "orange", "yellow", "teal", "indigo", "pink", "navy", "magenta"] as const;

export function parseFilters(search: string): TaskFilters {
  const q = new URLSearchParams(search);
  const id = (v: string | null) => (v && /^[1-9]\d*$/.test(v) ? v : "");
  const project = q.get("project");
  const status = q.get("status");
  return {
    project: project === "none" ? "none" : id(project),
    label: id(q.get("label")),
    status: status && (status in STATUS_LABEL || status === "gone") ? status : "",
    group: q.get("group") === "project" ? "project" : "",
  };
}

/** The query string for the filters that are set, with its "?", or "" for none. */
export function filterQuery(f: TaskFilters): string {
  const set = Object.entries(f).filter(([, v]) => v !== "") as [string, string][];
  return set.length > 0 ? `?${new URLSearchParams(set).toString()}` : "";
}

export interface TaskGroup {
  key: string;
  name: string;
  tasks: Task[];
}

/** Groups tasks by project in name order, with "No project" last. The order inside a group is the server's. */
export function groupTasks(tasks: readonly Task[], projects: readonly Project[]): TaskGroup[] {
  const groups: TaskGroup[] = [...projects, null].map((p) => ({
    key: String(p?.id ?? "none"),
    name: p?.name ?? "No project",
    tasks: tasks.filter((t) => t.projectId === (p?.id ?? null)),
  }));
  return groups.filter((g) => g.tasks.length > 0);
}

const WHEN = ["Overdue", "Today", "Next 7 days", "Later", "No date"] as const;

/** Groups open tasks by when they are due; done tasks form one group. The order inside a group is the server's. */
export function groupByWhen(tasks: readonly Task[], today: string): TaskGroup[] {
  const when = (t: Task): string => {
    if (t.status === "done") return "Done";
    if (!t.dueDate) return "No date";
    const days = Math.round((utc(t.dueDate) - utc(today)) / DAY);
    return days < 0 ? "Overdue" : days === 0 ? "Today" : days <= 7 ? "Next 7 days" : "Later";
  };
  return [...WHEN, "Done"].map((name) => ({ key: name, name, tasks: tasks.filter((t) => when(t) === name) })).filter((g) => g.tasks.length > 0);
}

const DAY = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** A due date in words. `today` is the server's date in the configured time zone. */
export function dueText(due: string, today: string): { text: string; overdue: boolean } {
  const days = Math.round((utc(due) - utc(today)) / DAY);
  if (days === 0) return { text: "Today", overdue: false };
  if (days === 1) return { text: "Tomorrow", overdue: false };
  const sameYear = due.slice(0, 4) === today.slice(0, 4);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" }).format(utc(due));
  return days < 0 ? { text: `Overdue, ${day}`, overdue: true } : { text: day, overdue: false };
}

export function minutesText(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h > 0 ? `${h} h` : "", m > 0 ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** Google Calendar's new-event page with the title filled in, and the time when a slot is given. Notes stay out of it. */
export function bookingUrl(title: string, slot?: Slot): string {
  const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const q = new URLSearchParams({ action: "TEMPLATE", text: title, ...(slot ? { dates: `${stamp(slot.start)}/${stamp(slot.end)}` } : {}) });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** A slot in words. The times are already in steward's zone. */
export function slotText(slot: Slot, today: string): { date: string; day: string; time: string } {
  const date = slot.start.slice(0, 10);
  return { date, day: dueText(date, today).text, time: `${slot.start.slice(11, 16)}–${slot.end.slice(11, 16)}` };
}

export const emptyDraft = (): TaskDraft => ({ title: "", notes: "", projectId: null, labelIds: [], dueDate: null, priority: null, estimateMinutes: null });

/** Projects to choose from: the active ones, plus the one already chosen. */
export const choosableProjects = (projects: readonly Project[], chosen: number | null) => projects.filter((p) => !p.archived || p.id === chosen);

export const labelsOf = (ids: readonly number[], labels: readonly Label[]) => labels.filter((l) => ids.includes(l.id));

/* Capture */

export const CAPTURE = { images: 5, textChars: 20_000, imageBytes: 5 * 1024 * 1024, maxEdge: 2576 } as const;
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

const ERRORS: Record<string, string> = {
  empty_title: "A task needs a title.",
  empty_name: "A name is needed.",
  name_taken: "That name is taken.",
  unknown_project: "That project no longer exists.",
  unknown_label: "That label no longer exists.",
  not_found: "That no longer exists.",
  not_shareable: "Only a task in a project linked to Atlas can be shared.",
  shared: "A task on an Atlas board stays shared and in its project.",
  linked: "A task linked to Atlas can't be deleted. Mark it done instead.",
  already_linked: "That project or Atlas project is already linked.",
  empty: "Paste some text or an image first.",
  text_too_long: "The text is longer than 20,000 characters.",
  too_many_images: "The limit is 5 images.",
  image_too_large: "An image is larger than 5 MB.",
  unsupported_image: "Only JPEG, PNG, GIF and WebP images work here.",
  unreadable_image: "That image could not be read.",
};
export const taskErrorText = (code: string, fallback = "That wasn't saved. Try again.") => ERRORS[code] ?? fallback;

/** What a paste on the page puts in the capture box, or null when the paste belongs to a field or an open dialog. */
export function pasteForCapture(
  focused: Element | null,
  dialogOpen: boolean,
  data: Pick<DataTransfer, "files" | "getData"> | null,
): { text: string; files: File[] } | null {
  if (!data || isTypingTarget(focused, dialogOpen)) return null;
  const files = [...data.files];
  // A copied image often comes with its file name or HTML as text; the image is what I meant.
  const text = files.length > 0 ? "" : data.getData("text/plain");
  return files.length > 0 || text.trim() ? { text, files } : null;
}

/** Splits picked files into the ones that fit and the error for the rest. */
export function acceptFiles<T extends { type: string }>(files: readonly T[], already: number): { accepted: T[]; error: string | null } {
  const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
  const accepted = images.slice(0, Math.max(0, CAPTURE.images - already));
  const code = images.length > accepted.length ? "too_many_images" : files.length > images.length ? "unsupported_image" : null;
  return { accepted, error: code && taskErrorText(code) };
}

/** Size that fits the model's largest useful edge, keeping the proportions. */
export function fitWithin(width: number, height: number, maxEdge: number = CAPTURE.maxEdge): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface CaptureImage {
  id: string;
  name: string;
  dataUrl: string;
}

const readDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("unreadable_image"));
    r.readAsDataURL(blob);
  });

/** Scales an image down in the browser when it is larger than the model uses, or than the size limit. */
export async function prepareImage(file: File): Promise<CaptureImage> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("unreadable_image");
  });
  const size = fitWithin(bitmap.width, bitmap.height);
  let blob: Blob = file;
  if (size.width !== bitmap.width || size.height !== bitmap.height || file.size > CAPTURE.imageBytes) {
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, size.width, size.height);
    const encode = (type: string) =>
      new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("unreadable_image"))), type, 0.9));
    // PNG keeps screenshot text sharp; JPEG is the fallback when that is too large.
    blob = file.type === "image/jpeg" ? await encode("image/jpeg") : await encode("image/png");
    if (blob.size > CAPTURE.imageBytes) blob = await encode("image/jpeg");
  }
  bitmap.close();
  if (blob.size > CAPTURE.imageBytes) throw new Error("image_too_large");
  return { id: crypto.randomUUID(), name: file.name || "Image", dataUrl: await readDataUrl(blob) };
}

export const base64Of = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(",") + 1);

const NOTES = {
  late: "Doesn't fit before the due date",
  no_slot: "No free time found in the next working days",
  used_up: "Planned time used",
} as const;

/** What steward planned for a task, in words: its next time, how many more there are, and what needs attention. */
export function plannedText(p: PlannedTime | undefined, today: string): { time: string | null; note: string | null } {
  const [next, ...rest] = p?.blocks ?? [];
  const t = next && slotText(next, today);
  return { time: t ? `Planned: ${t.day} ${t.time}${rest.length > 0 ? ` and ${rest.length} more` : ""}` : null, note: p?.note ? NOTES[p.note] : null };
}

/* Atlas */

export const GONE_LABEL = "No longer yours in Atlas";

/** Why Atlas didn't take a change or couldn't be read, and what to do. Tasks keep working in steward meanwhile. */
export const ATLAS_PROBLEM: Record<AtlasError, string> = {
  auth_expired: "Atlas needs a new sign-in. Run auth:atlas on your laptop and update the gateway-atlas Secret. Tasks keep working in steward meanwhile.",
  not_allowed: "Atlas didn't allow the change. Allow AI tools to edit your tasks in Atlas under Settings, Connected apps, then tap Retry.",
  not_found: "Atlas can't find this task, or you can't see it any more.",
  rejected: "Atlas refused the change.",
  unexpected_result: "Atlas answered in a way steward doesn't know, so nothing was changed.",
  unavailable: "Atlas couldn't be reached.",
  approval_required: "The change wasn't sent. Tap Retry to send it.",
};

/** The page's line about Atlas: when it last synced, and what went wrong if the latest sync failed. */
export function atlasSyncText(lastSyncAt: string | null, problem: AtlasError | null, timeZone?: string): string {
  const at = lastSyncAt
    ? new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(new Date(lastSyncAt))
    : null;
  const last = at ? `Last synced with Atlas: ${at}.` : "Not synced with Atlas yet.";
  return problem ? `${ATLAS_PROBLEM[problem]} ${last}` : last;
}

const FIELD_NAME: Record<keyof AtlasLink["replaced"], string> = { title: "title", notes: "notes", status: "status", dueDate: "due date", priority: "priority" };

/** The values of mine a change in Atlas replaced, in words. */
export function replacedText(link: AtlasLink): string[] {
  return (Object.entries(link.replaced) as [keyof AtlasLink["replaced"], unknown][]).map(([field, value]) => {
    const shown =
      value === null || value === "" ? "empty" : field === "status" ? STATUS_LABEL[value as Task["status"]] : field === "priority" ? PRIORITY_LABEL[value as NonNullable<Task["priority"]>] : String(value);
    return `Atlas changed the ${FIELD_NAME[field]}. Yours was: ${shown}`;
  });
}

export const BLOCKS_PROBLEM = {
  calendar_error: "Your calendar couldn't be read, so planned times may be out of date. steward tries again at the next check.",
  write_error: "Some planned times didn't reach your calendar. steward tries again at the next check. If this stays, sign in to Google again.",
} as const;

/** What went wrong with time blocking and what to do, when steward knows why. */
export const BLOCKS_REASON: Record<CalendarFailure, string> = {
  auth_expired: "Google needs a new sign-in, so planned times may be out of date. Run auth:google on your laptop and update the gateway-google Secret.",
  permission_denied: "Google refused access to your calendar, so planned times may be out of date. Run auth:google again to grant access to calendar events.",
  rate_limited: "Google couldn't be reached just now: it is limiting requests. steward tries again at the next check.",
  unavailable: "Google couldn't be reached, so planned times may be out of date. steward tries again at the next check.",
  gateway_unreachable: "steward couldn't reach its gateway, so planned times may be out of date. Check that the gateway is running.",
  app_token_missing: "steward's app token is missing, so it can't check your planned times. Give both pods the same STEWARD_APP_TOKEN and restart them.",
};

/** The Tasks page's line about time blocking, or null when the last check went well. */
export function blocksProblemText(status: TimeBlockStatus): string | null {
  if (!status || status.outcome === "ok") return null;
  return status.reason ? BLOCKS_REASON[status.reason] : BLOCKS_PROBLEM[status.outcome];
}
