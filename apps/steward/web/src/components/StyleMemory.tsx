import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { setPendingRules } from "../style-pending.js";
import type { StyleExample, StyleMemory, StyleProposal, StyleRule } from "../types.js";
import { Count } from "./BriefView.js";
import { LiveDraftsTabs } from "./DraftsTabs.js";
import { LargeTitle } from "../topbar.js";
import { Skeleton } from "./Skeleton.js";

const SOURCE: Record<StyleRule["source"], string> = {
  manual: "added by you",
  feedback: "from your feedback on a draft",
  proposal: "proposal you accepted",
};

export interface StyleActions {
  addRule: (text: string) => Promise<void>;
  updateRule: (id: number, text: string) => Promise<void>;
  deleteRule: (id: number) => Promise<void>;
  deleteExample: (id: number) => Promise<void>;
  accept: (id: number, text?: string) => Promise<void>;
  reject: (id: number) => Promise<void>;
}

function TextForm({ initial = "", label, submit, onDone }: { initial?: string; label: string; submit: (t: string) => Promise<void>; onDone?: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="feedback"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        void submit(text.trim())
          .then(() => {
            setText(initial ? text : "");
            onDone?.();
          })
          .finally(() => setBusy(false));
      }}
    >
      <input aria-label={label} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="secondary" disabled={!text.trim() || busy}>
        {label}
      </button>
    </form>
  );
}

function RuleItem({ rule, actions }: { rule: StyleRule; actions: StyleActions }) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="rule">
      {editing ? (
        <TextForm initial={rule.text} label="Save rule" submit={(t) => actions.updateRule(rule.id, t)} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div>{rule.text}</div>
          <div className="muted rule-source">{SOURCE[rule.source]}</div>
          <div className="row">
            <button type="button" className="link" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button type="button" className="link" onClick={() => void actions.deleteRule(rule.id)}>
              Delete
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function ProposalItem({ proposal, actions }: { proposal: StyleProposal; actions: StyleActions }) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="rule">
      {editing ? (
        <TextForm initial={proposal.text} label="Accept edited rule" submit={(t) => actions.accept(proposal.id, t)} />
      ) : (
        <>
          <div>{proposal.text}</div>
          <div className="row">
            <button type="button" className="secondary" onClick={() => void actions.accept(proposal.id)}>
              Accept
            </button>
            <button type="button" className="link" onClick={() => setEditing(true)}>
              Edit, then accept
            </button>
            <button type="button" className="link" onClick={() => void actions.reject(proposal.id)}>
              Reject
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function ExampleItem({ example, actions }: { example: StyleExample; actions: StyleActions }) {
  return (
    <li className="example">
      <div className="example-pair">
        <div>
          <div className="muted">steward's draft</div>
          <pre>{example.draft}</pre>
        </div>
        <div>
          <div className="muted">What you sent</div>
          <pre>{example.sent}</pre>
        </div>
      </div>
      <button type="button" className="link" onClick={() => void actions.deleteExample(example.id)}>
        Delete example
      </button>
    </li>
  );
}

/** The style memory screen: proposals waiting for a decision, rules, and example pairs. */
export function StyleMemoryView({ memory, actions }: { memory: StyleMemory; actions: StyleActions }) {
  return (
    <div className="brief style-memory">
      <div className="brief-head">
        <LargeTitle>Writing style</LargeTitle>
        <p className="brief-generated">What steward follows when it drafts replies for you.</p>
      </div>
      {memory.proposals.length > 0 && (
        <section className="brief-section">
          <h3>
            Proposed rules <Count n={memory.proposals.length} />
          </h3>
          <p className="brief-empty">Learned from drafts you edited before sending. Not used until you accept them.</p>
          <ul className="rule-list">
            {memory.proposals.map((p) => (
              <ProposalItem key={p.id} proposal={p} actions={actions} />
            ))}
          </ul>
        </section>
      )}
      <section className="brief-section">
        <h3>
          Rules <Count n={memory.rules.length} />
        </h3>
        {memory.rules.length === 0 ? (
          <p className="brief-empty">No rules yet. Add one, or give feedback on a draft.</p>
        ) : (
          <ul className="rule-list">
            {memory.rules.map((r) => (
              <RuleItem key={r.id} rule={r} actions={actions} />
            ))}
          </ul>
        )}
        <TextForm label="Add rule" submit={actions.addRule} />
      </section>
      <section className="brief-section">
        <h3>
          Examples <Count n={memory.examples.length} />
        </h3>
        {memory.examples.length === 0 ? (
          <p className="brief-empty">No examples yet. They appear when you edit a steward draft before sending it.</p>
        ) : (
          <ul className="example-list">
            {memory.examples.map((e) => (
              <ExampleItem key={e.id} example={e} actions={actions} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function StylePage() {
  const [memory, setMemory] = useState<StyleMemory | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api
      .style()
      .then((m) => (setMemory(m), setPendingRules(m.proposals.length), setErr(null)))
      .catch(() => setErr("Writing style could not be loaded."));
  }, []);
  useEffect(load, [load]);
  const act = (fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
    } catch {
      setErr("That change wasn't saved. Try again.");
    }
    load();
  };
  const actions: StyleActions = {
    addRule: (t) => act(() => api.addRule(t))(),
    updateRule: (id, t) => act(() => api.updateRule(id, t))(),
    deleteRule: (id) => act(() => api.deleteRule(id))(),
    deleteExample: (id) => act(() => api.deleteExample(id))(),
    accept: (id, t) => act(() => api.acceptProposal(id, t))(),
    reject: (id) => act(() => api.rejectProposal(id))(),
  };
  return (
    <div className="page">
      <LiveDraftsTabs current="style" />
      {err && (
        <p className="notice" role="alert">
          {err}
        </p>
      )}
      {memory ? <StyleMemoryView memory={memory} actions={actions} /> : !err && <Skeleton kind="list" />}
    </div>
  );
}
