// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/whatsapp.tester.test.ts — Fase 28.5
//
// Tests del tester upgrade real-preflight (Fase 28.5 mini-hardening).
// Pre-28.5 era raw fetch al `/{businessAccountId}` sin friendly-error
// mapping ni spoof detection. Esta suite cubre:
//   · validateFormat — accessToken non-empty, businessAccountId numeric
//     ≤20 digits via `isValidWABAId`, phoneNumberId opcional format-validated
//     cuando provided, apiVersion `vN.N` shape, graphApiBaseUrl URL valid.
//   · Format-only mode vía `WHATSAPP_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — WABA info parsing (id/name/timezone_id/
//     message_template_namespace) + spoof detection delegada.
//   · Real preflight 401/403/404/429/5xx → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · WABA mismatch (creds.businessAccountId vs response.id) → spoof guidance.
//   · normalizeCredentialType — accepts 5 variants (whatsapp/whatsAppApi/
//     whatsAppTriggerApi/accessToken/oAuth2).
//   · TestResult shape canonical.
//
// Pattern: mock `globalThis.fetch` (lo que el schema layer invoca via
// retryFetch dentro de `getWABA`). Paridad con telegram.tester.test Fase 23.5.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whatsappTester } from './whatsapp.tester';

const realFetch = globalThis.fetch;
const FAKE_TOKEN = 'EAA-fake-whatsapp-system-user-token';
const FAKE_WABA = '123456789012345';

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

const FAKE_CREDS = {
  accessToken:       FAKE_TOKEN,
  businessAccountId: FAKE_WABA,
  phoneNumberId:     '987654321098765',
};

const FAKE_VALID_WABA_INFO = {
  id:                          FAKE_WABA,
  name:                        'Acme Corp WhatsApp',
  timezone_id:                 '7',
  message_template_namespace:  'abcdef-1234-5678',
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.WHATSAPP_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.WHATSAPP_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('WhatsAppTester shape', () => {
  it('exposes service = "whatsapp"', () => {
    expect(whatsappTester.service).toBe('whatsapp');
  });

  it('supportedTypes includes 5 variants', () => {
    expect(whatsappTester.supportedTypes).toEqual([
      'whatsapp', 'whatsAppApi', 'whatsAppTriggerApi', 'accessToken', 'oAuth2',
    ]);
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('credential type normalization', () => {
  it('accepts canonical "whatsapp"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(true);
  });

  it.each(['whatsAppApi', 'whatsAppTriggerApi', 'accessToken', 'oAuth2'])(
    'accepts variant "%s"',
    async (variant) => {
      globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
      const result = await whatsappTester.test(variant, FAKE_CREDS);
      expect(result.success).toBe(true);
    },
  );

  it('rejects unknown credential type', async () => {
    const result = await whatsappTester.test('telegram', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Unsupported credential type/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat
// ════════════════════════════════════════════════════════════════════

describe('validateFormat', () => {
  it('rejects missing accessToken', async () => {
    const result = await whatsappTester.test('whatsapp', { businessAccountId: FAKE_WABA });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Access Token es obligatorio/);
  });

  it('accepts creds.token as accessToken alias', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', { token: FAKE_TOKEN, businessAccountId: FAKE_WABA });
    expect(result.success).toBe(true);
  });

  it('rejects missing businessAccountId', async () => {
    const result = await whatsappTester.test('whatsapp', { accessToken: FAKE_TOKEN });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Business Account ID.*es obligatorio/);
  });

  it('accepts creds.wabaId as businessAccountId alias', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', { accessToken: FAKE_TOKEN, wabaId: FAKE_WABA });
    expect(result.success).toBe(true);
  });

  it('rejects invalid businessAccountId format (alpha)', async () => {
    const result = await whatsappTester.test('whatsapp', {
      accessToken: FAKE_TOKEN, businessAccountId: 'abc-not-numeric',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Business Account ID format invalid/);
  });

  it('rejects invalid businessAccountId format (leading zero)', async () => {
    const result = await whatsappTester.test('whatsapp', {
      accessToken: FAKE_TOKEN, businessAccountId: '0123456789',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Business Account ID format invalid/);
  });

  it('rejects invalid businessAccountId format (too long)', async () => {
    const result = await whatsappTester.test('whatsapp', {
      accessToken: FAKE_TOKEN, businessAccountId: '123456789012345678901',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Business Account ID format invalid/);
  });

  it('rejects invalid phoneNumberId format when provided', async () => {
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, phoneNumberId: 'abc',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Phone Number ID format invalid/);
  });

  it('accepts empty phoneNumberId (optional field)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', {
      accessToken: FAKE_TOKEN, businessAccountId: FAKE_WABA,
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid apiVersion format', async () => {
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, apiVersion: '18.0',  // missing v prefix
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/API Version format invalid/);
  });

  it('accepts valid apiVersion (v19.0)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, apiVersion: 'v19.0',
    });
    expect(result.success).toBe(true);
  });

  it('rejects malformed graphApiBaseUrl', async () => {
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, graphApiBaseUrl: 'not a url',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Graph API Base URL invalid/);
  });

  it('accepts valid graphApiBaseUrl override', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, graphApiBaseUrl: 'https://my-proxy.example.com',
    });
    expect(result.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only mode (WHATSAPP_TESTER_FORMAT_ONLY=1)
// ════════════════════════════════════════════════════════════════════

describe('format-only fallback', () => {
  it('skips network call when env var set', async () => {
    process.env.WHATSAPP_TESTER_FORMAT_ONLY = '1';
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((result as any).data?.note).toMatch(/Connection test skipped/);
  });

  it('echoes config without leaking secrets', async () => {
    process.env.WHATSAPP_TESTER_FORMAT_ONLY = '1';
    const result = await whatsappTester.test('whatsapp', {
      ...FAKE_CREDS, appSecret: 'my-secret', authModel: 'embeddedSignup',
    });
    const config = (result as any).data?.config;
    expect(config.businessAccountId).toBe(FAKE_WABA);
    expect(config.phoneNumberId).toBe('987654321098765');
    expect(config.hasAccessToken).toBe(true);
    expect(config.hasAppSecret).toBe(true);
    expect(config.authModel).toBe('embeddedSignup');
    // Secrets NOT echoed
    expect(JSON.stringify(config)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(config)).not.toContain('my-secret');
  });

  it('format-only still validates format errors', async () => {
    process.env.WHATSAPP_TESTER_FORMAT_ONLY = '1';
    const result = await whatsappTester.test('whatsapp', { accessToken: FAKE_TOKEN });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Business Account ID/);
  });

  it('defaults authModel to systemUser when not provided', async () => {
    process.env.WHATSAPP_TESTER_FORMAT_ONLY = '1';
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect((result as any).data?.config.authModel).toBe('systemUser');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight — happy path', () => {
  it('returns WABA info on 200', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect((result as any).data).toMatchObject({
      message:           expect.stringMatching(/Acme Corp WhatsApp/),
      businessAccountId: FAKE_WABA,
      businessName:      'Acme Corp WhatsApp',
      timezone:          '7',
      templateNamespace: 'abcdef-1234-5678',
      phoneNumberId:     '987654321098765',
      apiVersion:        'v18.0',
    });
  });

  it('echoes apiVersion override when provided', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;

    const result = await whatsappTester.test('whatsapp', { ...FAKE_CREDS, apiVersion: 'v19.0' });
    expect((result as any).data?.apiVersion).toBe('v19.0');
  });

  it('handles WABA without optional fields gracefully', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { id: FAKE_WABA, name: 'Minimal WABA' },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect((result as any).data?.timezone).toBeNull();
    expect((result as any).data?.templateNamespace).toBeNull();
  });

  it('phoneNumberId echo is null when not in creds', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_WABA_INFO })) as any;

    const result = await whatsappTester.test('whatsapp', {
      accessToken: FAKE_TOKEN, businessAccountId: FAKE_WABA,
    });
    expect((result as any).data?.phoneNumberId).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// WABA mismatch — spoof detection
// ════════════════════════════════════════════════════════════════════

describe('WABA mismatch (spoof detection)', () => {
  it('detects mismatch and surfaces forensic detail', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { id: '999999999999999', name: 'Spoofed' },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/WABA ID mismatch/);
    expect(result.error).toMatch(/123456789012345/);
    expect(result.error).toMatch(/999999999999999/);
    expect(result.error).toMatch(/cross-tenant/);
  });
});

// ════════════════════════════════════════════════════════════════════
// HTTP error status mappings — friendly errors
// ════════════════════════════════════════════════════════════════════

describe('HTTP error → friendly mappings', () => {
  it('401 → invalid token guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { message: 'Invalid OAuth access token', code: 190, type: 'OAuthException' } },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Invalid access token/);
    expect(result.error).toMatch(/Meta App Dashboard/);
  });

  it('403 → forbidden / scope guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { error: { message: 'not authorized for this resource' } },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Forbidden/);
    expect(result.error).toMatch(/whatsapp_business_messaging|whatsapp_business_management/i);
  });

  it('404 → WABA not found', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 404,
      body: { error: { message: 'does not exist' } },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/WhatsApp Business Account not found/);
  });

  it('429 → rate limit + tier-based throttling note', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 429,
      body: { error: { message: 'rate limited' } },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Rate limited by Meta/);
    expect(result.error).toMatch(/per-tier/);
  });

  it.each([500, 502, 503, 504])('%dxx → service error', async (status) => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status, body: { error: { message: 'service unavailable' } },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Meta Graph API service error/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Network errors
// ════════════════════════════════════════════════════════════════════

describe('network errors → friendly mappings', () => {
  it('ECONNREFUSED → connection refused guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:443'); }) as any;
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Could not connect to Meta Graph API/);
  });

  it('ETIMEDOUT → connection timed out guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('ETIMEDOUT'); }) as any;
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/timed out/);
  });

  it('ENOTFOUND → DNS guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND graph.facebook.com'); }) as any;
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/host not found.*DNS/);
  });

  it('arbitrary error → truncates long messages', async () => {
    const longMsg = 'a'.repeat(300);
    globalThis.fetch = vi.fn(async () => { throw new Error(longMsg); }) as any;
    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error?.length).toBeLessThanOrEqual(210);
    expect(result.error).toMatch(/\.\.\.$/);
  });
});

// ════════════════════════════════════════════════════════════════════
// JSON parse failures + missing-id defensive
// ════════════════════════════════════════════════════════════════════

describe('JSON parse + missing-id defensive', () => {
  it('JSON parse failure surfaces friendly error', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false, status: 502,
      headers: { get: () => null },
      json: async () => { throw new Error('Unexpected token <'); },
      text: async () => '<html>...</html>',
    } as unknown as Response)) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('200 OK with missing id → friendly guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { name: 'Acme' /* no id */ },
    })) as any;

    const result = await whatsappTester.test('whatsapp', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/missing id field/);
  });
});
