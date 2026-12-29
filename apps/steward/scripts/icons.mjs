// Generates steward's icons (no dependencies): a check mark held between two rails, white on the
// brand's blue-to-violet gradient. It acts, but only inside the rules. One set of shapes, on a
// 100-unit grid, makes both the SVG favicon and the PNGs, drawn with 4×4 supersampling.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const FROM = [0x25, 0x63, 0xeb]; // --accent (#2563eb)
const TO = [0x7c, 0x3a, 0xed]; // --accent-2 (#7c3aed)
const RADIUS = 23; // corner radius of the rounded tile
const STROKE = 7.5;
const RAILS = [
  [[25, 29], [25, 71]],
  [[75, 29], [75, 71]],
];
const CHECK = [[39, 51], [47, 59], [61, 43]];
const SEGMENTS = [...RAILS, [CHECK[0], CHECK[1]], [CHECK[1], CHECK[2]]];

const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

function svg() {
  const rails = RAILS.map(([[x, y1], [, y2]]) => `M${x} ${y1}V${y2}`).join("");
  const check = `M${CHECK.map((p) => p.join(" ")).join("L")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hex(FROM)}"/><stop offset="1" stop-color="${hex(TO)}"/></linearGradient></defs>
  <rect width="100" height="100" rx="${RADIUS}" fill="url(#g)"/>
  <path d="${rails}${check}" fill="none" stroke="#fff" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

const distToSegment = (px, py, [ax, ay], [bx, by]) => {
  const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
};

// Full-bleed icons (maskable, Apple touch) fill the square, since the platform crops them, and
// shrink the mark around the centre to keep it well inside the safe zone.
function png(size, { fullBleed, markScale = 1 }) {
  const SS = 4;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let alpha = 0;
      let mark = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) / size) * 100;
          const v = ((y + (sy + 0.5) / SS) / size) * 100;
          const cx = Math.min(Math.max(u, RADIUS), 100 - RADIUS);
          const cy = Math.min(Math.max(v, RADIUS), 100 - RADIUS);
          if (!fullBleed && Math.hypot(u - cx, v - cy) > RADIUS) continue;
          alpha++;
          const mu = 50 + (u - 50) / markScale;
          const mv = 50 + (v - 50) / markScale;
          if (SEGMENTS.some(([a, b]) => distToSegment(mu, mv, a, b) <= STROKE / 2)) mark++;
        }
      }
      const t = (x + y) / (2 * (size - 1));
      const bg = FROM.map((f, i) => f + (TO[i] - f) * t);
      const k = alpha ? mark / alpha : 0;
      const c = bg.map((b) => Math.round(b + (255 - b) * k));
      raw.set([...c, Math.round((alpha / (SS * SS)) * 255)], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = new URL("../web/public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("icon.svg", out), svg());
for (const [name, size, opts] of [
  ["icon-192.png", 192, { fullBleed: false }],
  ["icon-512.png", 512, { fullBleed: false }],
  ["maskable-512.png", 512, { fullBleed: true, markScale: 0.8 }],
  ["apple-touch-icon.png", 180, { fullBleed: true, markScale: 0.9 }],
]) {
  writeFileSync(new URL(name, out), png(size, opts));
}
