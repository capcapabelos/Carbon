// ═══════════════════════════════════════════════════════════════════
// lib/oauth/executorAuthBridge.test.ts — Fase 27.3 Track C
//
// Test suite covers el bridge function que el delegate invoca por cada
// llamada a un executor. Cubre:
//   · isOAuthRefreshableService — service-key membership check
//   · ensureFreshOAuthCreds noop path (non-OAuth services + missing userId)
//   · ensureFreshOAuthCreds happy path (overlay accessToken + extras)
//   · Per-provider overlays (Salesforce instanceUrl + oauthTokenData
//     legacy shape, QuickBooks realmId, refresh_token rotation)
//   · needsReauth surfacing
//   · Transient error pass-through (no overlay, no needsReauth)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetAccessTokenForCredential } = vi.hoisted(() => ({
  mockGetAccessTokenForCredential: vi.fn(),
}));

vi.mock('./refreshMiddleware', () => ({
  getAccessTokenForCredential: mockGetAccessTokenForCredential,
  __testing: {
    SERVICE_TO_PROVIDER: Object.freeze({
      salesforce:          'salesforce',
      hubspot:             'hubspot',
      dynamics:            'dynamics',
      excel:               'excel',
      microsoftsharepoint: 'sharepoint',
      quickbooks:          'quickbooks',
      gmail:               'gmail',
      googlecalendar:      'calendar',
      googlesheets:        'gmail',
      googlebigquery:      'gmail',
      outlook:             'outlook',
      onedrive:            'sharepoint',
    }),
  },
}));

import {
  ensureFreshOAuthCreds,
  isOAuthRefreshableService,
} from './executorAuthBridge';

const USER_ID = 'user-123';

beforeEach(() => {
  mockGetAccessTokenForCredential.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// isOAuthRefreshableService
// ════════════════════════════════════════════════════════════════════

describe('isOAuthRefreshableService', () => {
  it.each([
    ['salesforce',          true],
    ['hubspot',             true],
    ['dynamics',            true],
    ['excel',               true],
    ['microsoftsharepoint', true],
    ['quickbooks',          true],
    ['gmail',               true],
    ['googlecalendar',      true],
    ['googlesheets',        true],
    ['outlook',             true],
    ['onedrive',            true],
  ])('returns true for OAuth service "%s"', (svc, expected) => {
    expect(isOAuthRefreshableService(svc)).toBe(expected);
  });

  it.each([
    'mssql', 'mysql', 'postgres', 'oracle', 'stripe', 'telegram',
    'airtable', 'googlesheets-foo', 'unknown', '', 'supabase', 'bigquery',
  ])('returns false for non-OAuth service "%s"', (svc) => {
    expect(isOAuthRefreshableService(svc)).toBe(false);
  });

  it('case-insensitive match', () => {
    expect(isOAuthRefreshableService('SALESFORCE')).toBe(true);
    expect(isOAuthRefreshableService('HubSpot')).toBe(true);
    expect(isOAuthRefreshableService('MicrosoftSharePoint')).toBe(true);
  });

  it('returns false for null/undefined-shape inputs', () => {
    expect(isOAuthRefreshableService('')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Noop paths (non-OAuth services + missing userId)
// ════════════════════════════════════════════════════════════════════

describe('ensureFreshOAuthCreds — noop paths', () => {
  it('returns credentials unchanged for non-OAuth service', async () => {
    const creds = { apiKey: 'k', host: 'h.example.com' };
    const out = await ensureFreshOAuthCreds('mssql', USER_ID, creds);
    expect(out.credentials).toBe(creds);
    expect(out.needsReauth).toBe(false);
    expect(out.error).toBeNull();
    expect(mockGetAccessTokenForCredential).not.toHaveBeenCalled();
  });

  it('returns credentials unchanged when userId is empty (defensive)', async () => {
    const creds = { accessToken: 'AT' };
    const out = await ensureFreshOAuthCreds('hubspot', '', creds);
    expect(out.credentials).toBe(creds);
    expect(out.needsReauth).toBe(false);
    expect(out.error).toBeNull();
    expect(mockGetAccessTokenForCredential).not.toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════════════
// Happy path — overlay accessToken
// ════════════════════════════════════════════════════════════════════

describe('ensureFreshOAuthCreds — happy path', () => {
  it('overlays accessToken from refresh result', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: {
        accessToken: 'NEW',
        refreshToken: 'RT',
        expires_at: '2026-04-30T20:00:00.000Z',
      },
    });

    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, {
      accessToken: 'OLD',
      refreshToken: 'RT',
      portalId: 12345,
    });

    expect(out.credentials.accessToken).toBe('NEW');
    expect(out.credentials.refreshToken).toBe('RT');
    expect(out.credentials.portalId).toBe(12345);
    expect(out.credentials.expires_at).toBe('2026-04-30T20:00:00.000Z');
    expect(out.needsReauth).toBe(false);
    expect(out.error).toBeNull();
  });

  it('preserves all unrelated credential fields', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: { accessToken: 'NEW' },
    });

    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, {
      accessToken: 'OLD',
      refreshToken: 'RT',
      myCustomField: 'preserve-me',
      nestedObject: { deep: { value: 42 } },
    });

    expect(out.credentials.myCustomField).toBe('preserve-me');
    expect(out.credentials.nestedObject).toEqual({ deep: { value: 42 } });
  });

  it('does NOT mutate the input credentials object', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: { accessToken: 'NEW' },
    });

    const original = { accessToken: 'OLD', extra: 'x' };
    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, original);
    expect(original.accessToken).toBe('OLD'); // input unchanged
    expect(out.credentials).not.toBe(original);
  });

  it('forwards the service key through to the middleware', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: { accessToken: 'NEW' },
    });

    await ensureFreshOAuthCreds('quickbooks', USER_ID, { accessToken: 'OLD' });
    expect(mockGetAccessTokenForCredential).toHaveBeenCalledWith(USER_ID, 'quickbooks');
  });
});

// ════════════════════════════════════════════════════════════════════
// Per-provider overlays
// ════════════════════════════════════════════════════════════════════

describe('ensureFreshOAuthCreds — Salesforce', () => {
  it('overlays instanceUrl from refresh result', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: {
        accessToken: 'NEW',
        instanceUrl: 'https://my.my.salesforce.com',
      },
    });

    const out = await ensureFreshOAuthCreds('salesforce', USER_ID, {
      accessToken: 'OLD',
      instanceUrl: 'https://prev.my.salesforce.com',
      environment: 'production',
    });

    expect(out.credentials.instanceUrl).toBe('https://my.my.salesforce.com');
    expect(out.credentials.environment).toBe('production'); // preserved
  });

  it('mirrors access_token + instance_url into legacy oauthTokenData sub-object', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: {
        accessToken: 'NEW',
        instanceUrl: 'https://x.my.salesforce.com',
      },
    });

    const out = await ensureFreshOAuthCreds('salesforce', USER_ID, {
      accessToken: 'OLD',
      oauthTokenData: {
        access_token: 'OLD',
        instance_url: 'https://prev.my.salesforce.com',
        token_type: 'Bearer',
      },
    });

    expect(out.credentials.oauthTokenData).toMatchObject({
      access_token: 'NEW',
      instance_url: 'https://x.my.salesforce.com',
      token_type:   'Bearer',  // preserved
    });
  });

  it('does NOT inject oauthTokenData when source did not have it (handshake-only creds)', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: { accessToken: 'NEW', instanceUrl: 'https://x.com' },
    });

    const out = await ensureFreshOAuthCreds('salesforce', USER_ID, {
      accessToken: 'OLD',
      // no oauthTokenData
    });

    expect(out.credentials.oauthTokenData).toBeUndefined();
  });
});

describe('ensureFreshOAuthCreds — QuickBooks', () => {
  it('overlays realmId from refresh result', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: {
        accessToken:  'NEW',
        refreshToken: 'NEW-RT',
        realmId:      '4620816365206891234',
      },
    });

    const out = await ensureFreshOAuthCreds('quickbooks', USER_ID, {
      accessToken:  'OLD',
      refreshToken: 'OLD-RT',
      realmId:      '4620816365206891234',
      environment:  'production',
    });

    expect(out.credentials.realmId).toBe('4620816365206891234');
    expect(out.credentials.refreshToken).toBe('NEW-RT'); // QB rotates
    expect(out.credentials.environment).toBe('production'); // preserved
  });
});

describe('ensureFreshOAuthCreds — HubSpot rotation', () => {
  it('overlays rotated refreshToken (HubSpot rotates every refresh)', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: 'NEW',
      needsReauth: false,
      error: null,
      credentials: {
        accessToken:  'NEW',
        refreshToken: 'ROLLED',
      },
    });

    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, {
      accessToken:  'OLD',
      refreshToken: 'OLD-RT',
    });
    expect(out.credentials.refreshToken).toBe('ROLLED');
  });
});

describe('ensureFreshOAuthCreds — MSGraph (excel/sharepoint)', () => {
  it.each(['excel', 'microsoftsharepoint'])(
    '%s overlays accessToken without leaking provider-specific fields',
    async (serviceKey) => {
      mockGetAccessTokenForCredential.mockResolvedValue({
        accessToken: 'NEW',
        needsReauth: false,
        error: null,
        credentials: { accessToken: 'NEW' },
      });

      const out = await ensureFreshOAuthCreds(serviceKey, USER_ID, {
        accessToken: 'OLD',
        tenantId:    'tenant-xyz',
      });
      expect(out.credentials.accessToken).toBe('NEW');
      expect(out.credentials.tenantId).toBe('tenant-xyz'); // preserved
      expect(out.credentials.realmId).toBeUndefined();
      expect(out.credentials.instanceUrl).toBeUndefined();
    },
  );
});

// ════════════════════════════════════════════════════════════════════
// needsReauth surfacing
// ════════════════════════════════════════════════════════════════════

describe('ensureFreshOAuthCreds — needsReauth', () => {
  it('returns needsReauth=true when refresh fails fatally', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: null,
      needsReauth: true,
      error: 'Authentication failed — please reconnect hubspot from settings. (invalid_grant)',
    });

    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, { accessToken: 'OLD' });
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/please reconnect hubspot/);
    expect(out.credentials.accessToken).toBe('OLD'); // input preserved (no overlay)
  });

  it('falls back to a generic error message when middleware error is null', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: null,
      needsReauth: true,
      error: null,
    });

    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, { accessToken: 'OLD' });
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/Re-authentication required for hubspot/);
  });

  it('passes original credentials through unchanged when needsReauth=true', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: null,
      needsReauth: true,
      error: 'invalid_grant',
    });

    const original = { accessToken: 'OLD', refreshToken: 'RT-OLD', custom: 'x' };
    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, original);
    expect(out.credentials).toBe(original);
  });
});

// ════════════════════════════════════════════════════════════════════
// Transient error pass-through (no overlay, no needsReauth)
// ════════════════════════════════════════════════════════════════════

describe('ensureFreshOAuthCreds — transient error pass-through', () => {
  it('returns input creds + error message + needsReauth=false on transient failure', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: null,
      needsReauth: false,
      error: 'Temporary refresh error: ECONNREFUSED',
    });

    const original = { accessToken: 'OLD', refreshToken: 'RT' };
    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, original);

    expect(out.credentials).toBe(original);
    expect(out.needsReauth).toBe(false);
    expect(out.error).toMatch(/ECONNREFUSED/);
  });

  it('returns input creds when middleware result has accessToken=null but no needsReauth (defensive)', async () => {
    mockGetAccessTokenForCredential.mockResolvedValue({
      accessToken: null,
      needsReauth: false,
      error: null,
    });

    const original = { accessToken: 'OLD' };
    const out = await ensureFreshOAuthCreds('hubspot', USER_ID, original);
    expect(out.credentials).toBe(original);
    expect(out.needsReauth).toBe(false);
  });
});
