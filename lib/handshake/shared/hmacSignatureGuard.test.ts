// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/hmacSignatureGuard.test.ts — Fase 29.2
//
// Test suite covers the parametrized HMAC signature verifier:
//   · WC-style (sha256 + base64, no prefix)
//   · Meta-style (sha256 + hex + 'sha256=' prefix, case-insensitive)
//   · Slack-style (sha256 + hex + 'v0=' prefix, case-sensitive)
//   · sha1 + sha512 algorithm support
//   · Failure modes (missing header / malformed / missing secret /
//     missing body / digest mismatch)
//   · Timing-safe semantics + length-mismatch defense
//   · signHmacPayload roundtrip
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { createHmac } from 'crypto';
import {
  signHmacPayload,
  verifyHmacSignature,
  type HmacVerifyOptions,
} from './hmacSignatureGuard';

const SECRET = 'super-secret-key';
const PAYLOAD = JSON.stringify({ id: 999, status: 'completed' });

const WC_OPTS: HmacVerifyOptions  = { algorithm: 'sha256', encoding: 'base64' };
const META_OPTS: HmacVerifyOptions = { algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' };
const SLACK_OPTS: HmacVerifyOptions = { algorithm: 'sha256', encoding: 'hex', prefix: 'v0=', caseInsensitivePrefix: false };
const SHA1_OPTS: HmacVerifyOptions = { algorithm: 'sha1', encoding: 'hex' };
const SHA512_OPTS: HmacVerifyOptions = { algorithm: 'sha512', encoding: 'base64' };

function manualSign(payload: string, secret: string, algo: 'sha1' | 'sha256' | 'sha512', encoding: 'hex' | 'base64'): string {
  return createHmac(algo, secret).update(payload).digest(encoding);
}

// ════════════════════════════════════════════════════════════════════
// WC-style (sha256 + base64, no prefix)
// ════════════════════════════════════════════════════════════════════

describe('verifyHmacSignature — WC-style (sha256 base64 no prefix)', () => {
  it('valid signature → ok', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, WC_OPTS)).toEqual({ valid: true, reason: 'ok' });
  });

  it('roundtrip with signHmacPayload', () => {
    const sig = signHmacPayload(PAYLOAD, SECRET, WC_OPTS);
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, WC_OPTS).valid).toBe(true);
  });

  it('digest mismatch with wrong secret', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(PAYLOAD, sig, 'WRONG', WC_OPTS))
      .toEqual({ valid: false, reason: 'digest_mismatch' });
  });

  it('digest mismatch when body tampered', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(PAYLOAD.replace('completed', 'cancelled'), sig, SECRET, WC_OPTS))
      .toEqual({ valid: false, reason: 'digest_mismatch' });
  });

  it('Buffer body verifies same as string body', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(Buffer.from(PAYLOAD, 'utf8'), sig, SECRET, WC_OPTS).valid).toBe(true);
  });

  it('whitespace-trimmed header accepted', () => {
    const sig = `  ${manualSign(PAYLOAD, SECRET, 'sha256', 'base64')}  `;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, WC_OPTS).valid).toBe(true);
  });

  it('rejects malformed base64 (e.g. wrong length)', () => {
    expect(verifyHmacSignature(PAYLOAD, 'short', SECRET, WC_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyHmacSignature(PAYLOAD, 'a'.repeat(100), SECRET, WC_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('rejects non-base64 chars', () => {
    expect(verifyHmacSignature(PAYLOAD, '*'.repeat(44), SECRET, WC_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });
});

// ════════════════════════════════════════════════════════════════════
// Meta-style (sha256 + hex + 'sha256=' prefix, case-insensitive)
// ════════════════════════════════════════════════════════════════════

describe('verifyHmacSignature — Meta-style (sha256 hex sha256= prefix)', () => {
  it('valid signature with sha256= prefix → ok', () => {
    const digest = manualSign(PAYLOAD, SECRET, 'sha256', 'hex');
    const sig = `sha256=${digest}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, META_OPTS)).toEqual({ valid: true, reason: 'ok' });
  });

  it('case-insensitive prefix accepted (default)', () => {
    const digest = manualSign(PAYLOAD, SECRET, 'sha256', 'hex');
    expect(verifyHmacSignature(PAYLOAD, `SHA256=${digest}`, SECRET, META_OPTS).valid).toBe(true);
    expect(verifyHmacSignature(PAYLOAD, `Sha256=${digest}`, SECRET, META_OPTS).valid).toBe(true);
  });

  it('rejects wrong prefix (sha1=)', () => {
    const sig = `sha1=${manualSign(PAYLOAD, SECRET, 'sha256', 'hex')}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('rejects raw digest without prefix', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'hex');
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('rejects malformed hex (non-hex chars)', () => {
    const sig = `sha256=${'z'.repeat(64)}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('rejects wrong-length hex (not 64 chars for sha256)', () => {
    expect(verifyHmacSignature(PAYLOAD, `sha256=${'a'.repeat(63)}`, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyHmacSignature(PAYLOAD, `sha256=${'a'.repeat(65)}`, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('digest mismatch with valid format but wrong content', () => {
    const sig = `sha256=${'a'.repeat(64)}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, META_OPTS))
      .toEqual({ valid: false, reason: 'digest_mismatch' });
  });
});

// ════════════════════════════════════════════════════════════════════
// Slack-style (sha256 + hex + 'v0=' prefix, case-SENSITIVE)
// ════════════════════════════════════════════════════════════════════

describe('verifyHmacSignature — Slack-style (case-sensitive prefix)', () => {
  it('valid signature with v0= prefix → ok', () => {
    const sig = `v0=${manualSign(PAYLOAD, SECRET, 'sha256', 'hex')}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, SLACK_OPTS).valid).toBe(true);
  });

  it('REJECTS uppercase prefix when caseInsensitivePrefix=false', () => {
    const sig = `V0=${manualSign(PAYLOAD, SECRET, 'sha256', 'hex')}`;
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, SLACK_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });
});

// ════════════════════════════════════════════════════════════════════
// SHA-1 + SHA-512 algorithm support
// ════════════════════════════════════════════════════════════════════

describe('verifyHmacSignature — alternative algorithms', () => {
  it('sha1 + hex (40 chars)', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha1', 'hex');
    expect(sig).toHaveLength(40);
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, SHA1_OPTS).valid).toBe(true);
  });

  it('sha1 rejects wrong length', () => {
    expect(verifyHmacSignature(PAYLOAD, 'a'.repeat(64), SECRET, SHA1_OPTS))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('sha512 + base64', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha512', 'base64');
    expect(verifyHmacSignature(PAYLOAD, sig, SECRET, SHA512_OPTS).valid).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Failure modes
// ════════════════════════════════════════════════════════════════════

describe('verifyHmacSignature — failure modes', () => {
  it('missing signature header → missing_signature_header', () => {
    expect(verifyHmacSignature(PAYLOAD, undefined, SECRET, WC_OPTS).reason).toBe('missing_signature_header');
    expect(verifyHmacSignature(PAYLOAD, null, SECRET, WC_OPTS).reason).toBe('missing_signature_header');
    expect(verifyHmacSignature(PAYLOAD, '', SECRET, WC_OPTS).reason).toBe('missing_signature_header');
  });

  it('missing secret → missing_secret', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(PAYLOAD, sig, undefined, WC_OPTS).reason).toBe('missing_secret');
    expect(verifyHmacSignature(PAYLOAD, sig, null, WC_OPTS).reason).toBe('missing_secret');
    expect(verifyHmacSignature(PAYLOAD, sig, '', WC_OPTS).reason).toBe('missing_secret');
  });

  it('missing raw body → missing_raw_body', () => {
    const sig = manualSign(PAYLOAD, SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(null as any, sig, SECRET, WC_OPTS).reason).toBe('missing_raw_body');
    expect(verifyHmacSignature(undefined as any, sig, SECRET, WC_OPTS).reason).toBe('missing_raw_body');
  });

  it('different signature for different payload → digest_mismatch', () => {
    const sigForOther = manualSign('{"different":"payload"}', SECRET, 'sha256', 'base64');
    expect(verifyHmacSignature(PAYLOAD, sigForOther, SECRET, WC_OPTS).reason).toBe('digest_mismatch');
  });
});

// ════════════════════════════════════════════════════════════════════
// signHmacPayload
// ════════════════════════════════════════════════════════════════════

describe('signHmacPayload', () => {
  it('returns raw digest (no prefix) when opts.prefix omitted', () => {
    const sig = signHmacPayload(PAYLOAD, SECRET, WC_OPTS);
    expect(sig).not.toMatch(/^sha256=/);
    expect(sig.length).toBeGreaterThanOrEqual(40);
  });

  it('returns prefixed digest when opts.prefix set', () => {
    const sig = signHmacPayload(PAYLOAD, SECRET, META_OPTS);
    expect(sig).toMatch(/^sha256=[a-f0-9]{64}$/);
  });

  it('Buffer + string produce same digest', () => {
    const a = signHmacPayload(PAYLOAD, SECRET, WC_OPTS);
    const b = signHmacPayload(Buffer.from(PAYLOAD, 'utf8'), SECRET, WC_OPTS);
    expect(a).toBe(b);
  });

  it('different secrets → different digests (deterministic)', () => {
    const a = signHmacPayload(PAYLOAD, 'secret-1', WC_OPTS);
    const b = signHmacPayload(PAYLOAD, 'secret-2', WC_OPTS);
    expect(a).not.toBe(b);
  });

  it('signing same payload twice with same secret is deterministic', () => {
    const a = signHmacPayload(PAYLOAD, SECRET, WC_OPTS);
    const b = signHmacPayload(PAYLOAD, SECRET, WC_OPTS);
    expect(a).toBe(b);
  });
});
