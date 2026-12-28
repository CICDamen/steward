import { useEffect, useState } from "react";
import { api } from "../api.js";
import { bookingUrl, minutesText, slotText } from "../tasks.js";
import type { Slot, Task } from "../types.js";
import { EstimateChips } from "./TaskForm.js";
import { Modal } from "./Modal.js";

/** The suggested times, each opening a filled-in event in Google Calendar. `slots` is null while loading. */
export function SlotList({
  title,
  slots,
  failed,
  today,
  dueDate,
}: {
  title: string;
  slots: Slot[] | null;
  failed: boolean;
  today: string;
  dueDate: string | null;
}) {
  const external = { target: "_blank", rel: "noopener noreferrer" } as const;
  if (!failed && slots === null) return <p className="muted">Looking for free time…</p>;
  if (failed || !slots?.length)
    return (
      <>
        <p>{failed ? "Your calendar could not be read." : "No free time of this length was found in the next two weeks."}</p>
        <a className="button secondary" href={bookingUrl(title)} {...external}>
          Pick a time in Google Calendar
        </a>
      </>
    );
  return (
    <ul className="slot-list">
      {slots.map((s) => {
        const t = slotText(s, today);
        return (
          <li key={s.start}>
            <a className="button secondary" href={bookingUrl(title, s)} {...external}>
              <strong>{t.day}</strong> {t.time}
              {/* Every time is too late for an overdue task, so saying it helps nobody. */}
              {dueDate && dueDate >= today && t.date > dueDate && <span className="overdue">after the due date</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Suggests free times for a task. Google Calendar opens with the event filled in, and I save it there. */
export function BookTime({ task, today, onClose }: { task: Task; today: string; onClose: () => void }) {
  // One sitting is at most two hours; a longer task is booked in parts.
  const [minutes, setMinutes] = useState(Math.min(Math.max(task.estimateMinutes ?? 30, 5), 120));
  const [found, setFound] = useState<{ slots: Slot[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFound(null);
    setFailed(false);
    api
      .taskSlots(minutes)
      .then((r) => live && setFound(r))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [minutes]);
  return (
    <Modal title="Book time" onClose={onClose}>
      <p>{task.title}</p>
      <EstimateChips value={minutes} onChange={(m) => setMinutes(m ?? minutes)} />
      {(task.estimateMinutes ?? 0) > 120 && <p className="muted small">This task needs {minutesText(task.estimateMinutes!)}. Book it in parts.</p>}
      <SlotList title={task.title} slots={found?.slots ?? null} failed={failed} today={today} dueDate={task.dueDate} />
      <p className="muted small">Google Calendar opens with the event filled in. Save it there to book it. steward doesn't keep track of it.</p>
    </Modal>
  );
}
