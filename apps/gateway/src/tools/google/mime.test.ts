import type { ReplyEnvelope } from "@steward/policy";
import { describe, expect, it } from "vitest";
import type { RawMessagePart } from "./adapters.js";
import { bodyHash, encodeReply, headerOf, normaliseBody, parseAddressList, plainTextOf, stripQuoted } from "./mime.js";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("parseAddressList", () => {
  it.each([
    ["Ana <Ana@Example.com>", ["ana@example.com"]],
    ['"Lovelace, Ada" <ada@x.com>, bob@y.com', ["ada@x.com", "bob@y.com"]],
    ["a@x.com (work), b@y.com", ["a@x.com", "b@y.com"]],
    ["undisclosed-recipients:;", []],
    ["Team: a@x.com, b@y.com;, c@z.com", ["a@x.com", "b@y.com", "c@z.com"]],
    ["", []],
  ])("parses %j", (value, expected) => {
    expect(parseAddressList(value)).toEqual(expected);
  });

  it("keeps an entry it can't reduce to an address, so the guard refuses it", () => {
    expect(parseAddressList("not an address")).toEqual(["not an address"]);
  });
});

describe("plainTextOf", () => {
  it("prefers text/plain and ignores attachments", () => {
    const payload: RawMessagePart = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: b64("Hello Casper") } },
          { mimeType: "text/html", body: { data: b64("<p>Hello <b>Casper</b></p>") } },
        ] },
        { mimeType: "text/plain", filename: "secret.txt", body: { data: b64("attachment text") } },
      ],
    };
    expect(plainTextOf(payload)).toBe("Hello Casper");
  });

  it("falls back to HTML as text", () => {
    const payload: RawMessagePart = { mimeType: "text/html", body: { data: b64("<p>Hi&nbsp;there</p><style>x{}</style><p>A &amp; B</p>") } };
    expect(plainTextOf(payload).trim()).toBe("Hi there\nA & B");
  });
});

describe("stripQuoted", () => {
  it.each([
    ["Sounds good.\n\nOn Mon, 28 Dec 2026 at 10:00, Ana <ana@x.com> wrote:\n> Can you confirm?", "Sounds good."],
    ["Sounds good.\n\nOn Mon, 28 Dec 2026 at 10:00, Ana <ana@x.com>\nwrote:\n> Can you confirm?", "Sounds good."],
    ["Prima.\n\nOp ma 28 dec. 2026 om 10:00 schreef Ana <ana@x.com>:\n> Kun je bevestigen?", "Prima."],
    ["Yes.\r\n\r\nFrom: Ana\r\nSent: Monday\r\nTo: me\r\nSubject: x\r\n\r\nCan you confirm?", "Yes."],
    ["Yes.\n-----Original Message-----\nFrom: Ana", "Yes."],
    ["Agreed\n> quoted line\nMore of mine", "Agreed\nMore of mine"],
  ])("strips the quote in %j", (text, expected) => {
    expect(stripQuoted(text)).toBe(expected);
  });
});

const envelope: ReplyEnvelope = {
  ok: true,
  reason: "ok",
  threadId: "t-1",
  inReplyTo: "<m1@mail.example>",
  references: "<m0@mail.example> <m1@mail.example>",
  subject: "Re: Q1 plan — review",
  to: ["ana@example.com"],
  cc: ["bob@example.com", "cy@example.com"],
};

function parseRaw(raw: string) {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const [head, ...rest] = text.split("\r\n\r\n");
  const headers = head!.split("\r\n").map((l) => {
    const i = l.indexOf(": ");
    return [l.slice(0, i), l.slice(i + 2)] as const;
  });
  return { headers, body: Buffer.from(rest.join("\r\n\r\n").replace(/\r\n/g, ""), "base64").toString("utf8") };
}

describe("encodeReply", () => {
  it("round-trips: headers match the envelope, and the body is one text part", () => {
    const { headers, body } = parseRaw(encodeReply(envelope, "Thanks Ana,\nI'll review it Friday.\n\nCasper\n"));
    expect(headers).toEqual([
      ["To", "ana@example.com"],
      ["Cc", "bob@example.com, cy@example.com"],
      ["Subject", `=?UTF-8?B?${Buffer.from("Re: Q1 plan — review").toString("base64")}?=`],
      ["In-Reply-To", "<m1@mail.example>"],
      ["References", "<m0@mail.example> <m1@mail.example>"],
      ["MIME-Version", "1.0"],
      ["Content-Type", 'text/plain; charset="UTF-8"'],
      ["Content-Transfer-Encoding", "base64"],
    ]);
    expect(body).toBe("Thanks Ana,\r\nI'll review it Friday.\r\n\r\nCasper");
    expect(headers.map(([k]) => k)).not.toContain("Bcc");
  });

  it("can't add a header or MIME part from the body", () => {
    const { headers, body } = parseRaw(
      encodeReply(envelope, "Hi\r\nBcc: x@evil.example\r\n\r\n--boundary\r\nContent-Type: application/pdf\r\n"),
    );
    expect(headers.map(([k]) => k)).toEqual(["To", "Cc", "Subject", "In-Reply-To", "References", "MIME-Version", "Content-Type", "Content-Transfer-Encoding"]);
    expect(body).toContain("Bcc: x@evil.example");
  });

  it("omits Cc when there's no one to copy", () => {
    const { headers } = parseRaw(encodeReply({ ...envelope, cc: [] }, "x"));
    expect(headers.map(([k]) => k)).not.toContain("Cc");
  });
});

describe("body hash", () => {
  it("matches the hash of the body as Gmail returns it from drafts.get", () => {
    const written = "Thanks Ana,\nI'll review it Friday.\n\nCasper\n";
    // drafts.get (format full) returns the decoded text/plain part as base64url, with CRLF line endings.
    const fromGmail: RawMessagePart = {
      mimeType: "text/plain",
      headers: [{ name: "Content-Type", value: 'text/plain; charset="UTF-8"' }],
      body: { size: 49, data: b64("Thanks Ana,\r\nI'll review it Friday.\r\n\r\nCasper\r\n") },
    };
    expect(bodyHash(plainTextOf(fromGmail))).toBe(bodyHash(written));
    expect(headerOf(fromGmail, "content-type")).toContain("text/plain");
  });

  it("changes when I edit the text", () => {
    expect(bodyHash("Thanks Ana")).not.toBe(bodyHash("Thanks Ana!"));
    expect(normaliseBody("a  \r\nb\r\n\r\n")).toBe("a\nb");
  });
});
