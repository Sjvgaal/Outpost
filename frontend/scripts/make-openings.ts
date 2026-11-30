/**
 * Build src/core/openings-data.json from the Lichess opening names
 * (https://github.com/lichess-org/chess-openings, CC0 1.0: public domain).
 *
 *   mkdir /tmp/openings && cd /tmp/openings
 *   for f in a b c d e; do curl -fsSLO https://raw.githubusercontent.com/lichess-org/chess-openings/master/$f.tsv; done
 *   npx tsx scripts/make-openings.ts /tmp/openings
 *
 * Output: { names: ["B12 Caro-Kann Defense: Advance Variation", …], positions: { <position key>: nameIndex } }.
 * Positions use our normalised keys (core/fen-key.ts), so a game reaching a named
 * position by another move order still finds the name. When two names share a
 * position, the one with the shorter line wins (the more usual name).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { positionKey } from '../src/core/fen-key';
import { parseSanLine, startPosition } from '../src/core/moves';

const dir = process.argv[2];
if (!dir) throw new Error('usage: npx tsx scripts/make-openings.ts <dir with a.tsv … e.tsv>');

const names: string[] = [];
const nameIndex = new Map<string, number>();
const best = new Map<string, { index: number; plies: number }>();

for (const file of readdirSync(dir)
  .filter((f) => /^[a-e]\.tsv$/.test(f))
  .sort()) {
  for (const line of readFileSync(join(dir, file), 'utf8').split('\n').slice(1)) {
    const [eco, name, pgn] = line.split('\t');
    if (!eco || !name || !pgn) continue;
    const { pos, moves } = parseSanLine(startPosition(), pgn);
    const label = `${eco} ${name}`;
    let index = nameIndex.get(label);
    if (index === undefined) {
      index = names.push(label) - 1;
      nameIndex.set(label, index);
    }
    const key = positionKey(pos);
    const prev = best.get(key);
    if (!prev || moves.length < prev.plies) best.set(key, { index, plies: moves.length });
  }
}

const positions = Object.fromEntries([...best].map(([key, { index }]) => [key, index]));
const out = join(import.meta.dirname, '../src/core/openings-data.json');
writeFileSync(out, JSON.stringify({ source: 'lichess-org/chess-openings (CC0-1.0)', names, positions }) + '\n');
console.log(`${names.length} names, ${best.size} positions → ${out}`);
