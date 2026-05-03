// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/sign/route.test.ts — Fase 5.2
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/graphs/auth', () => ({
  requirePermission: vi.fn(),
}));

vi.mock('@/lib/db/client', () => {
  // Builder-style mock chain. Each test populates per-call results
  // via `chain.next.set(table, result)` (LIFO queue).
  const tableQueues = new Map<string, any[]>();
  const chain = {
    from: vi.fn((table: string) => buildTableChain(table)),
  };
  function buildTableChain(table: string) {
    const queue = tableQueues.get(table) ?? [];
    const final = queue.shift() ?? { data: null, error: null };
    const c: any = {};
    const passthrough = () => c;
    c.select       = vi.fn(passthrough);
    c.insert       = vi.fn(passthrough);
    c.update       = vi.fn(passthrough);
    c.delete       = vi.fn(passthrough);
    c.eq           = vi.fn(passthrough);
    c.order        = vi.fn(passthrough);
    c.limit        = vi.fn(passthrough);
    c.maybeSingle  = vi.fn(async () => final);
    c.single       = vi.fn(async () => final);
    c.then         = (resolve: any, reject: any) =>
      Promise.resolve(final).then(resolve, reject);
    return c;
  }
  return {
    supabaseAdmin: chain,
    __setTableQueue: (table: string, results: any[]) => tableQueues.set(table, results),
    __resetQueues: () => tableQueues.clear(),
  };
});

vi.mock('@/lib/executors/actiontype/versioning', () => ({
  computeConfigHashViaDb: vi.fn(),
}));

import { POST } from './route';
import { requirePermission } from '@/lib/graphs/auth';
import { computeConfigHashViaDb } from '@/lib/executors/actiontype/versioning';
import * as dbClient from '@/lib/db/client';

const mockAuth = requirePermission       as ReturnType<typeof vi.fn>;
const mockHash = computeConfigHashViaDb  as ReturnType<typeof vi.fn>;
const setQueue = (dbClient as any).__setTableQueue as (table: string, results: any[]) => void;
const resetQueues = (dbClient as any).__resetQueues as () => void;

function makeRequest(body: any): any {
  return { json: async () => body } as any;
}

const WS_ID  = '22222222-2222-2222-2222-222222222222';
const AT_ID  = '11111111-1111-1111-1111-111111111111';
const OT_ID  = '33333333-3333-3333-3333-333333333333';

function validDraft(overrides: Record<string, any> = {}) {
  return {
    actionTypeId: AT_ID,
    workspaceId:  WS_ID,
    objectTypeId: OT_ID,
    contract:  'reciprocal',
    service:   'mock',
    resource:  'thing',
    operation: 'create',
    identity:  { kind: 'none' },
    outbound:  [],
    inbound:   [],
    policies:  {},
    serviceSchemaSnapshot: {
      service: 'mock', version: '1', discoveredAt: '2026-04-27T00:00:00.000Z',
      serviceData: {},
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetQueues();
  mockAuth.mockResolvedValue({
    ok: true, userId: 'u1', workspaceId: WS_ID, clerkOrgId: 'o1', role: 'admin',
  });
  mockHash.mockResolvedValue('a'.repeat(64));
});
afterEach(() => {
  vi.clearAllMocks();
  resetQueues();
});

function happyPathSetup(latestVersion: number | null = null) {
  // action_types: 2 calls per request (SELECT then UPDATE)
  setQueue('action_types', [
    { data: { id: AT_ID, kind: 'connector', operation: 'create',
      target_object_type_id: OT_ID, target_link_type_id: null,
      contract: 'reciprocal', submission: {} }, error: null },
    { data: null, error: null },                                    // UPDATE current_version_id
  ]);
  // action_type_versions: SELECT latest, then INSERT
  setQueue('action_type_versions', [
    { data: latestVersion ? { version_number: latestVersion } : null, error: null },
    { data: null, error: null },
  ]);
  setQueue('handshakes', [{ data: null, error: null }]);
}

describe('POST /api/handshake/sign — happy path', () => {
  it('creates version + handshake and returns ids/hash', async () => {
    happyPathSetup();

    const res = await POST(makeRequest(validDraft()));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.actionTypeVersionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.versionNumber).toBe(1);
    expect(body.handshakeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.signedBy).toBe('u1');
  });

  it('produces deterministic handshake_hash for same draft', async () => {
    happyPathSetup();
    const res1 = await POST(makeRequest(validDraft()));
    const body1 = await res1.json();

    resetQueues();
    happyPathSetup();
    const res2 = await POST(makeRequest(validDraft()));
    const body2 = await res2.json();

    expect(body1.handshakeHash).toBe(body2.handshakeHash);
  });
});

describe('POST /api/handshake/sign — failure paths', () => {
  it('rejects without auth', async () => {
    mockAuth.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    });
    const res = await POST(makeRequest(validDraft()));
    expect(res.status).toBe(401);
  });

  it('rejects on shape validation failure', async () => {
    const res = await POST(makeRequest({ contract: 'bogus' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_body');
  });

  it('rejects on workspace mismatch', async () => {
    const res = await POST(makeRequest(validDraft({
      workspaceId: '00000000-0000-0000-0000-000000000000',
    })));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('workspace_mismatch');
  });

  it('rejects on business validation failure (compound identity)', async () => {
    const res = await POST(makeRequest(validDraft({
      identity: { kind: 'compound', expression: '$.foo' },
    })));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('validation_failed');
  });

  it('returns 404 if action_type does not exist', async () => {
    setQueue('action_types', [{ data: null, error: null }]);
    const res = await POST(makeRequest(validDraft()));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('action_type_not_found');
  });

  it('returns 500 if config hash RPC fails', async () => {
    setQueue('action_types', [
      { data: { id: AT_ID, kind: 'connector', operation: 'create',
        target_object_type_id: OT_ID, target_link_type_id: null,
        contract: 'reciprocal', submission: {} }, error: null },
    ]);
    mockHash.mockResolvedValue(null);

    const res = await POST(makeRequest(validDraft()));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('config_hash_failed');
  });

  it('rolls back version on handshakes insert failure', async () => {
    setQueue('action_types', [
      { data: { id: AT_ID, kind: 'connector', operation: 'create',
        target_object_type_id: OT_ID, target_link_type_id: null,
        contract: 'reciprocal', submission: {} }, error: null },
    ]);
    setQueue('action_type_versions', [
      { data: null, error: null },                                     // SELECT
      { data: null, error: null },                                     // INSERT version succeeds
      { data: null, error: null },                                     // DELETE (cleanup)
    ]);
    setQueue('handshakes', [
      { data: null, error: { message: 'duplicate key', code: '23505' } },
    ]);

    const res = await POST(makeRequest(validDraft()));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('sign_failed');
  });

  it('versionNumber increments from latest existing', async () => {
    happyPathSetup(5);
    const res = await POST(makeRequest(validDraft()));
    const body = await res.json();
    expect(body.versionNumber).toBe(6);
  });
});
