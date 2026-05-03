// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/supabase.tester.test.ts — Fase 22.5
//
// Tests del tester upgrade real-preflight (Fase 22.5 mini-hardening).
// Pre-22.5 era raw fetch al root path sin friendly-error mapping. Esta
// suite cubre:
//   · validateFormat — host URL present/valid, serviceRole JWT plausible,
//     defaultSchema valid identifier, anonKey opcional ignored.
//   · Format-only mode vía `SUPABASE_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — OpenAPI doc parsing + tablesInDefault count +
//     postgresVersion extraction.
//   · Real preflight 401/403/404/429/5xx → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · Host mismatch (cross-tenant spoof detection) → friendly error.
//   · normalizeCredentialType — accepts variants (supabase, supabaseApi,
//     serviceRole).
//   · TestResult shape canonical (success + data/error).
//
// Pattern: mock `globalThis.fetch` (lo que el schema layer invoca por
// dentro de `getOpenAPISpec` + `listTables`). Paridad con stripe.tester.test
// Fase 21.5 y quickbooks.tester.test Fase 20.6.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseTester } from './supabase.tester';

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers,
    json:    async () => opts.body ?? {},
    text:    async () => typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? ''),
  } as unknown as Response;
}

const FAKE_CREDS = {
  host:        'https://abcdproject.supabase.co',
  serviceRole: 'eyJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE2MzMyODc4MzN9.fake_signature_part',
};

const FAKE_VALID_OPENAPI = {
  swagger: '2.0',
  host:    'abcdproject.supabase.co',
  basePath: '/rest/v1',
  info:    { title: 'PostgREST API', version: '12.0.0 (PG 15.1)' },
  paths:   {
    '/users':  { get: {}, post: {}, patch: {}, delete: {} },
    '/orders': { get: {}, post: {} },
  },
  definitions: {
    users:  { type: 'object', properties: {} },
    orders: { type: 'object', properties: {} },
  },
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.SUPABASE_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.SUPABASE_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('SupabaseTester shape', () => {
  it('exposes service = "supabase"', () => {
    expect(supabaseTester.service).toBe('supabase');
  });

  it('exposes canonical supportedTypes', () => {
    expect(supabaseTester.supportedTypes).toContain('supabase');
    expect(supabaseTester.supportedTypes).toContain('supabaseApi');
    expect(supabaseTester.supportedTypes).toContain('serviceRole');
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('normalizeCredentialType (via test() routing)', () => {
  beforeEach(() => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
  });

  it('accepts "supabase"', async () => {
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "supabaseApi"', async () => {
    const r = await supabaseTester.test('supabaseApi', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts "serviceRole" (alias)', async () => {
    const r = await supabaseTester.test('serviceRole', FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('accepts case-insensitive variants', async () => {
    const r1 = await supabaseTester.test('SupabaseApi', FAKE_CREDS);
    expect(r1.success).toBe(true);
    const r2 = await supabaseTester.test('SUPABASE', FAKE_CREDS);
    expect(r2.success).toBe(true);
  });

  it('rejects unknown credential types', async () => {
    const r = await supabaseTester.test('postgres', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Unsupported credential type/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat — pre-flight checks
// ════════════════════════════════════════════════════════════════════

describe('validateFormat (host)', () => {
  it('rejects missing host', async () => {
    const r = await supabaseTester.test('supabase', { serviceRole: FAKE_CREDS.serviceRole });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Project URL es obligatorio/);
  });

  it('rejects host without https://', async () => {
    const r = await supabaseTester.test('supabase', { ...FAKE_CREDS, host: 'abcd.supabase.co' });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/https:\/\//);
  });

  it('rejects malformed URL', async () => {
    const r = await supabaseTester.test('supabase', { ...FAKE_CREDS, host: 'https://[invalid' });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Project URL inválido|Project URL debe empezar/);
  });

  it('accepts http:// for self-hosted Supabase variants', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS,
      host: 'http://supabase.local',
    });
    expect(r.success).toBe(true);
  });
});

describe('validateFormat (serviceRole)', () => {
  it('rejects missing serviceRole', async () => {
    const r = await supabaseTester.test('supabase', { host: FAKE_CREDS.host });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/service_role key es obligatorio/);
  });

  it('rejects non-JWT shape (too short)', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, serviceRole: 'not-a-jwt',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/JWT format/);
  });

  it('rejects JWT-like but missing parts', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, serviceRole: 'header.payload.',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/JWT format/);
  });

  it('accepts apiKey alias for serviceRole', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', {
      host: FAKE_CREDS.host, apiKey: FAKE_CREDS.serviceRole,
    });
    expect(r.success).toBe(true);
  });

  it('accepts token alias for serviceRole', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', {
      host: FAKE_CREDS.host, token: FAKE_CREDS.serviceRole,
    });
    expect(r.success).toBe(true);
  });
});

describe('validateFormat (defaultSchema)', () => {
  it('accepts valid identifier', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, defaultSchema: 'storage',
    });
    expect(r.success).toBe(true);
  });

  it('rejects defaultSchema with spaces', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, defaultSchema: 'bad name',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/identifier 1-63 chars/);
  });

  it('rejects defaultSchema starting with digit', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, defaultSchema: '1schema',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/identifier/);
  });

  it('omitted defaultSchema defaults to public', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.data?.config?.defaultSchema).toBe('public');
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only mode
// ════════════════════════════════════════════════════════════════════

describe('format-only mode (SUPABASE_TESTER_FORMAT_ONLY=1)', () => {
  beforeEach(() => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
  });

  it('skips network call and returns format OK', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.note).toMatch(/skipped/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('config exposes hostname (not full URL)', async () => {
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.data?.config?.host).toBe('abcdproject.supabase.co');
  });

  it('flags hasServiceRole true / hasAnonKey false by default', async () => {
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.data?.config?.hasServiceRole).toBe(true);
    expect(r.data?.config?.hasAnonKey).toBe(false);
  });

  it('flags hasAnonKey true when anonKey provided', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, anonKey: 'eyJhbGc.payload.sig',
    });
    expect(r.data?.config?.hasAnonKey).toBe(true);
  });

  it('strips trailing slash from host in apiBaseUrl', async () => {
    const r = await supabaseTester.test('supabase', {
      ...FAKE_CREDS, host: 'https://abcd.supabase.co/',
    });
    expect(r.data?.config?.apiBaseUrl).toBe('https://abcd.supabase.co/rest/v1');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight — 200 OK', () => {
  it('returns success with hostname + tableSample', async () => {
    let call = 0;
    globalThis.fetch = vi.fn(async () => {
      call += 1;
      // Both calls return same OpenAPI (root + listTables for default schema)
      return makeRes({ body: FAKE_VALID_OPENAPI });
    }) as any;

    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.host).toBe('abcdproject.supabase.co');
    expect(r.data?.defaultSchema).toBe('public');
    expect(r.data?.tablesInDefault).toBe(2);
    expect(r.data?.tableSample).toEqual(['orders', 'users']);
    expect(r.data?.postgresVersion).toContain('PG');
  });

  it('still succeeds when listTables fails (best-effort)', async () => {
    let call = 0;
    globalThis.fetch = vi.fn(async () => {
      call += 1;
      // First call succeeds (getOpenAPISpec root), second fails (listTables)
      if (call === 1) return makeRes({ body: FAKE_VALID_OPENAPI });
      return makeRes({ status: 404, body: 'schema not exposed' });
    }) as any;

    const r = await supabaseTester.test('supabase', { ...FAKE_CREDS, defaultSchema: 'storage' });
    expect(r.success).toBe(true);
    expect(r.data?.tablesInDefault).toBe(0);
    expect(r.data?.tableSample).toEqual([]);
  });

  it('honors custom defaultSchema in success message', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: FAKE_VALID_OPENAPI })) as any;
    const r = await supabaseTester.test('supabase', { ...FAKE_CREDS, defaultSchema: 'public' });
    expect(r.data?.message).toMatch(/schema: public/);
  });

  it('returns "unknown" version when info.version omitted', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      body: { ...FAKE_VALID_OPENAPI, info: undefined },
    })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.data?.postgresVersion).toBe('unknown');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — error mapping
// ════════════════════════════════════════════════════════════════════

describe('real preflight — friendly error mapping', () => {
  it('401 → invalid service_role guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 401, body: 'Invalid JWT' })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Invalid service_role key/);
    expect(r.error).toMatch(/anon key has insufficient/);
  });

  it('403 → forbidden / RLS guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 403, body: 'forbidden' })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Forbidden/);
  });

  it('404 → endpoint not found', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 404, body: 'not found' })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Endpoint not found/);
  });

  it('429 → rate limit guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 429, body: 'rate limited' })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Rate limited/);
  });

  it('500 → service error guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 500, body: 'internal' })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Supabase service error/);
  });

  it('502/503/504 also surface service error', async () => {
    for (const status of [502, 503, 504]) {
      globalThis.fetch = vi.fn(async () => makeRes({ status, body: 'down' })) as any;
      const r = await supabaseTester.test('supabase', FAKE_CREDS);
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/service error/i);
    }
  }, 30_000);

  it('invalid OpenAPI shape → guidance message', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: { not: 'openapi' } })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/PostgREST OpenAPI/);
  });
});

describe('real preflight — network errors', () => {
  it('ECONNREFUSED → connection refused guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('fetch failed: ECONNREFUSED'); }) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/connection refused/);
  }, 30_000);

  it('ETIMEDOUT → timeout guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('ETIMEDOUT'); }) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/timed out/);
  }, 30_000);

  it('ENOTFOUND → DNS guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND abcd.supabase.co'); }) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/DNS/);
  }, 30_000);
});

describe('real preflight — host mismatch (cross-tenant spoof detection)', () => {
  it('returns specific error when spec.host does not match creds.host', async () => {
    const spoofedSpec = { ...FAKE_VALID_OPENAPI, host: 'evilproject.supabase.co' };
    globalThis.fetch = vi.fn(async () => makeRes({ body: spoofedSpec })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Host mismatch/);
    expect(r.error).toMatch(/evilproject\.supabase\.co/);
    expect(r.error).toMatch(/abcdproject\.supabase\.co/);
  });

  it('does NOT trigger when spec.host omitted', async () => {
    const noHostSpec = { ...FAKE_VALID_OPENAPI, host: undefined };
    globalThis.fetch = vi.fn(async () => makeRes({ body: noHostSpec })) as any;
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// TestResult shape canonical
// ════════════════════════════════════════════════════════════════════

describe('TestResult shape', () => {
  it('success result has data + no error', async () => {
    process.env.SUPABASE_TESTER_FORMAT_ONLY = '1';
    const r = await supabaseTester.test('supabase', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data).toBeTruthy();
    expect(r.error).toBeUndefined();
  });

  it('failure result has error + no data', async () => {
    const r = await supabaseTester.test('supabase', { host: '', serviceRole: '' });
    expect(r.success).toBe(false);
    expect(typeof r.error).toBe('string');
    expect(r.data).toBeUndefined();
  });
});
