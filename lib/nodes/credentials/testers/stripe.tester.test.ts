// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/stripe.tester.test.ts — Fase 21.5
//
// Tests del tester upgrade real-preflight (Fase 21.5 mini-hardening).
// Pre-21.5 era declarative `ICredentialTestRequest` (sin tests, sin
// friendly-error mapping). Esta suite cubre:
//   · validateFormat — secretKey present/format (sk/rk live/test),
//     pk_* explicit reject, stripeAccountId opcional acct_*, apiVersion
//     opcional YYYY-MM-DD.
//   · Format-only mode vía `STRIPE_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — extracción correcta de StripeBalanceInfo
//     (livemode flag + environment inferred + available/pending lines).
//   · Real preflight 401/402/403/404/429/5xx → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · livemode mismatch (spoof detection) → friendly error.
//   · normalizeCredentialType — accepts variants (stripe, stripeApi,
//     stripeapi, stripepayment).
//   · TestResult shape canonical (success + data/error).
//
// Pattern: mock `globalThis.fetch` (lo que `retryFetch` invoca por
// dentro de `getBalance`). Paridad con `lib/services/stripe/schema.test.ts`
// y `quickbooks.tester.test.ts` Fase 20.6.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stripeTester } from './stripe.tester';

const realFetch = globalThis.fetch;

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
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

const FAKE_CREDS = {
  secretKey:       'sk_test_AbCdEfGhIjKlMnOpQrStUvWxYz0123',
  apiVersion:      '2024-04-10',
};

const FAKE_LIVE_CREDS = {
  secretKey:       'sk_live_AbCdEfGhIjKlMnOpQrStUvWxYz0123',
  apiVersion:      '2024-04-10',
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.STRIPE_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.STRIPE_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('StripeTester shape', () => {
  it('exposes service = "stripe"', () => {
    expect(stripeTester.service).toBe('stripe');
  });

  it('exposes the canonical supportedTypes', () => {
    expect(stripeTester.supportedTypes).toContain('stripe');
    expect(stripeTester.supportedTypes).toContain('stripeApi');
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('normalizeCredentialType (via test() routing)', () => {
  beforeEach(() => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
  });

  it('accepts "stripe"', async () => {
    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "stripeApi"', async () => {
    const r = await stripeTester.test('stripeApi', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "stripeapi" (case-insensitive)', async () => {
    const r = await stripeTester.test('stripeapi', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "stripePayment" alias', async () => {
    const r = await stripeTester.test('stripePayment', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('rejects unsupported credential type with descriptive error', async () => {
    const r = await stripeTester.test('squareApi', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Unsupported credential type/i);
    expect(r.error).toMatch(/squareApi/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat — pre-flight string validation
// ════════════════════════════════════════════════════════════════════

describe('validateFormat', () => {
  beforeEach(() => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
  });

  it('rejects missing secretKey', async () => {
    const r = await stripeTester.test('stripe', {
      apiVersion: '2024-04-10',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/secret key/i);
  });

  it('rejects publishable key pk_* explicitly', async () => {
    const r = await stripeTester.test('stripe', {
      secretKey: 'pk_test_AbCdEfGhIjKlMnOpQrStUvWxYz',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/publishable|pk_/i);
  });

  it('rejects malformed secretKey (no prefix)', async () => {
    const r = await stripeTester.test('stripe', {
      secretKey: 'plainstring1234567890',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/inválido|invalid|format/i);
  });

  it('rejects malformed stripeAccountId', async () => {
    const r = await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      stripeAccountId: 'badaccount',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/account.*inv|acct_/i);
  });

  it('rejects malformed apiVersion (not YYYY-MM-DD)', async () => {
    const r = await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      apiVersion: 'v2024',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/version/i);
  });

  it('accepts rk_live_* restricted key', async () => {
    const r = await stripeTester.test('stripe', {
      secretKey: 'rk_live_RestrictedKey0123456789',
    });
    expect(r.success).toBe(true);
  });

  it('accepts rk_test_* restricted key', async () => {
    const r = await stripeTester.test('stripe', {
      secretKey: 'rk_test_RestrictedKey0123456789',
    });
    expect(r.success).toBe(true);
  });

  it('accepts apiKey legacy alias', async () => {
    const r = await stripeTester.test('stripe', {
      apiKey: 'sk_test_AbCdEfGhIjKlMnOpQrStUvWxYz',
    });
    expect(r.success).toBe(true);
  });

  it('accepts well-formed stripeAccountId', async () => {
    const r = await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      stripeAccountId: 'acct_1AbCdEfGhIjKlMnO',
    });
    expect(r.success).toBe(true);
  });

  it('accepts apiVersion unset (defaults to 2024-04-10)', async () => {
    const r = await stripeTester.test('stripe', {
      secretKey: FAKE_CREDS.secretKey,
    });
    expect(r.success).toBe(true);
    expect(r.data?.config?.apiVersion).toBe('2024-04-10');
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only fallback (env var)
// ════════════════════════════════════════════════════════════════════

describe('format-only mode (STRIPE_TESTER_FORMAT_ONLY=1)', () => {
  it('skips real preflight and returns config snapshot', async () => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.data?.note).toMatch(/skipped/i);
    expect(r.data?.config?.hasSecretKey).toBe(true);
    expect(r.data?.config?.apiBaseUrl).toBe('https://api.stripe.com/v1');
  });

  it('infers environment=test from sk_test_ prefix', async () => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.data?.config?.environment).toBe('test');
  });

  it('infers environment=live from sk_live_ prefix', async () => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
    const r = await stripeTester.test('stripe', FAKE_LIVE_CREDS);
    expect(r.data?.config?.environment).toBe('live');
  });

  it('reports stripeAccountId in config when set', async () => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
    const r = await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      stripeAccountId: 'acct_1ConnectAccount',
    });
    expect(r.data?.config?.stripeAccountId).toBe('acct_1ConnectAccount');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight (200 OK)', () => {
  it('extracts BalanceInfo from Stripe response', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        object:    'balance',
        livemode:  false,
        available: [{ amount: 12345, currency: 'usd' }, { amount: 6789, currency: 'eur' }],
        pending:   [{ amount: 100, currency: 'usd' }],
      },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.environment).toBe('test');
    expect(r.data?.livemode).toBe(false);
    expect(r.data?.available).toEqual([
      { amount: 12345, currency: 'usd' },
      { amount: 6789, currency: 'eur' },
    ]);
    expect(r.data?.pending).toEqual([{ amount: 100, currency: 'usd' }]);
    expect(r.data?.apiVersion).toBe('2024-04-10');
    expect(r.data?.message).toMatch(/Stripe credentials OK/i);
  });

  it('reports environment=live when sk_live_ key + livemode=true', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: true, available: [], pending: [] },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_LIVE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.environment).toBe('live');
    expect(r.data?.livemode).toBe(true);
  });

  it('sends Authorization Bearer header', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;

    await stripeTester.test('stripe', FAKE_CREDS);
    const init = (fetchSpy.mock.calls[0] as any[])[1];
    expect(init.headers.Authorization).toBe(`Bearer ${FAKE_CREDS.secretKey}`);
  });

  it('sends Stripe-Version header', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;

    await stripeTester.test('stripe', FAKE_CREDS);
    const init = (fetchSpy.mock.calls[0] as any[])[1];
    expect(init.headers['Stripe-Version']).toBe('2024-04-10');
  });

  it('sends Stripe-Account header when configured (Connect mode)', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;

    await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      stripeAccountId: 'acct_1ConnectPlatform',
    });
    const init = (fetchSpy.mock.calls[0] as any[])[1];
    expect(init.headers['Stripe-Account']).toBe('acct_1ConnectPlatform');
  });

  it('hits /v1/balance endpoint', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;

    await stripeTester.test('stripe', FAKE_CREDS);
    const calledUrl = String((fetchSpy.mock.calls[0] as any[])[0]);
    expect(calledUrl).toMatch(/api\.stripe\.com\/v1\/balance/);
  });

  it('echoes stripeAccountId in success data when set', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    })) as any;

    const r = await stripeTester.test('stripe', {
      ...FAKE_CREDS,
      stripeAccountId: 'acct_1Echo',
    });
    expect(r.success).toBe(true);
    expect(r.data?.stripeAccountId).toBe('acct_1Echo');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — error mapping
// ════════════════════════════════════════════════════════════════════

describe('real preflight (error mapping)', () => {
  it('401 → friendly "Invalid Stripe secret key"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { type: 'invalid_request_error', message: 'Invalid API key provided' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/invalid stripe secret key|sk_live|sk_test|revoked/i);
  });

  it('402 → friendly "payment method or insufficient permissions"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 402,
      body: { error: { type: 'card_error', message: 'Payment required' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/payment method|insufficient permissions/i);
  });

  it('403 → friendly "Insufficient permissions / restricted keys"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { error: { type: 'permission_error', message: 'Insufficient scope on restricted key' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/insufficient permissions|restricted/i);
  });

  it('404 → friendly "Endpoint not found / Stripe-Account"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 404,
      body: { error: { type: 'invalid_request_error', message: 'No such account: acct_xxx' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/endpoint not found|stripe-account|acct_/i);
  });

  it('429 → friendly "Rate limited"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 429,
      body: { error: { type: 'rate_limit_error', message: 'Too many requests' } },
      headers: { 'Retry-After': '0' },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/rate limited|exponential backoff/i);
  }, 30_000);

  it('500 → friendly "Stripe service error"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 500,
      body: { error: { type: 'api_error', message: 'Internal server error' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/stripe service error|status\.stripe\.com/i);
  }, 30_000);

  it('503 → friendly "Stripe service error"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 503,
      body: { error: { type: 'api_error', message: 'Service unavailable' } },
    })) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/stripe service error|status\.stripe\.com/i);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// Network errors
// ════════════════════════════════════════════════════════════════════

describe('network errors', () => {
  it('ECONNREFUSED → friendly "connection refused"', async () => {
    const err: any = new Error('connect ECONNREFUSED 127.0.0.1:443');
    err.code = 'ECONNREFUSED';
    globalThis.fetch = vi.fn(async () => { throw err; }) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/connection refused|could not connect/i);
  }, 30_000);

  it('ETIMEDOUT → friendly "timed out"', async () => {
    const err: any = new Error('ETIMEDOUT');
    err.code = 'ETIMEDOUT';
    globalThis.fetch = vi.fn(async () => { throw err; }) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/timed out|timeout/i);
  }, 30_000);

  it('ENOTFOUND → friendly "host not found"', async () => {
    const err: any = new Error('getaddrinfo ENOTFOUND api.stripe.com');
    err.code = 'ENOTFOUND';
    globalThis.fetch = vi.fn(async () => { throw err; }) as any;

    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/dns|not found|host/i);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// livemode mismatch (spoof detection)
// ════════════════════════════════════════════════════════════════════

describe('livemode mismatch (spoof detection)', () => {
  it('test key + livemode=true → friendly "spoofed response"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: true, available: [], pending: [] },
    })) as any;

    // sk_test_* key but response says livemode=true → mismatch
    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/spoofed response|key tampering|livemode mismatch/i);
  });

  it('live key + livemode=false → friendly "spoofed response"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    })) as any;

    // sk_live_* key but response says livemode=false → mismatch
    const r = await stripeTester.test('stripe', FAKE_LIVE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/spoofed response|key tampering|livemode mismatch/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// TestResult shape contract
// ════════════════════════════════════════════════════════════════════

describe('TestResult shape', () => {
  it('success result has data, no error', async () => {
    process.env.STRIPE_TESTER_FORMAT_ONLY = '1';
    const r = await stripeTester.test('stripe', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data).toBeDefined();
    expect(r.error).toBeUndefined();
  });

  it('error result has error string, no data', async () => {
    const r = await stripeTester.test('stripe', { /* missing creds */ });
    expect(r.success).toBe(false);
    expect(typeof r.error).toBe('string');
    expect(r.data).toBeUndefined();
  });
});
