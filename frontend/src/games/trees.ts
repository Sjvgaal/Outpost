/**
 * Opening trees for the tree page (core/tree.ts), built in chunks so thousands of games
 * don't freeze the page, and kept for the session (the last few, keyed by what went in).
 */
import { addToTree, newTree, type GameTree } from '../core/tree';
import { filterGames, otbAccountIds, type GameRecord } from '../core/games';
import type { Side } from '../core/types';
import { prefs } from '../lib/prefs.svelte';
import { myGames } from './my-games.svelte';

const CHUNK = 400;
const KEEP = 6;
const built = new Map<string, GameTree>();

/** The tree of these games; `key` must change whenever the games do. */
export async function buildTree(
  key: string,
  games: readonly GameRecord[],
  cancelled = () => false,
): Promise<GameTree | undefined> {
  const hit = built.get(key);
  if (hit) return hit;
  const tree = newTree();
  for (let i = 0; i < games.length; i += CHUNK) {
    addToTree(tree, games.slice(i, i + CHUNK));
    await new Promise((r) => setTimeout(r));
    if (cancelled()) return undefined;
  }
  built.set(key, tree);
  if (built.size > KEEP) built.delete(built.keys().next().value!);
  return tree;
}

/** The My games filters, as one signature (part of a tree's cache key). */
export function filterSignature(): string {
  const p = prefs.value;
  return [p.gamesSpeeds.join(), p.gamesRatedOnly, p.gamesPeriod, p.gamesFrom, p.gamesSource, myGames.version].join('|');
}

/** Your games as `color`, filtered like My games (online/OTB, speeds, period). */
export async function myFilteredGames(color: Side): Promise<GameRecord[]> {
  const p = prefs.value;
  const [all, accounts] = await Promise.all([myGames.games(color), myGames.accounts()]);
  return filterGames(all, {
    speeds: p.gamesSpeeds,
    ratedOnly: p.gamesRatedOnly,
    period: p.gamesPeriod,
    from: p.gamesFrom,
    source: p.gamesSource,
    otbAccounts: otbAccountIds(accounts),
  });
}

/** The opening tree of your games as `color`, with the My games filters. */
export async function myTree(color: Side, cancelled = () => false): Promise<GameTree | undefined> {
  const sig = `me|${color}|${filterSignature()}`;
  return buildTree(sig, await myFilteredGames(color), cancelled);
}
