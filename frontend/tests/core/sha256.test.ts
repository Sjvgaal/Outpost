import { describe, expect, it } from 'vitest';
import { base64url, pkcePair, sha256 } from '../../src/core/sha256';
import { createHash } from 'node:crypto';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

describe('sha256', () => {
  it('matches the standard test vectors', () => {
    expect(hex(sha256(new TextEncoder().encode('')))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('matches node:crypto across block boundaries', () => {
    for (const n of [55, 56, 63, 64, 65, 200, 1000]) {
      const data = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255);
      expect(hex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });

  it('builds an RFC 7636 PKCE pair', () => {
    // RFC 7636 appendix B
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(base64url(sha256(new TextEncoder().encode(verifier)))).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    const { verifier: v, challenge } = pkcePair((n) => new Uint8Array(n).fill(7));
    expect(v).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(base64url(sha256(new TextEncoder().encode(v))));
  });
});
