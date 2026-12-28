import { Fragment, type ReactNode } from "react";

/**
 * Renders the small markdown subset the model writes in replies: paragraphs, headings, bullet and
 * numbered lists (nested by indentation), fenced code, **bold**, *italic*, `code` and http(s) links.
 * Output is React elements only, never raw HTML. Unclosed markers stay literal, so text that is
 * still streaming renders as typed.
 */
export function Markdown({ text }: { text: string }) {
  return <>{blocks(text)}</>;
}

const LIST_ITEM = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
const FENCE = /^\s*```/;

interface Item {
  depth: number;
  ordered: boolean;
  text: string;
}

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let para: string[] = [];
  let items: (Item & { indent: number })[] = [];

  const flushPara = () => {
    if (para.length) out.push(<p key={out.length}>{joinLines(para)}</p>);
    para = [];
  };
  const flushList = () => {
    if (items.length) {
      const base = Math.min(...items.map((i) => i.indent));
      const levels = [...new Set(items.map((i) => i.indent))].sort((a, b) => a - b);
      const tree = items.map((i) => ({ ...i, depth: levels.indexOf(i.indent) - levels.indexOf(base) }));
      out.push(<Fragment key={out.length}>{list(tree, 0, 0).node}</Fragment>);
    }
    items = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      flushPara();
      flushList();
      const code: string[] = [];
      while (++i < lines.length && !FENCE.test(lines[i]!)) code.push(lines[i]!);
      out.push(
        <pre key={out.length}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      flushPara();
      items.push({ indent: li[1]!.replace(/\t/g, "  ").length, ordered: /\d/.test(li[2]!), text: li[3]!, depth: 0 });
      continue;
    }
    if (items.length && /^\s+\S/.test(line)) {
      items[items.length - 1]!.text += ` ${line.trim()}`;
      continue;
    }
    flushList();
    const h = HEADING.exec(line);
    if (h) {
      flushPara();
      out.push(
        <p key={out.length} className="md-heading">
          <strong>{inline(h[1]!)}</strong>
        </p>,
      );
      continue;
    }
    para.push(line);
  }
  flushPara();
  flushList();
  return out;
}

/** Builds nested lists from items[start..] at `depth`; returns the node and the next unread index. */
function list(items: Item[], start: number, depth: number): { node: ReactNode; next: number } {
  const children: ReactNode[] = [];
  const ordered = items[start]!.ordered;
  let i = start;
  while (i < items.length && items[i]!.depth >= depth) {
    const item = items[i]!;
    if (item.depth > depth) {
      // Deeper item with no parent at this depth: nest it under the previous item, or open a bare level.
      const sub = list(items, i, item.depth);
      children.push(<li key={children.length}>{sub.node}</li>);
      i = sub.next;
      continue;
    }
    i++;
    let nested: ReactNode = null;
    if (i < items.length && items[i]!.depth > depth) {
      const sub = list(items, i, items[i]!.depth);
      nested = sub.node;
      i = sub.next;
    }
    children.push(
      <li key={children.length}>
        {inline(item.text)}
        {nested}
      </li>,
    );
  }
  return { node: ordered ? <ol>{children}</ol> : <ul>{children}</ul>, next: i };
}

function joinLines(lines: string[]): ReactNode[] {
  return lines.flatMap((l, i) => (i === 0 ? [<Fragment key={i}>{inline(l)}</Fragment>] : [<br key={`b${i}`} />, <Fragment key={i}>{inline(l)}</Fragment>]));
}

const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(?<![\w*])\*(?!\s)([^*]+?)(?<!\s)\*(?![\w*])/g;

export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index;
    if (at > last) out.push(text.slice(last, at));
    const [, code, bold, bold2, label, href, em] = m;
    const key = out.length;
    if (code !== undefined) out.push(<code key={key}>{code}</code>);
    else if (bold !== undefined || bold2 !== undefined) out.push(<strong key={key}>{inline(bold ?? bold2!)}</strong>);
    else if (label !== undefined)
      out.push(
        <a key={key} href={href} target="_blank" rel="noopener noreferrer">
          {inline(label)}
        </a>,
      );
    else out.push(<em key={key}>{inline(em!)}</em>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
