import { useRef } from "react";
import { IMAGE_TYPES } from "../tasks.js";

/** Shows where to drop things, and opens the file picker when pressed. The dialog around it takes the drop itself. */
export function DropZone({ title, disabled = false, onFiles }: { title: string; disabled?: boolean; onFiles: (files: File[]) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept={IMAGE_TYPES.join(",")}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <button type="button" className="drop-zone" disabled={disabled} onClick={() => picker.current?.click()}>
        <strong className="with-mouse">{title}</strong>
        <span className="with-mouse">or click to choose an image</span>
        <strong className="with-touch">Add a photo or screenshot</strong>
      </button>
    </>
  );
}
