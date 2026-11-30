/**
 * Opening names for your games (core/openings.ts), with the Lichess name data loaded on
 * first use (it is only needed on My games) and each game named once per session.
 */
import { classifyOpening, type Opening, type OpeningData } from '../core/openings';
import type { GameRecord } from '../core/games';

let data: Promise<OpeningData> | undefined;
const named = new Map<string, Opening>();

export function openingData(): Promise<OpeningData> {
  return (data ??= import('../core/openings-data.json').then((m) => m.default as OpeningData));
}

/** Names for the games, keyed by game id. Yields to the page now and then, so thousands of games don't freeze it. */
export async function nameGames(games: readonly GameRecord[], cancelled = () => false): Promise<Map<string, Opening>> {
  const d = await openingData();
  const out = new Map<string, Opening>();
  let fresh = 0;
  for (const g of games) {
    let o = named.get(g.id);
    if (!o) {
      o = classifyOpening(d, g.moves ? g.moves.split(' ') : []);
      named.set(g.id, o);
      if (++fresh % 300 === 0) {
        await new Promise((r) => setTimeout(r));
        if (cancelled()) return out;
      }
    }
    out.set(g.id, o);
  }
  return out;
}
