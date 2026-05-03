// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/quickbooks.tester.test.ts — Fase 20.6
//
// Tests del tester upgrade real-preflight (Fase 20.6 mini-hardening).
// Pre-20.6 era format-only (sin tests). Esta suite cubre:
//   · validateFormat — accessToken/realmId presentes, realmId numérico,
//     environment ∈ {production, sandbox} (default 'production').
//   · Format-only mode vía `QUICKBOOKS_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — extracción correcta de CompanyInfo.
//   · Real preflight 401/403/404/429 → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · normalizeCredentialType — accepts variants.
//   · TestResult shape canonical (success + data/error).
//
// Pattern: mock `globalThis.fetch` (lo que `retryFetch` invoca por
// dentro de `getCompanyInfo`). Paridad con `lib/services/quickbooks/
// schema.test.ts`.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quickbooksTester } from './quickbooks.tester';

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
  accessToken: 'oauth-bearer-x',
  realmId:     '1234567890',
  environment: 'production',
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.QUICKBOOKS_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.QUICKBOOKS_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('QuickBooksTester shape', () => {
  it('exposes service = "quickbooks"', () => {
    expect(quickbooksTester.service).toBe('quickbooks');
  });

  it('exposes the canonical supportedTypes', () => {
    expect(quickbooksTester.supportedTypes).toContain('quickbooks');
    expect(quickbooksTester.supportedTypes).toContain('quickbooksOAuth2');
    expect(quickbooksTester.supportedTypes).toContain('quickbooksOAuth2Api');
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('normalizeCredentialType (via test() routing)', () => {
  beforeEach(() => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
  });

  it('accepts "quickbooks"', async () => {
    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "quickbooksOAuth2Api"', async () => {
    const r = await quickbooksTester.test('quickbooksOAuth2Api', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "quickbooksoauth2" (case-insensitive)', async () => {
    const r = await quickbooksTester.test('quickbooksoauth2', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "QBO" alias', async () => {
    const r = await quickbooksTester.test('QBO', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "intuit" alias', async () => {
    const r = await quickbooksTester.test('intuit', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('rejects unsupported credential type with descriptive error', async () => {
    const r = await quickbooksTester.test('xeroApi', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Unsupported credential type/i);
    expect(r.error).toMatch(/xeroApi/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat — pre-flight string validation
// ════════════════════════════════════════════════════════════════════

describe('validateFormat', () => {
  beforeEach(() => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
  });

  it('rejects missing accessToken', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      realmId: '1234567890',
      environment: 'production',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/access token/i);
  });

  it('rejects missing realmId', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-x',
      environment: 'production',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/realm id|company/i);
  });

  it('rejects non-numeric realmId', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-x',
      realmId: 'abc12def',
      environment: 'production',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/realm id inválido|invalid/i);
  });

  it('rejects realmId longer than 20 chars', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-x',
      realmId: '123456789012345678901',
      environment: 'production',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/realm id inválido|invalid/i);
  });

  it('rejects unsupported environment value', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-x',
      realmId: '1234567890',
      environment: 'staging',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/environment/i);
  });

  it('accepts environment unset (defaults to production)', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-x',
      realmId: '1234567890',
    });
    expect(r.success).toBe(true);
    expect(r.data?.config?.environment).toBe('production');
  });

  it('accepts legacy alias "token" instead of accessToken', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      token: 'tok-y',
      realmId: '1234567890',
      environment: 'sandbox',
    });
    expect(r.success).toBe(true);
  });

  it('accepts legacy alias "companyId" instead of realmId', async () => {
    const r = await quickbooksTester.test('quickbooks', {
      accessToken: 'tok-z',
      companyId: '9999999999',
      environment: 'sandbox',
    });
    expect(r.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only fallback (env var)
// ════════════════════════════════════════════════════════════════════

describe('format-only mode (QUICKBOOKS_TESTER_FORMAT_ONLY=1)', () => {
  it('skips real preflight and returns config snapshot', async () => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.data?.note).toMatch(/skipped/i);
    expect(r.data?.config?.realmId).toBe('1234567890');
    expect(r.data?.config?.hasAccessToken).toBe(true);
  });

  it('reports apiBaseUrl based on environment (production)', async () => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
    const r = await quickbooksTester.test('quickbooks', {
      ...FAKE_CREDS,
      environment: 'production',
    });
    expect(r.data?.config?.apiBaseUrl).toBe('https://quickbooks.api.intuit.com');
  });

  it('reports apiBaseUrl based on environment (sandbox)', async () => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
    const r = await quickbooksTester.test('quickbooks', {
      ...FAKE_CREDS,
      environment: 'sandbox',
    });
    expect(r.data?.config?.apiBaseUrl).toBe('https://sandbox-quickbooks.api.intuit.com');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight (200 OK)', () => {
  it('extracts CompanyInfo from QBO response', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        CompanyInfo: {
          LegalName:            'Acme Test LLC',
          CompanyName:          'Acme',
          Country:              'US',
          SupportedLanguages:   'en',
          FiscalYearStartMonth: 'January',
        },
      },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.legalName).toBe('Acme Test LLC');
    expect(r.data?.companyName).toBe('Acme');
    expect(r.data?.country).toBe('US');
    expect(r.data?.fiscalYearStartMonth).toBe('January');
    expect(r.data?.realmId).toBe('1234567890');
    expect(r.data?.environment).toBe('production');
    expect(r.data?.message).toMatch(/Acme Test LLC/);
  });

  it('routes to sandbox base URL when environment=sandbox', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'Sandbox Co' } },
    }));
    globalThis.fetch = fetchSpy as any;

    const r = await quickbooksTester.test('quickbooks', {
      ...FAKE_CREDS,
      environment: 'sandbox',
    });
    expect(r.success).toBe(true);
    expect(r.data?.environment).toBe('sandbox');
    const calledUrl = String((fetchSpy.mock.calls[0] as any[])[0]);
    expect(calledUrl).toMatch(/sandbox-quickbooks\.api\.intuit\.com/);
  });

  it('sends Authorization Bearer header', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'Acme' } },
    }));
    globalThis.fetch = fetchSpy as any;

    await quickbooksTester.test('quickbooks', FAKE_CREDS);
    const init = (fetchSpy.mock.calls[0] as any[])[1];
    expect(init.headers.Authorization).toBe('Bearer oauth-bearer-x');
  });

  it('hits /v3/company/{realmId}/companyinfo/{realmId} path', async () => {
    const fetchSpy = vi.fn(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'Acme' } },
    }));
    globalThis.fetch = fetchSpy as any;

    await quickbooksTester.test('quickbooks', FAKE_CREDS);
    const calledUrl = String((fetchSpy.mock.calls[0] as any[])[0]);
    expect(calledUrl).toMatch(/\/v3\/company\/1234567890\/companyinfo\/1234567890/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — error mapping
// ════════════════════════════════════════════════════════════════════

describe('real preflight (error mapping)', () => {
  it('401 → friendly "OAuth token expired"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { Fault: { Error: [{ Message: 'Invalid token', Detail: 'Token expired' }] } },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/oauth token|expired|invalid|re-conecta/i);
  });

  it('403 → friendly "Insufficient scope"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { Fault: { Error: [{ Message: 'Insufficient permissions', Detail: 'Scope required' }] } },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/scope|insufficient/i);
  });

  it('404 → friendly "Realm not found"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 404,
      body: { Fault: { Error: [{ Message: 'realm not found' }] } },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/realm|not found|company/i);
  });

  it('429 → friendly "Rate limited"', async () => {
    // Note: retryFetch will retry on 429 — exhaust budget by repeating.
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 429,
      body: { Fault: { Error: [{ Message: 'rate limit exceeded' }] } },
      headers: { 'Retry-After': '0' },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/rate limit|throttle/i);
  }, 30_000);

  it('500 → friendly "5xx server-side"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 500,
      body: { Fault: { Error: [{ Message: 'server error' }] } },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/5xx|server-side|server error/i);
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

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/connection refused|conectar/i);
  }, 30_000);

  it('ETIMEDOUT → friendly "tiempo agotado"', async () => {
    const err: any = new Error('ETIMEDOUT');
    err.code = 'ETIMEDOUT';
    globalThis.fetch = vi.fn(async () => { throw err; }) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/timeout|agotado/i);
  }, 30_000);

  it('ENOTFOUND → friendly "host not found"', async () => {
    const err: any = new Error('getaddrinfo ENOTFOUND quickbooks.api.intuit.com');
    err.code = 'ENOTFOUND';
    globalThis.fetch = vi.fn(async () => { throw err; }) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/dns|not found|no encontrado/i);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// CompanyInfo missing in 200 response
// ════════════════════════════════════════════════════════════════════

describe('200 missing CompanyInfo', () => {
  it('treats missing CompanyInfo as error', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { /* no CompanyInfo key */ },
    })) as any;

    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/CompanyInfo|missing/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// TestResult shape contract
// ════════════════════════════════════════════════════════════════════

describe('TestResult shape', () => {
  it('success result has data, no error', async () => {
    process.env.QUICKBOOKS_TESTER_FORMAT_ONLY = '1';
    const r = await quickbooksTester.test('quickbooks', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data).toBeDefined();
    expect(r.error).toBeUndefined();
  });

  it('error result has error string, no data', async () => {
    const r = await quickbooksTester.test('quickbooks', { /* missing creds */ });
    expect(r.success).toBe(false);
    expect(typeof r.error).toBe('string');
    expect(r.data).toBeUndefined();
  });
});
