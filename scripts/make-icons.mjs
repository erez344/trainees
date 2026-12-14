// Generates the app icons (PNG + SVG) with no external dependencies.
// Design: a deep slate-green tile with a light check-in ring.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BG = [0x2f, 0x4f, 0x46];
const FG = [0xf3, 0xf2, 0xef];

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

// Shapes in a unit square; `s` scales the drawing around the centre (maskable icons need a safe zone).
function shapesDistance(x, y, s) {
  const cx = 0.5, cy = 0.5;
  const px = (x - cx) / s, py = (y - cy) / s;
  const r = Math.hypot(px, py);
  const ring = Math.abs(r - 0.29) - 0.03;
  const seg = (ax, ay, bx, by, w) => {
    const vx = bx - ax, vy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) - w;
  };
  // A check mark inside the ring ("was here").
  const hand1 = seg(-0.12, 0.0, -0.035, 0.085, 0.032);
  const hand2 = seg(-0.035, 0.085, 0.135, -0.085, 0.032);
  return Math.min(ring, hand1, hand2) * s;
}

function render(size, s) {
  const row = size * 4 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < size; x++) {
      const d = shapesDistance((x + 0.5) / size, (y + 0.5) / size, s);
      const a = Math.max(0, Math.min(1, 0.5 - d * size));
      const o = y * row + 1 + x * 4;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(BG[i] * (1 - a) + FG[i] * a);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public', { recursive: true });
writeFileSync('public/apple-touch-icon.png', render(180, 1));
writeFileSync('public/icon-192.png', render(192, 1));
writeFileSync('public/icon-512.png', render(512, 1));
writeFileSync('public/icon-maskable-512.png', render(512, 0.8));

const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
writeFileSync(
  'public/favicon.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="${hex(BG)}"/>
  <g fill="none" stroke="${hex(FG)}" stroke-linecap="round">
    <circle cx="50" cy="50" r="29" stroke-width="6"/>
    <path d="M38 50l8.5 8.5 17-17" stroke-width="6.4" stroke-linejoin="round"/>
  </g>
</svg>
`,
);
console.log('icons written to public/');
