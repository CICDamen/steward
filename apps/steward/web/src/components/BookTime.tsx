import { useEffect, useState } from "react";
import { api } from "../api.js";
import { bookingUrl, minutesText, plannedText, slotText, taskErrorText } from "../tasks.js";
import type { PlannedTime, Slot, Task } from "../types.js";
import { EstimateChips } from "./TaskForm.js";
import { InfoNote } from "./InfoNote.js";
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
/** steward's own planning: a switch for this task, and the times it chose. */
export function PlanForMe({
  task,
  planned,
  today,
  onPlan,
}: {
  task: Task;
  planned: PlannedTime | undefined;
  today: string;
  onPlan: (change: Partial<Task>) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = (change: Partial<Task>) => {
    setBusy(true);
    setErr(null);
    onPlan(change)
      .catch((e: Error) => setErr(taskErrorText(e.message)))
      .finally(() => setBusy(false));
  };
  const { note } = plannedText(planned, today);
  return (
    <div className="plan-for-me">
      {task.blockTime ? (
        <>
          {planned?.blocks.map((b) => {
            const t = slotText(b, today);
            return (
              <p key={b.start}>
                <strong>{t.day}</strong> {t.time}
              </p>
            );
          })}
          {note && <p>{note}.</p>}
          {!planned && <p className="muted">steward is looking for time. It shows up here within a minute.</p>}
          <InfoNote
            label="About moving the time"
            lead={
              <div className="row">
                {planned?.note === "used_up" && (
                  <button type="button" disabled={busy} onClick={() => run({ estimateMinutes: (task.estimateMinutes ?? 0) + 30 })}>
                    Add 30 minutes
                  </button>
                )}
                <button type="button" className="secondary" disabled={busy} onClick={() => run({ blockTime: false })}>
                  Stop planning
                </button>
              </div>
            }
          >
            Drag the event in Google Calendar to choose another time; steward keeps it there. Delete it and steward stops planning this task.
          </InfoNote>
        </>
      ) : (
        <>
          <InfoNote
            label="About planning"
            lead={
              <button type="button" disabled={busy} onClick={() => run({ blockTime: true })}>
                Plan it for me
              </button>
            }
          >
            steward puts a private event in your calendar, {minutesText(task.estimateMinutes ?? 30)} in total, and moves it when a meeting lands on it.
          </InfoNote>
        </>
      )}
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

export function BookTime({
  task,
  today,
  planned,
  onPlan,
  onClose,
}: {
  task: Task;
  today: string;
  planned?: PlannedTime | undefined;
  /** Absent while time blocking is off. */
  onPlan?: ((change: Partial<Task>) => Promise<unknown>) | undefined;
  onClose: () => void;
}) {
  if (onPlan && task.blockTime)
    return (
      <Modal title="Planned time" onClose={onClose}>
        <p>{task.title}</p>
        <PlanForMe task={task} planned={planned} today={today} onPlan={onPlan} />
      </Modal>
    );
  return <PickTime task={task} today={today} planForMe={onPlan && <PlanForMe task={task} planned={planned} today={today} onPlan={onPlan} />} onClose={onClose} />;
}

function PickTime({ task, today, planForMe, onClose }: { task: Task; today: string; planForMe: React.ReactNode; onClose: () => void }) {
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
      {planForMe && (
        <>
          {planForMe}
          <h3>Or pick a time yourself</h3>
        </>
      )}
      <EstimateChips value={minutes} onChange={(m) => setMinutes(m ?? minutes)} />
      {(task.estimateMinutes ?? 0) > 120 && <p className="muted small">This task needs {minutesText(task.estimateMinutes!)}. Book it in parts.</p>}
      <SlotList title={task.title} slots={found?.slots ?? null} failed={failed} today={today} dueDate={task.dueDate} />
      <p className="muted small">Google Calendar opens with the event filled in. Save it there to book it. steward doesn't keep track of it.</p>
    </Modal>
  );
}
