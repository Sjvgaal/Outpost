// Draw the app icon (a 4x4 board in the app's green, with a rounded "tile" for
// maskable safe zones) as PNGs without image libraries: raw RGBA + zlib.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const GREEN = [47, 111, 79];
const LIGHT = [240, 217, 181];
const DARK = [181, 136, 99];

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = pixel(x / size, y / size);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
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
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Board of 4x4 squares inside a margin, on a green background. */
const icon = (margin) => (u, v) => {
  if (u < margin || v < margin || u >= 1 - margin || v >= 1 - margin) return GREEN;
  const n = 4;
  const fx = Math.floor(((u - margin) / (1 - 2 * margin)) * n);
  const fy = Math.floor(((v - margin) / (1 - 2 * margin)) * n);
  return (fx + fy) % 2 ? DARK : LIGHT;
};

for (const [name, size, margin] of [
  ['icon-192.png', 192, 0.14],
  ['icon-512.png', 512, 0.14],
  ['maskable-512.png', 512, 0.24],
  ['apple-touch-icon.png', 180, 0.14],
]) {
  writeFileSync(join(out, name), png(size, icon(margin)));
}
console.log('icons written to', out);
