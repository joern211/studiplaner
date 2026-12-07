// Erzeugt die App-Icons (PNG + SVG) ohne externe Abhängigkeiten.
// Aufruf: node tools/make-icons.js
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'icons');
mkdirSync(OUT, { recursive: true });

const BG = [11, 16, 32], CARD = [232, 236, 248], HEAD = [124, 155, 255], RING = [154, 165, 196], CHECK = [47, 95, 214], DOT = [245, 181, 91];

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Farbe an Punkt (u, v) in Einheitskoordinaten; null = transparent. */
function shade(u, v, maskable) {
  if (!maskable && !inRoundRect(u, v, 0, 0, 1, 1, 0.22)) return null;
  // Inhalt bei maskierbaren Icons in die sichere Zone (80 %) skalieren
  const s = maskable ? 0.78 : 1;
  const x = (u - 0.5) / s + 0.5, y = (v - 0.5) / s + 0.5;
  let c = BG;
  if (inRoundRect(x, y, 0.33, 0.16, 0.39, 0.32, 0.03) || inRoundRect(x, y, 0.61, 0.16, 0.67, 0.32, 0.03)) return RING;
  if (inRoundRect(x, y, 0.2, 0.24, 0.8, 0.82, 0.08)) {
    c = y < 0.38 ? HEAD : CARD;
    const d = Math.min(distSeg(x, y, 0.35, 0.6, 0.46, 0.71), distSeg(x, y, 0.46, 0.71, 0.66, 0.5));
    if (d < 0.035) c = CHECK;
    if ((x - 0.7) ** 2 + (y - 0.31) ** 2 < 0.028 ** 2) c = DOT;
  }
  return c;
}

function render(size, maskable) {
  const ss = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sj = 0; sj < ss; sj++) for (let si = 0; si < ss; si++) {
      const c = shade((i + (si + 0.5) / ss) / size, (j + (sj + 0.5) / ss) / size, maskable);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = (j * size + i) * 4, n = ss * ss;
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round((255 * a) / n);
  }
  return png(size, size, px);
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync(join(OUT, 'icon-192.png'), render(192, false));
writeFileSync(join(OUT, 'icon-512.png'), render(512, false));
writeFileSync(join(OUT, 'icon-maskable-512.png'), render(512, true));
// iOS rundet selbst ab: volles Quadrat ohne Transparenz
writeFileSync(join(OUT, 'apple-touch-icon.png'), render(180, true));

const rgb = (c) => `rgb(${c.join(',')})`;
writeFileSync(join(OUT, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<rect width="100" height="100" rx="22" fill="${rgb(BG)}"/>
<rect x="20" y="24" width="60" height="58" rx="8" fill="${rgb(CARD)}"/>
<path d="M20 32a8 8 0 0 1 8-8h44a8 8 0 0 1 8 8v6H20z" fill="${rgb(HEAD)}"/>
<rect x="33" y="16" width="6" height="16" rx="3" fill="${rgb(RING)}"/><rect x="61" y="16" width="6" height="16" rx="3" fill="${rgb(RING)}"/>
<circle cx="70" cy="31" r="2.8" fill="${rgb(DOT)}"/>
<path d="M35 60l11 11 20-21" fill="none" stroke="${rgb(CHECK)}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`);
console.log('Icons geschrieben nach', OUT);
