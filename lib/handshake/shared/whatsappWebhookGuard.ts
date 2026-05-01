// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/whatsappWebhookGuard.ts — Fase 28.2
//
// Single source of truth para WhatsApp Business Cloud webhook signature
// verification (`X-Hub-Signature-256` HMAC-SHA256 sobre el raw body con
// `app_secret`) + template parameter sanitization. Consumido por:
//   · Backend handshake adapter (Fase 28.2) — assembleRequest defensiva
//     de template components, parseWebhookUpdate signature verification
//   · UI handshake adapter (Fase 28.3) — validateBody warnings sobre
//     template variables sin escape, signature secret missing
//   · Trigger adapter (Fase 28.5) — signature verification antes de
//     dispatch al executor
//   · Tests cross-layer
//
// Threat model
// ────────────
// **Webhook signature** (CRITICAL — gap pre-Fase 28): Meta firma cada
// webhook POST con `X-Hub-Signature-256: sha256=<hex>` donde el digest
// es HMAC-SHA256 del **raw body bytes** con `app_secret` como key. Sin
// verificación, cualquier endpoint público puede inyectar mensajes
// spoofed (spam, phishing, OT poisoning). Verification:
//   1. Read raw `X-Hub-Signature-256` header (case-insensitive in Meta).
//   2. Strip `sha256=` prefix.
//   3. Compute HMAC-SHA256(rawBody, app_secret) → hex.
//   4. timing-safe equals (Buffer-based, not String === — chosen-cipher
//      timing attack defense).
//
// **Template variable injection**: `params.components` se forwardea raw
// al Graph API sin validar shape. Un caller malicioso puede:
//   · Inyectar URL/phone components con valores de otros usuarios
//   · Llenar placeholders con HTML que el destinatario verá en su app
//   · Usar `parameters[].text` con caracteres de control (newline,
//     formato Unicode bidi) para spoofear el message body
// El guard provee `sanitizeTemplateParameter(value)` que strips control
// characters + caps length per Meta spec (≤1024 chars per param text).
//
// Reusable (Meta cross-product)
// ─────────────────────────────
// Instagram Graph API y Facebook Messenger usan la MISMA signature
// scheme (`X-Hub-Signature-256` HMAC-SHA256 con app_secret). El módulo
// expone `verifyMetaSignature(rawBody, signatureHeader, appSecret)` con
// API neutral — future Instagram/Messenger adapters pueden importarlo
// directamente sin duplicar la lógica de cripto.
// ═══════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'crypto';

// ────────────────────────────────────────────────────────────────────
// Signature verification
// ────────────────────────────────────────────────────────────────────

export interface SignatureVerificationResult {
  valid: boolean;
  /** Reason codes (computed even when valid for telemetry). */
  reason:
    | 'ok'
    | 'missing_signature_header'
    | 'malformed_signature_header'
    | 'missing_app_secret'
    | 'missing_raw_body'
    | 'digest_mismatch';
}

/**
 * Verify Meta `X-Hub-Signature-256` against the raw body. Used for
 * WhatsApp / Instagram Graph / Facebook Messenger webhooks (all share
 * the same signature scheme).
 *
 * Conservative: returns `{valid: false, reason: ...}` instead of throwing
 * — caller decides how to surface (HTTP 401, audit log, etc.). Never
 * leaks why verification failed to the client (HTTP response should be
 * 401/403 without details).
 *
 * @param rawBody Raw request body bytes (Buffer or string). Must be the
 *                exact bytes Meta hashed — JSON re-stringify would change
 *                spacing/ordering and break the digest.
 * @param signatureHeader Value of `X-Hub-Signature-256` header from the
 *                        request (e.g. `sha256=abc123...`). Case-insensitive
 *                        prefix.
 * @param appSecret The Meta App secret (NOT the access token).
 */
export function verifyMetaSignature(
  rawBody:        Buffer | string,
  signatureHeader: string | undefined | null,
  appSecret:      string | undefined | null,
): SignatureVerificationResult {
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'missing_signature_header' };
  }
  if (!appSecret || typeof appSecret !== 'string') {
    return { valid: false, reason: 'missing_app_secret' };
  }
  if (rawBody == null) {
    return { valid: false, reason: 'missing_raw_body' };
  }

  // Strip case-insensitive `sha256=` prefix
  const lower = signatureHeader.trim().toLowerCase();
  if (!lower.startsWith('sha256=')) {
    return { valid: false, reason: 'malformed_signature_header' };
  }
  const provided = lower.slice('sha256='.length);
  if (!/^[a-f0-9]+$/.test(provided) || provided.length !== 64) {
    return { valid: false, reason: 'malformed_signature_header' };
  }

  // Compute expected
  const bodyBuffer = typeof rawBody === 'string'
    ? Buffer.from(rawBody, 'utf8')
    : rawBody;
  const computed = createHmac('sha256', appSecret).update(bodyBuffer).digest('hex');

  // Timing-safe compare
  const a = Buffer.from(provided, 'hex');
  const b = Buffer.from(computed, 'hex');
  if (a.length !== b.length) {
    return { valid: false, reason: 'digest_mismatch' };
  }
  const equal = timingSafeEqual(a, b);
  return equal ? { valid: true, reason: 'ok' } : { valid: false, reason: 'digest_mismatch' };
}

/**
 * Sign a payload exactly the way Meta does — utility for tests + for
 * cases where we need to round-trip-check our own webhook receivers.
 */
export function signMetaPayload(
  rawBody:   Buffer | string,
  appSecret: string,
): string {
  const bodyBuffer = typeof rawBody === 'string'
    ? Buffer.from(rawBody, 'utf8')
    : rawBody;
  const digest = createHmac('sha256', appSecret).update(bodyBuffer).digest('hex');
  return `sha256=${digest}`;
}

// ────────────────────────────────────────────────────────────────────
// Template parameter sanitization
// ────────────────────────────────────────────────────────────────────

/**
 * Meta caps each template body parameter `text` at 1024 chars (per
 * Cloud API docs). Headers (when type=text) are capped at 60 chars.
 * Values longer than these caps are server-rejected; client-side cap
 * provides immediate feedback + defense-in-depth.
 */
export const TEMPLATE_PARAM_TEXT_MAX = 1024;
export const TEMPLATE_HEADER_TEXT_MAX = 60;

/**
 * Control characters that should never appear in template parameters:
 *   · C0 control chars (0x00-0x1F except \t, \n, \r which are debatable)
 *   · DEL (0x7F)
 *   · Unicode bidi override characters (RLO/LRO/etc.) — abused to spoof
 *     direction-of-read in chat client (see CVE-2021-42574 "Trojan Source").
 *
 * Sanitization strips them silently — caller can pre-validate to
 * surface a UI error if preferred.
 */
// `g`-flagged regex for replace-all + side-effect-free test variants
// (avoids the stateful `.lastIndex` bug where consecutive `.test()` calls
// on a shared `g` regex skip matches).
const CONTROL_CHARS_RE      = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const CONTROL_CHARS_TEST_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

const BIDI_CHARS = '\\u202A\\u202B\\u202C\\u202D\\u202E\\u2066\\u2067\\u2068\\u2069';
const BIDI_OVERRIDES_RE      = new RegExp(`[${BIDI_CHARS}]`, 'g');
const BIDI_OVERRIDES_TEST_RE = new RegExp(`[${BIDI_CHARS}]`);

/**
 * Strip control + bidi-override characters from a template parameter
 * text value. Returns the sanitized string. Idempotent.
 *
 * NOT applied to user-provided text in template SHELL (the template name,
 * language code) — those have their own validation in the schema layer.
 * This is for the runtime parameter values that fill `{{N}}` placeholders.
 */
export function sanitizeTemplateParameter(value: unknown, maxLength = TEMPLATE_PARAM_TEXT_MAX): string {
  if (typeof value !== 'string') return '';
  const stripped = value.replace(CONTROL_CHARS_RE, '').replace(BIDI_OVERRIDES_RE, '');
  if (stripped.length <= maxLength) return stripped;
  return stripped.slice(0, maxLength);
}

/**
 * Validate a parameter object shape per Meta spec. Returns a list of
 * issues (empty when valid).
 *
 * Meta parameter shape (Cloud API):
 *   { type: 'text' | 'currency' | 'date_time' | 'image' | 'document' | 'video' | 'payload', ... }
 *
 * For the MVP we validate `type='text'` shape only (most common); other
 * types pass through (Meta server-side validates). Future Fase: deeper
 * per-type validation.
 */
export function validateTemplateParameter(param: unknown): string[] {
  if (!param || typeof param !== 'object') {
    return ['parameter must be an object'];
  }
  const p = param as Record<string, unknown>;
  if (typeof p.type !== 'string') {
    return ['parameter.type is required (text|currency|date_time|image|document|video|payload)'];
  }
  if (p.type === 'text') {
    if (typeof p.text !== 'string') return ['text-type parameter requires .text string'];
    if (p.text.length > TEMPLATE_PARAM_TEXT_MAX) {
      return [`text-type parameter .text exceeds ${TEMPLATE_PARAM_TEXT_MAX} chars`];
    }
    if (CONTROL_CHARS_TEST_RE.test(p.text) || BIDI_OVERRIDES_TEST_RE.test(p.text)) {
      return ['text-type parameter contains control or bidi-override characters (use sanitizeTemplateParameter)'];
    }
  }
  return [];
}

/**
 * Validate a template component (header / body / button) shape.
 *
 * Meta component shape (Cloud API):
 *   { type: 'header' | 'body' | 'button', sub_type?: 'quick_reply' | 'url',
 *     index?: string|number, parameters: TemplateParameter[] }
 *
 * Returns issues array (empty = valid).
 */
export function validateTemplateComponent(comp: unknown): string[] {
  if (!comp || typeof comp !== 'object') {
    return ['component must be an object'];
  }
  const c = comp as Record<string, unknown>;
  const issues: string[] = [];

  const type = typeof c.type === 'string' ? c.type.toLowerCase() : '';
  if (!['header', 'body', 'button', 'footer'].includes(type)) {
    issues.push(`component.type must be one of header/body/button/footer (got '${c.type ?? '<missing>'}')`);
  }
  if (c.parameters !== undefined && !Array.isArray(c.parameters)) {
    issues.push('component.parameters must be an array');
    return issues;
  }
  if (Array.isArray(c.parameters)) {
    for (let i = 0; i < c.parameters.length; i++) {
      const sub = validateTemplateParameter(c.parameters[i]);
      for (const s of sub) issues.push(`parameters[${i}]: ${s}`);
    }
  }
  return issues;
}

/**
 * Walk a `components` array and sanitize each text-type parameter.
 * Returns a NEW array (no mutation of the input). Non-text parameters
 * pass through unchanged. Use cuando el adapter quiere apply defensive
 * sanitization before forwarding al Cloud API.
 */
export function sanitizeTemplateComponents(components: unknown): unknown[] {
  if (!Array.isArray(components)) return [];
  return components.map((c) => {
    if (!c || typeof c !== 'object') return c;
    const cobj = c as Record<string, unknown>;
    if (!Array.isArray(cobj.parameters)) return c;
    return {
      ...cobj,
      parameters: cobj.parameters.map((p) => {
        if (!p || typeof p !== 'object') return p;
        const pobj = p as Record<string, unknown>;
        if (pobj.type !== 'text') return p;
        return { ...pobj, text: sanitizeTemplateParameter(pobj.text) };
      }),
    };
  });
}

// ────────────────────────────────────────────────────────────────────
// Detection helpers — consumed by UI validateBody warnings
// ────────────────────────────────────────────────────────────────────

/**
 * True cuando el text contiene control or bidi-override chars que el
 * adapter strippearia. UI surface as Rule warning ("text contains
 * control characters that will be stripped at send-time").
 */
export function containsUnsafeChars(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  return CONTROL_CHARS_TEST_RE.test(text) || BIDI_OVERRIDES_TEST_RE.test(text);
}

/**
 * Approximate count of `{{N}}` placeholder slots in a template-shaped
 * string. Used to UI-validate that user provided enough parameters.
 *
 * NOT a parser — Meta templates don't allow nested or quoted `{{}}`,
 * so a simple regex match suffices. Rejects double `{` or stray brace.
 */
const TEMPLATE_PLACEHOLDER_RE = /\{\{(\d+)\}\}/g;

export function countTemplatePlaceholders(text: unknown): number {
  if (typeof text !== 'string') return 0;
  const matches = text.match(TEMPLATE_PLACEHOLDER_RE);
  return matches?.length ?? 0;
}
