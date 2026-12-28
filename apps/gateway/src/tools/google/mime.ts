import { createHash } from "node:crypto";
import type { ReplyEnvelope } from "@steward/policy";
import type { RawMessagePart } from "./adapters.js";

// Mail parsing and encoding around the proved mail guard. These are trusted components
// (packages/policy/README.md#mail-guard), covered by tests in mime.test.ts.

/** A header's value from a message part, or "" (case-insensitive; the first occurrence). */
export function headerOf(part: RawMessagePart | undefined, name: string): string {
  const lower = name.toLowerCase();
  return part?.headers?.find((h) => h.name?.toLowerCase() === lower)?.value ?? "";
}

/**
 * Bare, lower-cased addresses from an address-list header such as To or Cc. Display names,
 * comments and group syntax are dropped. An entry that isn't a plain address is kept as written,
 * so the mail guard refuses it rather than this parser guessing.
 */
export function parseAddressList(value: string): string[] {
  const entries: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  let comment = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (quoted) {
      current += c;
      if (c === "\\" && i + 1 < value.length) current += value[++i];
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === "(") {
      comment++;
      continue;
    }
    if (c === '"' && comment === 0) quoted = true;
    else if (c === ")" && comment > 0) {
      comment--;
      continue;
    } else if (comment > 0) continue;
    else if (c === "<") angle++;
    else if (c === ">" && angle > 0) angle--;
    else if (angle === 0 && (c === "," || c === ";")) {
      entries.push(current);
      current = "";
      continue;
    } else if (angle === 0 && c === ":") {
      // Group syntax "name: a, b;": drop the group name.
      current = "";
      continue;
    }
    current += c;
  }
  entries.push(current);
  return entries
    .map((e) => {
      const m = /<([^<>]*)>\s*$/.exec(e);
      return (m ? m[1]! : e).trim().toLowerCase();
    })
    .filter((e) => e.length > 0);
}

function decodeData(data: string | null | undefined): string {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function findPart(part: RawMessagePart | undefined, mimeType: string): RawMessagePart | undefined {
  if (!part) return undefined;
  if (part.mimeType === mimeType && !part.filename && part.body?.data) return part;
  for (const p of part.parts ?? []) {
    const found = findPart(p, mimeType);
    if (found) return found;
  }
  return undefined;
}

/** The message's plain text: its text/plain part, or its HTML part as text. Attachments are ignored. */
export function plainTextOf(payload: RawMessagePart | undefined): string {
  const plain = findPart(payload, "text/plain");
  if (plain) return decodeData(plain.body?.data);
  const html = findPart(payload, "text/html");
  return html ? htmlToText(decodeData(html.body?.data)) : "";
}

const ATTRIBUTION = [
  /^On .+wrote:\s*$/,
  /^Op .+ schreef .+:\s*$/,
  /^-{2,}\s*(Original Message|Oorspronkelijk bericht|Forwarded message)\s*-{2,}/i,
  /^_{10,}\s*$/,
];

/** The text a message adds: quoted earlier messages and their attribution lines removed, where detectable. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1] ?? "";
    if (ATTRIBUTION.some((r) => r.test(line))) break;
    // A two-line attribution: "On Mon, 1 Jan 2027 at 10:00, Ana <ana@example.com>" then "wrote:".
    if (/^On .+/.test(line) && /^.*wrote:\s*$/.test(next)) break;
    // An Outlook header block: "From: ..." followed by "Sent:" or "Date:".
    if (/^(From|Van):\s/.test(line) && lines.slice(i + 1, i + 4).some((l) => /^(Sent|Date|Verzonden|Datum):\s/.test(l))) break;
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

/** The body as compared for edits: LF line endings, no trailing whitespace on lines or at the end. */
export function normaliseBody(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trimEnd();
}

export function bodyHash(text: string): string {
  return createHash("sha256").update(normaliseBody(text)).digest("hex");
}

/** RFC 2047 encoded-word for a header value that isn't plain ASCII. */
function encodeWord(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/**
 * The raw (base64url) RFC 5322 message for a reply draft: headers only from the envelope the mail
 * guard built, and one text/plain part whose body is base64-encoded, so body text can't add a
 * header or a MIME part.
 */
export function encodeReply(envelope: ReplyEnvelope, body: string): string {
  const headers = [
    `To: ${envelope.to.join(", ")}`,
    ...(envelope.cc.length > 0 ? [`Cc: ${envelope.cc.join(", ")}`] : []),
    `Subject: ${encodeWord(envelope.subject)}`,
    `In-Reply-To: ${envelope.inReplyTo}`,
    `References: ${envelope.references}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const encoded = Buffer.from(normaliseBody(body).replace(/\n/g, "\r\n"), "utf8").toString("base64");
  const wrapped = encoded.match(/.{1,76}/g)?.join("\r\n") ?? "";
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${wrapped}\r\n`, "utf8").toString("base64url");
}
