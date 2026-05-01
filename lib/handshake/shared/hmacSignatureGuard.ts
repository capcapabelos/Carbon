// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/hmacSignatureGuard.ts — Fase 29.2
//
// Generic HMAC signature verification reusable cross-service. Webhook
// signatures across modern APIs follow nearly identical schemes — HMAC
// of raw body with a per-app secret — but vary en:
//   · Algorithm (SHA-256 most common; SHA-1/SHA-512 legacy)
//   · Encoding (hex con `sha256=` prefix Meta-style; base64 raw WordPress
//     style; hex with version prefix Slack-style `v0=`)
//   · Header name (X-Hub-Signature-256 Meta, X-WC-Webhook-Signature WC,
//     X-Slack-Signature Slack, X-Twilio-Signature Twilio)
//
// Per-service thin wrappers en sus respectivos modules:
//   · `whatsappWebhookGuard.verifyMetaSignature` (Fase 28.2) — wraps
//     this with `{algorithm: 'sha256', encoding: 'hex', prefix: 'sha256='}`
//     [pre-Fase 29.2 implementation; not yet refactored to consume this
//     base — deferred Fase 29.3+ scope creep avoidance].
//   · `woocommerce.verifyWooCommerceSignature` (Fase 29.2) — wraps with
//     `{algorithm: 'sha256', encoding: 'base64', prefix: undefined}`.
//   · Future Slack: `{algorithm: 'sha256', encoding: 'hex', prefix: 'v0='}`
//     + version+timestamp prefix on body (custom pre-hash transform).
//   · Future Discord: Ed25519 — does NOT fit HMAC scheme, separate guard.
//
// Threat model
// ────────────
// Without verification, anyone con webhook URL knowledge puede inyectar
// spoofed events (spam, phishing, OT poisoning). Verification:
//   1. Read signature header per service convention.
//   2. Strip prefix if applicable (e.g. 'sha256=', 'v0=').
//   3. Compute HMAC(rawBody, secret, algorithm) → encoding.
//   4. timing-safe Buffer compare.
//
// Conservative API — returns `{valid, reason}` instead of throwing,
// caller decides surfacing (HTTP 401 vs audit log). Never leaks why
// verification failed to clients (HTTP responses should be 401/403
// without details).
// ═══════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'crypto';

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export type HmacAlgorithm = 'sha256' | 'sha1' | 'sha512';
export type HmacEncoding  = 'hex' | 'base64';

export interface HmacVerifyOptions {
  /** Hash algorithm — SHA-256 by default (most common 2024+). */
  algorithm: HmacAlgorithm;
  /** Output encoding — hex (Meta-style) o base64 (WordPress/WC style). */
  encoding: HmacEncoding;
  /** Optional prefix to strip from signature header before parsing
   *  (e.g. `sha256=` for Meta, `v0=` for Slack). When omitted, the
   *  signature is treated as raw encoded bytes. */
  prefix?: string;
  /** Whether the prefix match should be case-insensitive (Meta variant
   *  accepts lowercase + uppercase prefix). Default true. */
  caseInsensitivePrefix?: boolean;
}

export type SignatureVerificationReason =
  | 'ok'
  | 'missing_signature_header'
  | 'malformed_signature_header'
  | 'missing_secret'
  | 'missing_raw_body'
  | 'digest_mismatch';

export interface SignatureVerificationResult {
  valid:  boolean;
  reason: SignatureVerificationReason;
}

// ────────────────────────────────────────────────────────────────────
// Public API
// ────────────────────────────────────────────────────────────────────

/**
 * Verify an HMAC signature against a raw body. Generic across services.
 *
 * Conservative: returns `{valid: false, reason: ...}` instead of throwing
 * — caller decides how to surface. Never leaks why verification failed
 * to the client.
 *
 * @param rawBody Raw request body bytes (Buffer or string). Must be the
 *                exact bytes the service hashed — JSON re-stringify would
 *                change spacing/ordering and break the digest.
 * @param signatureHeader Value of the service-specific signature header
 *                        (e.g. `X-Hub-Signature-256`, `X-WC-Webhook-
 *                        Signature`). May be undefined or empty.
 * @param secret The per-app shared secret (Meta App Secret, WC webhook
 *               secret, Slack signing secret, etc.). Server-side ONLY.
 * @param opts   Algorithm + encoding + optional prefix.
 */
export function verifyHmacSignature(
  rawBody:         Buffer | string,
  signatureHeader: string | undefined | null,
  secret:          string | undefined | null,
  opts:            HmacVerifyOptions,
): SignatureVerificationResult {
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'missing_signature_header' };
  }
  if (!secret || typeof secret !== 'string') {
    return { valid: false, reason: 'missing_secret' };
  }
  if (rawBody == null) {
    return { valid: false, reason: 'missing_raw_body' };
  }

  // Strip prefix if configured
  let provided = signatureHeader.trim();
  if (opts.prefix !== undefined && opts.prefix !== '') {
    const caseInsensitive = opts.caseInsensitivePrefix !== false;
    if (caseInsensitive) {
      const lower = provided.toLowerCase();
      const prefixLower = opts.prefix.toLowerCase();
      if (!lower.startsWith(prefixLower)) {
        return { valid: false, reason: 'malformed_signature_header' };
      }
      provided = lower.slice(prefixLower.length);
    } else {
      if (!provided.startsWith(opts.prefix)) {
        return { valid: false, reason: 'malformed_signature_header' };
      }
      provided = provided.slice(opts.prefix.length);
    }
  }

  // Validate provided is well-formed for the configured encoding
  if (!isWellFormedDigest(provided, opts)) {
    return { valid: false, reason: 'malformed_signature_header' };
  }

  // Compute expected
  const bodyBuffer = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const computed = createHmac(opts.algorithm, secret).update(bodyBuffer).digest(opts.encoding);

  // Decode both to buffer for timing-safe compare. Lengths must match.
  const a = decodeDigest(provided, opts.encoding);
  const b = decodeDigest(computed, opts.encoding);
  if (!a || !b || a.length !== b.length) {
    return { valid: false, reason: 'digest_mismatch' };
  }
  return timingSafeEqual(a, b)
    ? { valid: true,  reason: 'ok' }
    : { valid: false, reason: 'digest_mismatch' };
}

/**
 * Sign a payload with the same scheme — utility for tests + round-trip
 * verification.
 */
export function signHmacPayload(
  rawBody: Buffer | string,
  secret:  string,
  opts:    HmacVerifyOptions,
): string {
  const bodyBuffer = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const digest = createHmac(opts.algorithm, secret).update(bodyBuffer).digest(opts.encoding);
  return opts.prefix ? `${opts.prefix}${digest}` : digest;
}

// ────────────────────────────────────────────────────────────────────
// Internal helpers
// ────────────────────────────────────────────────────────────────────

const HEX_RE = /^[a-f0-9]+$/i;
// Base64 (standard + URL-safe + with/without padding). Defensive accept all variants.
const BASE64_RE = /^[A-Za-z0-9+/=_-]+$/;

const EXPECTED_HEX_LENGTHS: Readonly<Record<HmacAlgorithm, number>> = {
  sha1:   40,
  sha256: 64,
  sha512: 128,
};

const EXPECTED_BASE64_LENGTH_RANGES: Readonly<Record<HmacAlgorithm, [number, number]>> = {
  // base64 of N bytes = ceil(N / 3) * 4. Allow ±4 chars for padding edge cases.
  sha1:   [27, 32],   // 20 bytes → 28 chars typical
  sha256: [40, 48],   // 32 bytes → 44 chars typical
  sha512: [84, 92],   // 64 bytes → 88 chars typical
};

function isWellFormedDigest(provided: string, opts: HmacVerifyOptions): boolean {
  if (!provided) return false;
  if (opts.encoding === 'hex') {
    if (!HEX_RE.test(provided)) return false;
    return provided.length === EXPECTED_HEX_LENGTHS[opts.algorithm];
  }
  // base64
  if (!BASE64_RE.test(provided)) return false;
  const [min, max] = EXPECTED_BASE64_LENGTH_RANGES[opts.algorithm];
  return provided.length >= min && provided.length <= max;
}

function decodeDigest(digest: string, encoding: HmacEncoding): Buffer | null {
  try {
    return Buffer.from(digest, encoding);
  } catch {
    return null;
  }
}
