// Genera los iconos PNG de Chess Cross con Node puro (sin dependencias),
// para no subir binarios al repositorio: se crean en cada build (local y CI).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

// --- Codificador PNG mínimo (RGBA, filtro 0 por fila) ---
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Dibujo: fondo ciruela, tablero 4x4 marfil/naranja y cruz naranja ---
const PLUM = [74, 37, 69, 255];
const CREAM = [247, 241, 229, 255];
const ORANGE = [217, 119, 6, 255];
const DARK = [43, 24, 40, 255];

function draw(size, maskable) {
  const px = Buffer.alloc(size * size * 4);
  const set = (x, y, [r, g, b, a]) => {
    const i = (y * size + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  };
  const margin = Math.round(size * (maskable ? 0.19 : 0.11));
  const board = size - margin * 2;
  const cell = board / 4;
  const crossHalf = size * 0.045; // semigrosor de la cruz
  const crossLen = size * 0.30; // semilongitud de la cruz
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let color = PLUM;
      const bx = x - margin;
      const by = y - margin;
      if (bx >= 0 && by >= 0 && bx < board && by < board) {
        const light = (Math.floor(bx / cell) + Math.floor(by / cell)) % 2 === 0;
        color = light ? CREAM : DARK;
      }
      const inCross =
        (Math.abs(x - c) <= crossHalf && Math.abs(y - c) <= crossLen) ||
        (Math.abs(y - c) <= crossHalf && Math.abs(x - c) <= crossLen);
      if (inCross) color = ORANGE;
      set(x, y, color);
    }
  }
  return encodePng(size, px);
}

writeFileSync(join(outDir, 'icon-192.png'), draw(192, false));
writeFileSync(join(outDir, 'icon-512.png'), draw(512, false));
writeFileSync(join(outDir, 'icon-maskable-512.png'), draw(512, true));
console.log('Iconos generados en public/icons/ (192, 512, maskable)');
