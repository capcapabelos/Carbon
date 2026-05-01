// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/contract-diff.test.ts — Fase 9.1.4.0
//
// Cobertura defensiva del helper `diffContracts`:
//   · identidad reflexiva (a vs a → identical)
//   · todos los campos escalares por separado (type, binding, ot,
//     identityStrategy, roleAwareness)
//   · todas las colecciones (mappings, validations, normalization)
//     con cada una de sus operaciones (added/removed/changed)
//   · combinaciones y service-agnostic
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { diffContracts } from './contract-diff';
import type { ConnectorContract } from './contract-artifact';
import type { MappingRowRuntime } from './types';

// ────────────────────────────────────────────────────────────────────
// FIXTURE BUILDERS
// ────────────────────────────────────────────────────────────────────

function baseContract(over: Partial<ConnectorContract> = {}): ConnectorContract {
  return {
    ref: {
      actionTypeId:  'at-1',
      versionId:     'ver-1',
      versionNumber: 1,
      hash:          'a'.repeat(64),
    },
    type: 'inbound',
    binding: {
      service:   'airtable',
      resource:  'record',
      operation: 'getMany',
    },
    ot: {
      id:               'ot-1',
      name:             'Customer',
      primaryKeyColumn: 'id',
      titleColumn:      'name',
      properties:       [],
    },
    mappings: [],
    ...over,
  };
}

function row(
  id: string,
  direction: 'input' | 'output' | 'bidirectional' = 'input',
  strategy: MappingRowRuntime['mapping']['strategy'] = 'unmapped',
): MappingRowRuntime {
  return {
    id,
    field: { key: id, displayName: id, type: 'string', required: false, direction },
    mapping: { strategy } as MappingRowRuntime['mapping'],
  };
}

// ────────────────────────────────────────────────────────────────────
// REFLEXIVE IDENTITY
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — reflexive identity', () => {
  it('returns identical=true when a === b', () => {
    const c = baseContract();
    const d = diffContracts(c, c);
    expect(d.identical).toBe(true);
    expect(d.type.changed).toBe(false);
    expect(d.binding.changed).toBe(false);
    expect(d.ot.changed).toBe(false);
    expect(d.mappings).toEqual({ added: [], removed: [], changed: [] });
    expect(d.identityStrategy.changed).toBe(false);
    expect(d.roleAwareness.changed).toBe(false);
    expect(d.validations).toEqual({ added: [], removed: [], changed: [] });
    expect(d.inboundNormalization).toEqual({ added: [], removed: [], changed: [] });
  });

  it('returns identical=true when a and b are deeply equal but distinct objects', () => {
    const a = baseContract({ ref: { actionTypeId: 'at-1', versionId: 'ver-1', versionNumber: 1, hash: 'h' } });
    const b = baseContract({ ref: { actionTypeId: 'at-1', versionId: 'ver-2', versionNumber: 2, hash: 'h2' } });
    // Same semantics, only ref differs (which is excluded from diff).
    expect(diffContracts(a, b).identical).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────
// SCALAR FIELDS
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — type', () => {
  it('detects type change', () => {
    const a = baseContract({ type: 'inbound' });
    const b = baseContract({ type: 'outbound' });
    const d = diffContracts(a, b);
    expect(d.identical).toBe(false);
    expect(d.type).toEqual({ changed: true, from: 'inbound', to: 'outbound' });
  });
});

describe('diffContracts — binding', () => {
  it('detects service change', () => {
    const a = baseContract();
    const b = baseContract({ binding: { service: 'hubspot', resource: 'record', operation: 'getMany' } });
    const d = diffContracts(a, b);
    expect(d.binding.changed).toBe(true);
    if (d.binding.changed) {
      expect(d.binding.from.service).toBe('airtable');
      expect(d.binding.to.service).toBe('hubspot');
    }
  });

  it('detects operation change', () => {
    const a = baseContract();
    const b = baseContract({ binding: { service: 'airtable', resource: 'record', operation: 'create' } });
    const d = diffContracts(a, b);
    expect(d.binding.changed).toBe(true);
  });

  it('no change when binding equal field-by-field', () => {
    const a = baseContract();
    const b = baseContract({ binding: { service: 'airtable', resource: 'record', operation: 'getMany' } });
    expect(diffContracts(a, b).binding.changed).toBe(false);
  });
});

describe('diffContracts — ot', () => {
  it('detects ot id change', () => {
    const a = baseContract();
    const b = baseContract({
      ot: { id: 'ot-2', name: 'Order', primaryKeyColumn: null, titleColumn: null, properties: [] },
    });
    const d = diffContracts(a, b);
    expect(d.ot.changed).toBe(true);
    if (d.ot.changed) {
      expect(d.ot.from?.id).toBe('ot-1');
      expect(d.ot.to?.id).toBe('ot-2');
    }
  });

  it('detects ot null → present (governed → ontological)', () => {
    const a = baseContract({ ot: null, type: 'governed' });
    const b = baseContract({ type: 'inbound' });
    const d = diffContracts(a, b);
    expect(d.ot.changed).toBe(true);
    if (d.ot.changed) {
      expect(d.ot.from).toBeNull();
      expect(d.ot.to?.id).toBe('ot-1');
    }
  });

  it('detects ot present → null', () => {
    const a = baseContract();
    const b = baseContract({ ot: null, type: 'governed' });
    expect(diffContracts(a, b).ot.changed).toBe(true);
  });

  it('ignores ot.properties / non-id-name fields (reduced ref only)', () => {
    const a = baseContract();
    const b = baseContract({
      ot: {
        id:               'ot-1',
        name:             'Customer',
        primaryKeyColumn: 'id',
        titleColumn:      'displayName',  // changed
        properties:       [{ columnName: 'x', displayName: 'X', dataType: 'text', isPrimaryKey: false, isTitle: false }],
      },
    });
    expect(diffContracts(a, b).ot.changed).toBe(false);
  });
});

describe('diffContracts — identityStrategy', () => {
  it('detects undefined → defined', () => {
    const a = baseContract();
    const b = baseContract({ identityStrategy: { kind: 'field-match', fields: ['email'] } });
    const d = diffContracts(a, b);
    expect(d.identityStrategy.changed).toBe(true);
    if (d.identityStrategy.changed) {
      expect(d.identityStrategy.from).toBeUndefined();
      expect(d.identityStrategy.to?.kind).toBe('field-match');
    }
  });

  it('detects kind change', () => {
    const a = baseContract({ identityStrategy: { kind: 'external-id' } });
    const b = baseContract({ identityStrategy: { kind: 'field-match', fields: ['email'] } });
    expect(diffContracts(a, b).identityStrategy.changed).toBe(true);
  });

  it('no change when strategies are equal', () => {
    const a = baseContract({ identityStrategy: { kind: 'field-match', fields: ['email'] } });
    const b = baseContract({ identityStrategy: { kind: 'field-match', fields: ['email'] } });
    expect(diffContracts(a, b).identityStrategy.changed).toBe(false);
  });
});

describe('diffContracts — roleAwareness', () => {
  it('detects undefined → defined', () => {
    const a = baseContract();
    const b = baseContract({ roleAwareness: { identityField: 'email' } });
    expect(diffContracts(a, b).roleAwareness.changed).toBe(true);
  });

  it('detects field changes within role awareness', () => {
    const a = baseContract({ roleAwareness: { identityField: 'email' } });
    const b = baseContract({ roleAwareness: { identityField: 'phone' } });
    expect(diffContracts(a, b).roleAwareness.changed).toBe(true);
  });

  it('detects semanticRoles map changes', () => {
    const a = baseContract({ roleAwareness: { semanticRoles: { fld_1: 'email' } } });
    const b = baseContract({ roleAwareness: { semanticRoles: { fld_1: 'email', fld_2: 'phone' } } });
    expect(diffContracts(a, b).roleAwareness.changed).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────
// MAPPINGS COLLECTION
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — mappings', () => {
  it('detects added rows (in b, not in a)', () => {
    const a = baseContract({ mappings: [row('r1')] });
    const b = baseContract({ mappings: [row('r1'), row('r2')] });
    const d = diffContracts(a, b);
    expect(d.mappings.added).toHaveLength(1);
    expect(d.mappings.added[0].id).toBe('r2');
    expect(d.mappings.removed).toHaveLength(0);
    expect(d.mappings.changed).toHaveLength(0);
  });

  it('detects removed rows (in a, not in b)', () => {
    const a = baseContract({ mappings: [row('r1'), row('r2')] });
    const b = baseContract({ mappings: [row('r1')] });
    const d = diffContracts(a, b);
    expect(d.mappings.removed).toHaveLength(1);
    expect(d.mappings.removed[0].id).toBe('r2');
  });

  it('detects changed rows (same id, different content)', () => {
    const a = baseContract({ mappings: [row('r1', 'input', 'unmapped')] });
    const b = baseContract({ mappings: [row('r1', 'input', 'static')] });
    const d = diffContracts(a, b);
    expect(d.mappings.changed).toHaveLength(1);
    expect(d.mappings.changed[0].from.mapping.strategy).toBe('unmapped');
    expect(d.mappings.changed[0].to.mapping.strategy).toBe('static');
  });

  it('omits unchanged rows (same id, same content)', () => {
    const a = baseContract({ mappings: [row('r1'), row('r2')] });
    const b = baseContract({ mappings: [row('r1'), row('r2')] });
    const d = diffContracts(a, b);
    expect(d.mappings.added).toHaveLength(0);
    expect(d.mappings.removed).toHaveLength(0);
    expect(d.mappings.changed).toHaveLength(0);
  });

  it('handles all three operations simultaneously', () => {
    const a = baseContract({
      mappings: [row('r1'), row('r2', 'input', 'unmapped'), row('r3')],
    });
    const b = baseContract({
      mappings: [row('r1'), row('r2', 'input', 'direct'), row('r4')],
    });
    const d = diffContracts(a, b);
    expect(d.mappings.added.map(r => r.id)).toEqual(['r4']);
    expect(d.mappings.removed.map(r => r.id)).toEqual(['r3']);
    expect(d.mappings.changed.map(c => c.from.id)).toEqual(['r2']);
  });

  it('detects field metadata changes (direction, displayName)', () => {
    const a: MappingRowRuntime = {
      id: 'r1',
      field: { key: 'email', displayName: 'Email', type: 'string', required: false, direction: 'input' },
      mapping: { strategy: 'unmapped' },
    };
    const b: MappingRowRuntime = {
      ...a,
      field: { ...a.field, direction: 'bidirectional' },
    };
    const d = diffContracts(baseContract({ mappings: [a] }), baseContract({ mappings: [b] }));
    expect(d.mappings.changed).toHaveLength(1);
  });
});

// ────────────────────────────────────────────────────────────────────
// VALIDATIONS COLLECTION
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — validations', () => {
  const v = (property: string, rule: string, params: any = {}, severity: 'blocking' | 'warning' | 'info' = 'blocking') =>
    ({ property, rule, params, severity });

  it('detects added validations', () => {
    const a = baseContract();
    const b = baseContract({ validations: [v('email', 'pattern', { regex: '.+@.+' })] });
    const d = diffContracts(a, b);
    expect(d.validations.added).toHaveLength(1);
    expect(d.validations.added[0].property).toBe('email');
  });

  it('detects removed validations', () => {
    const a = baseContract({ validations: [v('email', 'pattern')] });
    const b = baseContract();
    expect(diffContracts(a, b).validations.removed).toHaveLength(1);
  });

  it('detects changed validations (same property+rule, different params)', () => {
    const a = baseContract({ validations: [v('email', 'pattern', { regex: '.+@.+' })] });
    const b = baseContract({ validations: [v('email', 'pattern', { regex: '^.+@.+$' })] });
    const d = diffContracts(a, b);
    expect(d.validations.changed).toHaveLength(1);
    expect(d.validations.changed[0].from.params).toEqual({ regex: '.+@.+' });
    expect(d.validations.changed[0].to.params).toEqual({ regex: '^.+@.+$' });
  });

  it('detects severity change as a content change', () => {
    const a = baseContract({ validations: [v('email', 'pattern', {}, 'blocking')] });
    const b = baseContract({ validations: [v('email', 'pattern', {}, 'warning')] });
    expect(diffContracts(a, b).validations.changed).toHaveLength(1);
  });

  it('treats different rule as different identity (added + removed, not changed)', () => {
    const a = baseContract({ validations: [v('email', 'pattern')] });
    const b = baseContract({ validations: [v('email', 'in', { values: ['a','b'] })] });
    const d = diffContracts(a, b);
    expect(d.validations.added).toHaveLength(1);
    expect(d.validations.removed).toHaveLength(1);
    expect(d.validations.changed).toHaveLength(0);
  });
});

// ────────────────────────────────────────────────────────────────────
// INBOUND NORMALIZATION COLLECTION
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — inboundNormalization', () => {
  const n = (field: string, operator: string, params: any = {}) =>
    ({ field, operator, params });

  it('detects added rules', () => {
    const a = baseContract();
    const b = baseContract({
      inboundNormalization: [n('created_at', 'dateFormat', { from: 'unix', to: 'iso' })],
    });
    expect(diffContracts(a, b).inboundNormalization.added).toHaveLength(1);
  });

  it('detects param changes within same (field, operator)', () => {
    const a = baseContract({ inboundNormalization: [n('created_at', 'dateFormat', { from: 'unix' })] });
    const b = baseContract({ inboundNormalization: [n('created_at', 'dateFormat', { from: 'epoch' })] });
    expect(diffContracts(a, b).inboundNormalization.changed).toHaveLength(1);
  });

  it('treats different operator as different identity', () => {
    const a = baseContract({ inboundNormalization: [n('name', 'trim')] });
    const b = baseContract({ inboundNormalization: [n('name', 'lowercase')] });
    const d = diffContracts(a, b);
    expect(d.inboundNormalization.added).toHaveLength(1);
    expect(d.inboundNormalization.removed).toHaveLength(1);
    expect(d.inboundNormalization.changed).toHaveLength(0);
  });

  it('supports multiple rules per field (chained ops)', () => {
    const a = baseContract({
      inboundNormalization: [n('name', 'trim'), n('name', 'lowercase')],
    });
    const b = baseContract({
      inboundNormalization: [n('name', 'trim')],
    });
    const d = diffContracts(a, b);
    expect(d.inboundNormalization.removed.map(r => r.operator)).toEqual(['lowercase']);
    expect(d.inboundNormalization.added).toHaveLength(0);
  });
});

// ────────────────────────────────────────────────────────────────────
// COMBINATORIAL
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — multi-category change', () => {
  it('detects changes across multiple categories simultaneously', () => {
    const a = baseContract({
      type: 'inbound',
      mappings: [row('r1')],
    });
    const b = baseContract({
      type: 'reciprocal',                              // type change
      binding: { service: 'airtable', resource: 'record', operation: 'upsert' }, // binding change
      mappings: [row('r1'), row('r2')],                // mapping added
      identityStrategy: { kind: 'field-match', fields: ['email'] }, // identity added
    });
    const d = diffContracts(a, b);
    expect(d.identical).toBe(false);
    expect(d.type.changed).toBe(true);
    expect(d.binding.changed).toBe(true);
    expect(d.mappings.added).toHaveLength(1);
    expect(d.identityStrategy.changed).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────
// SERVICE-AGNOSTIC
// ────────────────────────────────────────────────────────────────────

describe('diffContracts — service-agnostic', () => {
  it.each([
    ['airtable',    'record',      'getMany', 'create'],
    ['hubspot',     'contact',     'create',  'update'],
    ['salesforce',  'opportunity', 'getAll',  'upsert'],
    ['mongodb',     'document',    'find',    'insert'],
    ['woocommerce', 'order',       'create',  'getMany'],
  ])('handles operation change for %s.%s.%s → .%s', (service, resource, opA, opB) => {
    const a = baseContract({ binding: { service, resource, operation: opA } });
    const b = baseContract({ binding: { service, resource, operation: opB } });
    const d = diffContracts(a, b);
    expect(d.binding.changed).toBe(true);
  });
});
