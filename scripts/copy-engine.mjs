// Copia Stockfish 19 lite single-thread (WASM, GPL-3.0) a public/engine/
// para que Vite lo sirva como archivo estático y funcione en GitHub Pages
// sin cabeceras COOP/COEP. También copia el aviso de licencia.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'stockfish', 'bin');
const dst = join(root, 'public', 'engine');
mkdirSync(dst, { recursive: true });

for (const f of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
  const from = join(src, f);
  if (!existsSync(from)) throw new Error(`Falta ${from}. Ejecuta npm install.`);
  copyFileSync(from, join(dst, f));
}
copyFileSync(join(root, 'node_modules', 'stockfish', 'Copying.txt'), join(dst, 'GPL-3.0.txt'));
console.log('Motor copiado a public/engine/ (Stockfish 19 lite single, GPL-3.0)');
