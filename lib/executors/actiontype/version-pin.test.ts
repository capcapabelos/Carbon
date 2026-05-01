// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/version-pin.test.ts — Fase 9.1.1.4
//
// Cierre del paradigma version-pinning. Cubre:
//   · resolvePinnedVersionId — helper puro defensivo.
//   · INTERNAL_KEYS del wrapper contiene __actionTypeVersionId → el
//     key JAMÁS llega al service executor como param API.
//   · Integración mockeada del wrapper: valida que el pinning viaja
//     correctamente hasta loadActionType({ versionId }). Sin esto, la
//     mutación silenciosa volvería en el próximo refactor distraído.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { resolvePinnedVersionId, resolvePinnedVersionNumber } from './version-pin';

// ────────────────────────────────────────────────────────────────────
// PURE HELPER
// ────────────────────────────────────────────────────────────────────

describe('resolvePinnedVersionId — defensive resolution', () => {
  it('returns a non-empty string verbatim', () => {
    expect(resolvePinnedVersionId('abc-123')).toBe('abc-123');
    expect(resolvePinnedVersionId('00000000-0000-0000-0000-000000000000'))
      .toBe('00000000-0000-0000-0000-000000000000');
  });

  it('returns undefined for empty string', () => {
    expect(resolvePinnedVersionId('')).toBeUndefined();
  });

  it.each([
    ['undefined', undefined],
    ['null',      null],
    ['number',    123],
    ['zero',      0],
    ['boolean',   true],
    ['NaN',       NaN],
    ['array',     ['a']],
    ['object',    { id: 'x' }],
    ['Symbol',    Symbol('v')],
    ['function',  () => 'x'],
  ])('returns undefined for %s input', (_label, input) => {
    expect(resolvePinnedVersionId(input as unknown)).toBeUndefined();
  });

  it('accepts whitespace-only string (caller is responsible for trim)', () => {
    expect(resolvePinnedVersionId(' ')).toBe(' ');
  });
});

// ────────────────────────────────────────────────────────────────────
// PURE HELPER — version NUMBER
// ────────────────────────────────────────────────────────────────────

describe('resolvePinnedVersionNumber — defensive resolution', () => {
  it('returns positive integers verbatim', () => {
    expect(resolvePinnedVersionNumber(1)).toBe(1);
    expect(resolvePinnedVersionNumber(3)).toBe(3);
    expect(resolvePinnedVersionNumber(999)).toBe(999);
  });

  it('rejects zero and negatives (versions start at 1)', () => {
    expect(resolvePinnedVersionNumber(0)).toBeUndefined();
    expect(resolvePinnedVersionNumber(-1)).toBeUndefined();
    expect(resolvePinnedVersionNumber(-100)).toBeUndefined();
  });

  it('rejects non-integer numbers (decimals, NaN, Infinity)', () => {
    expect(resolvePinnedVersionNumber(1.5)).toBeUndefined();
    expect(resolvePinnedVersionNumber(0.1)).toBeUndefined();
    expect(resolvePinnedVersionNumber(NaN)).toBeUndefined();
    expect(resolvePinnedVersionNumber(Infinity)).toBeUndefined();
    expect(resolvePinnedVersionNumber(-Infinity)).toBeUndefined();
  });

  it.each([
    ['undefined', undefined],
    ['null',      null],
    ['string',    '3'],
    ['boolean',   true],
    ['array',     [3]],
    ['object',    { n: 3 }],
    ['Symbol',    Symbol(3)],
    ['function',  () => 3],
  ])('returns undefined for %s input (wrong type)', (_label, input) => {
    expect(resolvePinnedVersionNumber(input as unknown)).toBeUndefined();
  });
});

// ────────────────────────────────────────────────────────────────────
// INTERNAL_KEYS — safety guard
// ────────────────────────────────────────────────────────────────────

describe('INTERNAL_KEYS — wrapper strips __actionTypeVersionId before delegate', () => {
  it('contains __actionTypeVersionId so stripInternalKeys removes it', async () => {
    const { INTERNAL_KEYS } = await import('./index');
    expect(INTERNAL_KEYS.has('__actionTypeVersionId')).toBe(true);
  });

  it('still contains legacy internal keys (no regression)', async () => {
    const { INTERNAL_KEYS } = await import('./index');
    for (const key of [
      'actionTypeId', '__actionTypeId',
      '__workspaceId', '__upstreamItem', '__executionId',
      '__obsContext', '__stepOutputs',
    ]) {
      expect(INTERNAL_KEYS.has(key)).toBe(true);
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// INTEGRATION — wrapper → loader with pinning
// ────────────────────────────────────────────────────────────────────
//
// Mockeamos loadActionType + isEnabled (únicas dependencias pre-load).
// Hacemos loadActionType throw para short-circuit el resto del wrapper
// — no necesitamos mocks pesados de observability/persist/permissions.
// Lo relevante ya pasó: el spy capturó las opciones con las que se
// llamó al loader.
// ────────────────────────────────────────────────────────────────────

const loadActionTypeMock = vi.fn();

vi.mock('./loader', () => ({
  loadActionType: (...args: any[]) => loadActionTypeMock(...args),
  ActionTypeLoadError: class ActionTypeLoadError extends Error {
    code: string;
    constructor(message: string, code = 'TEST_ERROR') {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock('@/lib/config/feature-flags', () => ({
  isEnabled:     async (_flag: string) => true,
  isEnabledSync: (_flag: string) => true,
}));

// Prevent Redis connection attempt at module import time. `./background`
// transitively imports `lib/queues/redis` which throws on missing
// REDIS_URL. Tests don't execute background tier — the mock is inert.
vi.mock('./background', () => ({
  enqueueBackgroundExecution: vi.fn(),
}));

describe('wrapper integration — version pinning reaches loader', () => {
  beforeEach(() => {
    loadActionTypeMock.mockReset();
    // Simulamos load failure para short-circuit — solo nos interesa
    // verificar QUÉ argumentos recibió el loader.
    loadActionTypeMock.mockRejectedValue(new Error('short-circuit'));
  });

  async function invokeWrapper(params: Record<string, any>) {
    const { actionTypeWrapperExecutor } = await import('./index');
    return actionTypeWrapperExecutor.execute({
      resource:    'test',
      operation:   'test',
      parameters:  params,
      credentials: {} as any,
      userId:      'user-test',
    });
  }

  it('passes versionId to loadActionType when __actionTypeVersionId is a valid string', async () => {
    await invokeWrapper({
      actionTypeId:           'at-fixture',
      __actionTypeVersionId:  'ver-pinned-xyz',
    });

    expect(loadActionTypeMock).toHaveBeenCalledTimes(1);
    expect(loadActionTypeMock).toHaveBeenCalledWith(
      'at-fixture',
      { versionId: 'ver-pinned-xyz' },
    );
  });

  it('passes versionId: undefined when __actionTypeVersionId is absent (fallback to current)', async () => {
    await invokeWrapper({ actionTypeId: 'at-fixture' });

    expect(loadActionTypeMock).toHaveBeenCalledWith(
      'at-fixture',
      { versionId: undefined },
    );
  });

  it('ignores non-string __actionTypeVersionId defensively', async () => {
    await invokeWrapper({
      actionTypeId:          'at-fixture',
      __actionTypeVersionId: 12345,  // wrong type — should be rejected
    });

    expect(loadActionTypeMock).toHaveBeenCalledWith(
      'at-fixture',
      { versionId: undefined },
    );
  });

  it('ignores empty-string __actionTypeVersionId defensively', async () => {
    await invokeWrapper({
      actionTypeId:          'at-fixture',
      __actionTypeVersionId: '',
    });

    expect(loadActionTypeMock).toHaveBeenCalledWith(
      'at-fixture',
      { versionId: undefined },
    );
  });

  it('returns success=false on load failure (fail-fast short-circuit)', async () => {
    const result = await invokeWrapper({
      actionTypeId:          'at-fixture',
      __actionTypeVersionId: 'ver-pinned-xyz',
    });

    expect(result.success).toBe(false);
    expect(result.meta?.phase).toBe('load');
  });
});
