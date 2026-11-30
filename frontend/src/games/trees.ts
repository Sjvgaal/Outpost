/**
 * Opening trees for the tree page (core/tree.ts), built in chunks so thousands of games
 * don't freeze the page, and kept for the session (the last few, keyed by what went in).
 */
import { addToTree, newTree, type GameTree } from '../core/tree';
import type { GameRecord } from '../core/games';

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
