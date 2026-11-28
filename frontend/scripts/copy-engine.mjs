// Copy the Stockfish Lite WASM builds from node_modules into public/stockfish
// (git-ignored build artefacts). Runs before dev, build and e2e tests.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'stockfish', 'bin');
const out = join(root, 'public', 'stockfish');
mkdirSync(out, { recursive: true });
for (const f of [
  'stockfish-19-lite.js',
  'stockfish-19-lite.wasm',
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
]) {
  const to = join(out, f);
  if (!existsSync(to)) copyFileSync(join(src, f), to);
}
