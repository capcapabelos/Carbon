// lib/api-keys/crypto.ts
//
// Token generation + HMAC-based hashing + constant-time verification.
//
// SECURITY NOTES
//
// 1. We use HMAC-SHA256 keyed by `API_KEY_HMAC_SECRET` (env var), not
//    bcrypt. The plaintext token has 48 chars of base62 entropy
//    (~285 bits), so brute force is infeasible regardless of hash
//    speed. What we need is O(1) lookup on every authenticated
//    request, which HMAC gives us via a single equality check on the
//    indexed column. A DB dump alone is useless — the attacker still
//    needs the HMAC secret to forge tokens.
//
// 2. Comparison uses `crypto.timingSafeEqual` so a malicious actor
//    can't measure HMAC equality char-by-char.
//
// 3. The PLAINTEXT token is returned ONCE from `generateApiKey()` and
//    never persisted. The DB only stores prefix + last4 + hashed_token.
//    UI shows the plaintext to the user in a "you won't see this
//    again" modal at creation time (Phase 4).
//
// 4. Format `sk_live_<48 base62>` is Stripe-inspired:
//      - `sk_live_` prefix lets log scrubbers easily redact (regex
//        on the prefix + secret-detection tools like git-secrets
//        recognize it).
//      - `sk_test_` is reserved for a future sandbox mode (not used
//        yet — every key today is "live").
//
// 5. Base62 (A-Za-z0-9) avoids URL-safe ambiguities and shell-escape
//    issues that hex/base64 would introduce (no '+', '/', '='). 48
//    chars × log2(62) ≈ 286 bits of entropy, well past the 128-bit
//    "good enough forever" threshold.

import crypto from 'crypto';

// ──────────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────────

/** Public-visible prefix on every generated token. The `_live_`
 *  segment is reserved for a future sandbox/test mode (`sk_test_`). */
export const API_KEY_PREFIX = 'sk_live_';

/** Length of the random secret portion (after the prefix). 48 chars
 *  of base62 ≈ 286 bits of entropy. */
export const API_KEY_SECRET_LENGTH = 48;

/** Total length of a plaintext token (prefix + secret). */
export const API_KEY_TOTAL_LENGTH = API_KEY_PREFIX.length + API_KEY_SECRET_LENGTH;

const BASE62_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface GeneratedApiKey {
  /** Full plaintext token (sk_live_ + 48 chars). Show to user ONCE,
   *  never persist, never log. */
  token: string;
  /** sk_live_ + first 4 chars of secret. Safe to display in UI. */
  prefix: string;
  /** Last 4 chars of secret. Safe to display in UI. */
  last4: string;
  /** HMAC-SHA256 hex digest of the token. This is what lands in the
   *  DB's `hashed_token` column. */
  hashedToken: string;
}

/** Generate a new API key. The caller MUST persist `{prefix, last4,
 *  hashedToken}` and surface `token` to the user exactly once. */
export function generateApiKey(): GeneratedApiKey {
  const secret = randomBase62(API_KEY_SECRET_LENGTH);
  const token = API_KEY_PREFIX + secret;
  return {
    token,
    prefix: API_KEY_PREFIX + secret.slice(0, 4),
    last4: secret.slice(-4),
    hashedToken: hashToken(token),
  };
}

/** HMAC-SHA256 the token. Deterministic: same input + same secret =
 *  same output. Suitable for indexed equality lookup. */
export function hashToken(token: string): string {
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('[api-keys/crypto] hashToken: token must be a non-empty string');
  }
  const secret = getHmacSecret();
  return crypto.createHmac('sha256', secret).update(token, 'utf8').digest('hex');
}

/** Constant-time check: does `plaintext` hash to `expectedHash`?
 *  Use this in the auth middleware to verify a presented bearer
 *  matches a DB row, without leaking timing info. */
export function verifyToken(plaintext: string, expectedHash: string): boolean {
  if (typeof plaintext !== 'string' || typeof expectedHash !== 'string') {
    return false;
  }
  if (expectedHash.length !== 64) return false;
  let actualHash: string;
  try {
    actualHash = hashToken(plaintext);
  } catch {
    return false;
  }
  return timingSafeStringEq(actualHash, expectedHash);
}

/** Lightweight format sanity check. Returns true for strings that
 *  *could* be one of our tokens (right prefix + length + alphabet).
 *  Doesn't prove validity — only the DB lookup + verifyToken do. */
export function looksLikeApiKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length !== API_KEY_TOTAL_LENGTH) return false;
  if (!value.startsWith(API_KEY_PREFIX)) return false;
  for (let i = API_KEY_PREFIX.length; i < value.length; i += 1) {
    if (!BASE62_ALPHABET.includes(value[i]!)) return false;
  }
  return true;
}

// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────

function getHmacSecret(): string {
  const secret = process.env.API_KEY_HMAC_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      '[api-keys/crypto] API_KEY_HMAC_SECRET env var must be set and ≥ 32 chars. ' +
      'Generate one with: openssl rand -hex 32',
    );
  }
  return secret;
}

/** Cryptographically random base62 string of `len` chars. Rejection
 *  sampling against `crypto.randomBytes` keeps the distribution
 *  uniform — naive `byte % 62` would bias the first 10 alphabet
 *  positions (256 % 62 = 8, so values 0..7 are slightly over-sampled).
 */
function randomBase62(len: number): string {
  if (!Number.isInteger(len) || len < 1) {
    throw new Error(`[api-keys/crypto] randomBase62: invalid length ${len}`);
  }
  const out: string[] = [];
  const buf = crypto.randomBytes(len * 2); // 2x to amortize rejections
  let cursor = 0;
  while (out.length < len) {
    if (cursor >= buf.length) {
      // Exhausted; pull a fresh batch. Rare with the 2x oversample.
      const fresh = crypto.randomBytes(len);
      cursor = 0;
      for (let i = 0; i < fresh.length && out.length < len; i += 1) {
        const v = fresh[i]!;
        if (v < 248) out.push(BASE62_ALPHABET[v % 62]!);
      }
      return out.join('');
    }
    const v = buf[cursor++]!;
    // 248 = 4 × 62; values 248..255 would skew the distribution if
    // taken mod 62, so we reject and resample.
    if (v < 248) out.push(BASE62_ALPHABET[v % 62]!);
  }
  return out.join('');
}

function timingSafeStringEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}
