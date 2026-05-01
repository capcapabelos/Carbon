// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/by-version/[id]/route.test.ts — Fase 5.2
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/graphs/auth', () => ({
  requirePermission: vi.fn(),
}));

vi.mock('@/lib/executors/handshake/load', () => ({
  loadHandshakeByVersion: vi.fn(),
  HandshakeNotFoundError: class extends Error {},
  HandshakeLoadError:     class extends Error {
    constructor(message: string) { super(`HandshakeLoadError: ${message}`); }
  },
}));

// Side-effect imports del barrel (Fase 8.1) — neutralizados en test env.
vi.mock('@/lib/handshake/adapters/airtable',    () => ({}));
vi.mock('@/lib/handshake/adapters/awsDynamoDb', () => ({}));

import { GET } from './route';
import { requirePermission } from '@/lib/graphs/auth';
import { loadHandshakeByVersion, HandshakeNotFoundError, HandshakeLoadError } from '@/lib/executors/handshake/load';

const mockAuth = requirePermission       as ReturnType<typeof vi.fn>;
const mockLoad = loadHandshakeByVersion  as ReturnType<typeof vi.fn>;

const VALID_ID = '550e8400-e29b-41d4-a716-446655440000';
const WS_ID    = '22222222-2222-2222-2222-222222222222';

function makeContext(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue({
    ok: true, userId: 'u1', workspaceId: WS_ID, clerkOrgId: 'o1', role: 'admin',
  });
});
afterEach(() => vi.clearAllMocks());

describe('GET /api/handshake/by-version/:id', () => {
  it('returns handshake on happy path', async () => {
    const fakeHandshake = {
      id: 'hs_1', actionTypeId: 'at_1', actionTypeVersionId: VALID_ID,
      workspaceId: WS_ID, objectTypeId: 'ot_1',
      contract: 'reciprocal', service: 'mock', resource: 'thing', operation: 'create',
      identity: { kind: 'none' }, outbound: [], inbound: [],
      policies: {}, serviceSchemaSnapshot: {} as any,
      handshakeHash: 'a'.repeat(64),
      signedAt: '2026-04-27T00:00:00Z', signedBy: 'u1',
    };
    mockLoad.mockResolvedValue({
      handshake:     fakeHandshake,
      adapter:       {} as any,
      versionNumber: 1,
      ot: { id: 'ot_1', primaryKeyColumn: 'externalId', titleColumn: 'name' },
    });

    const res = await GET({} as any, makeContext(VALID_ID));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.handshake).toEqual(fakeHandshake);
    expect(body.versionNumber).toBe(1);
    expect(body.ot.id).toBe('ot_1');
  });

  it('rejects without auth', async () => {
    mockAuth.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    });
    const res = await GET({} as any, makeContext(VALID_ID));
    expect(res.status).toBe(401);
  });

  it('rejects malformed UUID', async () => {
    const res = await GET({} as any, makeContext('not-a-uuid'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_version_id');
  });

  it('returns 404 when handshake not found', async () => {
    mockLoad.mockRejectedValue(new HandshakeNotFoundError('not found'));
    const res = await GET({} as any, makeContext(VALID_ID));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('handshake_not_found');
  });

  it('returns 500 on load error', async () => {
    mockLoad.mockRejectedValue(new HandshakeLoadError('db down'));
    const res = await GET({} as any, makeContext(VALID_ID));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('handshake_load_failed');
  });

  it('returns 403 when caller workspace differs from handshake workspace', async () => {
    mockLoad.mockResolvedValue({
      handshake: {
        id: 'hs_1', actionTypeId: 'at_1', actionTypeVersionId: VALID_ID,
        workspaceId: 'OTHER_WS',  // mismatch
        objectTypeId: 'ot_1',
        contract: 'reciprocal', service: 'mock', resource: 'thing', operation: 'create',
        identity: { kind: 'none' }, outbound: [], inbound: [],
        policies: {}, serviceSchemaSnapshot: {} as any,
        handshakeHash: 'a'.repeat(64),
        signedAt: '2026-04-27T00:00:00Z', signedBy: 'u1',
      },
      adapter: {} as any,
      versionNumber: 1,
      ot: { id: 'ot_1', primaryKeyColumn: null, titleColumn: null },
    });
    const res = await GET({} as any, makeContext(VALID_ID));
    expect(res.status).toBe(403);
  });

  it('returns 500 on unknown error', async () => {
    mockLoad.mockRejectedValue(new Error('unexpected'));
    const res = await GET({} as any, makeContext(VALID_ID));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('unknown_error');
  });
});
