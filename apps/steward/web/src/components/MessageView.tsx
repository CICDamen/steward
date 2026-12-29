import { Markdown } from "../markdown.js";
import type { Brief, Message } from "../types.js";
import { BriefView } from "./BriefView.js";
import { ToolRow } from "./ToolSteps.js";

export function MessageView({ m, onRetry }: { m: Message; onRetry?: (() => void) | undefined }) {
  if (m.role === "brief") {
    let brief: Brief | null = null;
    try {
      brief = JSON.parse(m.content) as Brief;
    } catch {
      /* shown as an error below */
    }
    return brief ? <BriefView brief={brief} /> : <div className="msg error">This brief could not be displayed.</div>;
  }
  if (m.role === "assistant" && m.tools?.length) {
    return (
      <div className="reply">
        <div className="msg assistant md">
          <Markdown text={m.content} />
        </div>
        <ToolRow tools={m.tools} />
      </div>
    );
  }
  if (m.role === "assistant")
    return (
      <div className="msg assistant md">
        <Markdown text={m.content} />
      </div>
    );
  return (
    // A message sent in this session (it has a local, negative ID until reload) slides in; history doesn't.
    <div className={`msg ${m.role}${m.id < 0 ? " fresh" : ""}`}>
      {m.content}
      {m.role === "error" && onRetry && (
        <button type="button" className="link" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
