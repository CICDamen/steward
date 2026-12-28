import { AlertIcon, CheckIcon, ToolGlyph } from "../icons.js";
import { toolMeta } from "../types.js";

export type StepState = "running" | "done" | "failed";
export interface Step {
  id: string;
  name: string;
  label: string;
  icon: string;
  state: StepState;
}

const STATE_TEXT: Record<StepState, string> = { running: "in progress", done: "done", failed: "failed" };

/** Live tool calls of the turn being streamed, in call order. Shows identity and outcome only. */
export function ToolSteps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <ul className="steps">
      {steps.map((s) => (
        <li key={s.id} className="step" data-state={s.state}>
          <span className="step-icon">
            <ToolGlyph icon={s.icon} />
          </span>
          <span>{s.label}</span>
          <span className="step-state">
            {s.state === "running" ? <span className="spinner" /> : s.state === "done" ? <CheckIcon /> : <AlertIcon />}
          </span>
          <span className="sr-only">, {STATE_TEXT[s.state]}</span>
        </li>
      ))}
    </ul>
  );
}

/** Compact record of the tools a finished reply used; failed calls are marked. */
export function ToolRow({ tools }: { tools: { name: string; ok: boolean }[] | undefined }) {
  if (!tools?.length) return null;
  return (
    <div className="tool-row">
      {tools.map((t, i) => {
        const meta = toolMeta(t.name);
        const label = `${meta.noun} ${t.ok ? "checked" : "failed"}`;
        return (
          <span key={i} className={t.ok ? undefined : "failed"} role="img" aria-label={label} title={label}>
            <ToolGlyph icon={meta.icon} />
          </span>
        );
      })}
    </div>
  );
}
