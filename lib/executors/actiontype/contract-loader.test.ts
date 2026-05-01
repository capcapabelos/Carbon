// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-loader.test.ts — Fase 9.1.2.0
//
// Cubre `loadContractByVersion`: glue thin que combina loadActionType
// + toConnectorContract. Mockeamos `./loader` para aislar la composición
// y poder afirmar (a) qué args reciben el loader, (b) que la proyección
// es coherente con lo cargado, (c) que errores propagan sin wrapping.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LoadedActionType } from './types';

const loadActionTypeMock = vi.fn();

vi.mock('./loader', () => ({
  loadActionType: (...args: any[]) => loadActionTypeMock(...args),
  ActionTypeLoadError: class ActionTypeLoadError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
}));

// Import AFTER vi.mock so the mocked version is bound.
import { loadContractByVersion } from './contract-loader';

// ────────────────────────────────────────────────────────────────────
// FIXTURE
// ────────────────────────────────────────────────────────────────────

function makeLoaded(over: Partial<LoadedActionType> = {}): LoadedActionType {
  const base: LoadedActionType = {
    record: {
      id:                       'at-id',
      workspace_id:             'ws-1',
      kind:                     'connector',
      operation:                'getMany',
      target_object_type_id:    'ot-1',
      name:                     'Test Action',
      description:              '',
      icon:                     '',
      color:                    '',
      status:                   'active',
      config:                   {} as any,
      submission:               {},
      metadata:                 {},
      contract:                 'inbound',
      current_version_id:       'ver-1',
      current_version_number:   1,
    },
    version: { id: 'ver-1', number: 1, hash: 'a'.repeat(64) },
    config: {
      service:        'airtable',
      resource:       'record',
      operation:      'getMany',
      sourceNodeName: 'Test',
      mapping:        { rows: [] },
      contract:       'inbound',
    },
    ot: {
      id:               'ot-1',
      name:             'Test OT',
      primaryKeyColumn: 'id',
      titleColumn:      'name',
      properties:       [],
    },
    direction: 'read',
    contract:  'inbound',
  };
  return { ...base, ...over };
}

// ────────────────────────────────────────────────────────────────────
// LOADER ARGS
// ────────────────────────────────────────────────────────────────────

describe('loadContractByVersion — loader invocation', () => {
  beforeEach(() => loadActionTypeMock.mockReset());

  it('passes the explicit versionId to loadActionType', async () => {
    loadActionTypeMock.mockResolvedValue(makeLoaded());
    await loadContractByVersion('at-1', 'ver-explicit');
    expect(loadActionTypeMock).toHaveBeenCalledTimes(1);
    expect(loadActionTypeMock).toHaveBeenCalledWith('at-1', { versionId: 'ver-explicit' });
  });

  it('passes versionId: undefined when omitted (loader resolves current)', async () => {
    loadActionTypeMock.mockResolvedValue(makeLoaded());
    await loadContractByVersion('at-1');
    expect(loadActionTypeMock).toHaveBeenCalledWith('at-1', { versionId: undefined });
  });
});

// ────────────────────────────────────────────────────────────────────
// PROJECTION COHERENCE
// ────────────────────────────────────────────────────────────────────

describe('loadContractByVersion — projection reflects the loaded snapshot', () => {
  beforeEach(() => loadActionTypeMock.mockReset());

  it('builds ref from the loaded version metadata', async () => {
    loadActionTypeMock.mockResolvedValue(makeLoaded({
      version: { id: 'ver-actual', number: 7, hash: 'b'.repeat(64) },
    }));
    const c = await loadContractByVersion('at-1', 'ver-actual');
    expect(c.ref).toEqual({
      actionTypeId:  'at-id',
      versionId:     'ver-actual',
      versionNumber: 7,
      hash:          'b'.repeat(64),
    });
  });

  it('returns ref.versionId=null on pre-backfill fallback (loader returned version=null)', async () => {
    loadActionTypeMock.mockResolvedValue(makeLoaded({ version: null }));
    const c = await loadContractByVersion('at-1', 'ignored');
    expect(c.ref.versionId).toBeNull();
    expect(c.ref.versionNumber).toBeNull();
    expect(c.ref.hash).toBeNull();
  });

  it('preserves contract type + binding + ot from the loaded snapshot', async () => {
    loadActionTypeMock.mockResolvedValue(makeLoaded({
      contract: 'governed',
      ot:       null,
      config: {
        service:        'stripe',
        resource:       'customer',
        operation:      'delete',
        sourceNodeName: 'Stripe.delete',
        mapping:        { rows: [] },
        contract:       'governed',
      },
    }));
    const c = await loadContractByVersion('at-1');
    expect(c.type).toBe('governed');
    expect(c.binding).toEqual({ service: 'stripe', resource: 'customer', operation: 'delete' });
    expect(c.ot).toBeNull();
  });
});

// Note: error propagation is structural (loadContractByVersion has no
// try/catch — errors pass through verbatim). No explicit test for that
// here; the wrapper-level `version-pin.test.ts` already covers the
// fail-fast short-circuit through the full chain.

// ────────────────────────────────────────────────────────────────────
// SERVICE-AGNOSTIC INVARIANT
// ────────────────────────────────────────────────────────────────────

describe('loadContractByVersion — service-agnostic across the 51 executors', () => {
  beforeEach(() => loadActionTypeMock.mockReset());

  it.each([
    ['airtable',    'record',      'getMany'],
    ['hubspot',     'contact',     'create'],
    ['salesforce',  'opportunity', 'update'],
    ['mongodb',     'document',    'find'],
    ['woocommerce', 'order',       'create'],
  ])('produces a valid contract for %s.%s.%s', async (service, resource, operation) => {
    loadActionTypeMock.mockResolvedValue(makeLoaded({
      config: {
        service, resource, operation,
        sourceNodeName: '',
        mapping: { rows: [] },
        contract: 'inbound',
      },
    }));
    const c = await loadContractByVersion('at-1');
    expect(c.binding).toEqual({ service, resource, operation });
    expect(c.ref.actionTypeId).toBe('at-id');
  });
});
