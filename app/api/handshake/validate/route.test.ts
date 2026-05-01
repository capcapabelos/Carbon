// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/validate/route.test.ts — Fase 5.2
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/graphs/auth', () => ({
  requirePermission: vi.fn(),
}));

import { POST } from './route';
import { requirePermission } from '@/lib/graphs/auth';

const mockAuth = requirePermission as ReturnType<typeof vi.fn>;

function makeRequest(body: any): any {
  return { json: async () => body } as any;
}

function validDraft(overrides: Record<string, any> = {}) {
  return {
    actionTypeId: '11111111-1111-1111-1111-111111111111',
    workspaceId:  '22222222-2222-2222-2222-222222222222',
    objectTypeId: '33333333-3333-3333-3333-333333333333',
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
  mockAuth.mockResolvedValue({
    ok: true, userId: 'u1', workspaceId: 'ws1', clerkOrgId: 'o1', role: 'admin',
  });
});
afterEach(() => vi.clearAllMocks());

describe('POST /api/handshake/validate', () => {
  it('returns ok=true for a valid handshake draft', async () => {
    const res = await POST(makeRequest(validDraft()));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.issues).toEqual([]);
  });

  it('rejects without auth', async () => {
    mockAuth.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    });
    const res = await POST(makeRequest(validDraft()));
    expect(res.status).toBe(401);
  });

  it('returns ok=false with Zod issues for malformed shape', async () => {
    const res = await POST(makeRequest({ contract: 'invalid_contract' }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(false);
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it('detects externalId without otProperty as error', async () => {
    const res = await POST(makeRequest(validDraft({
      identity: { kind: 'externalId', otProperty: '', serviceField: 'id' },
    })));
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.issues.some((i: any) => i.path === '$.identity.otProperty')).toBe(true);
  });

  it('detects fieldMatch with empty mergeKeys (Zod min(1))', async () => {
    const res = await POST(makeRequest(validDraft({
      identity: { kind: 'fieldMatch', mergeKeys: [] },
    })));
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it('detects mergeKey orphan reference (outbound binding not present)', async () => {
    const res = await POST(makeRequest(validDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{
          outboundBindingId: '99999999-9999-9999-9999-999999999999',
          priority: 0,
        }],
      },
      outbound: [],
    })));
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.issues.some((i: any) => i.code === 'missing_outbound_for_merge_key')).toBe(true);
  });

  it('detects compound identity as not-implemented error', async () => {
    const res = await POST(makeRequest(validDraft({
      identity: { kind: 'compound', expression: '$.foo' },
    })));
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.issues.some((i: any) =>
      i.code === 'invalid_identity' && /compound/.test(i.message),
    )).toBe(true);
  });

  it('detects duplicate outbound serviceField', async () => {
    const dup = {
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      handshakeId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      serviceField: 'Email',
      serviceNativeType: 'string',
      required: false,
      source: { kind: 'static', value: 'x', literalType: 'String' },
      sortOrder: 0,
    };
    const res = await POST(makeRequest(validDraft({
      outbound: [dup, { ...dup, id: 'cccccccc-cccc-cccc-cccc-cccccccccccc' }],
    })));
    const body = await res.json();
    expect(body.issues.some((i: any) => i.code === 'duplicate_binding')).toBe(true);
  });
});
