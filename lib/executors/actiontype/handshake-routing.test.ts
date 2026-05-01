// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/handshake-routing.test.ts — Fase 6.5
//
// Smoke test del routing dispatcher: cuando un action_type_version
// tiene handshake firmado, el wrapper delega al `handshakeExecutor`
// y no toca la pipeline legacy (delegate, mapping, validate, etc).
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mocks BEFORE the import of the target module ───────────────────

vi.mock('@/lib/config/feature-flags', () => ({
  isEnabled: vi.fn(async () => true),
}));

vi.mock('./version-pin', () => ({
  resolvePinnedVersionId: vi.fn((v: unknown) => (typeof v === 'string' ? v : null)),
}));

vi.mock('./loader', () => ({
  loadActionType: vi.fn(),
  ActionTypeLoadError: class extends Error {},
}));

vi.mock('@/lib/executors/handshake/load', () => ({
  hasHandshakeForVersion: vi.fn(),
}));

vi.mock('@/lib/executors/handshake', () => ({
  handshakeExecutor: vi.fn(),
}));

// Side-effect-only register; no work needed in tests.
vi.mock('@/lib/handshake/adapters/airtable', () => ({}));

vi.mock('@/lib/chains', () => ({
  extractChainContext: vi.fn(() => null),
}));

// Legacy-pipeline modules — should NOT be invoked when routing fires.
// Mocked to spy + assert in tests.
vi.mock('./delegate', () => ({
  delegateToService: vi.fn(),
}));
vi.mock('./persist', () => ({
  beginExecution: vi.fn(),
  finalizeExecution: vi.fn(),
}));
vi.mock('./validate', () => ({
  validateActionType: vi.fn(),
}));
vi.mock('./mapping', () => ({
  applyInputMapping:  vi.fn(),
  applyOutputMapping: vi.fn(),
}));
vi.mock('./ot-sync', () => ({
  syncOutputToOntology: vi.fn(),
}));
vi.mock('./streaming', () => ({
  runStreamingBatches: vi.fn(),
  decideTier:          vi.fn(() => 'tier1'),
}));
vi.mock('./background', () => ({
  enqueueBackgroundExecution: vi.fn(),
}));
vi.mock('./idempotency', () => ({
  buildIdempotencyEnvelope: vi.fn(async () => ({
    idempotencyKey: null, canonicalPayloadHash: null,
    idempotencyUserKey: null, ttlExpiresAt: null,
  })),
}));
vi.mock('@/lib/auth/action-type-guard', () => ({
  canExecuteActionType: vi.fn(async () => ({ allowed: true })),
  ExecutionDeniedError: class extends Error {},
}));
vi.mock('./expression-collector', () => ({
  createExpressionCollector: vi.fn(() => ({})),
}));
vi.mock('./contract', () => ({
  contractBehavior: vi.fn(() => ({ requiresOutputMapping: false, syncsToOt: false })),
}));
vi.mock('../registry', () => ({
  getExecutor: vi.fn(),
}));
vi.mock('@/lib/observability', () => ({
  createRootContext: vi.fn(() => Object.freeze({
    traceId: 't', spanId: 's', parentSpanId: null, rootTraceId: 't',
  })),
  adoptParentContext: vi.fn(() => ({ context: Object.freeze({}), error: null })),
  withActionTypeVersion: vi.fn((c: any) => c),
  withIdempotencyKey:    vi.fn((c: any) => c),
  serializeContext:      vi.fn(() => ''),
  logEvent:              vi.fn(async () => undefined),
  measureSpan:           vi.fn(async (_c: any, _name: string, fn: () => any) => fn()),
  flushPending:          vi.fn(async () => undefined),
}));

// ── Now import the target module ───────────────────────────────────

import { actionTypeWrapperExecutor } from './index';
import { loadActionType } from './loader';
import { hasHandshakeForVersion } from '@/lib/executors/handshake/load';
import { handshakeExecutor } from '@/lib/executors/handshake';
import { delegateToService } from './delegate';
import { beginExecution } from './persist';
import type { ResolvedCredentials } from '../types';

const mockLoadActionType = loadActionType as unknown as ReturnType<typeof vi.fn>;
const mockHasHandshake   = hasHandshakeForVersion as unknown as ReturnType<typeof vi.fn>;
const mockHandshakeExec  = handshakeExecutor as unknown as ReturnType<typeof vi.fn>;
const mockDelegate       = delegateToService as unknown as ReturnType<typeof vi.fn>;
const mockBeginExecution = beginExecution as unknown as ReturnType<typeof vi.fn>;

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function makeLoadedActionType(overrides: any = {}) {
  return {
    record: {
      id:           'at-1',
      workspace_id: 'ws-1',
      kind:         'connector',
      operation:    'create',
      target_object_type_id: 'ot-1',
      config:       { service: 'airtable', resource: 'record', operation: 'create' },
      submission:   {},
      contract:     'reciprocal',
      ...overrides.record,
    },
    version: {
      id:     'atv-1',
      number: 3,
      hash:   'h',
      ...overrides.version,
    },
    config: {
      service:           'airtable',
      resource:          'record',
      operation:         'create',
      persistToOntology: true,
      ...overrides.config,
    },
    ot:        { id: 'ot-1', name: 'Customer', primary_key_column: 'id', title_column: 'name' },
    direction: 'output',
    contract:  'reciprocal',
    ...overrides,
  };
}

function makeHandshakeResponse(overrides: any = {}) {
  return {
    success:     true,
    executionId: 'exec-uuid-1',
    error:       undefined,
    otItems: [{
      properties:       { id: 'rec-x', name: 'Alice' },
      externalIdentity: { externalId: 'rec-x' },
      raw:              { id: 'rec-x', fields: { name: 'Alice' } },
    }],
    report: {
      handshakeId:         'hs-1',
      handshakeHash:       'a'.repeat(64),
      actionTypeId:        'at-1',
      actionTypeVersionId: 'atv-1',
      service:   'airtable',
      resource:  'record',
      operation: 'create',
      contract:  'reciprocal',
      validation: { ok: true, issues: [] },
      serviceRequest:  { resource: 'record', operation: 'create', params: {} },
      serviceResponse: { success: true, data: { id: 'rec-x' } },
      otSync: { upserted: 1, updated: 0, skipped: 0, errors: [] },
      timing: {
        loadMs: 5, validateMs: 1, outboundMs: 2,
        delegateMs: 100, inboundMs: 3, syncMs: 8, totalMs: 119,
      },
    },
    ...overrides,
  };
}

const FAKE_CREDS: ResolvedCredentials = { accessToken: 'fake-token' } as ResolvedCredentials;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// Routing — version with handshake → handshakeExecutor
// ════════════════════════════════════════════════════════════════════

describe('actionTypeWrapperExecutor — handshake routing (Fase 6.5)', () => {
  it('routes to handshakeExecutor when version has a signed handshake', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    const res = await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'Alice', email: 'a@b.com' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    expect(res.success).toBe(true);
    expect(mockHasHandshake).toHaveBeenCalledWith('atv-1');
    expect(mockHandshakeExec).toHaveBeenCalledTimes(1);

    // Legacy pipeline NOT touched
    expect(mockDelegate).not.toHaveBeenCalled();
    expect(mockBeginExecution).not.toHaveBeenCalled();
  });

  it('passes otRow + credentials + workspaceId to handshakeExecutor', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'Alice' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    const call = mockHandshakeExec.mock.calls[0][0];
    expect(call).toMatchObject({
      actionTypeVersionId: 'atv-1',
      workspaceId:         'ws-1',
      userId:              'user-1',
      credentials:         FAKE_CREDS,
    });
    expect(call.otRow).toMatchObject({ name: 'Alice' });
  });

  it('strips internal __* keys from otRow', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: {
        actionTypeId:           'at-1',
        __workspaceId:          'leak',
        __actionTypeVersionId:  'leak',
        __idempotencyUserKey:   'client-uuid',
        name:                   'Alice',
      },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    const call = mockHandshakeExec.mock.calls[0][0];
    expect(call.otRow).toEqual({ name: 'Alice' });
    expect(call.otRow).not.toHaveProperty('__workspaceId');
    expect(call.otRow).not.toHaveProperty('actionTypeId');
    // idempotencyUserKey makes it through as a separate field
    expect(call.idempotencyUserKey).toBe('client-uuid');
  });

  it('passes null otRow when only internal keys are present', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'getMany',
      parameters: {
        actionTypeId: 'at-1',
        __workspaceId: 'leak',
      },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    const call = mockHandshakeExec.mock.calls[0][0];
    expect(call.otRow).toBeNull();
  });

  it('translates HandshakeExecuteResponse → ExecuteResponse with meta', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    const res = await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'Alice' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    expect(res.success).toBe(true);
    expect(Array.isArray(res.data)).toBe(true);
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({
      id:         'rec-x',
      name:       'Alice',
      __identity: { externalId: 'rec-x' },
    });
    expect(res.meta).toMatchObject({
      handshake:           true,
      executionId:         'exec-uuid-1',
      handshakeId:         'hs-1',
      actionTypeVersionId: 'atv-1',
      contract:            'reciprocal',
    });
    expect(res.meta?.otSync).toEqual({ upserted: 1, updated: 0, skipped: 0, errors: [] });
    expect(typeof res.meta?.timing).toBe('object');
  });

  it('propagates handshakeExecutor failure as ExecuteResponse failure', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse({
      success: false,
      error:   'rate_limited',
      otItems: [],
    }));

    const res = await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'X' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('rate_limited');
    expect(res.data).toEqual([]);
    expect(res.meta?.handshake).toBe(true);
  });

  it('propagates chain context to handshakeExecutor', async () => {
    const { extractChainContext } = await import('@/lib/chains');
    (extractChainContext as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      upstreamExecutionId: 'parent-exec',
      rootExecutionId:     'root-exec',
      depth:               2,
      rootTraceId:         'trace-xyz',
    });

    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(true);
    mockHandshakeExec.mockResolvedValue(makeHandshakeResponse());

    await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'X' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    const call = mockHandshakeExec.mock.calls[0][0];
    expect(call.upstreamExecutionId).toBe('parent-exec');
    expect(call.rootExecutionId).toBe('root-exec');
    expect(call.depth).toBe(2);
    expect(call.rootTraceId).toBe('trace-xyz');
  });
});

// ════════════════════════════════════════════════════════════════════
// Routing — version WITHOUT handshake → falls through to legacy
// ════════════════════════════════════════════════════════════════════

describe('actionTypeWrapperExecutor — fallthrough to legacy (Fase 6.5)', () => {
  // El legacy pipeline arranca con `beginExecution` y luego camina por
  // validate / mapping / delegate / sync. Mockear todo al detalle es
  // ortogonal a la 6.5 — son tests del legacy executor, no del routing.
  // Aquí solo verificamos que el routing decidió no tomar el handshake
  // path: handshakeExecutor NOT called + beginExecution called.
  // Atrapamos el throw que las stubs débiles producen aguas abajo.
  async function execAndIgnoreLegacyFailures() {
    try {
      await actionTypeWrapperExecutor.execute({
        resource:   'record',
        operation:  'create',
        parameters: { actionTypeId: 'at-1', name: 'X' },
        credentials: FAKE_CREDS,
        userId:      'user-1',
      });
    } catch { /* legacy stubs incompletos en este test env */ }
  }

  it('does NOT call handshakeExecutor when hasHandshake returns false', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    mockHasHandshake.mockResolvedValue(false);
    mockBeginExecution.mockResolvedValue({ rowId: 'legacy-row', idempotencyHit: null });

    await execAndIgnoreLegacyFailures();

    expect(mockHasHandshake).toHaveBeenCalledWith('atv-1');
    expect(mockHandshakeExec).not.toHaveBeenCalled();
    expect(mockBeginExecution).toHaveBeenCalled();
  });

  it('does NOT call handshakeExecutor when version is null', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType({ version: null }));
    mockBeginExecution.mockResolvedValue({ rowId: 'legacy-row', idempotencyHit: null });

    await execAndIgnoreLegacyFailures();

    expect(mockHasHandshake).not.toHaveBeenCalled();
    expect(mockHandshakeExec).not.toHaveBeenCalled();
  });

  it('falls through to legacy when hasHandshakeForVersion DB query errors (returns false)', async () => {
    mockLoadActionType.mockResolvedValue(makeLoadedActionType());
    // El helper ya devuelve false on DB error (defensive — see load.ts).
    mockHasHandshake.mockResolvedValue(false);
    mockBeginExecution.mockResolvedValue({ rowId: 'legacy-row', idempotencyHit: null });

    await execAndIgnoreLegacyFailures();

    expect(mockHandshakeExec).not.toHaveBeenCalled();
    expect(mockBeginExecution).toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════════════
// Kill-switch precedence
// ════════════════════════════════════════════════════════════════════

describe('actionTypeWrapperExecutor — kill-switch (still applies)', () => {
  it('kill-switch fires BEFORE the routing check', async () => {
    const { isEnabled } = await import('@/lib/config/feature-flags');
    (isEnabled as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);

    const res = await actionTypeWrapperExecutor.execute({
      resource:   'record',
      operation:  'create',
      parameters: { actionTypeId: 'at-1', name: 'X' },
      credentials: FAKE_CREDS,
      userId:      'user-1',
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/globally disabled/);
    expect(mockLoadActionType).not.toHaveBeenCalled();
    expect(mockHasHandshake).not.toHaveBeenCalled();
    expect(mockHandshakeExec).not.toHaveBeenCalled();
  });
});
