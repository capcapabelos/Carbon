// lib/ml/registry/external-secrets.test.ts
//
// Pins down the security-critical contract of the external-config
// envelope encryption:
//   - Encrypt → decrypt round-trip (correctness)
//   - Tamper detection (ciphertext / tag / iv mutations)
//   - Envelope shape validation (rejects non-conforming objects)
//   - Legacy plaintext passthrough during the backfill window
//   - IV randomness (same plaintext → different envelopes)
//   - Env-var resolution (prod fail-fast, dev fallback, key precedence)

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  BadEnvelopeError,
  DecryptionFailedError,
  __resetDataKeyCacheForTests,
  decryptAuthToken,
  encryptAuthToken,
  isEncryptedAuthToken,
  type EncryptedAuthToken,
} from './external-secrets';


// 32-char deterministic master key for tests.
const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef';
const ALT_MASTER_KEY  = 'feedfacefeedfacefeedfacefeedface';


const ORIGINAL_ENV = {
  ML_EXTERNAL_CONFIG_KEY:    process.env.ML_EXTERNAL_CONFIG_KEY,
  CREDENTIALS_ENCRYPTION_KEY: process.env.CREDENTIALS_ENCRYPTION_KEY,
  NODE_ENV:                  process.env.NODE_ENV,
};


/** Next.js declares `process.env.NODE_ENV` as `readonly` so application
 *  code can't mutate it at runtime. The crypto module checks it though,
 *  so the tests need to flip it for production-fail-fast cases. Bypass
 *  the type-system guard with this single helper. */
function setNodeEnv(value: string | undefined): void {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = value;
}


beforeAll(() => {
  process.env.ML_EXTERNAL_CONFIG_KEY = TEST_MASTER_KEY;
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
});


afterAll(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  __resetDataKeyCacheForTests();
});


beforeEach(() => {
  // Each test starts from a fresh cache — env mutations between tests
  // would otherwise be masked by the module-scoped cache.
  __resetDataKeyCacheForTests();
  process.env.ML_EXTERNAL_CONFIG_KEY = TEST_MASTER_KEY;
  delete process.env.CREDENTIALS_ENCRYPTION_KEY;
});


// ──────────────────────────────────────────────────────────────────
// encryptAuthToken
// ──────────────────────────────────────────────────────────────────


describe('encryptAuthToken — envelope shape', () => {
  it('returns a v=1 envelope with base64 iv/tag/ct fields', () => {
    const env = encryptAuthToken('eyJhbGciOiJIUzI1NiJ9.sample.token');
    expect(env.v).toBe(1);
    expect(env.iv).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(env.tag).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(env.ct).toMatch(/^[A-Za-z0-9+/=]+$/);
  });

  it('iv decodes to 12 bytes (GCM standard)', () => {
    const env = encryptAuthToken('whatever');
    expect(Buffer.from(env.iv, 'base64')).toHaveLength(12);
  });

  it('tag decodes to 16 bytes (GCM standard)', () => {
    const env = encryptAuthToken('whatever');
    expect(Buffer.from(env.tag, 'base64')).toHaveLength(16);
  });

  it('passes isEncryptedAuthToken type guard', () => {
    const env = encryptAuthToken('sample');
    expect(isEncryptedAuthToken(env)).toBe(true);
  });
});


describe('encryptAuthToken — input validation', () => {
  it('throws on empty string', () => {
    expect(() => encryptAuthToken('')).toThrow(/non-empty string/);
  });

  it('throws on non-string input', () => {
    // @ts-expect-error — invalid input on purpose
    expect(() => encryptAuthToken(null)).toThrow(/non-empty string/);
    // @ts-expect-error — invalid input on purpose
    expect(() => encryptAuthToken(undefined)).toThrow(/non-empty string/);
    // @ts-expect-error — invalid input on purpose
    expect(() => encryptAuthToken(123)).toThrow(/non-empty string/);
  });
});


describe('encryptAuthToken — IV randomness', () => {
  it('produces different envelopes for the same plaintext on repeat calls', () => {
    // GCM IVs MUST be unique per (key, message). If we accidentally
    // reused IVs the ct + tag would collide; any divergence proves
    // fresh randomness on each call.
    const a = encryptAuthToken('same-plaintext');
    const b = encryptAuthToken('same-plaintext');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
    expect(a.tag).not.toBe(b.tag);
  });
});


// ──────────────────────────────────────────────────────────────────
// decryptAuthToken — round trip
// ──────────────────────────────────────────────────────────────────


describe('decryptAuthToken — round trip', () => {
  it('recovers the original plaintext from an envelope it just produced', () => {
    const plaintext = 'eyJhbGciOiJIUzI1NiJ9.realistic.bearer-token';
    const env = encryptAuthToken(plaintext);
    expect(decryptAuthToken(env)).toBe(plaintext);
  });

  it('handles unicode + special characters round-trip', () => {
    const plaintext = 'tøken-with-ñoñ-ascii-🔐';
    const env = encryptAuthToken(plaintext);
    expect(decryptAuthToken(env)).toBe(plaintext);
  });

  it('handles long tokens (long JWTs)', () => {
    const plaintext = 'a'.repeat(4096);
    const env = encryptAuthToken(plaintext);
    expect(decryptAuthToken(env)).toBe(plaintext);
  });
});


// ──────────────────────────────────────────────────────────────────
// decryptAuthToken — legacy plaintext passthrough
// ──────────────────────────────────────────────────────────────────


describe('decryptAuthToken — legacy plaintext passthrough', () => {
  it('returns the input string unchanged when given a raw string', () => {
    // During the backfill window pre-EH-1.1 rows still carry raw
    // strings. The decrypt path must serve them; the backfill script
    // re-encrypts them in place.
    expect(decryptAuthToken('raw-legacy-token')).toBe('raw-legacy-token');
  });

  it('throws BadEnvelopeError on an empty string', () => {
    // Empty plaintext is never a legitimate persisted state — the
    // "no auth" case is column-level null/undefined, not "".
    expect(() => decryptAuthToken('')).toThrow(BadEnvelopeError);
  });
});


// ──────────────────────────────────────────────────────────────────
// decryptAuthToken — tamper detection
// ──────────────────────────────────────────────────────────────────


describe('decryptAuthToken — tamper detection', () => {
  it('throws DecryptionFailedError when ct bytes are modified', () => {
    const env = encryptAuthToken('original-token');
    const tampered: EncryptedAuthToken = {
      ...env,
      ct: flipFirstBase64Char(env.ct),
    };
    expect(() => decryptAuthToken(tampered)).toThrow(DecryptionFailedError);
  });

  it('throws DecryptionFailedError when tag bytes are modified', () => {
    const env = encryptAuthToken('original-token');
    const tampered: EncryptedAuthToken = {
      ...env,
      tag: flipFirstBase64Char(env.tag),
    };
    expect(() => decryptAuthToken(tampered)).toThrow(DecryptionFailedError);
  });

  it('throws DecryptionFailedError when iv is modified', () => {
    const env = encryptAuthToken('original-token');
    const tampered: EncryptedAuthToken = {
      ...env,
      iv: flipFirstBase64Char(env.iv),
    };
    expect(() => decryptAuthToken(tampered)).toThrow(DecryptionFailedError);
  });

  it('throws DecryptionFailedError when the master key changed since encryption', () => {
    const env = encryptAuthToken('original-token');
    process.env.ML_EXTERNAL_CONFIG_KEY = ALT_MASTER_KEY;
    __resetDataKeyCacheForTests();
    expect(() => decryptAuthToken(env)).toThrow(DecryptionFailedError);
  });
});


// ──────────────────────────────────────────────────────────────────
// decryptAuthToken — envelope shape rejection
// ──────────────────────────────────────────────────────────────────


describe('decryptAuthToken — bad envelope shape', () => {
  it('throws on missing v field', () => {
    expect(() =>
      decryptAuthToken({ iv: 'a', tag: 'b', ct: 'c' } as unknown as EncryptedAuthToken),
    ).toThrow(BadEnvelopeError);
  });

  it('throws on wrong v value', () => {
    expect(() =>
      decryptAuthToken({ v: 2, iv: 'a', tag: 'b', ct: 'c' } as unknown as EncryptedAuthToken),
    ).toThrow(BadEnvelopeError);
  });

  it('throws on missing iv', () => {
    expect(() =>
      decryptAuthToken({ v: 1, tag: 'b', ct: 'c' } as unknown as EncryptedAuthToken),
    ).toThrow(BadEnvelopeError);
  });

  it('throws when iv has the wrong byte length after decode', () => {
    // 4-byte base64 → 3 bytes; GCM IV must be 12.
    expect(() =>
      decryptAuthToken({ v: 1, iv: 'AAAA', tag: 'A'.repeat(24), ct: 'AAAA' }),
    ).toThrow(BadEnvelopeError);
  });

  it('throws when tag has the wrong byte length after decode', () => {
    const env = encryptAuthToken('token');
    expect(() =>
      decryptAuthToken({ ...env, tag: 'AAAA' }),
    ).toThrow(BadEnvelopeError);
  });

  it('throws on a plain object that lacks any envelope field', () => {
    expect(() =>
      decryptAuthToken({} as unknown as EncryptedAuthToken),
    ).toThrow(BadEnvelopeError);
  });
});


// ──────────────────────────────────────────────────────────────────
// isEncryptedAuthToken
// ──────────────────────────────────────────────────────────────────


describe('isEncryptedAuthToken — type guard', () => {
  it('returns true for a freshly produced envelope', () => {
    expect(isEncryptedAuthToken(encryptAuthToken('x'))).toBe(true);
  });

  it('returns false for plain strings', () => {
    expect(isEncryptedAuthToken('legacy-plaintext')).toBe(false);
    expect(isEncryptedAuthToken('')).toBe(false);
  });

  it('returns false for null / undefined / numbers / arrays', () => {
    expect(isEncryptedAuthToken(null)).toBe(false);
    expect(isEncryptedAuthToken(undefined)).toBe(false);
    expect(isEncryptedAuthToken(123)).toBe(false);
    expect(isEncryptedAuthToken([])).toBe(false);
  });

  it('returns false when v ≠ 1', () => {
    expect(isEncryptedAuthToken({ v: 2, iv: 'a', tag: 'b', ct: 'c' })).toBe(false);
  });

  it('returns false when a required field is missing', () => {
    expect(isEncryptedAuthToken({ v: 1, iv: 'a', tag: 'b' })).toBe(false);
    expect(isEncryptedAuthToken({ v: 1, iv: 'a',          ct: 'c' })).toBe(false);
    expect(isEncryptedAuthToken({ v: 1,           tag: 'b', ct: 'c' })).toBe(false);
  });
});


// ──────────────────────────────────────────────────────────────────
// Env-var resolution
// ──────────────────────────────────────────────────────────────────


describe('master key resolution — env precedence', () => {
  it('uses ML_EXTERNAL_CONFIG_KEY when set', () => {
    // We can't read the key directly, but we can verify by encrypting
    // with one master, then mutating env to CREDENTIALS_ENCRYPTION_KEY,
    // and observing that decryption STILL works because the cache held
    // the original key. After reset + env change, decryption fails.
    const env = encryptAuthToken('payload');
    // Same key + same cache → still decrypts.
    expect(decryptAuthToken(env)).toBe('payload');

    // Swap env so only CREDENTIALS_ENCRYPTION_KEY would be available.
    delete process.env.ML_EXTERNAL_CONFIG_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = ALT_MASTER_KEY;
    __resetDataKeyCacheForTests();
    expect(() => decryptAuthToken(env)).toThrow(DecryptionFailedError);
  });

  it('falls back to CREDENTIALS_ENCRYPTION_KEY when ML_EXTERNAL_CONFIG_KEY is unset', () => {
    delete process.env.ML_EXTERNAL_CONFIG_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    __resetDataKeyCacheForTests();
    const env = encryptAuthToken('payload');
    expect(decryptAuthToken(env)).toBe('payload');
  });

  it('throws hard in production when neither key is set', () => {
    delete process.env.ML_EXTERNAL_CONFIG_KEY;
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    setNodeEnv('production');
    __resetDataKeyCacheForTests();
    expect(() => encryptAuthToken('token')).toThrow(/must be set/);
    setNodeEnv(ORIGINAL_ENV.NODE_ENV ?? 'test');
  });

  it('throws hard in production when key is too short', () => {
    process.env.ML_EXTERNAL_CONFIG_KEY = 'tooshort';
    setNodeEnv('production');
    __resetDataKeyCacheForTests();
    expect(() => encryptAuthToken('token')).toThrow(/must be set/);
    setNodeEnv(ORIGINAL_ENV.NODE_ENV ?? 'test');
  });

  it('uses dev fallback (does not throw) outside production when key is unset', () => {
    delete process.env.ML_EXTERNAL_CONFIG_KEY;
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    setNodeEnv('test');
    __resetDataKeyCacheForTests();
    expect(() => encryptAuthToken('token')).not.toThrow();
  });
});


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


/** Flip the first base64 character to produce a deterministically
 *  different value while keeping the field decodable. Used in tamper
 *  tests so we exercise GCM authentication, not base64 parsing. */
function flipFirstBase64Char(s: string): string {
  if (s.length === 0) return s;
  const first = s[0]!;
  const replacement = first === 'A' ? 'B' : 'A';
  return replacement + s.slice(1);
}
