import { describe, expect, it } from 'vitest';
import data from '../../src/core/openings-data.json';
import { blackSetup, classifyOpening, splitName, OTHER_LINES } from '../../src/core/openings';

const name = (line: string) => {
  const o = classifyOpening(data, line.split(' '));
  return `${o.family} | ${o.variation}`;
};

describe('opening names for your games', () => {
  it('splits Lichess names into family and first variation', () => {
    expect(splitName('Caro-Kann Defense: Advance Variation, Short Variation')).toEqual({
      family: 'Caro-Kann Defense',
      variation: 'Advance Variation',
    });
    expect(splitName("Queen's Indian Defense, with e3")).toEqual({
      family: "Queen's Indian Defense",
      variation: 'with e3',
    });
    expect(splitName('Ruy Lopez')).toEqual({ family: 'Ruy Lopez', variation: OTHER_LINES });
    expect(splitName('Neo-Grünfeld Defense: Classical Variation').family).toBe('Grünfeld Defense');
  });

  it('uses book names after 1.e4, found by position (transpositions too)', () => {
    expect(name('e4 c6 d4 d5 e5 Bf5 Nf3 e6')).toBe('Caro-Kann Defense | Advance Variation');
    expect(name('e4 c6 Nf3 d5 e5 Bf5 d4 e6')).toBe('Caro-Kann Defense | Advance Variation');
    expect(name('e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3')).toBe('Caro-Kann Defense | Exchange Variation');
    expect(name('e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3')).toBe('Caro-Kann Defense | Panov Attack');
    expect(name('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6')).toBe('Sicilian Defense | Najdorf Variation');
    const o = classifyOpening(data, 'e4 e5 Nf3 Nc6 Bb5 a6'.split(' '));
    expect(o.bySetup).toBe(false);
    expect(o.book).toMatch(/^C\d\d Ruy Lopez/);
  });

  it("names 1.d4 and quiet systems by Black's setup, whatever White's move order", () => {
    // Keep-it-simple style move orders, where Lichess says "Indian Defense" or "King's Indian Attack".
    expect(name('d4 Nf6 Nf3 g6 g3 Bg7 Bg2 O-O O-O d6 c4 Nbd7')).toBe("King's Indian Defense | Fianchetto (g3)");
    expect(name('Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d4 d6')).toBe("King's Indian Defense | Fianchetto (g3)");
    expect(name('Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d4 O-O c4 dxc4')).toBe("Queen's Gambit Declined | Catalan");
    expect(name('d4 Nf6 Nf3 g6 g3 Bg7 Bg2 d5 O-O O-O c4')).toBe('Grünfeld Defense | Classical Variation');
    expect(name('Nf3 Nf6 g3 d5 Bg2 c6 O-O Bf5 d3')).toBe('Slav Defense | Fianchetto (g3)');
    // Main lines keep the book variation when the book agrees with the setup.
    expect(name('d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7')).toBe('Grünfeld Defense | Exchange Variation');
    expect(name('d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O')).toBe('Nimzo-Indian Defense | Normal Variation');
    expect(name('d4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Qe7')).toBe('Bogo-Indian Defense | Nimzowitsch Variation');
    expect(name('d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7')).toBe('Semi-Slav Defense | Normal Variation');
    expect(name('d4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6')).toMatch(/^Benoni Defense \| /);
    expect(name('d4 d5 c4 dxc4 Nf3 Nf6 e3 e6')).toMatch(/^Queen's Gambit Accepted \| /);
    expect(name('d4 f5 g3 Nf6 Bg2 g6')).toMatch(/^Dutch Defense \| /);
    // White's system when the book name says nothing about the setup.
    expect(name('d4 d5 Bf4 Nf6 e3 c6 Nf3 Bf5')).toBe('Slav Defense | London System');
    expect(name('d4 d5 Nf3 Nf6 e3 e6 Bd3 c5 b3')).toBe("Queen's Gambit Declined | Colle System");
  });

  it('leaves 1.e4 and unknown setups to the book', () => {
    expect(blackSetup('e4 c6 d4 d5'.split(' '))).toBeUndefined();
    expect(blackSetup('d4 Nf6 Bg5 e6 e4 h6'.split(' '))).toBeUndefined();
    expect(name('d4 Nf6 Bg5 e6 e4 h6')).toBe('Trompowsky Attack | Classical Defense');
    expect(name('c4 e5 Nc3 Nf6 g3 d5')).toBe("English Opening | King's English Variation");
    expect(classifyOpening(data, []).family).toBe('Other openings');
  });
});
