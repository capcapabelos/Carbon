// ═══════════════════════════════════════════════════════════════════
// lib/oauth/refreshAccessToken.test.ts — Fase 27.1 Track A
//
// Test suite covers 11 providers vía 7 implementations:
//   · Google providers     (calendar / gmail / drive)         — mocked googleapis
//   · Outlook              (Microsoft personal common tenant) — mocked fetch
//   · Salesforce           (prod + sandbox routing)           — mocked fetch
//   · HubSpot              (always rotates refresh_token)     — mocked fetch
//   · Dynamics 365         (tenant-aware)                     — mocked fetch
//   · Microsoft Graph      (excel + sharepoint shared)        — mocked fetch
//   · QuickBooks Online    (Basic auth + rolling token)       — mocked fetch
//
// Validates:
//   · Dispatcher: backwards-compat (string → RefreshContext), unknown provider error
//   · Per-provider: env-missing, request shape, response parsing, error handling
//   · Per-provider extras: instanceUrl (SF), realmId (QB), tenant routing (Dyn/MSGraph)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// googleapis mock — `google.auth.OAuth2(...)` constructor + instance
// vi.mock factory is hoisted, so use vi.hoisted for shared mocks.
// ────────────────────────────────────────────────────────────────────

const { mockOAuth2Ctor, mockGoogleSetCredentials, mockGoogleRefresh } = vi.hoisted(() => {
  const setCreds = vi.fn();
  const refresh  = vi.fn();
  const ctor     = vi.fn(() => ({
    setCredentials:     setCreds,
    refreshAccessToken: refresh,
  }));
  return {
    mockOAuth2Ctor:           ctor,
    mockGoogleSetCredentials: setCreds,
    mockGoogleRefresh:        refresh,
  };
});

vi.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: mockOAuth2Ctor,
    },
  },
}));

// Import AFTER mock so the SUT picks up the mocked module.
import { refreshAccessToken, type RefreshContext } from './refreshAccessToken';

// ────────────────────────────────────────────────────────────────────
// fetch helpers
// ────────────────────────────────────────────────────────────────────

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

// Capture fetch invocations across each test for shape-assertions.
type FetchCall = { url: string; init: RequestInit | undefined };
const fetchCalls: FetchCall[] = [];

function installFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    fetchCalls.push({ url, init });
    return handler(url, init);
  }) as any;
}

// Snapshot of provider env vars to restore between tests.
const PROVIDER_ENV_KEYS = [
  'GOOGLE_GMAIL_CLIENT_ID', 'GOOGLE_GMAIL_CLIENT_SECRET', 'GOOGLE_GMAIL_REDIRECT_URI',
  'GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET', 'GOOGLE_CALENDAR_REDIRECT_URI',
  'GOOGLE_DRIVE_CLIENT_ID', 'GOOGLE_DRIVE_CLIENT_SECRET', 'GOOGLE_DRIVE_REDIRECT_URI',
  'OUTLOOK_CLIENT_ID', 'OUTLOOK_CLIENT_SECRET',
  'SALESFORCE_CLIENT_ID', 'SALESFORCE_CLIENT_SECRET',
  'HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET',
  'DYNAMICS_CLIENT_ID', 'DYNAMICS_CLIENT_SECRET',
  'MSGRAPH_CLIENT_ID', 'MSGRAPH_CLIENT_SECRET',
  'QUICKBOOKS_CLIENT_ID', 'QUICKBOOKS_CLIENT_SECRET',
] as const;
const envSnapshot: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of PROVIDER_ENV_KEYS) envSnapshot[k] = process.env[k];
  // Set sensible defaults for every provider so tests opt-in to "missing env" only when needed.
  process.env.GOOGLE_GMAIL_CLIENT_ID         = 'g-gmail-id';
  process.env.GOOGLE_GMAIL_CLIENT_SECRET     = 'g-gmail-sec';
  process.env.GOOGLE_GMAIL_REDIRECT_URI      = 'https://app/cb/gmail';
  process.env.GOOGLE_CALENDAR_CLIENT_ID      = 'g-cal-id';
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET  = 'g-cal-sec';
  process.env.GOOGLE_CALENDAR_REDIRECT_URI   = 'https://app/cb/cal';
  process.env.GOOGLE_DRIVE_CLIENT_ID         = 'g-drive-id';
  process.env.GOOGLE_DRIVE_CLIENT_SECRET     = 'g-drive-sec';
  process.env.GOOGLE_DRIVE_REDIRECT_URI      = 'https://app/cb/drive';
  process.env.OUTLOOK_CLIENT_ID              = 'outlook-id';
  process.env.OUTLOOK_CLIENT_SECRET          = 'outlook-sec';
  process.env.SALESFORCE_CLIENT_ID           = 'sf-id';
  process.env.SALESFORCE_CLIENT_SECRET       = 'sf-sec';
  process.env.HUBSPOT_CLIENT_ID              = 'hs-id';
  process.env.HUBSPOT_CLIENT_SECRET          = 'hs-sec';
  process.env.DYNAMICS_CLIENT_ID             = 'dyn-id';
  process.env.DYNAMICS_CLIENT_SECRET         = 'dyn-sec';
  process.env.MSGRAPH_CLIENT_ID              = 'mg-id';
  process.env.MSGRAPH_CLIENT_SECRET          = 'mg-sec';
  process.env.QUICKBOOKS_CLIENT_ID           = 'qb-id';
  process.env.QUICKBOOKS_CLIENT_SECRET       = 'qb-sec';

  fetchCalls.length     = 0;
  globalThis.fetch      = realFetch;
  mockOAuth2Ctor.mockClear();
  mockGoogleSetCredentials.mockClear();
  mockGoogleRefresh.mockReset();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of PROVIDER_ENV_KEYS) {
    if (envSnapshot[k] === undefined) delete process.env[k];
    else process.env[k] = envSnapshot[k];
  }
  vi.restoreAllMocks();
});

// Helper: parse the form-urlencoded body of the latest fetch call.
function lastBody(): URLSearchParams {
  const init = fetchCalls.at(-1)?.init;
  return new URLSearchParams(String(init?.body ?? ''));
}
function lastHeader(name: string): string | null {
  const init = fetchCalls.at(-1)?.init;
  const h = init?.headers as Record<string, string> | undefined;
  if (!h) return null;
  return h[name] ?? h[name.toLowerCase()] ?? null;
}

// ════════════════════════════════════════════════════════════════════
// Dispatcher — backwards-compat + unknown provider
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — dispatcher', () => {
  it('throws on unknown provider', async () => {
    await expect(
      refreshAccessToken('netsuite', { refreshToken: 'x' }),
    ).rejects.toThrow(/Unsupported OAuth provider for refresh: netsuite/);
  });

  it('throws when refreshToken missing in RefreshContext', async () => {
    await expect(
      refreshAccessToken('hubspot', { refreshToken: '' }),
    ).rejects.toThrow(/refreshToken is required/);
  });

  it('throws when refreshToken missing in legacy string call', async () => {
    await expect(refreshAccessToken('hubspot', '')).rejects.toThrow(
      /refreshToken is required/,
    );
  });

  it('legacy string signature is treated as RefreshContext.refreshToken', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT', refresh_token: 'RT', expires_in: 1800 },
    }));
    const out = await refreshAccessToken('hubspot', 'plain-rt');
    expect(out.accessToken).toBe('AT');
    expect(lastBody().get('refresh_token')).toBe('plain-rt');
  });
});

// ════════════════════════════════════════════════════════════════════
// Google providers — calendar / gmail / drive (via googleapis mock)
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — Google (gmail/calendar/drive)', () => {
  function mockGoogleOk(opts: { accessToken: string; expiryDate: number; refreshToken?: string | null } = {
    accessToken: 'GOOGLE_AT', expiryDate: Date.now() + 3600_000,
  }) {
    mockGoogleRefresh.mockResolvedValue({
      credentials: {
        access_token:  opts.accessToken,
        expiry_date:   opts.expiryDate,
        refresh_token: opts.refreshToken ?? null,
      },
    });
  }

  it('gmail uses GOOGLE_GMAIL_* env vars', async () => {
    mockGoogleOk();
    await refreshAccessToken('gmail', { refreshToken: 'rt-gmail' });
    expect(mockOAuth2Ctor).toHaveBeenCalledWith('g-gmail-id', 'g-gmail-sec', 'https://app/cb/gmail');
    expect(mockGoogleSetCredentials).toHaveBeenCalledWith({ refresh_token: 'rt-gmail' });
  });

  it('calendar uses GOOGLE_CALENDAR_* env vars', async () => {
    mockGoogleOk();
    await refreshAccessToken('calendar', { refreshToken: 'rt-cal' });
    expect(mockOAuth2Ctor).toHaveBeenCalledWith('g-cal-id', 'g-cal-sec', 'https://app/cb/cal');
  });

  it('drive uses GOOGLE_DRIVE_* env vars', async () => {
    mockGoogleOk();
    await refreshAccessToken('drive', { refreshToken: 'rt-drive' });
    expect(mockOAuth2Ctor).toHaveBeenCalledWith('g-drive-id', 'g-drive-sec', 'https://app/cb/drive');
  });

  it('returns access token + Date(expiry) for happy response', async () => {
    const expiry = Date.now() + 3600_000;
    mockGoogleOk({ accessToken: 'AT-X', expiryDate: expiry });
    const out = await refreshAccessToken('gmail', { refreshToken: 'rt' });
    expect(out.accessToken).toBe('AT-X');
    expect(out.expiresAt).toBeInstanceOf(Date);
    expect(out.expiresAt.getTime()).toBe(expiry);
    expect(out.newRefreshToken).toBeUndefined();
  });

  it('captures rotated refresh_token when Google returns one', async () => {
    mockGoogleOk({ accessToken: 'AT', expiryDate: Date.now() + 1000, refreshToken: 'NEW-RT' });
    const out = await refreshAccessToken('drive', { refreshToken: 'old' });
    expect(out.newRefreshToken).toBe('NEW-RT');
  });

  it('throws when Google returns no access_token', async () => {
    mockGoogleRefresh.mockResolvedValue({ credentials: { expiry_date: Date.now() + 1000 } });
    await expect(refreshAccessToken('gmail', { refreshToken: 'rt' })).rejects.toThrow(
      /did not return access_token or expiry_date/,
    );
  });

  it('throws when Google returns no expiry_date', async () => {
    mockGoogleRefresh.mockResolvedValue({ credentials: { access_token: 'AT' } });
    await expect(refreshAccessToken('calendar', { refreshToken: 'rt' })).rejects.toThrow(
      /did not return access_token or expiry_date/,
    );
  });

  it('throws when GOOGLE_GMAIL_CLIENT_ID env missing', async () => {
    delete process.env.GOOGLE_GMAIL_CLIENT_ID;
    await expect(refreshAccessToken('gmail', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing Google OAuth environment variables for gmail/,
    );
  });

  it('throws when GOOGLE_CALENDAR_CLIENT_SECRET env missing', async () => {
    delete process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
    await expect(refreshAccessToken('calendar', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing Google OAuth environment variables for calendar/,
    );
  });

  it('throws when GOOGLE_DRIVE_REDIRECT_URI env missing', async () => {
    delete process.env.GOOGLE_DRIVE_REDIRECT_URI;
    await expect(refreshAccessToken('drive', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing Google OAuth environment variables for drive/,
    );
  });

  it('propagates underlying refresh failure (network/auth)', async () => {
    mockGoogleRefresh.mockRejectedValue(new Error('invalid_grant'));
    await expect(refreshAccessToken('gmail', { refreshToken: 'rt' })).rejects.toThrow(/invalid_grant/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Outlook (Microsoft personal/Exchange — common tenant)
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — outlook', () => {
  it('POSTs to common tenant endpoint with form-urlencoded body', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT-OL', expires_in: 3600, refresh_token: 'RT2' },
    }));
    await refreshAccessToken('outlook', { refreshToken: 'rt' });
    const call = fetchCalls.at(-1)!;
    expect(call.url).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/token');
    expect(call.init?.method).toBe('POST');
    expect(lastHeader('Content-Type')).toBe('application/x-www-form-urlencoded');
    const body = lastBody();
    expect(body.get('client_id')).toBe('outlook-id');
    expect(body.get('client_secret')).toBe('outlook-sec');
    expect(body.get('refresh_token')).toBe('rt');
    expect(body.get('grant_type')).toBe('refresh_token');
  });

  it('returns access token with expires_in-relative expiry', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT-OL', expires_in: 3600, refresh_token: 'RT2' },
    }));
    const out = await refreshAccessToken('outlook', { refreshToken: 'rt' });
    expect(out.accessToken).toBe('AT-OL');
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3600_000 - 1000);
    expect(out.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3600_000 + 1000);
    expect(out.newRefreshToken).toBe('RT2');
  });

  it('omits newRefreshToken when MS does not rotate', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('outlook', { refreshToken: 'rt' });
    expect(out.newRefreshToken).toBeUndefined();
  });

  it('throws when env missing', async () => {
    delete process.env.OUTLOOK_CLIENT_SECRET;
    await expect(refreshAccessToken('outlook', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing Outlook OAuth environment/,
    );
  });

  it('throws with error_description on 4xx error response', async () => {
    installFetch(async () => makeRes({
      status: 400,
      body: { error: 'invalid_grant', error_description: 'Refresh token expired' },
    }));
    await expect(refreshAccessToken('outlook', { refreshToken: 'rt' })).rejects.toThrow(
      /Refresh token expired/,
    );
  });

  it('falls back to bare error code when description missing', async () => {
    installFetch(async () => makeRes({ status: 400, body: { error: 'invalid_grant' } }));
    await expect(refreshAccessToken('outlook', { refreshToken: 'rt' })).rejects.toThrow(
      /invalid_grant/,
    );
  });

  it('throws on 200 OK with embedded error field (defensive)', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { error: 'soft_fail', error_description: 'soft fail' },
    }));
    await expect(refreshAccessToken('outlook', { refreshToken: 'rt' })).rejects.toThrow(/soft fail/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Salesforce — production + sandbox routing + 7200s TTL fallback
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — salesforce', () => {
  it('routes to login.salesforce.com when environment omitted (default = production)', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT-SF', instance_url: 'https://my.my.salesforce.com' },
    }));
    await refreshAccessToken('salesforce', { refreshToken: 'rt' });
    expect(fetchCalls.at(-1)!.url).toBe('https://login.salesforce.com/services/oauth2/token');
  });

  it('routes to login.salesforce.com when environment=production', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', instance_url: 'https://x.salesforce.com' },
    }));
    await refreshAccessToken('salesforce', { refreshToken: 'rt', environment: 'production' });
    expect(fetchCalls.at(-1)!.url).toBe('https://login.salesforce.com/services/oauth2/token');
  });

  it('routes to test.salesforce.com when environment=sandbox', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', instance_url: 'https://x.sandbox.my.salesforce.com' },
    }));
    await refreshAccessToken('salesforce', { refreshToken: 'rt', environment: 'sandbox' });
    expect(fetchCalls.at(-1)!.url).toBe('https://test.salesforce.com/services/oauth2/token');
  });

  it('uses default 7200s TTL (SF does not return expires_in)', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', instance_url: 'https://x.salesforce.com' },
    }));
    const out = await refreshAccessToken('salesforce', { refreshToken: 'rt' });
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 7200_000 - 1000);
    expect(out.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 7200_000 + 1000);
  });

  it('captures instance_url from response (post-grant routing)', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT', instance_url: 'https://my.my.salesforce.com' },
    }));
    const out = await refreshAccessToken('salesforce', { refreshToken: 'rt' });
    expect(out.instanceUrl).toBe('https://my.my.salesforce.com');
  });

  it('falls back to ctx.instanceUrl when SF response omits it', async () => {
    installFetch(async () => makeRes({ status: 200, body: { access_token: 'AT' } }));
    const out = await refreshAccessToken('salesforce', {
      refreshToken: 'rt',
      instanceUrl:  'https://prev.my.salesforce.com',
    });
    expect(out.instanceUrl).toBe('https://prev.my.salesforce.com');
  });

  it('captures rotated refresh_token when SF chooses to rotate', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { access_token: 'AT', refresh_token: 'NEW-RT', instance_url: 'https://x.com' },
    }));
    const out = await refreshAccessToken('salesforce', { refreshToken: 'old' });
    expect(out.newRefreshToken).toBe('NEW-RT');
  });

  it('omits newRefreshToken when SF does not rotate', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', instance_url: 'https://x.com' },
    }));
    const out = await refreshAccessToken('salesforce', { refreshToken: 'old' });
    expect(out.newRefreshToken).toBeUndefined();
  });

  it('sends form-urlencoded body with grant_type=refresh_token', async () => {
    installFetch(async () => makeRes({ status: 200, body: { access_token: 'AT', instance_url: 'x' } }));
    await refreshAccessToken('salesforce', { refreshToken: 'sf-rt' });
    expect(lastHeader('Content-Type')).toBe('application/x-www-form-urlencoded');
    const body = lastBody();
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('client_id')).toBe('sf-id');
    expect(body.get('client_secret')).toBe('sf-sec');
    expect(body.get('refresh_token')).toBe('sf-rt');
  });

  it('throws on missing SALESFORCE_CLIENT_ID', async () => {
    delete process.env.SALESFORCE_CLIENT_ID;
    await expect(refreshAccessToken('salesforce', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing SALESFORCE_CLIENT_ID/,
    );
  });

  it('throws on missing SALESFORCE_CLIENT_SECRET', async () => {
    delete process.env.SALESFORCE_CLIENT_SECRET;
    await expect(refreshAccessToken('salesforce', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing SALESFORCE_CLIENT_ID \/ SALESFORCE_CLIENT_SECRET/,
    );
  });

  it('throws on 4xx with error_description', async () => {
    installFetch(async () => makeRes({
      status: 400,
      body: { error: 'invalid_grant', error_description: 'expired access/refresh token' },
    }));
    await expect(refreshAccessToken('salesforce', { refreshToken: 'rt' })).rejects.toThrow(
      /expired access\/refresh token/,
    );
  });

  it('throws when 200 OK but no access_token', async () => {
    installFetch(async () => makeRes({ status: 200, body: { instance_url: 'https://x' } }));
    await expect(refreshAccessToken('salesforce', { refreshToken: 'rt' })).rejects.toThrow(
      /Salesforce did not return access_token/,
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// HubSpot — always rotates refresh_token (rolling window)
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — hubspot', () => {
  it('POSTs to api.hubapi.com/oauth/v1/token', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'RT2', expires_in: 1800 },
    }));
    await refreshAccessToken('hubspot', { refreshToken: 'rt' });
    expect(fetchCalls.at(-1)!.url).toBe('https://api.hubapi.com/oauth/v1/token');
  });

  it('always sets newRefreshToken (HubSpot rotates every refresh)', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW-RT', expires_in: 1800 },
    }));
    const out = await refreshAccessToken('hubspot', { refreshToken: 'old' });
    expect(out.newRefreshToken).toBe('NEW-RT');
  });

  it('uses expires_in for expiry computation', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 1800 },
    }));
    const out = await refreshAccessToken('hubspot', { refreshToken: 'rt' });
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 1800_000 - 1000);
    expect(out.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 1800_000 + 1000);
  });

  it('sends grant_type=refresh_token + creds + token in body', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 1800 },
    }));
    await refreshAccessToken('hubspot', { refreshToken: 'rt' });
    const body = lastBody();
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('client_id')).toBe('hs-id');
    expect(body.get('client_secret')).toBe('hs-sec');
    expect(body.get('refresh_token')).toBe('rt');
  });

  it('throws on missing HUBSPOT_CLIENT_ID', async () => {
    delete process.env.HUBSPOT_CLIENT_ID;
    await expect(refreshAccessToken('hubspot', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing HUBSPOT_CLIENT_ID/,
    );
  });

  it('throws on missing HUBSPOT_CLIENT_SECRET', async () => {
    delete process.env.HUBSPOT_CLIENT_SECRET;
    await expect(refreshAccessToken('hubspot', { refreshToken: 'rt' })).rejects.toThrow(
      /HUBSPOT_CLIENT_SECRET/,
    );
  });

  it('throws on HubSpot status=error 200 OK envelope', async () => {
    installFetch(async () => makeRes({
      status: 200,
      body: { status: 'error', message: 'token has been retired' },
    }));
    await expect(refreshAccessToken('hubspot', { refreshToken: 'rt' })).rejects.toThrow(
      /token has been retired/,
    );
  });

  it('throws on 4xx with explicit error', async () => {
    installFetch(async () => makeRes({
      status: 400, body: { error: 'invalid_grant', error_description: 'Token has expired' },
    }));
    await expect(refreshAccessToken('hubspot', { refreshToken: 'rt' })).rejects.toThrow(
      /Token has expired/,
    );
  });

  it('throws when 200 OK but no access_token', async () => {
    installFetch(async () => makeRes({ status: 200, body: { refresh_token: 'whatever' } }));
    await expect(refreshAccessToken('hubspot', { refreshToken: 'rt' })).rejects.toThrow(
      /HubSpot did not return access_token/,
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// Microsoft Dynamics 365 — tenant-aware
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — dynamics', () => {
  it('routes to tenant-specific endpoint', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    await refreshAccessToken('dynamics', {
      refreshToken: 'rt',
      tenantId:     'aaaa-bbbb-cccc',
    });
    expect(fetchCalls.at(-1)!.url).toBe(
      'https://login.microsoftonline.com/aaaa-bbbb-cccc/oauth2/v2.0/token',
    );
  });

  it('throws when tenantId missing in context', async () => {
    await expect(refreshAccessToken('dynamics', { refreshToken: 'rt' })).rejects.toThrow(
      /Dynamics refresh requires tenantId/,
    );
  });

  it('throws on missing DYNAMICS_CLIENT_ID', async () => {
    delete process.env.DYNAMICS_CLIENT_ID;
    await expect(
      refreshAccessToken('dynamics', { refreshToken: 'rt', tenantId: 't' }),
    ).rejects.toThrow(/Missing DYNAMICS_CLIENT_ID/);
  });

  it('throws on missing DYNAMICS_CLIENT_SECRET', async () => {
    delete process.env.DYNAMICS_CLIENT_SECRET;
    await expect(
      refreshAccessToken('dynamics', { refreshToken: 'rt', tenantId: 't' }),
    ).rejects.toThrow(/DYNAMICS_CLIENT_SECRET/);
  });

  it('returns access_token + expires_in-relative expiry', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT-DYN', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('dynamics', { refreshToken: 'rt', tenantId: 't' });
    expect(out.accessToken).toBe('AT-DYN');
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3600_000 - 1000);
  });

  it('captures rotated refresh_token when present', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW-DYN', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('dynamics', { refreshToken: 'old', tenantId: 't' });
    expect(out.newRefreshToken).toBe('NEW-DYN');
  });

  it('throws on Microsoft 4xx error', async () => {
    installFetch(async () => makeRes({
      status: 400,
      body: { error: 'invalid_grant', error_description: 'AADSTS70008' },
    }));
    await expect(
      refreshAccessToken('dynamics', { refreshToken: 'rt', tenantId: 't' }),
    ).rejects.toThrow(/AADSTS70008/);
  });

  it('throws when 200 OK but no access_token', async () => {
    installFetch(async () => makeRes({ status: 200, body: { expires_in: 3600 } }));
    await expect(
      refreshAccessToken('dynamics', { refreshToken: 'rt', tenantId: 't' }),
    ).rejects.toThrow(/Dynamics did not return access_token/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Microsoft Graph — excel + sharepoint shared
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — msgraph (excel/sharepoint shared)', () => {
  it('uses /common endpoint when tenantId not provided', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    await refreshAccessToken('msgraph', { refreshToken: 'rt' });
    expect(fetchCalls.at(-1)!.url).toBe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    );
  });

  it('uses tenant-specific endpoint when tenantId provided', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    await refreshAccessToken('msgraph', { refreshToken: 'rt', tenantId: 'tenant-xyz' });
    expect(fetchCalls.at(-1)!.url).toBe(
      'https://login.microsoftonline.com/tenant-xyz/oauth2/v2.0/token',
    );
  });

  it('excel alias dispatches to msgraph implementation', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT-XL', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('excel', { refreshToken: 'rt' });
    expect(out.accessToken).toBe('AT-XL');
    expect(fetchCalls.at(-1)!.url).toContain('login.microsoftonline.com');
  });

  it('sharepoint alias dispatches to msgraph implementation', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT-SP', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('sharepoint', { refreshToken: 'rt' });
    expect(out.accessToken).toBe('AT-SP');
    expect(fetchCalls.at(-1)!.url).toContain('login.microsoftonline.com');
  });

  it('uses MSGRAPH_* env (NOT OUTLOOK_*) for excel + sharepoint + msgraph', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    await refreshAccessToken('sharepoint', { refreshToken: 'rt' });
    const body = lastBody();
    expect(body.get('client_id')).toBe('mg-id');
    expect(body.get('client_secret')).toBe('mg-sec');
  });

  it('throws on missing MSGRAPH_CLIENT_ID with provider alias in message', async () => {
    delete process.env.MSGRAPH_CLIENT_ID;
    await expect(refreshAccessToken('excel', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing MSGRAPH_CLIENT_ID.*excel/,
    );
  });

  it('throws on missing MSGRAPH_CLIENT_SECRET with provider alias in message', async () => {
    delete process.env.MSGRAPH_CLIENT_SECRET;
    await expect(refreshAccessToken('sharepoint', { refreshToken: 'rt' })).rejects.toThrow(
      /MSGRAPH_CLIENT_SECRET.*sharepoint/,
    );
  });

  it('throws on Microsoft 4xx error_description', async () => {
    installFetch(async () => makeRes({
      status: 400, body: { error: 'invalid_grant', error_description: 'AADSTS50173' },
    }));
    await expect(refreshAccessToken('msgraph', { refreshToken: 'rt' })).rejects.toThrow(
      /AADSTS50173/,
    );
  });

  it('throws when 200 OK but no access_token (provider alias in message)', async () => {
    installFetch(async () => makeRes({ status: 200, body: { expires_in: 3600 } }));
    await expect(refreshAccessToken('excel', { refreshToken: 'rt' })).rejects.toThrow(
      /Microsoft Graph \(excel\) did not return access_token/,
    );
  });

  it('captures rotated refresh_token when MSGraph rotates', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW-MG', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('msgraph', { refreshToken: 'rt' });
    expect(out.newRefreshToken).toBe('NEW-MG');
  });

  it('omits newRefreshToken when MSGraph does not rotate', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('msgraph', { refreshToken: 'rt' });
    expect(out.newRefreshToken).toBeUndefined();
  });

  it('returns expires_in-relative expiry', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('msgraph', { refreshToken: 'rt' });
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3600_000 - 1000);
  });
});

// ════════════════════════════════════════════════════════════════════
// QuickBooks Online — Basic auth + rolling refresh_token + realmId preserve
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — quickbooks', () => {
  it('POSTs to oauth.platform.intuit.com endpoint', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT-QB', refresh_token: 'NEW', expires_in: 3600 },
    }));
    await refreshAccessToken('quickbooks', { refreshToken: 'rt' });
    expect(fetchCalls.at(-1)!.url).toBe(
      'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
    );
  });

  it('uses Basic auth header (base64 of clientId:clientSecret), NOT body credentials', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 },
    }));
    await refreshAccessToken('quickbooks', { refreshToken: 'rt' });
    const expected = Buffer.from('qb-id:qb-sec').toString('base64');
    expect(lastHeader('Authorization')).toBe(`Basic ${expected}`);
    const body = lastBody();
    expect(body.get('client_id')).toBeNull();
    expect(body.get('client_secret')).toBeNull();
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('rt');
  });

  it('sends Accept: application/json header', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 },
    }));
    await refreshAccessToken('quickbooks', { refreshToken: 'rt' });
    expect(lastHeader('Accept')).toBe('application/json');
  });

  it('always sets newRefreshToken (QB rolls every refresh)', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'ROLLED', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('quickbooks', { refreshToken: 'old' });
    expect(out.newRefreshToken).toBe('ROLLED');
  });

  it('preserves realmId from input context (QB does not return it on refresh)', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('quickbooks', {
      refreshToken: 'rt',
      realmId:      '4620816365206891234',
    });
    expect(out.realmId).toBe('4620816365206891234');
  });

  it('returns undefined realmId when not provided in context', async () => {
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('quickbooks', { refreshToken: 'rt' });
    expect(out.realmId).toBeUndefined();
  });

  it('returns expires_in-relative expiry', async () => {
    const before = Date.now();
    installFetch(async () => makeRes({
      status: 200, body: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 },
    }));
    const out = await refreshAccessToken('quickbooks', { refreshToken: 'rt' });
    expect(out.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3600_000 - 1000);
  });

  it('throws on missing QUICKBOOKS_CLIENT_ID', async () => {
    delete process.env.QUICKBOOKS_CLIENT_ID;
    await expect(refreshAccessToken('quickbooks', { refreshToken: 'rt' })).rejects.toThrow(
      /Missing QUICKBOOKS_CLIENT_ID/,
    );
  });

  it('throws on missing QUICKBOOKS_CLIENT_SECRET', async () => {
    delete process.env.QUICKBOOKS_CLIENT_SECRET;
    await expect(refreshAccessToken('quickbooks', { refreshToken: 'rt' })).rejects.toThrow(
      /QUICKBOOKS_CLIENT_SECRET/,
    );
  });

  it('throws on 4xx error_description', async () => {
    installFetch(async () => makeRes({
      status: 400, body: { error: 'invalid_grant', error_description: 'Refresh token expired' },
    }));
    await expect(refreshAccessToken('quickbooks', { refreshToken: 'rt' })).rejects.toThrow(
      /Refresh token expired/,
    );
  });

  it('throws when 200 OK but no access_token', async () => {
    installFetch(async () => makeRes({ status: 200, body: { refresh_token: 'whatever', expires_in: 3600 } }));
    await expect(refreshAccessToken('quickbooks', { refreshToken: 'rt' })).rejects.toThrow(
      /QuickBooks did not return access_token/,
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// Cross-provider — consistent dispatcher invariants
// ════════════════════════════════════════════════════════════════════

describe('refreshAccessToken — cross-provider invariants', () => {
  const providers: Array<{ name: string; ctxOverrides?: Partial<RefreshContext>; bodyExtras?: Record<string, unknown> }> = [
    { name: 'outlook' },
    { name: 'salesforce',  bodyExtras: { instance_url: 'https://x.salesforce.com' } },
    { name: 'hubspot',     bodyExtras: { refresh_token: 'NEW', expires_in: 1800 } },
    { name: 'dynamics',    ctxOverrides: { tenantId: 't' } },
    { name: 'msgraph' },
    { name: 'excel' },
    { name: 'sharepoint' },
    { name: 'quickbooks',  bodyExtras: { refresh_token: 'NEW' } },
  ];

  for (const { name, ctxOverrides, bodyExtras } of providers) {
    it(`${name} returns RefreshResult with accessToken + Date expiresAt`, async () => {
      installFetch(async () => makeRes({
        status: 200,
        body: { access_token: 'AT', expires_in: 3600, ...bodyExtras },
      }));
      const out = await refreshAccessToken(name, { refreshToken: 'rt', ...ctxOverrides });
      expect(out.accessToken).toBe('AT');
      expect(out.expiresAt).toBeInstanceOf(Date);
    });
  }

  it('all HTTP providers send method=POST + form-urlencoded content-type', async () => {
    const httpProviders: Array<{ name: string; ctx: RefreshContext; resBody: Record<string, unknown> }> = [
      { name: 'outlook',    ctx: { refreshToken: 'rt' },                    resBody: { access_token: 'AT', expires_in: 3600 } },
      { name: 'salesforce', ctx: { refreshToken: 'rt' },                    resBody: { access_token: 'AT', instance_url: 'x' } },
      { name: 'hubspot',    ctx: { refreshToken: 'rt' },                    resBody: { access_token: 'AT', refresh_token: 'NEW', expires_in: 1800 } },
      { name: 'dynamics',   ctx: { refreshToken: 'rt', tenantId: 't' },     resBody: { access_token: 'AT', expires_in: 3600 } },
      { name: 'msgraph',    ctx: { refreshToken: 'rt' },                    resBody: { access_token: 'AT', expires_in: 3600 } },
      { name: 'quickbooks', ctx: { refreshToken: 'rt' },                    resBody: { access_token: 'AT', refresh_token: 'NEW', expires_in: 3600 } },
    ];

    for (const { name, ctx, resBody } of httpProviders) {
      fetchCalls.length = 0;
      installFetch(async () => makeRes({ status: 200, body: resBody }));
      await refreshAccessToken(name, ctx);
      const call = fetchCalls.at(-1)!;
      expect(call.init?.method, `${name} method`).toBe('POST');
      expect(lastHeader('Content-Type'), `${name} content-type`).toBe('application/x-www-form-urlencoded');
    }
  });
});
