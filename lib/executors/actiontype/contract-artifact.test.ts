// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-artifact.test.ts — Fase 9.1.0
//
// Tests puros del artifact ConnectorContract. Cubre:
//   · toConnectorContract — proyección desde LoadedActionType
//   · selectores: requestRows / responseRows / isPinned / metadata
//   · readers defensivos de slots forward-compat (identity, validations,
//     normalization, roleAwareness)
//   · invariantes service-agnostic
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  toConnectorContract,
  requestRows,
  responseRows,
  isPinned,
  isOntologicalArtifact,
  contractMetadata,
  contractSummaryFromVersionRow,
} from './contract-artifact';
import type {
  ConnectorConfig,
  LoadedActionType,
  MappingRowRuntime,
} from './types';

// ────────────────────────────────────────────────────────────────────
// FIXTURES
// ────────────────────────────────────────────────────────────────────

function row(
  id: string,
  direction: 'input' | 'output' | 'bidirectional',
  overrides: Partial<MappingRowRuntime['mapping']> = {},
): MappingRowRuntime {
  return {
    id,
    field: {
      key:         id,
      displayName: id,
      type:        'string',
      required:    false,
      direction,
    },
    mapping: { strategy: 'unmapped', ...overrides } as MappingRowRuntime['mapping'],
  };
}

function makeLoaded(over: Partial<LoadedActionType> = {}): LoadedActionType {
  const base: LoadedActionType = {
    record: {
      id:                       'at_123',
      workspace_id:             'ws_1',
      kind:                     'connector',
      operation:                'getMany',
      target_object_type_id:    'ot_1',
      name:                     'Customers from Airtable',
      description:              '',
      icon:                     '',
      color:                    '',
      status:                   'active',
      config:                   {} as any,
      submission:               {},
      metadata:                 {},
      contract:                 'inbound',
      current_version_id:       'ver_1',
      current_version_number:   3,
    },
    version: { id: 'ver_1', number: 3, hash: 'a'.repeat(64) },
    config: {
      service:   'airtable',
      resource:  'record',
      operation: 'getMany',
      sourceNodeName: 'Customers',
      mapping: { rows: [] },
      contract: 'inbound',
    },
    ot: {
      id:               'ot_1',
      name:             'Customer',
      primaryKeyColumn: 'customer_id',
      titleColumn:      'name',
      properties:       [
        { columnName: 'customer_id', displayName: 'ID',    dataType: 'uuid',   isPrimaryKey: true,  isTitle: false },
        { columnName: 'name',        displayName: 'Name',  dataType: 'string', isPrimaryKey: false, isTitle: true  },
        { columnName: 'email',       displayName: 'Email', dataType: 'email',  isPrimaryKey: false, isTitle: false },
      ],
    },
    direction: 'read',
    contract:  'inbound',
  };
  return { ...base, ...over };
}

// ────────────────────────────────────────────────────────────────────
// PROJECTION
// ────────────────────────────────────────────────────────────────────

describe('toConnectorContract — projection', () => {
  it('projects ref/binding/ot/type from a fully-loaded action type', () => {
    const loaded = makeLoaded();
    const c = toConnectorContract(loaded);

    expect(c.ref).toEqual({
      actionTypeId:  'at_123',
      versionId:     'ver_1',
      versionNumber: 3,
      hash:          'a'.repeat(64),
    });
    expect(c.type).toBe('inbound');
    expect(c.binding).toEqual({
      service: 'airtable', resource: 'record', operation: 'getMany',
    });
    expect(c.ot?.id).toBe('ot_1');
    expect(c.ot?.properties).toHaveLength(3);
    expect(c.mappings).toEqual([]);
  });

  it('handles version=null (pre-backfill fallback) without throwing', () => {
    const loaded = makeLoaded({ version: null });
    const c = toConnectorContract(loaded);
    expect(c.ref.versionId).toBeNull();
    expect(c.ref.versionNumber).toBeNull();
    expect(c.ref.hash).toBeNull();
    expect(isPinned(c)).toBe(false);
  });

  it('handles ot=null (governed/stepped) without breaking shape', () => {
    const loaded = makeLoaded({ ot: null, contract: 'governed' });
    const c = toConnectorContract(loaded);
    expect(c.ot).toBeNull();
    expect(c.type).toBe('governed');
    expect(isOntologicalArtifact(c)).toBe(false);
  });

  it('falls back to record.operation when config.operation missing', () => {
    const loaded = makeLoaded({
      config: { ...makeLoaded().config, operation: undefined as any },
    });
    const c = toConnectorContract(loaded);
    expect(c.binding.operation).toBe('getMany');
  });

  it('preserves arbitrary mapping rows', () => {
    const rows = [
      row('email',     'input',         { strategy: 'direct',  propertyColumn: 'email',     propertyDisplayName: 'Email' } as any),
      row('full_name', 'output',        { strategy: 'direct',  propertyColumn: 'name',      propertyDisplayName: 'Name'  } as any),
      row('id',        'bidirectional', { strategy: 'direct',  propertyColumn: 'customer_id', propertyDisplayName: 'ID'  } as any),
    ];
    const loaded = makeLoaded({
      config: { ...makeLoaded().config, mapping: { rows } },
    });
    const c = toConnectorContract(loaded);
    expect(c.mappings).toHaveLength(3);
  });
});

// ────────────────────────────────────────────────────────────────────
// SELECTORS
// ────────────────────────────────────────────────────────────────────

describe('requestRows / responseRows — direction split', () => {
  it('routes input rows to request, output rows to response', () => {
    const rows = [row('a', 'input'), row('b', 'output')];
    const loaded = makeLoaded({ config: { ...makeLoaded().config, mapping: { rows } } });
    const c = toConnectorContract(loaded);
    expect(requestRows(c).map(r => r.id)).toEqual(['a']);
    expect(responseRows(c).map(r => r.id)).toEqual(['b']);
  });

  it('places bidirectional rows in BOTH buckets (semantic correctness)', () => {
    const rows = [row('shared', 'bidirectional')];
    const loaded = makeLoaded({ config: { ...makeLoaded().config, mapping: { rows } } });
    const c = toConnectorContract(loaded);
    expect(requestRows(c).map(r => r.id)).toEqual(['shared']);
    expect(responseRows(c).map(r => r.id)).toEqual(['shared']);
  });
});

describe('isPinned', () => {
  it('true when versionId resolved', () => {
    expect(isPinned(toConnectorContract(makeLoaded()))).toBe(true);
  });
  it('false on pre-backfill fallback', () => {
    expect(isPinned(toConnectorContract(makeLoaded({ version: null })))).toBe(false);
  });
});

describe('isOntologicalArtifact', () => {
  it.each(['reciprocal', 'inbound', 'outbound'] as const)('true for %s', (t) => {
    const c = toConnectorContract(makeLoaded({ contract: t }));
    expect(isOntologicalArtifact(c)).toBe(true);
  });
  it.each(['stepped', 'governed'] as const)('false for %s', (t) => {
    const c = toConnectorContract(makeLoaded({ contract: t }));
    expect(isOntologicalArtifact(c)).toBe(false);
  });
});

describe('contractMetadata — observability subset', () => {
  it('returns shape suitable for event emission (no raw mappings)', () => {
    const rows = [
      row('a', 'input'),
      row('b', 'output'),
      row('c', 'bidirectional'),
    ];
    const loaded = makeLoaded({ config: { ...makeLoaded().config, mapping: { rows } } });
    const meta = contractMetadata(toConnectorContract(loaded));
    expect(meta).toMatchObject({
      actionTypeId:  'at_123',
      versionId:     'ver_1',
      versionNumber: 3,
      type:          'inbound',
      service:       'airtable',
      resource:      'record',
      operation:     'getMany',
      otId:          'ot_1',
      mappingCount:  3,
      requestCount:  2,
      responseCount: 2,
    });
    expect(Object.keys(meta)).not.toContain('mappings');
  });
});

// ────────────────────────────────────────────────────────────────────
// FORWARD-COMPAT SLOTS
// ────────────────────────────────────────────────────────────────────

describe('forward-compat slots — defensive readers', () => {
  it('returns undefined for all slots when config is bare', () => {
    const c = toConnectorContract(makeLoaded());
    expect(c.identityStrategy).toBeUndefined();
    expect(c.validations).toBeUndefined();
    expect(c.inboundNormalization).toBeUndefined();
    expect(c.roleAwareness).toBeUndefined();
  });

  it('reads identityStrategy when present and well-formed', () => {
    const cfg: ConnectorConfig = {
      ...makeLoaded().config,
      ...({ identityStrategy: { kind: 'field-match', fields: ['email'] } } as any),
    };
    const c = toConnectorContract(makeLoaded({ config: cfg }));
    expect(c.identityStrategy).toEqual({ kind: 'field-match', fields: ['email'] });
  });

  it('rejects identityStrategy with unknown kind', () => {
    const cfg: ConnectorConfig = {
      ...makeLoaded().config,
      ...({ identityStrategy: { kind: 'bogus', fields: ['x'] } } as any),
    };
    const c = toConnectorContract(makeLoaded({ config: cfg }));
    expect(c.identityStrategy).toBeUndefined();
  });

  it('filters malformed validation entries, keeps well-formed ones', () => {
    const cfg: ConnectorConfig = {
      ...makeLoaded().config,
      ...({
        validations: [
          { property: 'email', rule: 'pattern', params: { regex: '.+@.+' }, severity: 'blocking' },
          { property: 'x' /* missing rule */ },
          { property: 'age', rule: 'min', params: { value: 0 }, severity: 'unknown' as any },
          { property: 'status', rule: 'in', params: { values: ['a','b'] }, severity: 'warning' },
        ],
      } as any),
    };
    const c = toConnectorContract(makeLoaded({ config: cfg }));
    expect(c.validations).toHaveLength(2);
    expect(c.validations?.[0].property).toBe('email');
    expect(c.validations?.[1].property).toBe('status');
  });

  it('reads inboundNormalization with operator + params', () => {
    const cfg: ConnectorConfig = {
      ...makeLoaded().config,
      ...({
        inboundNormalization: [
          { field: 'created_at', operator: 'dateFormat', params: { from: 'unix', to: 'iso' } },
        ],
      } as any),
    };
    const c = toConnectorContract(makeLoaded({ config: cfg }));
    expect(c.inboundNormalization?.[0].operator).toBe('dateFormat');
  });

  it('reads roleAwareness with identityField + semanticRoles', () => {
    const cfg: ConnectorConfig = {
      ...makeLoaded().config,
      ...({
        roleAwareness: {
          identityField: 'fld_email',
          titleField:    'fld_name',
          semanticRoles: { fld_email: 'email', fld_status: 'enum:status' },
        },
      } as any),
    };
    const c = toConnectorContract(makeLoaded({ config: cfg }));
    expect(c.roleAwareness?.identityField).toBe('fld_email');
    expect(c.roleAwareness?.titleField).toBe('fld_name');
    expect(c.roleAwareness?.semanticRoles).toEqual({
      fld_email: 'email',
      fld_status: 'enum:status',
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// SERVICE-AGNOSTIC INVARIANT
// ────────────────────────────────────────────────────────────────────

describe('service-agnostic — works for arbitrary service binding', () => {
  it.each([
    ['hubspot', 'contact', 'create'],
    ['salesforce', 'opportunity', 'update'],
    ['stripe', 'customer', 'getAll'],
    ['mongodb', 'document', 'find'],
    ['mysql', 'row', 'select'],
    ['woocommerce', 'order', 'getMany'],
  ])('produces a valid contract for %s.%s.%s', (service, resource, operation) => {
    const loaded = makeLoaded({
      config: { ...makeLoaded().config, service, resource, operation },
    });
    const c = toConnectorContract(loaded);
    expect(c.binding).toEqual({ service, resource, operation });
    expect(c.ref.actionTypeId).toBeDefined();
  });
});

// ────────────────────────────────────────────────────────────────────
// CONTRACT SUMMARY FROM VERSION ROW (Fase 9.1.2.2)
// ────────────────────────────────────────────────────────────────────

describe('contractSummaryFromVersionRow — pure projection from DB row', () => {
  const baseInput = {
    actionTypeId:       'at-1',
    versionId:          'ver-1',
    versionNumber:      3,
    hash:               'a'.repeat(64),
    contract:           'inbound' as const,
    config: {
      service:   'airtable',
      resource:  'record',
      operation: 'getMany',
      mapping:   { rows: [] },
    },
    targetObjectTypeId: 'ot-1',
  };

  it('returns the canonical summary shape from a well-formed row', () => {
    const summary = contractSummaryFromVersionRow(baseInput);
    expect(summary).toEqual({
      actionTypeId:  'at-1',
      versionId:     'ver-1',
      versionNumber: 3,
      hash:          'a'.repeat(64),
      type:          'inbound',
      service:       'airtable',
      resource:      'record',
      operation:     'getMany',
      otId:          'ot-1',
      mappingCount:  0,
      requestCount:  0,
      responseCount: 0,
    });
  });

  it('counts request/response/bidirectional rows correctly', () => {
    const rows = [
      row('a', 'input'),
      row('b', 'input'),
      row('c', 'output'),
      row('d', 'bidirectional'),
    ];
    const summary = contractSummaryFromVersionRow({
      ...baseInput,
      config: { ...baseInput.config, mapping: { rows } },
    });
    expect(summary.mappingCount).toBe(4);
    expect(summary.requestCount).toBe(3);   // a, b, d
    expect(summary.responseCount).toBe(2);  // c, d
  });

  it('handles null/missing config defensively (no throw)', () => {
    const summary = contractSummaryFromVersionRow({
      ...baseInput,
      config: null,
    });
    expect(summary.service).toBe('');
    expect(summary.resource).toBe('');
    expect(summary.operation).toBe('');
    expect(summary.mappingCount).toBe(0);
  });

  it('handles missing mapping array', () => {
    const summary = contractSummaryFromVersionRow({
      ...baseInput,
      config: { service: 'x', resource: 'y', operation: 'z' },
    });
    expect(summary.mappingCount).toBe(0);
    expect(summary.requestCount).toBe(0);
    expect(summary.responseCount).toBe(0);
  });

  it('preserves contract type for governed (non-ontological)', () => {
    const summary = contractSummaryFromVersionRow({
      ...baseInput,
      contract:           'governed',
      targetObjectTypeId: null,
    });
    expect(summary.type).toBe('governed');
    expect(summary.otId).toBeNull();
  });

  it('shape matches contractMetadata for the equivalent loaded action_type', () => {
    // Garantía estructural: el summary del row y el metadata del
    // contract proyectado deben tener los mismos keys.
    const fromRow = contractSummaryFromVersionRow(baseInput);
    const fromContract = contractMetadata(toConnectorContract(makeLoaded({
      record: {
        ...makeLoaded().record,
        id: 'at-1',
      },
      version: { id: 'ver-1', number: 3, hash: 'a'.repeat(64) },
      contract: 'inbound',
      config: {
        service: 'airtable', resource: 'record', operation: 'getMany',
        sourceNodeName: '', mapping: { rows: [] }, contract: 'inbound',
      },
    })));
    expect(Object.keys(fromRow).sort()).toEqual(Object.keys(fromContract).sort());
  });

  it.each([
    ['airtable',    'record',      'create'],
    ['hubspot',     'contact',     'update'],
    ['salesforce',  'opportunity', 'getAll'],
    ['stripe',      'customer',    'getMany'],
    ['woocommerce', 'order',       'create'],
  ])('service-agnostic for %s.%s.%s', (service, resource, operation) => {
    const summary = contractSummaryFromVersionRow({
      ...baseInput,
      config: { service, resource, operation, mapping: { rows: [] } },
    });
    expect(summary.service).toBe(service);
    expect(summary.resource).toBe(resource);
    expect(summary.operation).toBe(operation);
  });
});
