import type { Analysis } from '../core/types';

/**
 * What the focused view (SPEC §3.3 "Play on") opens. `startFen` is the last
 * book position; `line` the moves from there to the position on the board.
 */
export type FocusRequest =
  | { kind: 'analyse'; startFen: string; line: string[]; saved?: Analysis; pgn?: string }
  | { kind: 'play'; startFen: string; line: string[] };
