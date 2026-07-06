// ═══════════════════════════════════════════════════════════════════
// lib/oauth/refreshMiddleware.test.ts — Fase 27.2 Track B
//
// Test suite covers the cross-service OAuth refresh middleware:
//   · Cache-hit path (valid expires_at, returns existing token)
//   · Cache-miss path (refresh dispatched, persistence updates)
//   · Service-type → provider mapping for the 6 handshake OAuth services
//   · Per-provider context wiring (Dynamics tenantId, SF environment +
//     instanceUrl, QB realmId)
//   · needsReauth flag surfacing on fatal errors (invalid_grant /
//     revoked / AADSTS70008 / token has been retired / etc.)
//   · In-memory lock model — concurrent calls dedup to one Promise
//   · Backwards-compat with legacy creds (no expires_at field)
//   · Persistence: rotated refresh_token / SF instance_url / QB realmId
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// refreshAccessToken mock — single import for the middleware to use.
// vi.mock factory hoisted, so we use vi.hoisted for shared references.
// ────────────────────────────────────────────────────────────────────

const { mockRefreshAccessToken } = vi.hoisted(() => ({
  mockRefreshAccessToken: vi.fn(),
}));

vi.mock('./refreshAccessToken', () => ({
  refreshAccessToken: mockRefreshAccessToken,
}));

import {
  __resetLocksForTests,
  __setSupabaseAdminForTests,
  __testing,
  getAccessTokenForCredential,
  isFatalRefreshError,
} from './refreshMiddleware';

// ────────────────────────────────────────────────────────────────────
// Supabase mock — fluent chain that supabase-js callers expect.
// We capture every called op so tests can assert on update payloads.
// ────────────────────────────────────────────────────────────────────

interface MockRow {
  id:               string;
  created_by:       string;
  service_type:     string;
  credential_type?: string;
  encrypted_data:   Record<string, unknown>;
}

interface MockUpdateCall {
  table:   string;
  payload: Record<string, unknown>;
  filters: Record<string, unknown>;
}

interface MockSupabaseState {
  rows:        MockRow[];
  updateCalls: MockUpdateCall[];
  readError:   string | null;
  updateError: string | null;
}

function makeMockSupabase(state: MockSupabaseState): any {
  function tableFrom(table: string) {
    const filters: Record<string, unknown> = {};
    let limitN: number | undefined;
    let orderCol: string | undefined;
    let orderAscending = true;
    const matching = () => state.rows.filter((r) =>
      Object.entries(filters).every(([k, v]) => (r as any)[k] === v),
    );

    const builder: any = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return builder;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAscending = opts?.ascending !== false;
        return builder;
      },
      limit: (n: number) => {
        limitN = n;
        return builder;
      },
      maybeSingle: async () => {
        if (state.readError) return { data: null, error: { message: state.readError } };
        const found = matching()[0];
        return { data: found ?? null, error: null };
      },
      single: async () => {
        if (state.readError) return { data: null, error: { message: state.readError } };
        const found = matching()[0];
        return { data: found ?? null, error: found ? null : { message: 'not found' } };
      },
      // Awaiting the builder directly (no .single()/.maybeSingle()) returns
      // the plain array shape, like real supabase-js — used by readCredential's
      // multi-instance-aware lookups (.order().limit(N) without a terminal
      // single-row call).
      then: (resolve: any) => {
        if (state.readError) return resolve({ data: null, error: { message: state.readError } });
        let rows = matching();
        if (orderCol) {
          const col = orderCol;
          rows = [...rows].sort((a: any, b: any) => {
            if (a[col] === b[col]) return 0;
            if (a[col] == null) return 1;
            if (b[col] == null) return -1;
            return orderAscending ? (a[col] < b[col] ? -1 : 1) : (a[col] > b[col] ? -1 : 1);
          });
        }
        if (limitN != null) rows = rows.slice(0, limitN);
        return resolve({ data: rows, error: null });
      },
      update: (payload: Record<string, unknown>) => {
        const updateBuilder: any = {
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return updateBuilder;
          },
          then: (resolve: any) => {
            // Apply update to rows matching filters
            const target = state.rows.find((r) =>
              Object.entries(filters).every(([k, v]) => (r as any)[k] === v),
            );
            state.updateCalls.push({ table, payload, filters: { ...filters } });
            if (state.updateError) {
              return resolve({ data: null, error: { message: state.updateError } });
            }
            if (target) {
              if ('encrypted_data' in payload) {
                target.encrypted_data = payload.encrypted_data as Record<string, unknown>;
              }
              for (const [k, v] of Object.entries(payload)) {
                if (k !== 'encrypted_data') (target as any)[k] = v;
              }
            }
            return resolve({ data: null, error: null });
          },
        };
        return updateBuilder;
      },
    };
    return builder;
  }

  return {
    from: (table: string) => tableFrom(table),
  };
}

// ────────────────────────────────────────────────────────────────────
// Common test fixtures
// ────────────────────────────────────────────────────────────────────

const USER_ID    = 'user-123';
const FUTURE_ISO = () => new Date(Date.now() + 60 * 60 * 1000).toISOString(); // +1h
const NEAR_ISO   = () => new Date(Date.now() + 2 * 60 * 1000).toISOString();  // +2min (within margin)
const PAST_ISO   = () => new Date(Date.now() - 60 * 60 * 1000).toISOString(); // -1h

let state: MockSupabaseState;

beforeEach(() => {
  state = {
    rows:        [],
    updateCalls: [],
    readError:   null,
    updateError: null,
  };
  __setSupabaseAdminForTests(makeMockSupabase(state));
  __resetLocksForTests();
  mockRefreshAccessToken.mockReset();
});

afterEach(() => {
  __setSupabaseAdminForTests(null);
  __resetLocksForTests();
  vi.restoreAllMocks();
});

function seedRow(overrides: Partial<MockRow> & { encrypted_data: Record<string, unknown> }): MockRow {
  const row: MockRow = {
    id:               overrides.id ?? 'row-1',
    created_by:       overrides.created_by ?? USER_ID,
    service_type:     overrides.service_type ?? 'salesforce',
    credential_type:  overrides.credential_type,
    encrypted_data:   overrides.encrypted_data,
  };
  state.rows.push(row);
  return row;
}

// ════════════════════════════════════════════════════════════════════
// Cache-hit path
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — cache hit (no refresh)', () => {
  it('returns existing access_token when expires_at is comfortably in the future', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: {
        accessToken:  'AT-CACHED',
        refreshToken: 'RT',
        expires_at:   FUTURE_ISO(),
      },
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('AT-CACHED');
    expect(out.needsReauth).toBe(false);
    expect(out.error).toBeNull();
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
    expect(state.updateCalls).toHaveLength(0);
  });

  it('returns full credentials object including non-OAuth fields', async () => {
    seedRow({
      service_type: 'salesforce',
      encrypted_data: {
        accessToken:  'AT',
        refreshToken: 'RT',
        expires_at:   FUTURE_ISO(),
        instanceUrl:  'https://my.my.salesforce.com',
        environment:  'production',
        somethingElse: 'x',
      },
    });

    const out = await getAccessTokenForCredential(USER_ID, 'salesforce');
    expect(out.credentials).toMatchObject({
      accessToken:  'AT',
      instanceUrl:  'https://my.my.salesforce.com',
      somethingElse: 'x',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// Cache-miss path — refresh + persist
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — cache miss (refresh dispatched)', () => {
  it('refreshes when expires_at is within 5-minute margin', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: {
        accessToken:  'AT-OLD',
        refreshToken: 'RT-OLD',
        expires_at:   NEAR_ISO(),
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken:     'AT-NEW',
      expiresAt:       new Date(Date.now() + 30 * 60 * 1000),
      newRefreshToken: 'RT-NEW',
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('AT-NEW');
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('hubspot', expect.objectContaining({
      refreshToken: 'RT-OLD',
    }));
    expect(state.updateCalls).toHaveLength(1);
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.accessToken).toBe('AT-NEW');
    expect(persisted.refreshToken).toBe('RT-NEW');
    expect(typeof persisted.expires_at).toBe('string');
  });

  it('refreshes when expires_at is in the past', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW');
  });

  it('refreshes when expires_at is missing (legacy cred — defensive)', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT' /* no expires_at */ },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW');
    expect(mockRefreshAccessToken).toHaveBeenCalledOnce();
  });

  it('refreshes when expires_at is unparseable (defensive)', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: 'garbage' },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });
    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW');
  });

  it('refreshes when accessToken is missing/empty even if expires_at future', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: '', refreshToken: 'RT', expires_at: FUTURE_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });
    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW');
  });
});

// ════════════════════════════════════════════════════════════════════
// Service-type → provider mapping
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — service-type → provider mapping', () => {
  it.each([
    ['salesforce',          'salesforce'],
    ['hubspot',             'hubspot'],
    ['quickbooks',          'quickbooks'],
    ['excel',               'excel'],
    ['microsoftsharepoint', 'sharepoint'],
  ])('%s → %s provider', async (serviceType, expectedProvider) => {
    seedRow({
      service_type:   serviceType,
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    await getAccessTokenForCredential(USER_ID, serviceType);
    expect(mockRefreshAccessToken).toHaveBeenCalledWith(expectedProvider, expect.any(Object));
  });

  it('dynamics → dynamics provider WITH tenantId in ctx', async () => {
    seedRow({
      service_type: 'dynamics',
      encrypted_data: {
        accessToken:  'AT',
        refreshToken: 'RT',
        expires_at:   PAST_ISO(),
        tenantId:     'tenant-xyz',
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    await getAccessTokenForCredential(USER_ID, 'dynamics');
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('dynamics', expect.objectContaining({
      refreshToken: 'RT',
      tenantId:     'tenant-xyz',
    }));
  });

  it('case-insensitive service-type matching', async () => {
    seedRow({
      service_type:   'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'N', expiresAt: new Date(Date.now() + 1800_000),
    });
    const out = await getAccessTokenForCredential(USER_ID, 'HubSpot'); // mixed case
    expect(out.accessToken).toBe('N');
  });

  it('returns error for unsupported service type', async () => {
    const out = await getAccessTokenForCredential(USER_ID, 'unknown-svc');
    expect(out.accessToken).toBeNull();
    expect(out.error).toMatch(/Unsupported service type/);
    expect(out.needsReauth).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Per-provider context wiring
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — per-provider context', () => {
  it('Salesforce wires environment + instanceUrl from creds', async () => {
    seedRow({
      service_type: 'salesforce',
      encrypted_data: {
        accessToken:  'AT', refreshToken: 'RT', expires_at: PAST_ISO(),
        environment:  'sandbox',
        instanceUrl:  'https://x.sandbox.my.salesforce.com',
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW',
      expiresAt:   new Date(Date.now() + 7200_000),
      instanceUrl: 'https://x.sandbox.my.salesforce.com', // SF echoes back
    });

    await getAccessTokenForCredential(USER_ID, 'salesforce');
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('salesforce', expect.objectContaining({
      environment: 'sandbox',
      instanceUrl: 'https://x.sandbox.my.salesforce.com',
    }));
  });

  it('Salesforce persists instance_url when present in refresh result', async () => {
    seedRow({
      service_type: 'salesforce',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW',
      expiresAt:   new Date(Date.now() + 7200_000),
      instanceUrl: 'https://my.my.salesforce.com',
    });

    await getAccessTokenForCredential(USER_ID, 'salesforce');
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.instanceUrl).toBe('https://my.my.salesforce.com');
  });

  it('QuickBooks wires environment + realmId; persists realmId post-refresh', async () => {
    seedRow({
      service_type: 'quickbooks',
      encrypted_data: {
        accessToken:  'AT', refreshToken: 'RT', expires_at: PAST_ISO(),
        environment:  'production',
        realmId:      '4620816365206891234',
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW',
      expiresAt:   new Date(Date.now() + 3600_000),
      newRefreshToken: 'RT-ROLLED',
      realmId:     '4620816365206891234',
    });

    await getAccessTokenForCredential(USER_ID, 'quickbooks');
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('quickbooks', expect.objectContaining({
      environment: 'production',
      realmId:     '4620816365206891234',
    }));
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.realmId).toBe('4620816365206891234');
    expect(persisted.refreshToken).toBe('RT-ROLLED');
  });

  it('Dynamics fails fast with needsReauth when tenantId missing on cred', async () => {
    seedRow({
      service_type: 'dynamics',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() /* no tenantId */ },
    });
    const out = await getAccessTokenForCredential(USER_ID, 'dynamics');
    expect(out.accessToken).toBeNull();
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/Dynamics credential missing tenantId/);
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it('MSGraph (excel) wires tenantId when present', async () => {
    seedRow({
      service_type: 'excel',
      encrypted_data: {
        accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO(),
        tenantId:    'tenant-excel',
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 3600_000),
    });

    await getAccessTokenForCredential(USER_ID, 'excel');
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('excel', expect.objectContaining({
      tenantId: 'tenant-excel',
    }));
  });

  it('MSGraph (sharepoint) routes when tenantId omitted (common endpoint)', async () => {
    seedRow({
      service_type: 'microsoftsharepoint',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() /* no tenant */ },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 3600_000),
    });

    await getAccessTokenForCredential(USER_ID, 'microsoftsharepoint');
    const ctx = mockRefreshAccessToken.mock.calls[0][1];
    expect(ctx).toMatchObject({ refreshToken: 'RT' });
    expect((ctx as any).tenantId).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// needsReauth flag — fatal vs transient errors
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — needsReauth flag', () => {
  it('marks needsReauth=true on invalid_grant', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant: refresh token expired'));

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBeNull();
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/please reconnect hubspot from settings/i);
  });

  it('marks needsReauth=true on AADSTS70008 (Microsoft refresh token expired)', async () => {
    seedRow({
      service_type: 'dynamics',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO(), tenantId: 't' },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('AADSTS70008: The refresh token has expired'));

    const out = await getAccessTokenForCredential(USER_ID, 'dynamics');
    expect(out.needsReauth).toBe(true);
  });

  it('marks needsReauth=true on QuickBooks-specific "Refresh token expired"', async () => {
    seedRow({
      service_type: 'quickbooks',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('Refresh token expired'));

    const out = await getAccessTokenForCredential(USER_ID, 'quickbooks');
    expect(out.needsReauth).toBe(true);
  });

  it('marks needsReauth=false on transient network error', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('ECONNREFUSED'));

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBeNull();
    expect(out.needsReauth).toBe(false);
    expect(out.error).toMatch(/Temporary refresh error/);
  });

  it('marks needsReauth=false on 5xx-equivalent error', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('Internal Server Error'));

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.needsReauth).toBe(false);
  });

  it('persists needs_reauth + last_error stamp on fatal failure', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant'));

    await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(state.updateCalls).toHaveLength(1);
    expect(state.updateCalls[0].payload.needs_reauth).toBe(true);
    expect(state.updateCalls[0].payload.last_error).toMatch(/invalid_grant/);
  });

  it('does NOT persist on transient failure (allows retry)', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockRejectedValue(new Error('ETIMEDOUT'));

    await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(state.updateCalls).toHaveLength(0);
  });

  it('returns needsReauth=true when refreshToken missing on cred', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT' /* no refreshToken */ },
    });
    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.needsReauth).toBe(true);
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it('returns needsReauth=true when credential not found', async () => {
    // No seedRow — empty state
    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBeNull();
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/Credential not found/);
  });
});

// ════════════════════════════════════════════════════════════════════
// In-memory lock — concurrent calls dedup to single Promise
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — in-memory lock', () => {
  it('concurrent calls for same key share single refresh Promise', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });

    let resolveRefresh: (val: unknown) => void;
    mockRefreshAccessToken.mockImplementation(
      () => new Promise((res) => { resolveRefresh = res; }),
    );

    const p1 = getAccessTokenForCredential(USER_ID, 'hubspot');
    const p2 = getAccessTokenForCredential(USER_ID, 'hubspot');
    const p3 = getAccessTokenForCredential(USER_ID, 'hubspot');

    // Allow microtasks to dispatch
    await new Promise((r) => setImmediate(r));
    expect(mockRefreshAccessToken).toHaveBeenCalledTimes(1);

    resolveRefresh!({
      accessToken: 'NEW',
      expiresAt:   new Date(Date.now() + 1800_000),
    });

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1.accessToken).toBe('NEW');
    expect(r2.accessToken).toBe('NEW');
    expect(r3.accessToken).toBe('NEW');
    expect(mockRefreshAccessToken).toHaveBeenCalledTimes(1);
  });

  it('concurrent calls for DIFFERENT users do NOT share lock', async () => {
    seedRow({ id: 'r1', created_by: 'u1', service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT1', expires_at: PAST_ISO() } });
    seedRow({ id: 'r2', created_by: 'u2', service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT2', expires_at: PAST_ISO() } });

    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    await Promise.all([
      getAccessTokenForCredential('u1', 'hubspot'),
      getAccessTokenForCredential('u2', 'hubspot'),
    ]);
    expect(mockRefreshAccessToken).toHaveBeenCalledTimes(2);
  });

  it('lock released after refresh completes (next call refreshes again if expired)', async () => {
    const row = seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW1', expiresAt: new Date(Date.now() + 1800_000),
    });

    await getAccessTokenForCredential(USER_ID, 'hubspot');
    // Reset the row's expires_at to past again to trigger another refresh
    row.encrypted_data.expires_at = PAST_ISO();
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW2', expiresAt: new Date(Date.now() + 1800_000),
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW2');
    expect(mockRefreshAccessToken).toHaveBeenCalledTimes(2);
  });

  it('lock released on refresh failure (next call retries)', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken
      .mockRejectedValueOnce(new Error('ETIMEDOUT'))
      .mockResolvedValueOnce({
        accessToken: 'RECOVERED', expiresAt: new Date(Date.now() + 1800_000),
      });

    const out1 = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out1.accessToken).toBeNull();
    expect(out1.needsReauth).toBe(false);

    const out2 = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out2.accessToken).toBe('RECOVERED');
  });
});

// ════════════════════════════════════════════════════════════════════
// Persistence — refresh result extras
// ════════════════════════════════════════════════════════════════════

describe('getAccessTokenForCredential — persistence', () => {
  it('does NOT write refreshToken when provider does NOT rotate (preserve old)', async () => {
    seedRow({
      service_type: 'salesforce',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT-OLD', expires_at: PAST_ISO() },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 7200_000), instanceUrl: 'https://x',
      // no newRefreshToken
    });

    await getAccessTokenForCredential(USER_ID, 'salesforce');
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.refreshToken).toBe('RT-OLD');
    expect(persisted.accessToken).toBe('NEW');
  });

  it('writes accessToken + expires_at as ISO string', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    const expiry = new Date(Date.now() + 1800_000);
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: expiry,
    });

    await getAccessTokenForCredential(USER_ID, 'hubspot');
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.expires_at).toBe(expiry.toISOString());
  });

  it('preserves unrelated fields in encrypted_data', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: {
        accessToken:  'AT',
        refreshToken: 'RT',
        expires_at:   PAST_ISO(),
        userMetadata: { email: 'foo@bar.com', preferences: { theme: 'dark' } },
        portalId:     12345,
      },
    });
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    await getAccessTokenForCredential(USER_ID, 'hubspot');
    const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
    expect(persisted.userMetadata).toEqual({ email: 'foo@bar.com', preferences: { theme: 'dark' } });
    expect(persisted.portalId).toBe(12345);
  });

  it('returns success even if persistence fails (next call retries)', async () => {
    seedRow({
      service_type: 'hubspot',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() },
    });
    state.updateError = 'simulated db failure';
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });

    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBe('NEW');
    expect(out.error).toBeNull();
  });

  it('returns DB read error verbatim on initial fetch failure', async () => {
    state.readError = 'connection refused';
    const out = await getAccessTokenForCredential(USER_ID, 'hubspot');
    expect(out.accessToken).toBeNull();
    expect(out.needsReauth).toBe(false);
    expect(out.error).toMatch(/Database read error.*connection refused/);
  });
});

// ════════════════════════════════════════════════════════════════════
// isFatalRefreshError helper
// ════════════════════════════════════════════════════════════════════

describe('isFatalRefreshError', () => {
  it('detects invalid_grant (case-insensitive)', () => {
    expect(isFatalRefreshError('invalid_grant')).toBe(true);
    expect(isFatalRefreshError('INVALID_GRANT')).toBe(true);
    expect(isFatalRefreshError('Server returned: invalid_grant')).toBe(true);
  });

  it('detects revoked / re-authentication_required', () => {
    expect(isFatalRefreshError('Token has been revoked')).toBe(true);
    expect(isFatalRefreshError('re-authentication_required')).toBe(true);
  });

  it('detects Microsoft AADSTS codes', () => {
    expect(isFatalRefreshError('AADSTS70008: token expired')).toBe(true);
    expect(isFatalRefreshError('AADSTS50173: invalid')).toBe(true);
    expect(isFatalRefreshError('AADSTS700082: inactive')).toBe(true);
  });

  it('detects HubSpot "token has been retired" wording', () => {
    expect(isFatalRefreshError('token has been retired')).toBe(true);
  });

  it('detects QuickBooks "Refresh token expired" wording', () => {
    expect(isFatalRefreshError('Refresh token expired')).toBe(true);
  });

  it('returns false for transient errors', () => {
    expect(isFatalRefreshError('ETIMEDOUT')).toBe(false);
    expect(isFatalRefreshError('ECONNREFUSED')).toBe(false);
    expect(isFatalRefreshError('500 Internal Server Error')).toBe(false);
    expect(isFatalRefreshError('rate limited')).toBe(false);
  });

  it('returns false for empty/null-ish input', () => {
    expect(isFatalRefreshError('')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Internal — exported for sanity
// ════════════════════════════════════════════════════════════════════

describe('__testing exports', () => {
  it('exposes SERVICE_TO_PROVIDER + REFRESH_MARGIN_MS + lockKey', () => {
    expect(__testing.SERVICE_TO_PROVIDER.salesforce).toBe('salesforce');
    expect(__testing.SERVICE_TO_PROVIDER.microsoftsharepoint).toBe('sharepoint');
    expect(__testing.SERVICE_TO_PROVIDER.dynamics).toBe('dynamics');
    expect(__testing.REFRESH_MARGIN_MS).toBe(5 * 60 * 1000);
    expect(__testing.lockKey('u', 'svc')).toBe('u:svc:*');
    expect(__testing.lockKey('u', 'SVC', 'ct')).toBe('u:svc:ct');
  });
});
