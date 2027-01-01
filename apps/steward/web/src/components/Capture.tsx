import { useCallback, useEffect, useRef, useState } from "react";
import { captureTasks } from "../api.js";
import type { Dropped } from "../drop.js";
import { CloseIcon } from "../icons.js";
import { isTypingTarget } from "../shortcuts.js";
import { CAPTURE, type CaptureImage, acceptFiles, base64Of, prepareImage, taskErrorText } from "../tasks.js";
import type { Label, Project, TaskDraft } from "../types.js";
import { DropZone } from "./DropZone.js";
import { Modal, useClosing } from "./Modal.js";
import { TaskFields } from "./TaskForm.js";

/** The input step: text, attached images, and why the last try failed. */
export function CaptureInputView({
  text,
  images,
  error,
  busy,
  onText,
  onFiles,
  onRemoveImage,
  onSubmit,
  onManual,
}: {
  text: string;
  images: CaptureImage[];
  error: string | null;
  busy: boolean;
  onText: (t: string) => void;
  onFiles: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  onSubmit: () => void;
  onManual: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label className="field">
        Notes, a message or an email
        <textarea rows={7} autoFocus maxLength={CAPTURE.textChars} value={text} disabled={busy} onChange={(e) => onText(e.target.value)} />
      </label>
      {images.length > 0 && (
        <ul className="capture-images">
          {images.map((i) => (
            <li key={i.id}>
              <img src={i.dataUrl} alt={i.name} />
              <button type="button" className="icon-btn" aria-label={`Remove ${i.name}`} disabled={busy} onClick={() => onRemoveImage(i.id)}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <DropZone title={images.length > 0 ? "Drag more images or text here" : "Drag images or text here"} disabled={busy} onFiles={onFiles} />
      <p className="muted small">Up to {CAPTURE.images} images. You can also paste them. Nothing is kept until you save the tasks.</p>
      {error && (
        <div className="notice" role="alert">
          <p>{error}</p>
          <button type="button" className="link" onClick={onManual}>
            Add a task by hand
          </button>
        </div>
      )}
      <div className="modal-actions">
        <button type="submit" disabled={busy || (!text.trim() && images.length === 0)}>
          {busy ? "Reading…" : "Make tasks"}
        </button>
      </div>
    </form>
  );
}

const TEXT_CUT = "The text was cut at 20,000 characters, the limit.";

export type ReviewDraft = TaskDraft & { key: string };

/** The review step: every draft editable, nothing stored until I save. */
export function CaptureReview({
  drafts,
  projects,
  labels,
  error,
  busy,
  onChange,
  onSave,
  onBack,
}: {
  drafts: ReviewDraft[];
  projects: Project[];
  labels: Label[];
  error: string | null;
  busy: boolean;
  onChange: (drafts: ReviewDraft[]) => void;
  onSave: () => void;
  onBack: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      {drafts.length === 0 ? (
        <p>No tasks were found.</p>
      ) : (
        <>
          <p className="muted small">Nothing is saved until you press Save.</p>
          <ul className="draft-review">
            {drafts.map((d) => (
              <li key={d.key}>
                <TaskFields suggested value={d} projects={projects} labels={labels} onChange={(next) => onChange(drafts.map((x) => (x.key === d.key ? next : x)))} />
                <div className="drop">
                  <button type="button" className="link" aria-label={`Remove ${d.title}`} onClick={() => onChange(drafts.filter((x) => x.key !== d.key))}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onBack}>
          Back
        </button>
        {drafts.length > 0 && (
          <button type="submit" disabled={busy}>
            {drafts.length === 1 ? "Save task" : `Save ${drafts.length} tasks`}
          </button>
        )}
      </div>
    </form>
  );
}

/** The capture box. Its input lives only here, so a failed run keeps it and closing drops it. */
export function CaptureDialog({
  initial,
  projects,
  labels,
  onSave,
  onManual,
  onClose,
}: {
  initial: { text: string; files: File[] };
  projects: Project[];
  labels: Label[];
  onSave: (drafts: TaskDraft[]) => Promise<void>;
  onManual: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial.text.slice(0, CAPTURE.textChars));
  const [images, setImages] = useState<CaptureImage[]>([]);
  const [drafts, setDrafts] = useState<ReviewDraft[] | null>(null);
  const [error, setError] = useState<string | null>(initial.text.length > CAPTURE.textChars ? TEXT_CUT : null);
  const [busy, setBusy] = useState(false);
  const run = useRef<AbortController | null>(null);
  const count = useRef(0);

  const addFiles = useCallback(async (files: File[]) => {
    const { accepted, error: refused } = acceptFiles(files, count.current);
    // Reserve the places first: two pastes in a row must not pass the limit together.
    count.current += accepted.length;
    if (files.length > 0) setError(refused);
    for (const f of accepted) {
      try {
        const image = await prepareImage(f);
        setImages((list) => [...list, image]);
      } catch (e) {
        count.current--;
        setError(taskErrorText((e as Error).message));
      }
    }
  }, []);
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      if (initial.files.length > 0) void addFiles(initial.files);
    }
    return () => run.current?.abort();
  }, [addFiles, initial.files]);

  const addText = (more: string) => {
    const next = text ? `${text}\n${more}` : more;
    setText(next.slice(0, CAPTURE.textChars));
    if (next.length > CAPTURE.textChars) setError(TEXT_CUT);
  };
  const addDropped = (d: Dropped) => {
    if (d.files.length > 0) void addFiles(d.files);
    else addText(d.text);
  };
  const submit = () => {
    const abort = new AbortController();
    run.current = abort;
    setBusy(true);
    setError(null);
    captureTasks(
      text,
      images.map((i) => base64Of(i.dataUrl)),
      abort.signal,
    )
      .then((d) => setDrafts(d.map((x) => ({ ...x, key: crypto.randomUUID() }))))
      .catch((e: Error) => !abort.signal.aborted && setError(e.message))
      .finally(() => setBusy(false));
  };
  // Asking before closing happens first; only then does the dialog animate away.
  const leave = useClosing(onClose);
  const save = () => {
    setBusy(true);
    setError(null);
    onSave(drafts!.map(({ key: _key, ...d }) => d)).then(leave.close, (e: Error) => {
      setError(taskErrorText(e.message));
      setBusy(false);
    });
  };
  const close = () => {
    const work = drafts ? drafts.length > 0 : text.trim() !== "" || images.length > 0;
    if (!work || confirm("Close without saving? Nothing here is kept.")) leave.close();
  };

  return (
    <Modal title={drafts ? "Check the tasks" : "Make tasks from text or images"} onClose={close} closing={leave.closing} onDropped={drafts || busy ? undefined : addDropped} fullScreen>
      {drafts ? (
        <CaptureReview drafts={drafts} projects={projects} labels={labels} error={error} busy={busy} onChange={setDrafts} onSave={save} onBack={() => (setDrafts(null), setError(null))} />
      ) : (
        <div
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (busy) return;
            if (files.length > 0) {
              e.preventDefault();
              void addFiles(files);
            } else if (!isTypingTarget(document.activeElement, false)) {
              const pasted = e.clipboardData.getData("text/plain");
              addText(pasted);
            }
          }}
        >
          <CaptureInputView
            text={text}
            images={images}
            error={error}
            busy={busy}
            onText={setText}
            onFiles={(f) => void addFiles(f)}
            onRemoveImage={(id) => {
              count.current--;
              setImages((list) => list.filter((i) => i.id !== id));
            }}
            onSubmit={submit}
            onManual={onManual}
          />
        </div>
      )}
    </Modal>
  );
}
