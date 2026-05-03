// ═══════════════════════════════════════════════════════════════════
// lib/executors/handshake/index.test.ts — Fase 4
//
// Integration tests del orchestrator con MockAdapter + mocks de DB.
// Verifica que el executor es 100% service-agnostic: usa un servicio
// 'mock' inventado y comprueba que la pipeline lo ejecuta limpiamente.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ───── Mock all DB and resilience modules BEFORE importing target ─────

vi.mock('./load', () => ({
  loadHandshakeByVersion: vi.fn(),
  HandshakeNotFoundError: class extends Error {},
  HandshakeLoadError:     class extends Error {},
}));

vi.mock('@/lib/executors/actiontype/persist', () => ({
  beginExecutionFromTarget: vi.fn(async () => ({ rowId: 'audit_row_1', idempotencyHit: null })),
  finalizeExecution:        vi.fn(async () => undefined),
}));

vi.mock('@/lib/executors/actiontype/delegate', () => ({
  delegateToServiceFromTarget: vi.fn(),
}));

// Mock idempotency RPCs so tests don't hit real Supabase. Defaults
// return null (no key, no payload hash) → executor proceeds without
// dedupe. Tests for Fase 4.2 override per scenario.
vi.mock('@/lib/executors/actiontype/idempotency', () => ({
  computeIdempotencyKeyViaDb:        vi.fn(async () => null),
  computeCanonicalPayloadHashViaDb:  vi.fn(async () => null),
  computeTtlExpiresAt:               vi.fn(() => null),
  EMPTY_IDEMPOTENCY_ENVELOPE: {
    idempotencyKey: null, canonicalPayloadHash: null,
    idempotencyUserKey: null, ttlExpiresAt: null,
  },
}));

// Mock observability so tests don't push events. logEvent is a spy
// that tests inspect for phase coverage; createRootContext returns a
// minimal frozen ExecutionContext shape.
vi.mock('@/lib/observability', () => ({
  createRootContext: vi.fn((seed: any) => Object.freeze({
    traceId: 'trace_test', spanId: 'span_test', parentSpanId: null,
    rootTraceId: 'trace_test',
    executionId: seed.executionId, workspaceId: seed.workspaceId,
    userId: seed.userId, actionTypeId: seed.actionTypeId,
    actionTypeVersionId: seed.actionTypeVersionId ?? null,
    idempotencyKey: seed.idempotencyKey ?? null,
    source: seed.source, hostname: 'test-host', upstreamItem: null,
  })),
  logEvent: vi.fn(async () => undefined),
}));

// Mock the sync layer so tests don't hit real Supabase. Tests that
// exercise the wiring sobreescriben mockResolvedValue per scenario.
vi.mock('./ot-sync', async () => {
  const actual = await vi.importActual<typeof import('./ot-sync')>('./ot-sync');
  return {
    ...actual,  // preserve shouldSync (pure) + helpers
    syncOutputToOntology: vi.fn(async () => ({ upserted: 0, updated: 0, skipped: 0, errors: [] })),
    syncReciprocalCreate: vi.fn(async () => ({ upserted: 0, updated: 0, skipped: 0, errors: [] })),
  };
});

import { handshakeExecutor } from './index';
import { loadHandshakeByVersion } from './load';
import { delegateToServiceFromTarget } from '@/lib/executors/actiontype/delegate';
import { beginExecutionFromTarget, finalizeExecution } from '@/lib/executors/actiontype/persist';
import { syncOutputToOntology, syncReciprocalCreate } from './ot-sync';
import {
  computeCanonicalPayloadHashViaDb,
  computeIdempotencyKeyViaDb,
  computeTtlExpiresAt,
} from '@/lib/executors/actiontype/idempotency';
import { logEvent } from '@/lib/observability';
import type { LoadedHandshake } from './types';
import type { Handshake } from '@/lib/handshake/types';
import type {
  HandshakeServiceAdapter,
  ParsedResponseItem,
} from '@/lib/handshake/adapters/types';

const mockLoad = loadHandshakeByVersion as ReturnType<typeof vi.fn>;
const mockBegin = beginExecutionFromTarget as ReturnType<typeof vi.fn>;
const mockFinalize = finalizeExecution as ReturnType<typeof vi.fn>;
const mockDelegate = delegateToServiceFromTarget as ReturnType<typeof vi.fn>;
const mockSyncOut = syncOutputToOntology as ReturnType<typeof vi.fn>;
const mockSyncRecCreate = syncReciprocalCreate as ReturnType<typeof vi.fn>;
const mockComputeIdempKey   = computeIdempotencyKeyViaDb        as ReturnType<typeof vi.fn>;
const mockComputeCanonical  = computeCanonicalPayloadHashViaDb  as ReturnType<typeof vi.fn>;
const mockComputeTtl        = computeTtlExpiresAt                as ReturnType<typeof vi.fn>;
const mockLogEvent          = logEvent                          as ReturnType<typeof vi.fn>;

// ────────────────────────────────────────────────────────────────────
// MockAdapter — service 'mock', mantiene shape simple
// ────────────────────────────────────────────────────────────────────

function makeMockAdapter(opts: {
  parseResponseFn?: (raw: unknown) => ParsedResponseItem[];
  assembleRequestFn?: (input: any) => Record<string, unknown>;
} = {}): HandshakeServiceAdapter {
  return {
    service: 'mock',
    displayName: 'Mock',

    async discoverSchema() {
      return {
        service: 'mock', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z',
        serviceData: {},
      };
    },

    actionProfile: () => ({
      service: 'mock', resource: 'thing', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    }),

    nativeTypeToCanonical: () => 'String',
    canonicalToNativeType: () => 'mock:string',
    isWritable: () => true,
    nativeTypes: () => [],

    assembleRequest: opts.assembleRequestFn
      ?? ((input) => ({ fields: input.resolvedOutbound })),

    parseResponse: opts.parseResponseFn
      ?? ((raw) => {
        const r = (raw as any)?.data ?? raw;
        if (!r) return [];
        // Promote system fields (id) al mismo bag que data-cell fields,
        // espejo del comportamiento de airtableAdapter.parseAirtableRecord.
        const cellFields = r.fields ?? {};
        const fields = {
          ...cellFields,
          ...(r.id !== undefined ? { id: r.id } : {}),
        };
        return [{ fields, identity: r.id ? { externalId: r.id } : null, raw: r }];
      }),
  };
}

function makeLoadedHandshake(overrides: Partial<Handshake> = {}): LoadedHandshake {
  const adapter = makeMockAdapter();
  const handshake: Handshake = {
    id: 'hs_1',
    actionTypeId: 'at_1',
    actionTypeVersionId: 'atv_1',
    workspaceId: 'ws_1',
    objectTypeId: 'ot_1',
    contract: 'reciprocal',
    service: 'mock',
    resource: 'thing',
    operation: 'create',
    identity: { kind: 'none' },
    outbound: [
      {
        id: 'ob_name',
        handshakeId: 'hs_1',
        serviceField: 'Name',
        serviceNativeType: 'mock:string',
        required: true,
        source: { kind: 'property', otProperty: 'name' },
        sortOrder: 0,
      },
    ],
    inbound: [
      {
        id: 'ib_id',
        handshakeId: 'hs_1',
        otProperty: 'externalId',
        otDataType: 'String',
        serviceField: 'id',
        serviceNativeType: 'mock:string',
        sortOrder: 0,
      },
      {
        id: 'ib_name',
        handshakeId: 'hs_1',
        otProperty: 'name',
        otDataType: 'String',
        serviceField: 'Name',
        serviceNativeType: 'mock:string',
        sortOrder: 1,
      },
    ],
    policies: {},
    serviceSchemaSnapshot: {
      service: 'mock', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z',
      serviceData: {},
    },
    handshakeHash: 'a'.repeat(64),
    signedAt: '2026-04-27T00:00:00.000Z',
    signedBy: 'user_1',
    ...overrides,
  };
  return {
    handshake,
    adapter,
    versionNumber: 1,
    ot: { id: 'ot_1', primaryKeyColumn: 'externalId', titleColumn: 'name' },
  };
}

// ────────────────────────────────────────────────────────────────────
beforeEach(() => {
  vi.clearAllMocks();
  mockBegin.mockResolvedValue({ rowId: 'audit_row_1', idempotencyHit: null });
  mockFinalize.mockResolvedValue(undefined);
});
afterEach(() => vi.clearAllMocks());

describe('handshakeExecutor — happy path (reciprocal create)', () => {
  it('runs the full pipeline and returns success + report', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_xyz', fields: { Name: 'Alice' } } },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
      now: new Date('2026-04-27T12:00:00Z'),
    });

    expect(res.success).toBe(true);
    expect(res.executionId).toBe('audit_row_1');
    expect(res.report.handshakeId).toBe('hs_1');
    expect(res.report.serviceResponse.success).toBe(true);
    expect(res.otItems).toHaveLength(1);
    // applyInbound mapeó id+Name desde la response
    expect(res.otItems[0].properties).toEqual({
      externalId: 'srv_xyz',
      name: 'Alice',
    });
    expect(res.otItems[0].externalIdentity).toEqual({ externalId: 'srv_xyz' });
  });

  it('passes resolved outbound to adapter.assembleRequest', async () => {
    const assembleSpy = vi.fn((_input: any) => ({ assembled: true }));
    const adapter = makeMockAdapter({ assembleRequestFn: assembleSpy });
    mockLoad.mockResolvedValue({ ...makeLoadedHandshake(), adapter });
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(assembleSpy).toHaveBeenCalledTimes(1);
    expect(assembleSpy.mock.calls[0][0].resolvedOutbound).toEqual({ Name: 'Alice' });
    expect(assembleSpy.mock.calls[0][0].identity).toEqual({ kind: 'none' });
  });

  it('forwards assembled params to delegateToServiceFromTarget', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(mockDelegate).toHaveBeenCalledTimes(1);
    const [target, params, creds, userId, opts] = mockDelegate.mock.calls[0];
    expect(target).toMatchObject({ service: 'mock', resource: 'thing', operation: 'create' });
    expect(params).toEqual({ fields: { Name: 'Alice' } });
    expect(creds).toEqual({ apiKey: 'fake' });
    expect(userId).toBe('user_1');
    expect(opts).toMatchObject({ workspaceId: 'ws_1' });
  });

  it('persists audit via beginExecutionFromTarget + finalizeExecution', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(mockBegin).toHaveBeenCalledTimes(1);
    const [target, ctx] = mockBegin.mock.calls[0];
    expect(target).toMatchObject({
      actionTypeId: 'at_1',
      objectTypeId: 'ot_1',
      service: 'mock',
      resource: 'thing',
      operation: 'create',
      versionId: 'atv_1',
      versionNumber: 1,
    });
    expect(ctx).toMatchObject({ workspaceId: 'ws_1', userId: 'user_1' });

    expect(mockFinalize).toHaveBeenCalledTimes(1);
    const [rowId, finalizeCtx] = mockFinalize.mock.calls[0];
    expect(rowId).toBe('audit_row_1');
    expect(finalizeCtx).toMatchObject({
      succeeded: true,
      actionTypeVersionId: 'atv_1',
      actionTypeVersionNumber: 1,
    });
  });
});

describe('handshakeExecutor — failure paths', () => {
  it('returns success=false + audit row when load fails', async () => {
    mockLoad.mockRejectedValue(new Error('handshake not found'));

    const res = await handshakeExecutor({
      actionTypeVersionId: 'missing_atv',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: {},
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/handshake not found/);
    expect(res.executionId).toBeNull();
    // No audit row — load failed before begin
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockFinalize).not.toHaveBeenCalled();
  });

  it('returns success=false when delegate response is success=false', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: false, error: 'rate_limited' },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('rate_limited');
    expect(mockFinalize).toHaveBeenCalledTimes(1);
    expect(mockFinalize.mock.calls[0][1].succeeded).toBe(false);
  });

  it('returns failure when required outbound binding cannot resolve', async () => {
    const loaded = makeLoadedHandshake();
    // otRow no tiene 'name' → required binding falla
    mockLoad.mockResolvedValue(loaded);

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { age: 30 }, // sin 'name'
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/outbound resolve|not found/);
    // No delegate call — falló antes
    expect(mockDelegate).not.toHaveBeenCalled();
    // Audit finalizado con succeeded=false
    expect(mockFinalize).toHaveBeenCalledTimes(1);
    expect(mockFinalize.mock.calls[0][1].succeeded).toBe(false);
  });

  it('blocks with validation error when contract drifts from adapter profile', async () => {
    const adapter = makeMockAdapter();
    // Forzar drift: adapter dice profile.contract='inbound', handshake dice 'reciprocal'.
    adapter.actionProfile = () => ({
      service: 'mock', resource: 'thing', operation: 'create',
      contract: 'inbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    });
    mockLoad.mockResolvedValue({ ...makeLoadedHandshake(), adapter });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/contract.*diverges/);
    expect(mockDelegate).not.toHaveBeenCalled();
  });
});

describe('handshakeExecutor — service agnosticism', () => {
  it('runs an entirely fictional service without any service-specific code', async () => {
    // Servicio 'fictional' — el executor no conoce este nombre
    const adapter: HandshakeServiceAdapter = {
      service: 'fictional',
      displayName: 'Fictional',
      discoverSchema: async () => ({
        service: 'fictional', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z',
        serviceData: {},
      }),
      actionProfile: () => ({
        service: 'fictional', resource: 'widget', operation: 'fetchAll',
        contract: 'inbound',
        needsIdentity: false, identityKind: 'insertOnly',
        hasOutbound: false, hasInbound: true, batchInbound: true,
      }),
      nativeTypeToCanonical: () => 'String',
      canonicalToNativeType: () => 'fictional:str',
      isWritable: () => true,
      nativeTypes: () => [],
      assembleRequest: () => ({ widgets: 'all' }),
      parseResponse: () => [
        { fields: { name: 'Widget A', sku: 'SKU1' }, identity: null, raw: {} },
        { fields: { name: 'Widget B', sku: 'SKU2' }, identity: null, raw: {} },
      ],
    };

    mockLoad.mockResolvedValue({
      adapter,
      versionNumber: 1,
      ot: { id: 'ot_2', primaryKeyColumn: null, titleColumn: 'name' },
      handshake: {
        id: 'hs_2', actionTypeId: 'at_2', actionTypeVersionId: 'atv_2',
        workspaceId: 'ws_1', objectTypeId: 'ot_2',
        contract: 'inbound', service: 'fictional', resource: 'widget', operation: 'fetchAll',
        identity: { kind: 'insertOnly' },
        outbound: [],
        inbound: [
          { id: 'ib_n', handshakeId: 'hs_2', otProperty: 'name', otDataType: 'String',
            serviceField: 'name', serviceNativeType: 'fictional:str', sortOrder: 0 },
          { id: 'ib_s', handshakeId: 'hs_2', otProperty: 'sku', otDataType: 'String',
            serviceField: 'sku', serviceNativeType: 'fictional:str', sortOrder: 1 },
        ],
        policies: {},
        serviceSchemaSnapshot: { service: 'fictional', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z', serviceData: {} },
        handshakeHash: 'b'.repeat(64),
        signedAt: '2026-04-27T00:00:00.000Z', signedBy: 'user_1',
      },
    });
    mockDelegate.mockResolvedValue({
      request: { resource: 'widget', operation: 'fetchAll', params: {} },
      response: { success: true, data: 'ignored — adapter.parseResponse returns 2 items' },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_2',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null, // batch inbound
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(res.otItems).toHaveLength(2);
    expect(res.otItems[0].properties).toEqual({ name: 'Widget A', sku: 'SKU1' });
    expect(res.otItems[1].properties).toEqual({ name: 'Widget B', sku: 'SKU2' });
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 4.1.5 — sync wiring (route between syncOutputToOntology /
// syncReciprocalCreate / no-op based on contract+operation+otRowId)
// ════════════════════════════════════════════════════════════════════

describe('handshakeExecutor — sync wiring', () => {
  // Helper that builds both the handshake AND the adapter profile in
  // sync — validateHandshakeRuntime checks adapter.actionProfile().contract
  // matches handshake.contract; if not, blocks pre-execution.
  function loadedFor(opts: {
    contract:  'inbound' | 'reciprocal' | 'outbound';
    operation: string;
    batchInbound?: boolean;
    hasOutbound?: boolean;
    hasInbound?:  boolean;
    needsIdentity?: boolean;
    identityKind?: 'none' | 'externalId' | 'fieldMatch' | 'insertOnly' | 'compound';
  }) {
    const base = makeLoadedHandshake();
    base.handshake.contract  = opts.contract;
    base.handshake.operation = opts.operation;
    // Sync handshake.outbound with contract: inbound has no OT→service bindings.
    if (opts.contract === 'inbound' || opts.hasOutbound === false) {
      base.handshake.outbound = [];
    }
    base.adapter.actionProfile = () => ({
      service:       'mock',
      resource:      'thing',
      operation:     opts.operation,
      contract:      opts.contract,
      needsIdentity: opts.needsIdentity ?? false,
      identityKind:  opts.identityKind ?? 'none',
      hasOutbound:   opts.hasOutbound ?? (opts.contract !== 'inbound'),
      hasInbound:    opts.hasInbound ?? (opts.contract !== 'outbound'),
      batchInbound:  opts.batchInbound ?? false,
    });
    return base;
  }
  const loadedReciprocalCreate = () => loadedFor({ contract: 'reciprocal', operation: 'create' });
  const loadedReciprocalUpsert = () => loadedFor({ contract: 'reciprocal', operation: 'upsert' });
  const loadedInbound          = () => loadedFor({
    contract: 'inbound',  operation: 'getMany',
    hasOutbound: false,   batchInbound: true,
    identityKind: 'insertOnly',
  });
  const loadedOutbound         = () => loadedFor({
    contract: 'outbound', operation: 'delete',
    hasOutbound: false,   hasInbound: false,
    needsIdentity: true,  identityKind: 'externalId',
  });

  const happyDelegate = {
    request: { resource: 'thing', operation: 'create', params: {} },
    response: { success: true, data: { id: 'srv_xyz', fields: { Name: 'Alice' } } },
  };

  it('inbound contract → invokes syncOutputToOntology, populates otSync', async () => {
    mockLoad.mockResolvedValue(loadedInbound());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({ upserted: 3, updated: 2, skipped: 1, errors: [] });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(mockSyncOut).toHaveBeenCalledTimes(1);
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
    expect(res.report.otSync).toEqual({ upserted: 3, updated: 2, skipped: 1, errors: [] });
  });

  it('reciprocal upsert (no otRowId) → invokes syncOutputToOntology', async () => {
    mockLoad.mockResolvedValue(loadedReciprocalUpsert());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
      // no otRowId — reciprocal upsert uses primary_key path
    });

    expect(mockSyncOut).toHaveBeenCalledTimes(1);
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
  });

  it('reciprocal CREATE + otRowId → invokes syncReciprocalCreate (NOT syncOutputToOntology)', async () => {
    mockLoad.mockResolvedValue(loadedReciprocalCreate());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncRecCreate.mockResolvedValue({ upserted: 0, updated: 1, skipped: 0, errors: [] });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice' },
      otRowId: 'uuid_local_xyz',
      credentials: { apiKey: 'fake' },
    });

    expect(mockSyncRecCreate).toHaveBeenCalledTimes(1);
    expect(mockSyncOut).not.toHaveBeenCalled();

    // Args verifican el routing
    const [{ otRowId, item, loaded, ctx }] = mockSyncRecCreate.mock.calls[0];
    expect(otRowId).toBe('uuid_local_xyz');
    expect(item).toBeDefined();
    expect(loaded.handshake.contract).toBe('reciprocal');
    expect(ctx).toMatchObject({ workspaceId: 'ws_1', userId: 'user_1' });

    expect(res.report.otSync).toEqual({ upserted: 0, updated: 1, skipped: 0, errors: [] });
  });

  it('reciprocal CREATE WITHOUT otRowId → falls back to syncOutputToOntology', async () => {
    mockLoad.mockResolvedValue(loadedReciprocalCreate());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
      // no otRowId — caller is doing standalone create (not anchored)
    });

    expect(mockSyncOut).toHaveBeenCalledTimes(1);
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
  });

  it('reciprocal UPDATE with otRowId → ignores otRowId, uses standard path (otRow has externalId)', async () => {
    const loaded = makeLoadedHandshake();
    loaded.handshake.contract  = 'reciprocal';
    loaded.handshake.operation = 'update';
    mockLoad.mockResolvedValue(loaded);
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({ upserted: 0, updated: 1, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice', recordId: 'rec_xyz' },
      otRowId: 'uuid_local',
      credentials: { apiKey: 'fake' },
    });

    // Branch SOLO aplica para 'create'; 'update' usa path estándar
    expect(mockSyncOut).toHaveBeenCalledTimes(1);
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
  });

  it('outbound contract → no sync invoked, otSync stays null', async () => {
    mockLoad.mockResolvedValue(loadedOutbound());
    mockDelegate.mockResolvedValue(happyDelegate);

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { externalId: 'rec_xyz' },
      credentials: { apiKey: 'fake' },
    });

    expect(mockSyncOut).not.toHaveBeenCalled();
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
    expect(res.report.otSync).toBeNull();
  });

  it('passes correct SyncContext (workspaceId, userId, executionId from audit row)', async () => {
    mockLoad.mockResolvedValue(loadedInbound());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockBegin.mockResolvedValue({ rowId: 'audit_42', idempotencyHit: null });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_42',
      userId: 'user_42',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    const [{ ctx }] = mockSyncOut.mock.calls[0];
    expect(ctx).toMatchObject({
      workspaceId: 'ws_42',
      userId: 'user_42',
      executionId: 'audit_42',
    });
  });

  it('records timing.syncMs in the final report', async () => {
    mockLoad.mockResolvedValue(loadedInbound());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(typeof res.report.timing.syncMs).toBe('number');
    expect(res.report.timing.syncMs).toBeGreaterThanOrEqual(0);
  });

  it('outbound: timing.syncMs measured even though no sync ran', async () => {
    mockLoad.mockResolvedValue(loadedOutbound());
    mockDelegate.mockResolvedValue(happyDelegate);

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { externalId: 'rec_x' },
      credentials: { apiKey: 'fake' },
    });

    expect(typeof res.report.timing.syncMs).toBe('number');
    expect(res.report.timing.syncMs).toBeGreaterThanOrEqual(0);
  });

  it('sync errors appear in otSync.errors but execution succeeds (best-effort)', async () => {
    mockLoad.mockResolvedValue(loadedInbound());
    mockDelegate.mockResolvedValue(happyDelegate);
    mockSyncOut.mockResolvedValue({
      upserted: 1, updated: 0, skipped: 0,
      errors: [{ rowKey: 'rec_2', message: 'unique violation' }],
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    // Pipeline succeeds even with row-level sync errors
    expect(res.success).toBe(true);
    expect(res.report.otSync?.errors).toHaveLength(1);
    expect(res.report.otSync?.errors[0]).toEqual({
      rowKey: 'rec_2', message: 'unique violation',
    });
  });

  it('reciprocal create with empty otItems (response had no records) → no sync invoked', async () => {
    // adapter.parseResponse returns [] when response is empty
    const adapter = makeMockAdapter({ parseResponseFn: () => [] });
    const loaded  = { ...loadedReciprocalCreate(), adapter };
    mockLoad.mockResolvedValue(loaded);
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: null },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      userId: 'user_1',
      otRow: { name: 'Alice' },
      otRowId: 'uuid_local',
      credentials: { apiKey: 'fake' },
    });

    // Reciprocal create requires otItems.length > 0 to fire syncReciprocalCreate
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
    // shouldSync(reciprocal) is true → falls to syncOutputToOntology with []
    expect(mockSyncOut).toHaveBeenCalledTimes(1);
    const [{ items }] = mockSyncOut.mock.calls[0];
    expect(items).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 4.2 — Idempotency check pre-pipeline
// ════════════════════════════════════════════════════════════════════

describe('handshakeExecutor — idempotency wiring', () => {
  it('computes idempotency key from versionId + otRow + userKey before audit', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: { Name: 'A' } } },
    });
    mockComputeIdempKey.mockResolvedValue('a'.repeat(64));
    mockComputeCanonical.mockResolvedValue('b'.repeat(64));
    mockComputeTtl.mockReturnValue('2026-04-28T00:00:00.000Z');

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId:         'ws_1',
      userId:              'user_1',
      otRow:               { name: 'Alice' },
      idempotencyUserKey:  'client_uuid_xyz',
      credentials:         { apiKey: 'fake' },
    });

    // Args correctos
    expect(mockComputeIdempKey).toHaveBeenCalledTimes(1);
    expect(mockComputeIdempKey.mock.calls[0][0]).toEqual({
      versionId:    'atv_1',
      rawParams:    { name: 'Alice' },
      upstreamItem: null,
      userKey:      'client_uuid_xyz',
    });

    // Envelope propagado a beginExecutionFromTarget
    const [, beginCtx] = mockBegin.mock.calls[0];
    expect(beginCtx).toMatchObject({
      idempotencyKey:       'a'.repeat(64),
      canonicalPayloadHash: 'b'.repeat(64),
      idempotencyUserKey:   'client_uuid_xyz',
      ttlExpiresAt:         '2026-04-28T00:00:00.000Z',
    });
  });

  it('falls back to null userKey when caller did not provide one', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(mockComputeIdempKey.mock.calls[0][0].userKey).toBeNull();
    const [, beginCtx] = mockBegin.mock.calls[0];
    expect(beginCtx.idempotencyUserKey).toBeNull();
  });

  it('replay: idempotencyHit returns cached report — no delegate, no sync', async () => {
    const cachedReport = {
      handshakeId: 'hs_cached',
      handshakeHash: 'a'.repeat(64),
      actionTypeId: 'at_1',
      actionTypeVersionId: 'atv_1',
      service: 'mock', resource: 'thing', operation: 'create',
      contract: 'reciprocal',
      validation: { ok: true, issues: [] },
      serviceRequest:  { resource: 'thing', operation: 'create', params: { fields: { Name: 'A' } } },
      serviceResponse: { success: true, data: { id: 'srv_1' } },
      otSync: { upserted: 1, updated: 0, skipped: 0, errors: [] },
      timing: { loadMs: 0, validateMs: 0, outboundMs: 0, delegateMs: 0, inboundMs: 0, syncMs: 0, totalMs: 50 },
    };

    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockComputeIdempKey.mockResolvedValue('a'.repeat(64));
    mockBegin.mockResolvedValue({
      rowId: 'audit_existing',
      idempotencyHit: {
        rowId: 'audit_existing',
        traceId: null, rootTraceId: null,
        succeeded: true, error: null,
        report: cachedReport,
        durationMs: 50,
        createdAt: '2026-04-27T10:00:00.000Z',
        actionTypeVersionId: 'atv_1',
        actionTypeVersionNumber: 1,
      },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      idempotencyUserKey: 'client_uuid_xyz',
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(res.executionId).toBe('audit_existing');
    expect(res.report).toEqual(cachedReport);
    expect(res.otItems).toEqual([]);  // replays no recomputan items

    // Pipeline no se ejecutó
    expect(mockDelegate).not.toHaveBeenCalled();
    expect(mockSyncOut).not.toHaveBeenCalled();
    expect(mockSyncRecCreate).not.toHaveBeenCalled();
    // Tampoco finalize (la fila ya está finalizada de la run original)
    expect(mockFinalize).not.toHaveBeenCalled();
  });

  it('replay path returns cached failure as-is (success=false preserved)', async () => {
    const cachedReport = {
      handshakeId: 'hs', handshakeHash: 'x'.repeat(64),
      actionTypeId: 'at_1', actionTypeVersionId: 'atv_1',
      service: 'mock', resource: 'thing', operation: 'create',
      contract: 'reciprocal',
      validation: { ok: false, issues: [] },
      serviceRequest: { resource: 'thing', operation: 'create', params: {} },
      serviceResponse: { success: false, error: 'rate_limited' },
      otSync: null,
      timing: { loadMs: 0, validateMs: 0, outboundMs: 0, delegateMs: 0, inboundMs: 0, syncMs: 0, totalMs: 30 },
    };

    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockBegin.mockResolvedValue({
      rowId: 'audit_existing',
      idempotencyHit: {
        rowId: 'audit_existing',
        traceId: null, rootTraceId: null,
        succeeded: false, error: 'rate_limited',
        report: cachedReport,
        durationMs: 30,
        createdAt: '2026-04-27T10:00:00.000Z',
        actionTypeVersionId: 'atv_1',
        actionTypeVersionNumber: 1,
      },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('rate_limited');
    expect(mockDelegate).not.toHaveBeenCalled();
  });

  it('chain context propagated end-to-end (Fase 4.3)', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: { Name: 'A' } } },
    });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
      // Chain context — esta ejecución viene de upstream
      upstreamExecutionId: 'parent_exec',
      rootExecutionId:     'root_exec',
      depth:               2,
      traceId:             'trace_xyz',
      rootTraceId:         'trace_root',
    });

    // beginExecutionFromTarget recibe los campos
    const [, beginCtx] = mockBegin.mock.calls[0];
    expect(beginCtx).toMatchObject({
      upstreamExecutionId: 'parent_exec',
      rootExecutionId:     'root_exec',
      depth:               2,
      traceId:             'trace_xyz',
      rootTraceId:         'trace_root',
    });

    // SyncContext propaga rootExecutionId / rootTraceId / depth
    const [{ ctx: syncCtx }] = mockSyncOut.mock.calls[0];
    expect(syncCtx).toMatchObject({
      rootExecutionId: 'root_exec',
      rootTraceId:     'trace_root',
      depth:           2,
    });
  });

  it('chain context defaults to null/0 when caller does not provide it (root execution)', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });
    mockSyncOut.mockResolvedValue({ upserted: 0, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
      // sin chain context — root execution
    });

    const [, beginCtx] = mockBegin.mock.calls[0];
    expect(beginCtx).toMatchObject({
      upstreamExecutionId: null,
      rootExecutionId:     null,
      depth:               0,
      traceId:             null,
      rootTraceId:         null,
    });

    const [{ ctx: syncCtx }] = mockSyncOut.mock.calls[0];
    expect(syncCtx.rootExecutionId).toBeNull();
    expect(syncCtx.depth).toBe(0);
  });

  // (4.4 tests inserted later block — placeholder anchor)
  it('proceeds normally when idempotency RPC returns null (best-effort dedupe)', async () => {
    // Both RPC calls return null (Redis/SQL unavailable, or service-role missing)
    mockComputeIdempKey.mockResolvedValue(null);
    mockComputeCanonical.mockResolvedValue(null);
    mockComputeTtl.mockReturnValue(null);
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    // Pipeline corrió igual; envelope es null pero no bloquea
    expect(res.success).toBe(true);
    expect(mockDelegate).toHaveBeenCalled();
    const [, beginCtx] = mockBegin.mock.calls[0];
    expect(beginCtx.idempotencyKey).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 4.4 — Observability instrumentation
// ════════════════════════════════════════════════════════════════════

describe('handshakeExecutor — observability events', () => {
  function phasesEmitted(): string[] {
    return mockLogEvent.mock.calls.map((c) => c[1]);
  }

  it('emits execution.started + execution.completed in happy path', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: { Name: 'A' } } },
    });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'Alice' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    const phases = phasesEmitted();
    expect(phases[0]).toBe('execution.started');
    expect(phases).toContain('execution.completed');
  });

  it('emits delegate.request and delegate.response on success', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: { Name: 'A' } } },
    });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    const phases = phasesEmitted();
    expect(phases).toContain('delegate.request');
    expect(phases).toContain('delegate.response');
    expect(phases).not.toContain('delegate.failed');
  });

  it('emits delegate.failed + execution.failed when service returns error', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: false, error: 'rate_limited' },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    const phases = phasesEmitted();
    expect(phases).toContain('delegate.failed');
    expect(phases).toContain('execution.failed');
    expect(phases).not.toContain('delegate.response');
    expect(phases).not.toContain('execution.completed');
  });

  it('emits ot_sync.started + ot_sync.completed when sync runs', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: {} } },
    });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    const phases = phasesEmitted();
    expect(phases).toContain('ot_sync.started');
    expect(phases).toContain('ot_sync.completed');
  });

  it('does NOT emit ot_sync.* events for outbound contract', async () => {
    const loaded = makeLoadedHandshake();
    loaded.handshake.contract = 'outbound';
    loaded.handshake.operation = 'delete';
    // Adapter profile must agree to pass validation
    loaded.adapter.actionProfile = () => ({
      service: 'mock', resource: 'thing', operation: 'delete',
      contract: 'outbound', needsIdentity: false, identityKind: 'none',
      hasOutbound: false, hasInbound: false, batchInbound: false,
    });
    mockLoad.mockResolvedValue(loaded);
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'delete', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { externalId: 'rec_xyz' },
      credentials: { apiKey: 'fake' },
    });

    const phases = phasesEmitted();
    expect(phases).not.toContain('ot_sync.started');
    expect(phases).not.toContain('ot_sync.completed');
  });

  it('emits execution.failed with stage when validation blocks', async () => {
    const loaded = makeLoadedHandshake();
    // Adapter declares 'inbound' but handshake says 'reciprocal' → drift
    loaded.adapter.actionProfile = () => ({
      service: 'mock', resource: 'thing', operation: 'create',
      contract: 'inbound', needsIdentity: false, identityKind: 'none',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    });
    mockLoad.mockResolvedValue(loaded);

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    const failedCalls = mockLogEvent.mock.calls.filter((c) => c[1] === 'execution.failed');
    expect(failedCalls.length).toBeGreaterThan(0);
    expect(failedCalls[0][3]).toMatchObject({ stage: 'validation' });
  });

  it('observability errors do NOT break the pipeline (best-effort)', async () => {
    mockLogEvent.mockRejectedValueOnce(new Error('events DB unreachable'));
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: { id: 'srv_1', fields: {} } },
    });
    mockSyncOut.mockResolvedValue({ upserted: 1, updated: 0, skipped: 0, errors: [] });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);  // pipeline siguió aunque obs falló
  });

  it('passes obsContext to delegateToServiceFromTarget', async () => {
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      response: { success: true, data: {} },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    const [,,,, opts] = mockDelegate.mock.calls[0];
    expect(opts.obsContext).toBeDefined();
    expect(opts.obsContext.workspaceId).toBe('ws_1');
    expect(opts.obsContext.executionId).toBe('audit_row_1');
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 6.2 — Pagination loop
// ════════════════════════════════════════════════════════════════════

describe('handshakeExecutor — pagination (Fase 6.2)', () => {
  /** Adapter batch (getMany-shape) con extractContinuationToken implementado. */
  function makeBatchAdapter(opts: {
    extractTokenFn?: (raw: unknown) => string | null;
    assembleSpy?:    ReturnType<typeof vi.fn>;
  } = {}): HandshakeServiceAdapter {
    return {
      service: 'mock',
      displayName: 'Mock',
      async discoverSchema() {
        return {
          service: 'mock', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z',
          serviceData: {},
        };
      },
      actionProfile: () => ({
        service: 'mock', resource: 'thing', operation: 'getMany',
        contract: 'inbound',
        needsIdentity: false, identityKind: 'insertOnly',
        hasOutbound: false, hasInbound: true,
        batchInbound: true,
      }),
      nativeTypeToCanonical: () => 'String',
      canonicalToNativeType: () => 'mock:string',
      isWritable: () => true,
      nativeTypes: () => [],
      assembleRequest: opts.assembleSpy
        ?? vi.fn((_input: any) => ({ params: 'mock' })),
      parseResponse: (raw: any) => {
        const inner = raw?.data ?? raw;
        const records = inner?.records ?? [];
        return records.map((r: any) => {
          // Promote system field `id` al bag de fields, espejo del real
          // airtable adapter, para que los inbound bindings que apuntan a
          // serviceField='id' resuelvan.
          const fields = {
            ...(r.fields ?? {}),
            ...(r.id !== undefined ? { id: r.id } : {}),
          };
          return {
            fields,
            identity: r.id ? { externalId: r.id } : null,
            raw:      r,
          };
        });
      },
      extractContinuationToken: opts.extractTokenFn
        ?? ((raw: any) => {
          const inner = raw?.data ?? raw;
          const off = inner?.offset;
          return typeof off === 'string' && off.length > 0 ? off : null;
        }),
    };
  }

  function makeBatchLoaded(): LoadedHandshake {
    const adapter = makeBatchAdapter();
    const handshake: Handshake = {
      id: 'hs_1', actionTypeId: 'at_1', actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', objectTypeId: 'ot_1',
      contract: 'inbound', service: 'mock',
      resource: 'thing', operation: 'getMany',
      identity: { kind: 'insertOnly' },
      outbound: [],
      inbound: [{
        id: 'ib_id', handshakeId: 'hs_1',
        otProperty: 'externalId', otDataType: 'String',
        serviceField: 'id', serviceNativeType: 'mock:string',
        sortOrder: 0,
      }],
      policies: {},
      serviceSchemaSnapshot: {
        service: 'mock', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z',
        serviceData: {},
      },
      handshakeHash: 'a'.repeat(64),
      signedAt: '2026-04-27T00:00:00.000Z',
      signedBy: 'user_1',
    };
    return {
      handshake, adapter, versionNumber: 1,
      ot: { id: 'ot_1', primaryKeyColumn: 'externalId', titleColumn: null },
    };
  }

  it('single-page: extractContinuationToken returns null → 1 delegate call', async () => {
    mockLoad.mockResolvedValue(makeBatchLoaded());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'getMany', params: {} },
      response: { success: true, data: { records: [
        { id: 'r1', fields: {} },
        { id: 'r2', fields: {} },
      ] } },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(mockDelegate).toHaveBeenCalledTimes(1);
    expect(res.otItems).toHaveLength(2);
  });

  it('multi-page: loops until extractContinuationToken returns null', async () => {
    mockLoad.mockResolvedValue(makeBatchLoaded());
    // 3 páginas, la 3ra sin offset.
    mockDelegate
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [{ id: 'r1', fields: {} }], offset: 'tok-2' } },
      })
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [{ id: 'r2', fields: {} }], offset: 'tok-3' } },
      })
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [{ id: 'r3', fields: {} }] } },
      });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(mockDelegate).toHaveBeenCalledTimes(3);
    expect(res.otItems).toHaveLength(3);
    expect(res.otItems.map((i) => i.properties.externalId)).toEqual(['r1', 'r2', 'r3']);
  });

  it('passes continuationToken to assembleRequest from previous page', async () => {
    const assembleSpy = vi.fn((_input: any) => ({ params: 'page-call' }));
    const adapter = makeBatchAdapter({ assembleSpy });
    mockLoad.mockResolvedValue({ ...makeBatchLoaded(), adapter });
    mockDelegate
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [], offset: 'next-cursor' } },
      })
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [] } },
      });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(assembleSpy).toHaveBeenCalledTimes(2);
    // Page 1: no continuationToken
    expect(assembleSpy.mock.calls[0][0].continuationToken).toBeUndefined();
    // Page 2: token from page 1's response
    expect(assembleSpy.mock.calls[1][0].continuationToken).toBe('next-cursor');
  });

  it('single-item op (batchInbound=false) does NOT loop even if response has continuation hints', async () => {
    // Use the default makeMockAdapter which has batchInbound:false
    mockLoad.mockResolvedValue(makeLoadedHandshake());
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'create', params: {} },
      // Hypothetical: response has an offset but the profile says single-item.
      response: { success: true, data: { id: 'rec_1', fields: { Name: 'A' }, offset: 'should-ignore' } },
    });

    await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: { name: 'A' },
      credentials: { apiKey: 'fake' },
    });

    expect(mockDelegate).toHaveBeenCalledTimes(1);
  });

  it('adapter without extractContinuationToken does not loop', async () => {
    // batchInbound=true but no extractContinuationToken implementation
    const adapter: HandshakeServiceAdapter = {
      ...makeBatchAdapter(),
    };
    delete (adapter as Partial<HandshakeServiceAdapter>).extractContinuationToken;

    mockLoad.mockResolvedValue({ ...makeBatchLoaded(), adapter });
    mockDelegate.mockResolvedValue({
      request: { resource: 'thing', operation: 'getMany', params: {} },
      response: { success: true, data: { records: [{ id: 'r1', fields: {} }], offset: 'ignored' } },
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(mockDelegate).toHaveBeenCalledTimes(1);
    expect(res.otItems).toHaveLength(1);
  });

  it('mid-loop delegate failure aborts and reports the error', async () => {
    mockLoad.mockResolvedValue(makeBatchLoaded());
    mockDelegate
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [{ id: 'r1', fields: {} }], offset: 'tok-2' } },
      })
      .mockResolvedValueOnce({
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: false, error: 'rate_limited' },
      });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('rate_limited');
    expect(mockDelegate).toHaveBeenCalledTimes(2);
  });

  it('emits pagination.cap_reached warning when MAX_PAGES exhausted', async () => {
    mockLoad.mockResolvedValue(makeBatchLoaded());
    // Adapter that ALWAYS returns a token → would loop forever without cap.
    let callIdx = 0;
    mockDelegate.mockImplementation(async () => {
      callIdx++;
      return {
        request: { resource: 'thing', operation: 'getMany', params: {} },
        response: { success: true, data: { records: [{ id: `r${callIdx}`, fields: {} }], offset: `tok-${callIdx}` } },
      };
    });

    const res = await handshakeExecutor({
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1', userId: 'user_1',
      otRow: null,
      credentials: { apiKey: 'fake' },
    });

    expect(res.success).toBe(true);
    expect(mockDelegate).toHaveBeenCalledTimes(50); // MAX_PAGES
    expect(res.otItems).toHaveLength(50);

    // logEvent signature: (obsContext, phase, level, payload, durationMs)
    const capEvent = mockLogEvent.mock.calls.find(
      (call) => call[1] === 'pagination.cap_reached',
    );
    expect(capEvent).toBeDefined();
    expect(capEvent?.[2]).toBe('warn');
  });
});
