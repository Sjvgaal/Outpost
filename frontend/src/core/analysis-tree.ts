/**
 * Move tree for Analyse mode: variations, promote/delete, PGN in and out.
 * Plain objects (mutated in place) so the UI can bump a version counter.
 */
import { ChildNode, defaultGame, makePgn, parsePgn, startingPosition, type Node, type PgnNodeData } from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import type { Position } from 'chessops/chess';
import { positionFromFen, positionKey, type PositionKey } from './fen-key';
import { moveFromUci, playLegal } from './moves';

export interface TreeNode {
  id: number;
  /** Move leading here (undefined at the root). */
  uci?: string;
  san?: string;
  /** Full FEN (with real move counters). */
  fen: string;
  key: PositionKey;
  comment: string;
  children: TreeNode[];
  parent?: TreeNode;
}

export interface AnalysisTree {
  root: TreeNode;
  nextId: number;
}

function fenOf(pos: Position): string {
  return makeFen(pos.toSetup());
}

export function createTree(startFen: string): AnalysisTree {
  const pos = positionFromFen(startFen);
  return { root: { id: 0, fen: fenOf(pos), key: positionKey(pos), comment: '', children: [] }, nextId: 1 };
}

export function findNode(tree: AnalysisTree, id: number): TreeNode | undefined {
  const stack = [tree.root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.id === id) return n;
    stack.push(...n.children);
  }
  return undefined;
}

/** Nodes from the root to `node` (inclusive). */
export function pathOf(node: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  for (let n: TreeNode | undefined = node; n; n = n.parent) out.unshift(n);
  return out;
}

/** Play a UCI move from `node`; returns the existing child if the move is already there. */
export function addMove(tree: AnalysisTree, node: TreeNode, uci: string): TreeNode | undefined {
  const pos = positionFromFen(node.fen);
  const move = moveFromUci(pos, uci);
  if (!move) return undefined;
  const { pos: next, played } = playLegal(pos, move);
  const existing = node.children.find((c) => c.uci === played.uci);
  if (existing) return existing;
  const child: TreeNode = {
    id: tree.nextId++,
    uci: played.uci,
    san: played.san,
    fen: fenOf(next),
    key: played.to,
    comment: '',
    children: [],
    parent: node,
  };
  node.children.push(child);
  return child;
}

export function addLine(tree: AnalysisTree, node: TreeNode, ucis: readonly string[]): TreeNode {
  let cur = node;
  for (const uci of ucis) {
    const next = addMove(tree, cur, uci);
    if (!next) break;
    cur = next;
  }
  return cur;
}

/** Make the variation containing `node` the main line at every branch point up to the root. */
export function promote(node: TreeNode): void {
  for (let n: TreeNode | undefined = node; n?.parent; n = n.parent) {
    const siblings = n.parent.children;
    const i = siblings.indexOf(n);
    if (i > 0) {
      siblings.splice(i, 1);
      siblings.unshift(n);
    }
  }
}

/** Delete `node` and its subtree; returns the parent (or undefined for the root). */
export function deleteNode(node: TreeNode): TreeNode | undefined {
  const parent = node.parent;
  if (!parent) return undefined;
  parent.children = parent.children.filter((c) => c !== node);
  return parent;
}

/** Follow the main line from `node` to its end. */
export function mainlineEnd(node: TreeNode): TreeNode {
  let n = node;
  while (n.children[0]) n = n.children[0];
  return n;
}

export function toPgn(tree: AnalysisTree, headers: Record<string, string> = {}): string {
  const game = defaultGame<PgnNodeData>(() => new Map());
  for (const [k, v] of Object.entries(headers)) game.headers.set(k, v);
  game.headers.set('SetUp', '1');
  game.headers.set('FEN', tree.root.fen);
  if (!game.headers.has('Result')) game.headers.set('Result', '*');
  if (tree.root.comment) game.comments = [tree.root.comment];
  const build = (from: TreeNode, into: Node<PgnNodeData>) => {
    for (const c of from.children) {
      const data: PgnNodeData = { san: c.san! };
      if (c.comment) data.comments = [c.comment];
      const child = new ChildNode(data);
      into.children.push(child);
      build(c, child);
    }
  };
  build(tree.root, game.moves);
  return makePgn(game);
}

/** Parse a PGN (first game) into a tree. */
export function fromPgn(pgn: string): AnalysisTree {
  const game = parsePgn(pgn)[0];
  if (!game) throw new Error('No game in PGN');
  const start = startingPosition(game.headers).unwrap();
  const tree = createTree(fenOf(start));
  tree.root.comment = (game.comments ?? []).join(' ').trim();
  const walk = (src: Node<PgnNodeData>, node: TreeNode) => {
    const pos = positionFromFen(node.fen);
    for (const c of src.children) {
      const move = parseSan(pos, c.data.san);
      if (!move) continue;
      const child = addMove(tree, node, playLegal(pos, move).played.uci);
      if (!child) continue;
      child.comment = (c.data.comments ?? []).join(' ').trim();
      walk(c, child);
    }
  };
  walk(game.moves, tree.root);
  return tree;
}
