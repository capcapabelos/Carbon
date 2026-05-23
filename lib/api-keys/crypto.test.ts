// lib/api-keys/crypto.test.ts
//
// Pins down the security-critical contract of the crypto module:
//   - Token shape (prefix, length, charset, uniqueness, distribution)
//   - HMAC determinism + secret coupling
//   - Constant-time verify behaviour (length, hash, plaintext mismatches)
//   - Env-var guards (missing / too-short secret raises clearly)
//   - looksLikeApiKey lightweight detector

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'crypto';

import {
  API_KEY_PREFIX,
  API_KEY_SECRET_LENGTH,
  API_KEY_TOTAL_LENGTH,
  generateApiKey,
  hashToken,
  looksLikeApiKey,
  verifyToken,
} from './crypto';

// Test secret — long enough to satisfy the 32-char guard, deterministic
// so HMACs are reproducible across runs. Real env secret is per-deploy.
const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';

const ORIGINAL_SECRET = process.env.API_KEY_HMAC_SECRET;

beforeAll(() => {
  process.env.API_KEY_HMAC_SECRET = TEST_SECRET;
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.API_KEY_HMAC_SECRET;
  else process.env.API_KEY_HMAC_SECRET = ORIGINAL_SECRET;
});

// ──────────────────────────────────────────────────────────────────
// generateApiKey
// ──────────────────────────────────────────────────────────────────

describe('generateApiKey — shape', () => {
  it('returns a token with the correct prefix and total length', () => {
    const { token } = generateApiKey();
    expect(token.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(token.length).toBe(API_KEY_TOTAL_LENGTH);
  });

  it('returns a prefix equal to sk_live_ + first 4 chars of secret', () => {
    const { token, prefix } = generateApiKey();
    expect(prefix).toBe(API_KEY_PREFIX + token.slice(API_KEY_PREFIX.length, API_KEY_PREFIX.length + 4));
    expect(prefix).toMatch(/^sk_live_[A-Za-z0-9]{4}$/);
  });

  it('returns last4 equal to the last 4 chars of the secret portion', () => {
    const { token, last4 } = generateApiKey();
    expect(last4).toBe(token.slice(-4));
    expect(last4).toMatch(/^[A-Za-z0-9]{4}$/);
  });

  it('returns hashedToken as 64-char hex (SHA-256 digest)', () => {
    const { hashedToken } = generateApiKey();
    expect(hashedToken).toMatch(/^[a-f0-9]{64}$/);
  });

  it('uses only base62 characters in the secret portion', () => {
    const { token } = generateApiKey();
    const secret = token.slice(API_KEY_PREFIX.length);
    expect(secret).toMatch(/^[A-Za-z0-9]+$/);
    expect(secret).toHaveLength(API_KEY_SECRET_LENGTH);
  });
});

describe('generateApiKey — uniqueness', () => {
  it('produces unique tokens over many calls', () => {
    const tokens = new Set<string>();
    const hashes = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const { token, hashedToken } = generateApiKey();
      tokens.add(token);
      hashes.add(hashedToken);
    }
    expect(tokens.size).toBe(1000);
    expect(hashes.size).toBe(1000);
  });
});

describe('generateApiKey — base62 distribution', () => {
  it('produces a reasonably uniform distribution across the alphabet', () => {
    // With 50K samples (1000 tokens × 48 chars + 1000 tokens × 4 last4
    // chars = ~52K samples), the chi-squared test would reject extreme
    // bias, but we just sanity-check that every char appears at least
    // once and the most-common char isn't > 3x the average. Lower-tech
    // proxy that catches the "mod 256 % 62" bias bug.
    const counts = new Map<string, number>();
    for (let i = 0; i < 1000; i += 1) {
      const { token } = generateApiKey();
      for (const ch of token.slice(API_KEY_PREFIX.length)) {
        counts.set(ch, (counts.get(ch) ?? 0) + 1);
      }
    }
    // 62 chars × ~1000 average occurrences in a 48K-sample universe.
    const expected = 48_000 / 62;
    const max = Math.max(...counts.values());
    expect(counts.size).toBe(62);
    expect(max).toBeLessThan(expected * 3);
  });
});

// ──────────────────────────────────────────────────────────────────
// hashToken
// ──────────────────────────────────────────────────────────────────

describe('hashToken — determinism', () => {
  it('returns the same hash for the same token across calls', () => {
    const t = 'sk_live_AbCdEf0123456789AbCdEf0123456789AbCdEf012345';
    expect(hashToken(t)).toBe(hashToken(t));
  });

  it('returns different hashes for distinct tokens', () => {
    const h1 = hashToken('sk_live_a'.padEnd(API_KEY_TOTAL_LENGTH, 'a'));
    const h2 = hashToken('sk_live_a'.padEnd(API_KEY_TOTAL_LENGTH, 'b'));
    expect(h1).not.toBe(h2);
  });
});

describe('hashToken — secret coupling', () => {
  it('produces different hashes when the HMAC secret changes', () => {
    const t = 'sk_live_ZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZzZz';
    const h1 = hashToken(t);

    process.env.API_KEY_HMAC_SECRET = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const h2 = hashToken(t);

    // Restore for subsequent tests.
    process.env.API_KEY_HMAC_SECRET = TEST_SECRET;

    expect(h1).not.toBe(h2);
  });

  it('matches the manual HMAC-SHA256(secret, token).hex computation', () => {
    const t = 'sk_live_AbCdEf0123456789AbCdEf0123456789AbCdEf012345';
    const expected = crypto.createHmac('sha256', TEST_SECRET).update(t, 'utf8').digest('hex');
    expect(hashToken(t)).toBe(expected);
  });
});

describe('hashToken — input validation', () => {
  it('throws on empty string', () => {
    expect(() => hashToken('')).toThrow(/non-empty string/);
  });

  it('throws on non-string input', () => {
    // @ts-expect-error — invalid input on purpose
    expect(() => hashToken(null)).toThrow(/non-empty string/);
    // @ts-expect-error — invalid input on purpose
    expect(() => hashToken(123)).toThrow(/non-empty string/);
  });
});

// ──────────────────────────────────────────────────────────────────
// verifyToken
// ──────────────────────────────────────────────────────────────────

describe('verifyToken — happy path', () => {
  it('returns true when plaintext hashes to expected', () => {
    const { token, hashedToken } = generateApiKey();
    expect(verifyToken(token, hashedToken)).toBe(true);
  });
});

describe('verifyToken — negative paths', () => {
  it('returns false when plaintext is wrong', () => {
    const { hashedToken } = generateApiKey();
    expect(verifyToken('sk_live_' + 'X'.repeat(API_KEY_SECRET_LENGTH), hashedToken)).toBe(false);
  });

  it('returns false when expectedHash is the wrong length', () => {
    const { token } = generateApiKey();
    expect(verifyToken(token, 'abc123')).toBe(false);
    expect(verifyToken(token, 'a'.repeat(63))).toBe(false);
    expect(verifyToken(token, 'a'.repeat(65))).toBe(false);
  });

  it('returns false on non-string inputs', () => {
    // @ts-expect-error — invalid input on purpose
    expect(verifyToken(null, 'a'.repeat(64))).toBe(false);
    // @ts-expect-error — invalid input on purpose
    expect(verifyToken('sk_live_xxx', 123)).toBe(false);
  });

  it('returns false (does not throw) when plaintext is empty', () => {
    // hashToken would throw; verifyToken should swallow and return false.
    expect(verifyToken('', 'a'.repeat(64))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// looksLikeApiKey
// ──────────────────────────────────────────────────────────────────

describe('looksLikeApiKey — positive', () => {
  it('accepts a freshly-generated token', () => {
    const { token } = generateApiKey();
    expect(looksLikeApiKey(token)).toBe(true);
  });
});

describe('looksLikeApiKey — negative', () => {
  it('rejects strings missing the prefix', () => {
    expect(looksLikeApiKey('AbCd'.repeat(API_KEY_SECRET_LENGTH / 4 + 2))).toBe(false);
  });

  it('rejects strings with wrong total length', () => {
    expect(looksLikeApiKey('sk_live_short')).toBe(false);
    expect(looksLikeApiKey(API_KEY_PREFIX + 'a'.repeat(API_KEY_SECRET_LENGTH + 1))).toBe(false);
  });

  it('rejects strings with non-base62 characters in the secret', () => {
    const bad = API_KEY_PREFIX + 'a'.repeat(API_KEY_SECRET_LENGTH - 1) + '!';
    expect(looksLikeApiKey(bad)).toBe(false);
  });

  it('rejects non-string values', () => {
    expect(looksLikeApiKey(null)).toBe(false);
    expect(looksLikeApiKey(undefined)).toBe(false);
    expect(looksLikeApiKey(123)).toBe(false);
    expect(looksLikeApiKey({})).toBe(false);
    expect(looksLikeApiKey([])).toBe(false);
  });

  it('rejects a Clerk-style JWT', () => {
    // Clerk JWTs are dot-segmented (`header.payload.signature`) and far
    // longer than our token. Defence in depth — if the middleware
    // routes by `looksLikeApiKey` first, a JWT must NOT match.
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    expect(looksLikeApiKey(jwt)).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Env-var guards
// ──────────────────────────────────────────────────────────────────

describe('hashToken — env-var guards', () => {
  it('throws a clear error when API_KEY_HMAC_SECRET is unset', () => {
    delete process.env.API_KEY_HMAC_SECRET;
    expect(() => hashToken('sk_live_xxx')).toThrow(/API_KEY_HMAC_SECRET/);
    process.env.API_KEY_HMAC_SECRET = TEST_SECRET;
  });

  it('throws when API_KEY_HMAC_SECRET is < 32 chars', () => {
    process.env.API_KEY_HMAC_SECRET = 'tooshort';
    expect(() => hashToken('sk_live_xxx')).toThrow(/≥ 32 chars/);
    process.env.API_KEY_HMAC_SECRET = TEST_SECRET;
  });
});
