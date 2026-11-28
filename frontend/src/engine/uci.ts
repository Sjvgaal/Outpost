/** Pure helpers for the UCI protocol and evaluations. No DOM. */

export interface Score {
  /** Centipawns from White's point of view. */
  cp?: number;
  /** Mate in N from White's point of view (negative: Black mates). */
  mate?: number;
}

export interface EngineLine extends Score {
  multipv: number;
  depth: number;
  /** UCI moves (standard castling e1g1). */
  pv: string[];
}

export interface InfoLine extends EngineLine {
  seldepth?: number;
  nodes?: number;
  nps?: number;
  bound?: 'lower' | 'upper';
}

/**
 * Parse a UCI "info" line that carries a PV. Scores are converted from the
 * side to move to White's point of view.
 */
export function parseInfo(line: string, turn: 'white' | 'black'): InfoLine | undefined {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return undefined;
  const t = line.split(/\s+/);
  const num = (key: string) => {
    const i = t.indexOf(key);
    return i >= 0 ? Number(t[i + 1]) : undefined;
  };
  const depth = num('depth');
  if (depth === undefined) return undefined;
  const sign = turn === 'white' ? 1 : -1;
  const out: InfoLine = { multipv: num('multipv') ?? 1, depth, pv: t.slice(t.indexOf('pv') + 1) };
  const si = t.indexOf('score');
  if (si >= 0) {
    const v = Number(t[si + 2]);
    if (t[si + 1] === 'cp') out.cp = v * sign;
    if (t[si + 1] === 'mate') out.mate = v * sign;
    if (t[si + 3] === 'lowerbound') out.bound = 'lower';
    if (t[si + 3] === 'upperbound') out.bound = 'upper';
  }
  const sd = num('seldepth');
  const nodes = num('nodes');
  const nps = num('nps');
  if (sd !== undefined) out.seldepth = sd;
  if (nodes !== undefined) out.nodes = nodes;
  if (nps !== undefined) out.nps = nps;
  return out;
}

export function parseBestMove(line: string): string | undefined | null {
  const m = /^bestmove (\S+)/.exec(line);
  if (!m) return undefined;
  return m[1] === '(none)' ? null : m[1];
}

/** "+0.45", "−1.20", "#3", "#−2" (White's point of view). */
export function formatScore(s: Score): string {
  if (s.mate !== undefined) return s.mate > 0 ? `#${s.mate}` : `#−${-s.mate}`;
  if (s.cp === undefined) return '…';
  const v = s.cp / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
}

/** Expected share for White, 0–1, for the evaluation bar (Lichess-style logistic curve). */
export function whiteWinShare(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 1 : 0;
  const cp = Math.max(-1000, Math.min(1000, s.cp ?? 0));
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Centipawns comparable across positions, mates as ±10000. */
export function scoreValue(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 10000 - s.mate : -10000 - s.mate;
  return s.cp ?? 0;
}

export interface CloudEval {
  depth: number;
  knodes: number;
  pvs: { moves: string; cp?: number; mate?: number }[];
}

/** Convert a Lichess cloud-eval response (scores already from White's POV) into engine lines. */
export function cloudLines(c: CloudEval): EngineLine[] {
  return c.pvs.map((p, i) => {
    const l: EngineLine = { multipv: i + 1, depth: c.depth, pv: p.moves.split(' ') };
    if (p.cp !== undefined) l.cp = p.cp;
    if (p.mate !== undefined) l.mate = p.mate;
    return l;
  });
}

/** Stockfish strength options for an Elo-like setting. Below the engine's UCI_Elo floor, use Skill Level. */
export function strengthOptions(elo: number, minElo = 1320, maxElo = 3190): [string, string][] {
  if (elo >= minElo) {
    return [
      ['Skill Level', '20'],
      ['UCI_LimitStrength', 'true'],
      ['UCI_Elo', String(Math.min(maxElo, Math.round(elo)))],
    ];
  }
  // Roughly: skill 0 ≈ 800, each level ≈ +26 Elo up to the floor.
  const skill = Math.max(0, Math.min(19, Math.round((elo - 800) / 26)));
  return [
    ['UCI_LimitStrength', 'false'],
    ['Skill Level', String(skill)],
  ];
}
