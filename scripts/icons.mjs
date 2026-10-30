// Genera los iconos de la app (web/public): un check blanco sobre un cuadrado azul. Sin dependencias.
//   node scripts/icons.mjs

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [47, 111, 214];
// Check en coordenadas 0–1.
const CHECK = [
  [0.28, 0.52],
  [0.44, 0.67],
  [0.73, 0.36],
];
const STROKE = 0.075;

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Cobertura 0–1 del píxel (supermuestreo 4×4). `radius`: esquinas redondeadas (0 = icono «maskable» a sangre). */
function pixel(x, y, size, radius) {
  let bg = 0;
  let fg = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const u = (x + (i + 0.5) / 4) / size;
      const v = (y + (j + 0.5) / 4) / size;
      const cx = Math.max(radius - u, 0, u - (1 - radius));
      const cy = Math.max(radius - v, 0, v - (1 - radius));
      if (radius && Math.hypot(cx, cy) > radius) continue;
      bg++;
      if (Math.min(distToSegment(u, v, CHECK[0], CHECK[1]), distToSegment(u, v, CHECK[1], CHECK[2])) < STROKE) fg++;
    }
  }
  return [bg / 16, fg / 16];
}

function png(size, radius) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const [a, f] = pixel(x, y, size, radius);
      const c = BG.map((v) => Math.round(v + (255 - v) * (a ? f / a : 0)));
      row.set([...c, Math.round(a * 255)], 1 + x * 4);
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const out = new URL('../web/public/', import.meta.url);
writeFileSync(new URL('icon-192.png', out), png(192, 0.22));
writeFileSync(new URL('icon-512.png', out), png(512, 0.22));
writeFileSync(new URL('icon-maskable-512.png', out), png(512, 0));
writeFileSync(
  new URL('icon.svg', out),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="rgb(${BG})"/>` +
    `<polyline points="${CHECK.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')}" fill="none" stroke="#fff" stroke-width="${STROKE * 200}" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`,
);
console.log('Iconos generados en web/public');
