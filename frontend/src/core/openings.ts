/**
 * Opening names for your games (My games).
 *
 * Two sources:
 *  - Book names: the Lichess opening names (openings-data.json, CC0), found by position,
 *    so a game that reaches a named position by another move order gets that name too.
 *    The deepest named position of the game wins.
 *  - Setups: after 1.d4 and quiet first moves (1.Nf3, 1.c4, 1.g3, …) book names are often
 *    vague ("Indian Defense", "Zukertort Opening", "King's Indian Attack") because they
 *    follow White's move order. There the game is named by Black's setup (King's Indian,
 *    Grünfeld, Benoni, QGD, Slav, …) whatever White did, and the variation by the book
 *    name when it agrees, or else by White's system (London, Catalan, fianchetto, …).
 *
 * Pure TypeScript: the data is passed in, so tests and the page can load it as they like.
 */
import { parseSan } from 'chessops/san';
import { positionKey } from './fen-key';
import { startPosition } from './moves';

export interface OpeningData {
  /** "ECO Name", e.g. "B12 Caro-Kann Defense: Advance Variation". */
  names: string[];
  /** Position key → index into names. */
  positions: Record<string, number>;
}

export interface Opening {
  /** "Caro-Kann Defense", or a setup such as "King's Indian Defense". */
  family: string;
  /** "Advance Variation", "London System", or "Other lines". */
  variation: string;
  /** The deepest book name the game reached, e.g. "B12 Caro-Kann Defense: Advance Variation". */
  book?: string;
  /** Named after Black's setup rather than the book name. */
  bySetup: boolean;
}

export const OTHER_LINES = 'Other lines';

/** How deep into a game book names are looked for (the longest Lichess line is shorter). */
const MAX_BOOK_PLY = 40;
/** How many moves of each side the setup detection looks at. */
const SETUP_MOVES = 10;

const strip = (san: string) => san.replace(/[+#!?]+$/, '');

/** Split "Caro-Kann Defense: Advance Variation, Short Variation" into family and first variation. */
export function splitName(name: string): { family: string; variation: string } {
  const [head, rest] = name.split(/:\s*/, 2) as [string, string | undefined];
  // Some names carry a distinguishing move without a colon: "Queen's Indian Defense, with e3".
  const [family, extra] = head.split(/,\s*/, 2) as [string, string | undefined];
  const variation = rest?.split(/,\s*/)[0] ?? extra ?? OTHER_LINES;
  return { family: FAMILY_ALIASES[family] ?? family, variation };
}

/** Book families that belong to a setup family. */
const FAMILY_ALIASES: Record<string, string> = {
  'Neo-Grünfeld Defense': 'Grünfeld Defense',
  'Benko Gambit Accepted': 'Benko Gambit',
  'Benko Gambit Declined': 'Benko Gambit',
  'Queen’s Gambit Declined': "Queen's Gambit Declined",
};

/** The deepest book name along the moves, by position. */
export function bookName(data: OpeningData, sans: readonly string[]): string | undefined {
  const pos = startPosition();
  let found: string | undefined;
  for (const san of sans.slice(0, MAX_BOOK_PLY)) {
    const move = parseSan(pos, san);
    if (!move) break;
    pos.play(move);
    const i = data.positions[positionKey(pos)];
    if (i !== undefined) found = data.names[i];
  }
  return found;
}

/** Black's setup after 1.d4 or a quiet first move, by the moves Black made early on. */
export function blackSetup(sans: readonly string[]): string | undefined {
  if (!sans.length || strip(sans[0]!) === 'e4') return undefined;
  const raw = sans.filter((_, i) => i % 2 === 1).slice(0, SETUP_MOVES);
  const b = raw.map(strip);
  const w = sans
    .filter((_, i) => i % 2 === 0)
    .slice(0, SETUP_MOVES)
    .map(strip);
  /** Black (or White) played `san` within its first `n` moves. */
  const B = (san: string, n = SETUP_MOVES) => b.slice(0, n).includes(san);
  const W = (san: string, n = SETUP_MOVES) => w.slice(0, n).includes(san);

  if (B('f5', 3)) return 'Dutch Defense';
  if (B('d5', 2) && B('dxc4', 4) && W('c4', 4)) return "Queen's Gambit Accepted";
  if (B('c5', 3) && B('b5', 4) && W('d5', 4)) return 'Benko Gambit';
  if (B('c5', 4) && W('d5', 5) && (B('e6', 6) || B('d6', 6) || B('e5', 6))) return 'Benoni Defense';
  if (B('g6', 4) && B('Nf6', 3) && B('d5', 5)) return 'Grünfeld Defense';
  if (B('g6', 4) && B('Nf6', 3) && (B('d6', 6) || B('Bg7', 5))) return "King's Indian Defense";
  if (B('g6', 2) && (B('d6', 5) || B('Bg7', 4))) return 'Modern Defense';
  if (B('e6', 3) && B('Bb4', 4) && W('Nc3', 4) && W('c4', 4)) return 'Nimzo-Indian Defense';
  if (B('e6', 3) && raw.slice(0, 4).includes('Bb4+')) return 'Bogo-Indian Defense';
  if (B('e6', 3) && B('b6', 4) && !B('d5', 3)) return "Queen's Indian Defense";
  if (B('d5', 2) && B('c6', 4)) return B('e6', 4) ? 'Semi-Slav Defense' : 'Slav Defense';
  if (B('d5', 2) && B('e6', 3) && B('c5', 3)) return 'Tarrasch Defense';
  if (B('d5', 3) && B('e6', 4)) return "Queen's Gambit Declined";
  if (B('d5', 1) && B('Nc6', 2)) return 'Chigorin Defense';
  if (b[0] === 'd5' && b[1] === 'e5' && W('c4', 2)) return 'Albin Countergambit';
  if (B('Nf6', 2) && B('d6', 3) && B('e5', 4) && !B('g6', 4)) return 'Old Indian Defense';
  return undefined;
}

/** White's system in a 1.d4 or quiet game, for the variation when the book name does not say. */
export function whiteSystem(sans: readonly string[], family: string): string {
  const w = sans
    .filter((_, i) => i % 2 === 0)
    .slice(0, 6)
    .map(strip);
  const b = sans
    .filter((_, i) => i % 2 === 1)
    .slice(0, 6)
    .map(strip);
  const W = (san: string, n = 6) => w.slice(0, n).includes(san);
  // In fianchetto systems (1.Nf3, g3, Bg2, O-O, d4, c4) c4 often comes late.
  const c4 = W('c4', 6);
  if (w[0] === 'd4' && b[0] === 'Nf6' && w[1] === 'Bg5') return 'Trompowsky Attack';
  if (W('Bf4', 3) && W('Nc3', 3)) return 'Jobava London';
  if (W('Bf4', 3) && !W('c4', 3)) return 'London System';
  if (W('g3', 4)) {
    const eSetup = ["Queen's Gambit Declined", 'Semi-Slav Defense', 'Bogo-Indian Defense', "Queen's Indian Defense"];
    return c4 && eSetup.includes(family) ? 'Catalan' : 'Fianchetto (g3)';
  }
  if (W('Bg5', 3) && W('Nf3', 3) && !W('c4', 3)) return 'Torre Attack';
  if (W('e3', 4) && W('Bd3', 5) && !c4) return 'Colle System';
  if (W('c4', 3)) return 'Main lines (c4)';
  return OTHER_LINES;
}

/** Name a game: book name, or Black's setup for 1.d4 and quiet openings. */
export function classifyOpening(data: OpeningData, sans: readonly string[]): Opening {
  const book = bookName(data, sans);
  const fromBook = book ? splitName(book.replace(/^[A-E]\d\d /, '')) : undefined;
  const setup = blackSetup(sans);
  if (setup) {
    const variation =
      fromBook && fromBook.family === setup && fromBook.variation !== OTHER_LINES
        ? fromBook.variation
        : whiteSystem(sans, setup);
    return { family: setup, variation, book, bySetup: true };
  }
  if (fromBook) return { ...fromBook, book, bySetup: false };
  return { family: 'Other openings', variation: OTHER_LINES, bySetup: false };
}
