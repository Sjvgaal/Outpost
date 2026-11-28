import { describe, expect, it } from 'vitest';
import {
  cloudLines,
  formatScore,
  parseBestMove,
  parseInfo,
  scoreValue,
  strengthOptions,
  whiteWinShare,
} from '../../src/engine/uci';

describe('UCI parsing', () => {
  it('parses info lines and converts scores to White POV', () => {
    const line = 'info depth 18 seldepth 24 multipv 2 score cp 35 nodes 123456 nps 900000 pv e7e5 g1f3 b8c6';
    expect(parseInfo(line, 'white')).toMatchObject({
      depth: 18,
      multipv: 2,
      cp: 35,
      pv: ['e7e5', 'g1f3', 'b8c6'],
      nodes: 123456,
    });
    expect(parseInfo(line, 'black')?.cp).toBe(-35);
    expect(parseInfo('info depth 5 score mate -3 pv a1a2', 'black')?.mate).toBe(3);
    expect(parseInfo('info depth 3 currmove e2e4', 'white')).toBeUndefined();
    expect(parseInfo('info depth 9 score cp 12 lowerbound pv e2e4', 'white')?.bound).toBe('lower');
  });

  it('parses bestmove', () => {
    expect(parseBestMove('bestmove e2e4 ponder e7e5')).toBe('e2e4');
    expect(parseBestMove('bestmove (none)')).toBeNull();
    expect(parseBestMove('info depth 1')).toBeUndefined();
  });

  it('formats and scales scores', () => {
    expect(formatScore({ cp: 45 })).toBe('+0.45');
    expect(formatScore({ cp: -120 })).toBe('−1.20');
    expect(formatScore({ mate: 3 })).toBe('#3');
    expect(formatScore({ mate: -2 })).toBe('#−2');
    expect(whiteWinShare({ cp: 0 })).toBeCloseTo(0.5);
    expect(whiteWinShare({ mate: -1 })).toBe(0);
    expect(scoreValue({ mate: 2 })).toBeGreaterThan(scoreValue({ cp: 900 }));
  });

  it('converts cloud evals', () => {
    expect(
      cloudLines({
        depth: 40,
        knodes: 1,
        pvs: [
          { moves: 'e2e4 e7e5', cp: 20 },
          { moves: 'd2d4', mate: 5 },
        ],
      }),
    ).toEqual([
      { multipv: 1, depth: 40, pv: ['e2e4', 'e7e5'], cp: 20 },
      { multipv: 2, depth: 40, pv: ['d2d4'], mate: 5 },
    ]);
  });

  it('maps strength to UCI options', () => {
    expect(strengthOptions(2200)).toContainEqual(['UCI_Elo', '2200']);
    expect(strengthOptions(1000)).toContainEqual(['Skill Level', '8']);
  });
});
