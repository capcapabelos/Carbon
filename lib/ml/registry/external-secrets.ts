// lib/ml/registry/external-secrets.ts
//
// AES-256-GCM envelope encryption for `external_config.authToken`.
//
// External-source model versions carry a third-party API token the
// user trusts us with so the predict proxy can authenticate outbound
// calls. The token was previously persisted in plaintext inside the
// JSONB `ml_model_versions.external_config` column. EH-1.1 closes
// that gap: the token is encrypted on the way in, decrypted only at
// proxy time, and redacted everywhere else (UI, observability,
// listings).
//
// Design notes:
//
// 1. AES-256-GCM with scrypt key derivation — same algorithm family
//    as `lib/services/credentials.ts` so an eventual KMS migration
//    can cover both surfaces in one move. We use a purpose-scoped
//    KDF salt ('ml-external-config-v1') so the derived data key is
//    distinct from the connector-credentials key even when both fall
//    back to the same master env var.
//
// 2. Envelope is versioned. The persisted shape is
//    `{ v: 1, iv, tag, ct }` (base64). When we rotate (new KDF, new
//    cipher, or KMS), v=2 rows live next to v=1 rows and the decrypt
//    path dispatches by version.
//
// 3. `decryptAuthToken` accepts legacy plaintext strings. This lets
//    the backfill ship without a synchronized cutover — pre-EH-1.1
//    rows still serve, and a one-shot migration re-encrypts them
//    in place. Once the backfill confirms zero plaintext rows in
//    prod, the passthrough branch becomes a hard error.

import crypto from 'crypto';


// ──────────────────────────────────────────────────────────────────
// Public types
// ──────────────────────────────────────────────────────────────────


/** Versioned envelope persisted inside `external_config.authToken`.
 *  Never leaves the registry layer — the `ExternalConfig` domain type
 *  exposes only the plaintext string (or null when redacted). */
export interface EncryptedAuthToken {
  /** Schema version — bumped when we rotate key/cipher/KDF. */
  v: 1;
  /** GCM IV (12 random bytes), base64. */
  iv: string;
  /** GCM auth tag (16 bytes), base64. */
  tag: string;
  /** Ciphertext bytes, base64. */
  ct: string;
}


// ──────────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────────


const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const KDF_SALT = 'ml-external-config-v1';
const MIN_MASTER_KEY_LENGTH = 32;


/** Hard-coded fallback for non-production environments. NEVER used
 *  when NODE_ENV === 'production'. Long-form string so a quick `grep`
 *  flags any accidental use. */
const DEV_FALLBACK_MASTER_KEY =
  'ml-external-config-dev-only-key-DO-NOT-USE-IN-PRODUCTION-32+';


// Module-scoped state — both can be reset by tests via the helpers
// below. Keep the surface minimal.
let cachedDataKey: Buffer | null = null;
let warnedDevKey = false;


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


/** Encrypt a plaintext auth token into a persisted envelope.
 *
 *  Throws if `plaintext` is empty (encrypting empty strings should be
 *  a logic bug at the caller — the column-level "no auth" state is
 *  `authToken: undefined`, not `authToken: ''`). */
export function encryptAuthToken(plaintext: string): EncryptedAuthToken {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error(
      '[ml/external-secrets] encryptAuthToken: plaintext must be a non-empty string',
    );
  }
  const key = getDataKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  };
}


/** Decrypt a persisted envelope back to the plaintext token.
 *
 *  Accepts a legacy plaintext string as input — useful during the
 *  backfill window when rows can be in either shape. The legacy
 *  branch will be removed once `scripts/ml/backfill-external-secrets`
 *  confirms zero plaintext rows in prod.
 *
 *  Throws `BadEnvelopeError` if the shape is neither a string nor a
 *  valid v=1 envelope, and `DecryptionFailedError` if GCM
 *  authentication fails (tampered ct/tag, wrong key, truncated iv). */
export function decryptAuthToken(stored: EncryptedAuthToken | string): string {
  if (typeof stored === 'string') {
    if (stored.length === 0) {
      throw new BadEnvelopeError('legacy plaintext token was empty');
    }
    return stored;
  }
  if (!isEncryptedAuthToken(stored)) {
    throw new BadEnvelopeError(
      'stored value is neither a plaintext string nor a v=1 envelope',
    );
  }
  const key = getDataKey();
  let iv: Buffer;
  let tag: Buffer;
  let ct: Buffer;
  try {
    iv = Buffer.from(stored.iv, 'base64');
    tag = Buffer.from(stored.tag, 'base64');
    ct = Buffer.from(stored.ct, 'base64');
  } catch (err) {
    throw new BadEnvelopeError(
      `failed to decode base64 envelope fields: ${err instanceof Error ? err.message : 'unknown'}`,
    );
  }
  if (iv.length !== IV_BYTES) {
    throw new BadEnvelopeError(`iv must decode to ${IV_BYTES} bytes, got ${iv.length}`);
  }
  if (tag.length !== 16) {
    throw new BadEnvelopeError(`auth tag must decode to 16 bytes, got ${tag.length}`);
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  try {
    const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]);
    return plaintext.toString('utf8');
  } catch (err) {
    // GCM authentication failure surfaces as a generic Error from
    // node crypto. Normalize so callers can match on the class.
    throw new DecryptionFailedError(
      err instanceof Error ? err.message : 'gcm authentication failed',
    );
  }
}


/** True when the value already conforms to the v=1 envelope. Useful
 *  for the backfill script to skip rows that are already encrypted. */
export function isEncryptedAuthToken(value: unknown): value is EncryptedAuthToken {
  return (
    !!value
    && typeof value === 'object'
    && !Array.isArray(value)
    && (value as { v?: unknown }).v === 1
    && typeof (value as { iv?: unknown }).iv === 'string'
    && typeof (value as { tag?: unknown }).tag === 'string'
    && typeof (value as { ct?: unknown }).ct === 'string'
  );
}


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


export class BadEnvelopeError extends Error {
  override readonly name = 'BadEnvelopeError';
  constructor(message: string) {
    super(`[ml/external-secrets] ${message}`);
  }
}


export class DecryptionFailedError extends Error {
  override readonly name = 'DecryptionFailedError';
  constructor(message: string) {
    super(`[ml/external-secrets] decryption failed: ${message}`);
  }
}


// ──────────────────────────────────────────────────────────────────
// Test-only helpers — exported so the unit test can reset the cached
// data key after mutating process.env. Production code should never
// touch these.
// ──────────────────────────────────────────────────────────────────


/** Reset the cached data key. Intended for unit tests that toggle
 *  the master-key env var between cases. */
export function __resetDataKeyCacheForTests(): void {
  cachedDataKey = null;
  warnedDevKey = false;
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function getDataKey(): Buffer {
  if (cachedDataKey) return cachedDataKey;
  const master = resolveMasterKey();
  cachedDataKey = crypto.scryptSync(master, KDF_SALT, KEY_BYTES);
  return cachedDataKey;
}


function resolveMasterKey(): string {
  const explicit =
    process.env.ML_EXTERNAL_CONFIG_KEY
    ?? process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (typeof explicit === 'string' && explicit.length >= MIN_MASTER_KEY_LENGTH) {
    return explicit;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[ml/external-secrets] ML_EXTERNAL_CONFIG_KEY or CREDENTIALS_ENCRYPTION_KEY '
        + `must be set (≥${MIN_MASTER_KEY_LENGTH} chars) in production. `
        + 'Generate one with: openssl rand -hex 32',
    );
  }
  if (!warnedDevKey) {
    warnedDevKey = true;
    // eslint-disable-next-line no-console
    console.warn(
      '[ml/external-secrets] using dev-only fallback master key — '
        + 'set ML_EXTERNAL_CONFIG_KEY (≥32 chars) before any production traffic',
    );
  }
  return DEV_FALLBACK_MASTER_KEY;
}
