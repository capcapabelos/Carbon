// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/woocommerce.tester.test.ts — Fase 29.5
//
// Tests del tester upgrade real-preflight (Fase 29.5 mini-hardening).
// Pre-29.5 era 109 LOC stub con 2 friendly-error mappings (401/404
// only). Esta suite cubre:
//   · validateFormat — consumerKey `ck_*` via `isValidConsumerKey`,
//     consumerSecret `cs_*` via `isValidConsumerSecret`, url HTTP/HTTPS
//     via `isValidStoreUrl`, apiVersion opcional `wc/vN`.
//   · Format-only mode vía `WOOCOMMERCE_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — store info parsing (environment.version /
//     wp_version / php_version / theme.name) + spoof detection delegada.
//   · Real preflight 401/403/404/429/5xx → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · Store URL mismatch (creds.url vs response.environment.home_url) →
//     spoof guidance (5to spoof guard del paradigm).
//   · normalizeCredentialType — accepts 3 variants (woocommerce/
//     wooCommerceApi/api).
//   · TestResult shape canonical.
//
// Pattern: mock `globalThis.fetch` (lo que el schema layer invoca via
// retryFetch dentro de `getStoreInfo`). Paridad con whatsapp.tester.test
// Fase 28.5 / telegram.tester.test Fase 23.5.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wooCommerceTester } from './woocommerce.tester';

const realFetch = globalThis.fetch;
const FAKE_KEY    = 'ck_' + 'a'.repeat(32);
const FAKE_SECRET = 'cs_' + 'b'.repeat(32);
const FAKE_URL    = 'https://shop.example.com';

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
  consumerKey:    FAKE_KEY,
  consumerSecret: FAKE_SECRET,
  url:            FAKE_URL,
};

const FAKE_VALID_STORE_INFO = {
  environment: {
    version:    '8.5.1',
    wp_version: '6.4.2',
    home_url:   FAKE_URL,
    php_version: '8.2.10',
  },
  theme: {
    name:    'Storefront',
    version: '4.5.5',
  },
  active_plugins: [{}, {}, {}],
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('WooCommerceTester shape', () => {
  it('exposes service = "woocommerce"', () => {
    expect(wooCommerceTester.service).toBe('woocommerce');
  });

  it('supportedTypes includes 3 variants', () => {
    expect(wooCommerceTester.supportedTypes).toEqual([
      'woocommerce', 'wooCommerceApi', 'api',
    ]);
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('credential type normalization', () => {
  it('accepts canonical "woocommerce"', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO })) as any;
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(true);
  });

  it.each(['wooCommerceApi', 'api'])('accepts variant "%s"', async (variant) => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO })) as any;
    const result = await wooCommerceTester.test(variant, FAKE_CREDS);
    expect(result.success).toBe(true);
  });

  it('rejects unknown credential type', async () => {
    const result = await wooCommerceTester.test('telegram', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Unsupported credential type/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat
// ════════════════════════════════════════════════════════════════════

describe('validateFormat', () => {
  it('rejects missing consumerKey', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      consumerSecret: FAKE_SECRET, url: FAKE_URL,
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Key es obligatorio/);
  });

  it('rejects missing consumerSecret', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      consumerKey: FAKE_KEY, url: FAKE_URL,
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Secret es obligatorio/);
  });

  it('rejects missing url', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      consumerKey: FAKE_KEY, consumerSecret: FAKE_SECRET,
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Store URL es obligatorio/);
  });

  it('rejects invalid consumerKey format (not ck_ prefix)', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, consumerKey: 'wrong_prefix_abc123',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Key format invalid/);
  });

  it('rejects invalid consumerKey format (too short)', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, consumerKey: 'ck_abc',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Key format invalid/);
  });

  it('rejects invalid consumerSecret format (not cs_ prefix)', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, consumerSecret: 'wrong_prefix_abc123',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Secret format invalid/);
  });

  it('rejects invalid consumerSecret format (too short)', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, consumerSecret: 'cs_abc',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Consumer Secret format invalid/);
  });

  it('rejects invalid store URL format (no scheme)', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, url: 'shop.example.com',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Store URL format invalid/);
  });

  it('accepts http:// URL (legacy non-SSL stores)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { ...FAKE_VALID_STORE_INFO, environment: { ...FAKE_VALID_STORE_INFO.environment, home_url: 'http://shop.example.com' } },
    })) as any;
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, url: 'http://shop.example.com',
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid apiVersion format', async () => {
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, apiVersion: 'v3',  // missing wc/ prefix
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/API Version format invalid/);
  });

  it('accepts valid apiVersion (wc/v3)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO })) as any;
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, apiVersion: 'wc/v3',
    });
    expect(result.success).toBe(true);
  });

  it('accepts creds.siteUrl as url alias', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO })) as any;
    const result = await wooCommerceTester.test('woocommerce', {
      consumerKey: FAKE_KEY, consumerSecret: FAKE_SECRET, siteUrl: FAKE_URL,
    });
    expect(result.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only mode (WOOCOMMERCE_TESTER_FORMAT_ONLY=1)
// ════════════════════════════════════════════════════════════════════

describe('format-only fallback', () => {
  it('skips network call when env var set', async () => {
    process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY = '1';
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((result as any).data?.note).toMatch(/Connection test skipped/);
  });

  it('echoes config without leaking secrets', async () => {
    process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY = '1';
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS,
      webhookSecret: 'my-webhook-secret',
      includeCredentialsInQuery: true,
      apiVersion: 'wc/v3',
    });
    const config = (result as any).data?.config;
    expect(config.storeUrl).toBe(FAKE_URL);
    expect(config.hasConsumerKey).toBe(true);
    expect(config.hasConsumerSecret).toBe(true);
    expect(config.hasWebhookSecret).toBe(true);
    expect(config.includeCredentialsInQuery).toBe(true);
    expect(config.apiVersion).toBe('wc/v3');
    // Secrets NOT echoed
    expect(JSON.stringify(config)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(config)).not.toContain(FAKE_SECRET);
    expect(JSON.stringify(config)).not.toContain('my-webhook-secret');
  });

  it('format-only still validates format errors', async () => {
    process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY = '1';
    const result = await wooCommerceTester.test('woocommerce', {
      consumerKey: FAKE_KEY, consumerSecret: FAKE_SECRET,
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Store URL/);
  });

  it('defaults apiVersion to wc/v3 when not provided', async () => {
    process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY = '1';
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect((result as any).data?.config.apiVersion).toBe('wc/v3');
  });

  it('strips trailing slash from storeUrl in echo', async () => {
    process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY = '1';
    const result = await wooCommerceTester.test('woocommerce', {
      ...FAKE_CREDS, url: 'https://shop.example.com/',
    });
    expect((result as any).data?.config.storeUrl).toBe('https://shop.example.com');
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight — happy path', () => {
  it('returns store info on 200', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect((result as any).data).toMatchObject({
      message:    expect.stringMatching(/WooCommerce credentials OK/),
      storeUrl:   FAKE_URL,
      wcVersion:  '8.5.1',
      wpVersion:  '6.4.2',
      phpVersion: '8.2.10',
      themeName:  'Storefront',
    });
  });

  it('handles store info without optional fields gracefully', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { environment: { version: '8.5.1', wp_version: '6.4.2', home_url: FAKE_URL } },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(true);
    expect((result as any).data?.phpVersion).toBe('Unknown');
    expect((result as any).data?.themeName).toBe('Unknown');
  });
});

// ════════════════════════════════════════════════════════════════════
// Store URL mismatch — spoof detection
// ════════════════════════════════════════════════════════════════════

describe('store URL mismatch (spoof detection)', () => {
  it('detects mismatch and surfaces forensic detail', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        environment: {
          version:    '8.5.1',
          wp_version: '6.4.2',
          home_url:   'https://attacker-controlled.example.com',
        },
      },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Store URL mismatch/);
    expect(result.error).toMatch(/shop\.example\.com/);
    expect(result.error).toMatch(/attacker-controlled/);
    expect(result.error).toMatch(/cross-tenant/);
  });
});

// ════════════════════════════════════════════════════════════════════
// HTTP error status mappings — friendly errors
// ════════════════════════════════════════════════════════════════════

describe('HTTP error → friendly mappings', () => {
  it('401 → invalid consumer key/secret guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature' },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Invalid Consumer Key\/Secret/);
    expect(result.error).toMatch(/Read\/Write/);
  });

  it('403 → forbidden / read-only guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources' },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Forbidden/);
    expect(result.error).toMatch(/Read\/Write/);
  });

  it('404 → REST API not found guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 404,
      body: { code: 'rest_no_route', message: 'No route was found matching the URL and request method.' },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/WooCommerce REST API not found/);
    expect(result.error).toMatch(/permalinks/i);
  });

  it('429 → rate limit guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 429,
      body: { code: 'rate_limited', message: 'too many requests' },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Rate limited/);
  }, 30000);

  it.each([500, 502, 503, 504])('%dxx → server error', async (status) => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status, body: { code: 'server_error', message: 'service unavailable' },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/WC server error/);
  }, 60000);
});

// ════════════════════════════════════════════════════════════════════
// Network errors
// ════════════════════════════════════════════════════════════════════

describe('network errors → friendly mappings', () => {
  it('ECONNREFUSED → connection refused guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:443'); }) as any;
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Could not connect to store URL/);
  }, 60000);

  it('ETIMEDOUT → connection timed out guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('ETIMEDOUT'); }) as any;
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/timed out/);
  }, 60000);

  it('ENOTFOUND → DNS guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND shop.example.com'); }) as any;
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/host not found.*DNS/);
  }, 60000);

  it('arbitrary error → truncates long messages', async () => {
    const longMsg = 'a'.repeat(300);
    globalThis.fetch = vi.fn(async () => { throw new Error(longMsg); }) as any;
    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error?.length).toBeLessThanOrEqual(210);
    expect(result.error).toMatch(/\.\.\.$/);
  }, 60000);
});

// ════════════════════════════════════════════════════════════════════
// JSON parse failures + missing-home_url defensive
// ════════════════════════════════════════════════════════════════════

describe('JSON parse + missing-home_url defensive', () => {
  it('JSON parse failure surfaces friendly error', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false, status: 500,
      headers: { get: () => null },
      json: async () => { throw new Error('Unexpected token <'); },
      text: async () => '<html>...</html>',
    } as unknown as Response)) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  }, 60000);

  it('200 OK with missing environment.home_url → friendly guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { environment: { version: '8.5.1', wp_version: '6.4.2' /* no home_url */ } },
    })) as any;

    const result = await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/missing environment\.home_url/);
  });
});

// ════════════════════════════════════════════════════════════════════
// includeCredentialsInQuery auth mode
// ════════════════════════════════════════════════════════════════════

describe('auth mode dual (Basic + query string)', () => {
  it('Basic auth (default) puts creds in Authorization header', async () => {
    const fetchSpy: any = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO }));
    globalThis.fetch = fetchSpy;

    await wooCommerceTester.test('woocommerce', FAKE_CREDS);
    const callArgs: any[] = fetchSpy.mock.calls[0];
    const init = callArgs[1] as RequestInit;
    expect((init.headers as any).Authorization).toMatch(/^Basic /);
  });

  it('includeCredentialsInQuery=true puts creds in URL query string', async () => {
    const fetchSpy: any = vi.fn(async () => makeRes({ status: 200, body: FAKE_VALID_STORE_INFO }));
    globalThis.fetch = fetchSpy;

    await wooCommerceTester.test('woocommerce', { ...FAKE_CREDS, includeCredentialsInQuery: true });
    const callArgs: any[] = fetchSpy.mock.calls[0];
    const url = String(callArgs[0]);
    expect(url).toMatch(/consumer_key=/);
    expect(url).toMatch(/consumer_secret=/);
    const init = callArgs[1] as RequestInit;
    expect((init.headers as any).Authorization).toBeUndefined();
  });
});
