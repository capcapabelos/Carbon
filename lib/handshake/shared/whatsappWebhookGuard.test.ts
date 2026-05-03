// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/whatsappWebhookGuard.test.ts — Fase 28.2
//
// Test suite covers:
//   · verifyMetaSignature happy path (digest matches)
//   · verifyMetaSignature failure modes (missing header / malformed /
//     missing secret / missing body / digest mismatch)
//   · timing-safe equals semantics (Buffer comparison)
//   · signMetaPayload round-trip with verifyMetaSignature
//   · sanitizeTemplateParameter (control chars, bidi overrides, length cap)
//   · validateTemplateParameter (type-text shape per Meta spec)
//   · validateTemplateComponent (header/body/button)
//   · sanitizeTemplateComponents (deep walk + defensive)
//   · containsUnsafeChars (UI warning detection)
//   · countTemplatePlaceholders (UI placeholder count helper)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { createHmac } from 'crypto';
import {
  TEMPLATE_HEADER_TEXT_MAX,
  TEMPLATE_PARAM_TEXT_MAX,
  containsUnsafeChars,
  countTemplatePlaceholders,
  sanitizeTemplateComponents,
  sanitizeTemplateParameter,
  signMetaPayload,
  validateTemplateComponent,
  validateTemplateParameter,
  verifyMetaSignature,
} from './whatsappWebhookGuard';

const APP_SECRET = 'super-secret-app-key-from-meta-app-dashboard';
const PAYLOAD    = JSON.stringify({ entry: [{ id: 'WABA-1', changes: [{ field: 'messages', value: {} }] }] });

function expectedSig(payload: string, secret = APP_SECRET): string {
  const digest = createHmac('sha256', secret).update(payload).digest('hex');
  return `sha256=${digest}`;
}

// ════════════════════════════════════════════════════════════════════
// verifyMetaSignature — happy paths
// ════════════════════════════════════════════════════════════════════

describe('verifyMetaSignature — happy paths', () => {
  it('valid signature returns valid=true reason=ok', () => {
    const sig = expectedSig(PAYLOAD);
    const out = verifyMetaSignature(PAYLOAD, sig, APP_SECRET);
    expect(out).toEqual({ valid: true, reason: 'ok' });
  });

  it('case-insensitive sha256= prefix accepted', () => {
    const sig = expectedSig(PAYLOAD).toUpperCase();
    const out = verifyMetaSignature(PAYLOAD, sig, APP_SECRET);
    expect(out.valid).toBe(true);
  });

  it('whitespace-trimmed header accepted', () => {
    const sig = `  ${expectedSig(PAYLOAD)}  `;
    const out = verifyMetaSignature(PAYLOAD, sig, APP_SECRET);
    expect(out.valid).toBe(true);
  });

  it('Buffer body verifies same as string body', () => {
    const sig = expectedSig(PAYLOAD);
    const out = verifyMetaSignature(Buffer.from(PAYLOAD, 'utf8'), sig, APP_SECRET);
    expect(out.valid).toBe(true);
  });

  it('roundtrip with signMetaPayload', () => {
    const sig = signMetaPayload(PAYLOAD, APP_SECRET);
    expect(verifyMetaSignature(PAYLOAD, sig, APP_SECRET)).toEqual({ valid: true, reason: 'ok' });
  });
});

// ════════════════════════════════════════════════════════════════════
// verifyMetaSignature — failure modes
// ════════════════════════════════════════════════════════════════════

describe('verifyMetaSignature — failure modes', () => {
  it('missing signature header → valid=false reason=missing_signature_header', () => {
    expect(verifyMetaSignature(PAYLOAD, undefined, APP_SECRET))
      .toEqual({ valid: false, reason: 'missing_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, null, APP_SECRET))
      .toEqual({ valid: false, reason: 'missing_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, '', APP_SECRET))
      .toEqual({ valid: false, reason: 'missing_signature_header' });
  });

  it('missing app secret → valid=false reason=missing_app_secret', () => {
    const sig = expectedSig(PAYLOAD);
    expect(verifyMetaSignature(PAYLOAD, sig, undefined))
      .toEqual({ valid: false, reason: 'missing_app_secret' });
    expect(verifyMetaSignature(PAYLOAD, sig, null))
      .toEqual({ valid: false, reason: 'missing_app_secret' });
    expect(verifyMetaSignature(PAYLOAD, sig, ''))
      .toEqual({ valid: false, reason: 'missing_app_secret' });
  });

  it('missing raw body → valid=false reason=missing_raw_body', () => {
    const sig = expectedSig(PAYLOAD);
    expect(verifyMetaSignature(null as any, sig, APP_SECRET))
      .toEqual({ valid: false, reason: 'missing_raw_body' });
    expect(verifyMetaSignature(undefined as any, sig, APP_SECRET))
      .toEqual({ valid: false, reason: 'missing_raw_body' });
  });

  it('malformed sig — wrong prefix', () => {
    expect(verifyMetaSignature(PAYLOAD, 'sha1=abc123', APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, 'md5=' + 'a'.repeat(64), APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, 'plain-string', APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('malformed sig — wrong length (not 64 hex chars)', () => {
    expect(verifyMetaSignature(PAYLOAD, 'sha256=abc', APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, 'sha256=' + 'a'.repeat(63), APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, 'sha256=' + 'a'.repeat(65), APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
  });

  it('malformed sig — non-hex chars', () => {
    expect(verifyMetaSignature(PAYLOAD, 'sha256=' + 'z'.repeat(64), APP_SECRET))
      .toEqual({ valid: false, reason: 'malformed_signature_header' });
    expect(verifyMetaSignature(PAYLOAD, 'sha256=' + 'A'.repeat(64), APP_SECRET))  // uppercase IS hex but lower triggers normalization
      .toEqual({ valid: false, reason: 'digest_mismatch' });  // it parses but won't match
  });

  it('digest mismatch — wrong app secret', () => {
    const sig = expectedSig(PAYLOAD);
    const out = verifyMetaSignature(PAYLOAD, sig, 'WRONG-SECRET');
    expect(out).toEqual({ valid: false, reason: 'digest_mismatch' });
  });

  it('digest mismatch — body tampered after signing', () => {
    const sig    = expectedSig(PAYLOAD);
    const tampered = PAYLOAD.replace('WABA-1', 'WABA-EVIL');
    const out = verifyMetaSignature(tampered, sig, APP_SECRET);
    expect(out).toEqual({ valid: false, reason: 'digest_mismatch' });
  });

  it('digest mismatch — different signature for different payload', () => {
    const sigForOther = expectedSig('{"different":"payload"}');
    const out = verifyMetaSignature(PAYLOAD, sigForOther, APP_SECRET);
    expect(out).toEqual({ valid: false, reason: 'digest_mismatch' });
  });
});

// ════════════════════════════════════════════════════════════════════
// signMetaPayload
// ════════════════════════════════════════════════════════════════════

describe('signMetaPayload', () => {
  it('returns sha256=<64-hex-chars>', () => {
    const sig = signMetaPayload(PAYLOAD, APP_SECRET);
    expect(sig).toMatch(/^sha256=[a-f0-9]{64}$/);
  });

  it('Buffer + string produce same digest', () => {
    const a = signMetaPayload(PAYLOAD, APP_SECRET);
    const b = signMetaPayload(Buffer.from(PAYLOAD, 'utf8'), APP_SECRET);
    expect(a).toBe(b);
  });

  it('different secrets → different digests (deterministic)', () => {
    const a = signMetaPayload(PAYLOAD, 'secret-1');
    const b = signMetaPayload(PAYLOAD, 'secret-2');
    expect(a).not.toBe(b);
  });

  it('signing same payload twice with same secret is deterministic', () => {
    const a = signMetaPayload(PAYLOAD, APP_SECRET);
    const b = signMetaPayload(PAYLOAD, APP_SECRET);
    expect(a).toBe(b);
  });
});

// ════════════════════════════════════════════════════════════════════
// sanitizeTemplateParameter
// ════════════════════════════════════════════════════════════════════

describe('sanitizeTemplateParameter', () => {
  it('strips C0 control chars (0x00-0x08, 0x0B-0x0C, 0x0E-0x1F)', () => {
    expect(sanitizeTemplateParameter('hello\x00world')).toBe('helloworld');
    expect(sanitizeTemplateParameter('hello\x07world')).toBe('helloworld');
    expect(sanitizeTemplateParameter('hello\x1Fworld')).toBe('helloworld');
  });

  it('preserves \\n \\r \\t (whitespace allowed in WhatsApp body)', () => {
    expect(sanitizeTemplateParameter('hello\nworld')).toBe('hello\nworld');
    expect(sanitizeTemplateParameter('hello\tworld')).toBe('hello\tworld');
    expect(sanitizeTemplateParameter('hello\rworld')).toBe('hello\rworld');
  });

  it('strips DEL (0x7F)', () => {
    expect(sanitizeTemplateParameter('hello\x7Fworld')).toBe('helloworld');
  });

  it('strips bidi override chars (Trojan Source defense)', () => {
    expect(sanitizeTemplateParameter('hello‮evil')).toBe('helloevil');
    expect(sanitizeTemplateParameter('a⁦b⁩c')).toBe('abc');
  });

  it('caps text at TEMPLATE_PARAM_TEXT_MAX (1024)', () => {
    const long = 'a'.repeat(2000);
    const out = sanitizeTemplateParameter(long);
    expect(out.length).toBe(TEMPLATE_PARAM_TEXT_MAX);
    expect(TEMPLATE_PARAM_TEXT_MAX).toBe(1024);
  });

  it('respects custom maxLength (header cap=60)', () => {
    expect(TEMPLATE_HEADER_TEXT_MAX).toBe(60);
    const out = sanitizeTemplateParameter('a'.repeat(100), TEMPLATE_HEADER_TEXT_MAX);
    expect(out.length).toBe(60);
  });

  it('returns empty string for non-string inputs', () => {
    expect(sanitizeTemplateParameter(null)).toBe('');
    expect(sanitizeTemplateParameter(undefined)).toBe('');
    expect(sanitizeTemplateParameter(123)).toBe('');
    expect(sanitizeTemplateParameter({})).toBe('');
  });

  it('idempotent (sanitizing twice = sanitizing once)', () => {
    const dirty = 'hi\x00‮there\x07';
    const a = sanitizeTemplateParameter(dirty);
    const b = sanitizeTemplateParameter(a);
    expect(a).toBe(b);
  });

  it('preserves clean text unchanged', () => {
    expect(sanitizeTemplateParameter('Hello, World!')).toBe('Hello, World!');
    expect(sanitizeTemplateParameter('emoji 👋 ok')).toBe('emoji 👋 ok');
  });
});

// ════════════════════════════════════════════════════════════════════
// validateTemplateParameter
// ════════════════════════════════════════════════════════════════════

describe('validateTemplateParameter', () => {
  it('text-type with valid .text → no issues', () => {
    expect(validateTemplateParameter({ type: 'text', text: 'Hello' })).toEqual([]);
  });

  it('non-object input → error', () => {
    expect(validateTemplateParameter(null)).toContain('parameter must be an object');
    expect(validateTemplateParameter('string')).toContain('parameter must be an object');
    expect(validateTemplateParameter(undefined)).toContain('parameter must be an object');
  });

  it('missing .type → error', () => {
    const issues = validateTemplateParameter({ text: 'x' });
    expect(issues.some((s) => s.includes('parameter.type is required'))).toBe(true);
  });

  it('text-type missing .text → error', () => {
    const issues = validateTemplateParameter({ type: 'text' });
    expect(issues.some((s) => s.includes('text-type parameter requires .text'))).toBe(true);
  });

  it('text-type with non-string .text → error', () => {
    const issues = validateTemplateParameter({ type: 'text', text: 123 });
    expect(issues).toEqual(['text-type parameter requires .text string']);
  });

  it('text-type exceeds 1024 chars → error', () => {
    const issues = validateTemplateParameter({ type: 'text', text: 'a'.repeat(1025) });
    expect(issues[0]).toMatch(/exceeds 1024 chars/);
  });

  it('text-type with control chars → error', () => {
    const issues = validateTemplateParameter({ type: 'text', text: 'hello\x00world' });
    expect(issues[0]).toMatch(/control or bidi-override/);
  });

  it('text-type with bidi override → error', () => {
    const issues = validateTemplateParameter({ type: 'text', text: 'hi‮there' });
    expect(issues[0]).toMatch(/control or bidi-override/);
  });

  it('non-text types pass through without deep validation (server-side validates)', () => {
    expect(validateTemplateParameter({ type: 'currency', currency: { code: 'USD', amount_1000: 1000 } })).toEqual([]);
    expect(validateTemplateParameter({ type: 'image', image: { link: 'https://x' } })).toEqual([]);
    expect(validateTemplateParameter({ type: 'date_time', date_time: { fallback_value: '2026-04-30' } })).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateTemplateComponent
// ════════════════════════════════════════════════════════════════════

describe('validateTemplateComponent', () => {
  it('valid body component with text params', () => {
    const issues = validateTemplateComponent({
      type: 'body',
      parameters: [{ type: 'text', text: 'John' }, { type: 'text', text: 'order #1234' }],
    });
    expect(issues).toEqual([]);
  });

  it('valid header / body / button / footer types', () => {
    for (const type of ['header', 'body', 'button', 'footer']) {
      expect(validateTemplateComponent({ type })).toEqual([]);
    }
  });

  it('invalid type rejected', () => {
    const issues = validateTemplateComponent({ type: 'unknown' });
    expect(issues[0]).toMatch(/component\.type must be one of/);
  });

  it('non-object input rejected', () => {
    expect(validateTemplateComponent(null)).toContain('component must be an object');
    expect(validateTemplateComponent('string')).toContain('component must be an object');
  });

  it('parameters must be array (not object/string)', () => {
    expect(validateTemplateComponent({ type: 'body', parameters: { text: 'x' } }))
      .toContain('component.parameters must be an array');
  });

  it('aggregates parameter issues with index prefix', () => {
    const issues = validateTemplateComponent({
      type: 'body',
      parameters: [
        { type: 'text', text: 'good' },
        { type: 'text', text: 'a'.repeat(2000) },
        { type: 'text', text: 'hi\x00bad' },
      ],
    });
    expect(issues.some((s) => s.startsWith('parameters[1]:') && s.includes('exceeds'))).toBe(true);
    expect(issues.some((s) => s.startsWith('parameters[2]:') && s.includes('control'))).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// sanitizeTemplateComponents
// ════════════════════════════════════════════════════════════════════

describe('sanitizeTemplateComponents', () => {
  it('strips control chars from text-type parameters', () => {
    const out = sanitizeTemplateComponents([
      { type: 'body', parameters: [{ type: 'text', text: 'hi\x00world' }] },
    ]) as any[];
    expect(out[0].parameters[0].text).toBe('hiworld');
  });

  it('preserves non-text parameters unchanged', () => {
    const out = sanitizeTemplateComponents([
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'clean' },
          { type: 'currency', currency: { code: 'USD', amount_1000: 1000 } },
        ],
      },
    ]) as any[];
    expect(out[0].parameters[1]).toEqual({ type: 'currency', currency: { code: 'USD', amount_1000: 1000 } });
  });

  it('caps each text parameter at 1024 chars', () => {
    const out = sanitizeTemplateComponents([
      { type: 'body', parameters: [{ type: 'text', text: 'a'.repeat(2000) }] },
    ]) as any[];
    expect(out[0].parameters[0].text.length).toBe(1024);
  });

  it('returns empty array for non-array input', () => {
    expect(sanitizeTemplateComponents(null)).toEqual([]);
    expect(sanitizeTemplateComponents(undefined)).toEqual([]);
    expect(sanitizeTemplateComponents({} as any)).toEqual([]);
  });

  it('preserves component type + sub_type + index', () => {
    const out = sanitizeTemplateComponents([
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'text', text: 'Yes' }] },
    ]) as any[];
    expect(out[0]).toMatchObject({ type: 'button', sub_type: 'quick_reply', index: '0' });
  });

  it('does NOT mutate input', () => {
    const input = [{ type: 'body', parameters: [{ type: 'text', text: 'hi\x00there' }] }];
    sanitizeTemplateComponents(input);
    expect((input[0].parameters[0] as any).text).toBe('hi\x00there');
  });

  it('handles missing parameters gracefully', () => {
    const out = sanitizeTemplateComponents([{ type: 'body' /* no parameters */ }]) as any[];
    expect(out[0]).toEqual({ type: 'body' });
  });
});

// ════════════════════════════════════════════════════════════════════
// containsUnsafeChars
// ════════════════════════════════════════════════════════════════════

describe('containsUnsafeChars', () => {
  it.each([
    'hello\x00world',
    'hi\x07there',
    'a\x1Fb',
    'b\x7Fc',
    'd‮e',
    'f⁦g',
  ])('detects "%s"', (s) => {
    expect(containsUnsafeChars(s)).toBe(true);
  });

  it('returns false for clean text', () => {
    expect(containsUnsafeChars('Hello, World!')).toBe(false);
    expect(containsUnsafeChars('multi\nline')).toBe(false);
    expect(containsUnsafeChars('emoji 👋')).toBe(false);
    expect(containsUnsafeChars('')).toBe(false);
  });

  it('returns false for non-string', () => {
    expect(containsUnsafeChars(null)).toBe(false);
    expect(containsUnsafeChars(undefined)).toBe(false);
    expect(containsUnsafeChars(123)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// countTemplatePlaceholders
// ════════════════════════════════════════════════════════════════════

describe('countTemplatePlaceholders', () => {
  it.each([
    ['{{1}}', 1],
    ['Hello {{1}}, your order #{{2}} is shipped.', 2],
    ['{{1}} {{2}} {{3}} {{4}}', 4],
    ['Plain text no placeholders', 0],
    ['{1} not a placeholder', 0],
    ['{{abc}} not a numeric placeholder', 0],
    ['{{1}} {{1}}', 2],  // duplicate index counts as 2
    ['', 0],
  ])('counts "%s" → %d', (text, expected) => {
    expect(countTemplatePlaceholders(text)).toBe(expected);
  });

  it('returns 0 for non-string', () => {
    expect(countTemplatePlaceholders(null)).toBe(0);
    expect(countTemplatePlaceholders(undefined)).toBe(0);
    expect(countTemplatePlaceholders(123)).toBe(0);
  });
});
