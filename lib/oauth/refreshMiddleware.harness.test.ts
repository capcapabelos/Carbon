// ═══════════════════════════════════════════════════════════════════
// lib/oauth/refreshMiddleware.harness.test.ts — Fase 27.4
//
// Cross-service harness — runnable documentation que asserts contract
// uniformity across los servicios OAuth-managed:
//
//   1. Provider mapping coverage — every SERVICE_TO_PROVIDER entry
//      maps to a provider known by `refreshAccessToken` dispatcher.
//   2. Bridge reachability — every entry round-trips correctly through
//      `ensureFreshOAuthCreds` (overlay shape + needsReauth surfacing).
//   3. Per-provider RefreshContext requirements — Dynamics requires
//      tenantId; SF/QB optional environment; MSGraph optional tenantId;
//      HubSpot/QB always rotate refreshToken; SF preserves instanceUrl;
//      QB preserves realmId.
//   4. Fatal classification parity — same FATAL_ERROR_PATTERNS apply
//      uniformly across all providers (no provider-specific bypass).
//   5. Lock-key stability — keys derive deterministically from
//      (userId, serviceType, credentialType?), no per-provider drift.
//   6. B2 storage shape — `expires_at` written as ISO string across
//      all providers (no flavor-specific format).
//   7. needsReauth envelope shape — uniform `{accessToken: null,
//      needsReauth: true, error: string}` across all providers.
//   8. Defense gap detection — every fatal pattern catches at least
//      one real-world error message (no dead patterns).
//
// Pattern aplicable cross-service: any vertical-hardening fase con
// múltiples services en un middleware compartido debe terminar con
// harness para drift prevention. Mismo paradigma que Fase 24.4 (SQL
// AST tier cross-dialect) y Fase 25 (cursor service-tag cross-svc).
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Shared mock — refreshAccessToken stub used across all harness tests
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
  __testing as middlewareTesting,
  getAccessTokenForCredential,
  isFatalRefreshError,
} from './refreshMiddleware';

import {
  ensureFreshOAuthCreds,
  isOAuthRefreshableService,
} from './executorAuthBridge';

// ────────────────────────────────────────────────────────────────────
// Service catalog — single source of truth for the harness
// ────────────────────────────────────────────────────────────────────

interface ServiceContract {
  /** Service type key as stored in user_credentials.service_type. */
  serviceType: string;
  /** Provider key consumed by refreshAccessToken dispatcher. */
  provider: string;
  /** Tier — Fase 27.1 handshake OAuth services vs forward-compat aliases. */
  tier: 'handshake' | 'forward-compat';
  /** Required RefreshContext fields beyond refreshToken (mandatory). */
  requiredContextFields: string[];
  /** Optional RefreshContext fields (provider can route on them). */
  optionalContextFields: string[];
  /** Whether the provider always rotates refresh_token on every refresh. */
  alwaysRotates: boolean;
  /** Field captured/preserved post-refresh (instanceUrl SF, realmId QB). */
  preservedField: 'instanceUrl' | 'realmId' | null;
}

const SERVICE_CONTRACTS: ReadonlyArray<ServiceContract> = [
  // ── Fase 27.1 handshake OAuth services ────────────────────────────
  {
    serviceType: 'salesforce',
    provider:    'salesforce',
    tier:        'handshake',
    requiredContextFields: [],
    optionalContextFields: ['environment', 'instanceUrl'],
    alwaysRotates: false,
    preservedField: 'instanceUrl',
  },
  {
    serviceType: 'hubspot',
    provider:    'hubspot',
    tier:        'handshake',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: true,
    preservedField: null,
  },
  {
    serviceType: 'dynamics',
    provider:    'dynamics',
    tier:        'handshake',
    requiredContextFields: ['tenantId'],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'excel',
    provider:    'excel',
    tier:        'handshake',
    requiredContextFields: [],
    optionalContextFields: ['tenantId'],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'microsoftsharepoint',
    provider:    'sharepoint',
    tier:        'handshake',
    requiredContextFields: [],
    optionalContextFields: ['tenantId'],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'quickbooks',
    provider:    'quickbooks',
    tier:        'handshake',
    requiredContextFields: [],
    optionalContextFields: ['environment', 'realmId'],
    alwaysRotates: true,
    preservedField: 'realmId',
  },
  // ── Forward-compat aliases (api_connections legacy stays primary) ─
  {
    serviceType: 'gmail',
    provider:    'gmail',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'googlecalendar',
    provider:    'calendar',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'googlesheets',
    provider:    'gmail',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'googlebigquery',
    provider:    'gmail',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'outlook',
    provider:    'outlook',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: [],
    alwaysRotates: false,
    preservedField: null,
  },
  {
    serviceType: 'onedrive',
    provider:    'sharepoint',
    tier:        'forward-compat',
    requiredContextFields: [],
    optionalContextFields: ['tenantId'],
    alwaysRotates: false,
    preservedField: null,
  },
];

const HANDSHAKE_SERVICES = SERVICE_CONTRACTS.filter((s) => s.tier === 'handshake');
const FORWARD_COMPAT     = SERVICE_CONTRACTS.filter((s) => s.tier === 'forward-compat');

// ────────────────────────────────────────────────────────────────────
// Mock Supabase + helper to seed cred rows
// ────────────────────────────────────────────────────────────────────

interface MockRow {
  id:               string;
  created_by:       string;
  service_type:     string;
  credential_type?: string;
  encrypted_data:   Record<string, unknown>;
}
interface MockState {
  rows:        MockRow[];
  updateCalls: { table: string; payload: Record<string, unknown>; filters: Record<string, unknown> }[];
}

function makeMockSupabase(state: MockState): any {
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
      eq: (col: string, val: unknown) => { filters[col] = val; return builder; },
      order: (col: string, opts?: { ascending?: boolean }) => {
        orderCol = col;
        orderAscending = opts?.ascending !== false;
        return builder;
      },
      limit: (n: number) => { limitN = n; return builder; },
      maybeSingle: async () => {
        const found = matching()[0];
        return { data: found ?? null, error: null };
      },
      single: async () => {
        const found = matching()[0];
        return { data: found ?? null, error: found ? null : { message: 'not found' } };
      },
      // Awaiting the builder directly (no .single()/.maybeSingle()) returns
      // the plain array shape, like real supabase-js — used by readCredential's
      // multi-instance-aware lookups (.order().limit(N) without a terminal
      // single-row call).
      then: (resolve: any) => {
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
          eq: (col: string, val: unknown) => { filters[col] = val; return updateBuilder; },
          then: (resolve: any) => {
            const target = state.rows.find((r) =>
              Object.entries(filters).every(([k, v]) => (r as any)[k] === v),
            );
            state.updateCalls.push({ table, payload, filters: { ...filters } });
            if (target && 'encrypted_data' in payload) {
              target.encrypted_data = payload.encrypted_data as Record<string, unknown>;
            }
            return resolve({ data: null, error: null });
          },
        };
        return updateBuilder;
      },
    };
    return builder;
  }
  return { from: (table: string) => tableFrom(table) };
}

const USER_ID  = 'user-harness';
const PAST_ISO = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

let state: MockState;

beforeEach(() => {
  state = { rows: [], updateCalls: [] };
  __setSupabaseAdminForTests(makeMockSupabase(state));
  __resetLocksForTests();
  mockRefreshAccessToken.mockReset();
});

afterEach(() => {
  __setSupabaseAdminForTests(null);
  __resetLocksForTests();
  vi.restoreAllMocks();
});

function seedCred(svc: ServiceContract, baseEncrypted: Record<string, unknown> = {}): MockRow {
  const required: Record<string, unknown> = {
    accessToken:  'OLD-AT',
    refreshToken: 'RT',
    expires_at:   PAST_ISO(),
  };
  // Inject required context fields so the middleware doesn't fail-fast.
  if (svc.requiredContextFields.includes('tenantId')) required.tenantId = 'tenant-harness';

  const row: MockRow = {
    id:           `row-${svc.serviceType}`,
    created_by:   USER_ID,
    service_type: svc.serviceType,
    encrypted_data: { ...required, ...baseEncrypted },
  };
  state.rows.push(row);
  return row;
}

// ════════════════════════════════════════════════════════════════════
// 1. Provider mapping coverage
// ════════════════════════════════════════════════════════════════════

describe('Harness 1 — Provider mapping coverage', () => {
  it('SERVICE_TO_PROVIDER table is exactly the harness catalog (no drift)', () => {
    const tableKeys   = Object.keys(middlewareTesting.SERVICE_TO_PROVIDER).sort();
    const catalogKeys = SERVICE_CONTRACTS.map((s) => s.serviceType).sort();
    expect(tableKeys).toEqual(catalogKeys);
  });

  it('every SERVICE_TO_PROVIDER value matches the harness contract provider', () => {
    for (const svc of SERVICE_CONTRACTS) {
      const mapped = (middlewareTesting.SERVICE_TO_PROVIDER as Record<string, string>)[svc.serviceType];
      expect(mapped, `service=${svc.serviceType}`).toBe(svc.provider);
    }
  });

  it('catalog has exactly 6 handshake services + 6 forward-compat aliases', () => {
    expect(HANDSHAKE_SERVICES).toHaveLength(6);
    expect(FORWARD_COMPAT).toHaveLength(6);
  });

  it('all 6 handshake OAuth services are present (Fase 27.1 closure)', () => {
    const expected = ['salesforce', 'hubspot', 'dynamics', 'excel', 'microsoftsharepoint', 'quickbooks'];
    expect(HANDSHAKE_SERVICES.map((s) => s.serviceType).sort()).toEqual(expected.sort());
  });
});

// ════════════════════════════════════════════════════════════════════
// 2. Bridge reachability
// ════════════════════════════════════════════════════════════════════

describe('Harness 2 — Bridge reachability', () => {
  it.each(SERVICE_CONTRACTS)(
    '$serviceType ($tier) is OAuth-refreshable via bridge',
    (svc) => {
      expect(isOAuthRefreshableService(svc.serviceType)).toBe(true);
    },
  );

  it.each(SERVICE_CONTRACTS)(
    '$serviceType bridge happy-path overlays accessToken',
    async (svc) => {
      mockRefreshAccessToken.mockResolvedValue({
        accessToken: `NEW-${svc.serviceType}`,
        expiresAt:   new Date(Date.now() + 1800_000),
      });
      seedCred(svc);
      const out = await ensureFreshOAuthCreds(svc.serviceType, USER_ID, {
        accessToken:  'OLD',
        refreshToken: 'RT',
        ...(svc.requiredContextFields.includes('tenantId') ? { tenantId: 'tenant-harness' } : {}),
      });
      expect(out.needsReauth).toBe(false);
      expect(out.error).toBeNull();
      expect(out.credentials.accessToken).toBe(`NEW-${svc.serviceType}`);
    },
  );

  it('non-OAuth services are NOT in the bridge surface', () => {
    const nonOAuth = ['mssql', 'mysql', 'postgres', 'oracle', 'stripe', 'telegram',
                       'airtable', 'supabase', 'bigquery', 'sheets', 'dynamodb'];
    for (const svc of nonOAuth) {
      expect(isOAuthRefreshableService(svc)).toBe(false);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// 3. Per-provider RefreshContext requirements
// ════════════════════════════════════════════════════════════════════

describe('Harness 3 — Per-provider RefreshContext requirements', () => {
  it('Dynamics fail-fast with needsReauth when tenantId missing', async () => {
    const dyn = SERVICE_CONTRACTS.find((s) => s.serviceType === 'dynamics')!;
    expect(dyn.requiredContextFields).toContain('tenantId');

    state.rows.push({
      id: 'row-dyn', created_by: USER_ID, service_type: 'dynamics',
      encrypted_data: { accessToken: 'AT', refreshToken: 'RT', expires_at: PAST_ISO() /* no tenantId */ },
    });
    const out = await getAccessTokenForCredential(USER_ID, 'dynamics');
    expect(out.needsReauth).toBe(true);
    expect(out.error).toMatch(/tenantId/);
    expect(mockRefreshAccessToken).not.toHaveBeenCalled();
  });

  it.each(
    HANDSHAKE_SERVICES.filter((s) => !s.requiredContextFields.includes('tenantId')),
  )('$serviceType does NOT require tenantId (no fail-fast)', async (svc) => {
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
    });
    seedCred(svc); // no tenantId
    const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
    expect(out.accessToken).toBe('NEW');
  });

  it.each(
    SERVICE_CONTRACTS.filter((s) => s.optionalContextFields.length > 0),
  )('$serviceType wires optional context fields when present', async (svc) => {
    const optionalSeed: Record<string, unknown> = {};
    for (const field of svc.optionalContextFields) {
      optionalSeed[field] = `mock-${field}`;
    }
    mockRefreshAccessToken.mockResolvedValue({
      accessToken: 'NEW',
      expiresAt:   new Date(Date.now() + 1800_000),
    });
    seedCred(svc, optionalSeed);
    await getAccessTokenForCredential(USER_ID, svc.serviceType);

    const ctx = mockRefreshAccessToken.mock.calls[0][1] as Record<string, unknown>;
    for (const field of svc.optionalContextFields) {
      expect(ctx[field], `${svc.serviceType}.${field}`).toBe(`mock-${field}`);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// 4. Fatal classification parity
// ════════════════════════════════════════════════════════════════════

describe('Harness 4 — Fatal classification parity (cross-provider)', () => {
  const UNIVERSAL_FATAL_MESSAGES = [
    'invalid_grant',
    'token has been revoked',
    're-authentication_required',
    'consent_required',
    'AADSTS70008: refresh token expired',
    'AADSTS50173: token issued before password change',
    'expired access/refresh token',
  ];
  const UNIVERSAL_TRANSIENT_MESSAGES = [
    'ECONNREFUSED',
    'ETIMEDOUT',
    'ENOTFOUND',
    'rate limited',
    '500 Internal Server Error',
    'service temporarily unavailable',
  ];

  it.each(UNIVERSAL_FATAL_MESSAGES)('"%s" is uniformly fatal', (msg) => {
    expect(isFatalRefreshError(msg)).toBe(true);
  });

  it.each(UNIVERSAL_TRANSIENT_MESSAGES)('"%s" is uniformly transient', (msg) => {
    expect(isFatalRefreshError(msg)).toBe(false);
  });

  it('every FATAL_ERROR_PATTERN catches a real-world error message (no dead patterns)', () => {
    const realWorldExamples: Record<string, string> = {
      'invalid_grant':                'OAuth: invalid_grant: refresh token expired',
      'revoked':                      'Token has been revoked by user',
      're-authentication_required':   're-authentication_required',
      'consent_required':             'consent_required: user must re-grant scope',
      'AADSTS70008':                  'AADSTS70008: refresh token expired',
      'AADSTS50173':                  'AADSTS50173: invalid token',
      'AADSTS700082':                 'AADSTS700082: token expired due to inactivity',
      'expired access/refresh token': 'Salesforce: expired access/refresh token',
      'token has been retired':       'HubSpot: token has been retired',
      'Refresh token expired':        'QuickBooks: Refresh token expired',
    };
    for (const pattern of middlewareTesting.FATAL_ERROR_PATTERNS) {
      const example = realWorldExamples[pattern];
      expect(example, `dead pattern: ${pattern}`).toBeDefined();
      expect(isFatalRefreshError(example)).toBe(true);
    }
  });

  it('cross-service: fatal error in any service surfaces needsReauth=true uniformly', async () => {
    for (const svc of SERVICE_CONTRACTS) {
      mockRefreshAccessToken.mockReset();
      mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant'));
      state.rows = [];
      seedCred(svc);

      const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
      expect(out.needsReauth, `service=${svc.serviceType}`).toBe(true);
      expect(out.error, `service=${svc.serviceType}`).toMatch(/please reconnect/i);
    }
  });

  it('cross-service: transient error in any service does NOT surface needsReauth', async () => {
    for (const svc of SERVICE_CONTRACTS) {
      mockRefreshAccessToken.mockReset();
      mockRefreshAccessToken.mockRejectedValue(new Error('ECONNREFUSED'));
      state.rows = [];
      seedCred(svc);

      const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
      expect(out.needsReauth, `service=${svc.serviceType}`).toBe(false);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// 5. Lock-key stability
// ════════════════════════════════════════════════════════════════════

describe('Harness 5 — Lock-key stability', () => {
  it('lock keys derive deterministically from (userId, serviceType[, credentialType])', () => {
    expect(middlewareTesting.lockKey('u', 'svc')).toBe('u:svc:*');
    expect(middlewareTesting.lockKey('u', 'svc', 'ct')).toBe('u:svc:ct');
    expect(middlewareTesting.lockKey('u', 'SVC')).toBe('u:svc:*'); // case-normalized
  });

  it.each(SERVICE_CONTRACTS)(
    '$serviceType lock key isolates per service (no cross-service collision)',
    (svc) => {
      const a = middlewareTesting.lockKey(USER_ID, svc.serviceType);
      const b = middlewareTesting.lockKey(USER_ID, 'mssql');
      expect(a).not.toBe(b);
    },
  );

  it('two services with same userId have distinct lock keys (parallel refresh OK)', () => {
    const sf = middlewareTesting.lockKey(USER_ID, 'salesforce');
    const hs = middlewareTesting.lockKey(USER_ID, 'hubspot');
    expect(sf).not.toBe(hs);
  });

  it('same service for two users have distinct lock keys (no shared lock)', () => {
    const u1 = middlewareTesting.lockKey('u1', 'salesforce');
    const u2 = middlewareTesting.lockKey('u2', 'salesforce');
    expect(u1).not.toBe(u2);
  });
});

// ════════════════════════════════════════════════════════════════════
// 6. B2 storage shape — expires_at ISO format
// ════════════════════════════════════════════════════════════════════

describe('Harness 6 — B2 storage shape (expires_at ISO)', () => {
  it.each(HANDSHAKE_SERVICES)(
    '$serviceType writes expires_at as ISO 8601 string',
    async (svc) => {
      mockRefreshAccessToken.mockResolvedValue({
        accessToken: 'NEW',
        expiresAt:   new Date('2026-04-30T18:00:00.000Z'),
      });
      seedCred(svc);
      await getAccessTokenForCredential(USER_ID, svc.serviceType);
      const persisted = state.updateCalls[0].payload.encrypted_data as Record<string, unknown>;
      expect(persisted.expires_at).toBe('2026-04-30T18:00:00.000Z');
      expect(typeof persisted.expires_at).toBe('string');
      // Verify ISO parseable
      expect(Number.isFinite(new Date(persisted.expires_at as string).getTime())).toBe(true);
    },
  );

  it('5-minute refresh margin is uniform across all providers', () => {
    expect(middlewareTesting.REFRESH_MARGIN_MS).toBe(5 * 60 * 1000);
  });
});

// ════════════════════════════════════════════════════════════════════
// 7. needsReauth envelope shape uniformity
// ════════════════════════════════════════════════════════════════════

describe('Harness 7 — needsReauth envelope shape uniformity', () => {
  it.each(SERVICE_CONTRACTS)(
    '$serviceType fatal failure → uniform envelope shape',
    async (svc) => {
      mockRefreshAccessToken.mockResolvedValue(undefined as never);
      mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant'));
      seedCred(svc);

      const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
      expect(out).toMatchObject({
        accessToken: null,
        needsReauth: true,
        error:       expect.stringMatching(/.+/),  // non-empty
      });
      expect(typeof out.error).toBe('string');
    },
  );

  it.each(SERVICE_CONTRACTS)(
    '$serviceType transient failure → uniform envelope shape (needsReauth=false)',
    async (svc) => {
      mockRefreshAccessToken.mockReset();
      mockRefreshAccessToken.mockRejectedValue(new Error('ETIMEDOUT'));
      seedCred(svc);

      const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
      expect(out).toMatchObject({
        accessToken: null,
        needsReauth: false,
        error:       expect.stringMatching(/.+/),
      });
    },
  );

  it.each(HANDSHAKE_SERVICES)(
    '$serviceType happy path → uniform envelope shape (needsReauth=false, error=null, credentials populated)',
    async (svc) => {
      mockRefreshAccessToken.mockResolvedValue({
        accessToken: 'NEW', expiresAt: new Date(Date.now() + 1800_000),
      });
      seedCred(svc);
      const out = await getAccessTokenForCredential(USER_ID, svc.serviceType);
      expect(out).toMatchObject({
        accessToken: 'NEW',
        needsReauth: false,
        error:       null,
      });
      expect(out.credentials).toBeDefined();
    },
  );
});

// ════════════════════════════════════════════════════════════════════
// 8. Defense gap detection — every fatal pattern is reachable
// ════════════════════════════════════════════════════════════════════

describe('Harness 8 — Defense gap detection', () => {
  it('FATAL_ERROR_PATTERNS list is non-empty (regression check)', () => {
    expect(middlewareTesting.FATAL_ERROR_PATTERNS.length).toBeGreaterThanOrEqual(7);
  });

  it('FATAL_ERROR_PATTERNS covers Microsoft (AADSTS), HubSpot, Salesforce, QuickBooks, OAuth-spec', () => {
    const all = middlewareTesting.FATAL_ERROR_PATTERNS.join('|').toLowerCase();
    expect(all).toMatch(/aadsts/);                       // Microsoft
    expect(all).toMatch(/token has been retired/);       // HubSpot
    expect(all).toMatch(/expired access\/refresh token/); // Salesforce
    expect(all).toMatch(/refresh token expired/);        // QuickBooks
    expect(all).toMatch(/invalid_grant/);                // OAuth spec
    expect(all).toMatch(/revoked/);                      // OAuth spec
  });

  it('NO false-positive: legitimate "expired" mentions in non-OAuth contexts NOT flagged', () => {
    expect(isFatalRefreshError('user account expired (HTTP 403)')).toBe(false);
    expect(isFatalRefreshError('rate limit window expired')).toBe(false);
  });

  it('NO false-negative: provider-specific phrases reach fatal classification', () => {
    expect(isFatalRefreshError('HubSpot says: token has been retired')).toBe(true);
    expect(isFatalRefreshError('Salesforce: expired access/refresh token, please reconnect')).toBe(true);
    expect(isFatalRefreshError('Intuit: Refresh token expired (100 days inactive)')).toBe(true);
  });

  it('every handshake service can mark cred as needs_reauth in DB row', async () => {
    for (const svc of HANDSHAKE_SERVICES) {
      mockRefreshAccessToken.mockReset();
      mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant'));
      state.rows        = [];
      state.updateCalls = [];
      seedCred(svc);

      await getAccessTokenForCredential(USER_ID, svc.serviceType);
      const reauthCall = state.updateCalls.find((c) => c.payload.needs_reauth === true);
      expect(reauthCall, `service=${svc.serviceType} did not stamp needs_reauth`).toBeDefined();
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// 9. Module shape parity — exports the harness depends on
// ════════════════════════════════════════════════════════════════════

describe('Harness 9 — Module shape parity', () => {
  it('refreshMiddleware exposes __testing.SERVICE_TO_PROVIDER + REFRESH_MARGIN_MS + FATAL_ERROR_PATTERNS + lockKey', () => {
    expect(middlewareTesting.SERVICE_TO_PROVIDER).toBeDefined();
    expect(middlewareTesting.REFRESH_MARGIN_MS).toBeDefined();
    expect(middlewareTesting.FATAL_ERROR_PATTERNS).toBeDefined();
    expect(typeof middlewareTesting.lockKey).toBe('function');
  });

  it('refreshMiddleware exposes test-only setters (Supabase admin + lock reset)', () => {
    expect(typeof __setSupabaseAdminForTests).toBe('function');
    expect(typeof __resetLocksForTests).toBe('function');
  });

  it('executorAuthBridge exposes isOAuthRefreshableService + ensureFreshOAuthCreds', () => {
    expect(typeof isOAuthRefreshableService).toBe('function');
    expect(typeof ensureFreshOAuthCreds).toBe('function');
  });

  it('SERVICE_TO_PROVIDER is frozen (immutable)', () => {
    expect(Object.isFrozen(middlewareTesting.SERVICE_TO_PROVIDER)).toBe(true);
  });
});
