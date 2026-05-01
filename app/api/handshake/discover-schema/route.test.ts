// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/discover-schema/route.test.ts — Fase 5.2
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mocks BEFORE the route import
vi.mock('@/lib/graphs/auth', () => ({
  requirePermission: vi.fn(),
}));
vi.mock('@/lib/services/credentials', () => ({
  loadServiceCredentials: vi.fn(),
}));
vi.mock('@/lib/handshake/adapters/registry', () => ({
  // Fase 8.1 — `register` añadido al mock porque el barrel
  // (`@/lib/handshake/adapters`) importa todos los services vía
  // side-effect, que llaman `register(...)` al evaluarse.
  register:   vi.fn(),
  getAdapter: vi.fn(),
  UnknownServiceError: class extends Error {
    constructor(service: string) { super(`unknown ${service}`); }
  },
}));
// Side-effect imports del barrel — neutralizados en test env.
vi.mock('@/lib/handshake/adapters/airtable',    () => ({}));
vi.mock('@/lib/handshake/adapters/awsDynamoDb', () => ({}));

import { POST } from './route';
import { requirePermission } from '@/lib/graphs/auth';
import { loadServiceCredentials } from '@/lib/services/credentials';
import { getAdapter, UnknownServiceError } from '@/lib/handshake/adapters/registry';

const mockAuth   = requirePermission       as ReturnType<typeof vi.fn>;
const mockCreds  = loadServiceCredentials  as ReturnType<typeof vi.fn>;
const mockGetAdp = getAdapter              as ReturnType<typeof vi.fn>;

const VALID_BODY = {
  service:      'airtable',
  credentialId: '550e8400-e29b-41d4-a716-446655440000',
  params:       { baseId: 'appXYZ', tableId: 'tblABC' },
};

function makeRequest(body: any): any {
  return { json: async () => body } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue({
    ok: true, userId: 'u1', workspaceId: 'ws1', clerkOrgId: 'o1', role: 'admin',
  });
  mockCreds.mockResolvedValue({ ok: true, credentials: { apiKey: 'fake' } });
});
afterEach(() => vi.clearAllMocks());

describe('POST /api/handshake/discover-schema', () => {
  it('returns snapshot on happy path', async () => {
    const fakeSnapshot = {
      service: 'airtable', version: 'v0', discoveredAt: '2026-04-27T00:00:00.000Z',
      serviceData: { base: { id: 'appXYZ', name: 'Test' }, table: { id: 'tblABC', name: 'T' }, fields: [] },
    };
    mockGetAdp.mockReturnValue({
      discoverSchema: vi.fn().mockResolvedValue(fakeSnapshot),
    });

    const res = await POST(makeRequest(VALID_BODY));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, snapshot: fakeSnapshot });
  });

  it('rejects without auth', async () => {
    mockAuth.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    });

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(401);
  });

  it('rejects malformed JSON', async () => {
    const req = { json: async () => { throw new Error('parse error'); } } as any;
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_json');
  });

  it('rejects invalid body shape (Zod failure)', async () => {
    const res = await POST(makeRequest({ service: '', credentialId: 'not-uuid' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_body');
  });

  it('returns 404 for unknown service', async () => {
    mockGetAdp.mockImplementation(() => { throw new UnknownServiceError('shopify'); });

    const res = await POST(makeRequest({ ...VALID_BODY, service: 'shopify' }));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('unknown_service');
  });

  it('propagates credential load error', async () => {
    mockCreds.mockResolvedValue({ ok: false, error: 'credential_not_found', status: 404 });
    mockGetAdp.mockReturnValue({ discoverSchema: vi.fn() });

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('credential_not_found');
  });

  it('returns 422 on schema discovery failure', async () => {
    const { SchemaDiscoveryError } = await import('@/lib/handshake/adapters/types');
    mockGetAdp.mockReturnValue({
      discoverSchema: vi.fn().mockRejectedValue(
        new SchemaDiscoveryError('airtable', 'rate limited'),
      ),
    });

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe('schema_discovery_failed');
    expect(body.message).toMatch(/rate limited/);
  });

  it('returns 500 on unexpected adapter throw', async () => {
    mockGetAdp.mockReturnValue({
      discoverSchema: vi.fn().mockRejectedValue(new Error('unexpected')),
    });

    const res = await POST(makeRequest(VALID_BODY));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('discover_threw');
  });

  it('passes credentials and params to adapter', async () => {
    const spy = vi.fn().mockResolvedValue({
      service: 'airtable', version: 'v0', discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {},
    });
    mockGetAdp.mockReturnValue({ discoverSchema: spy });
    mockCreds.mockResolvedValue({ ok: true, credentials: { apiKey: 'pat_xxx' } });

    await POST(makeRequest(VALID_BODY));

    expect(spy).toHaveBeenCalledWith(
      { apiKey: 'pat_xxx' },
      { baseId: 'appXYZ', tableId: 'tblABC' },
    );
  });
});
