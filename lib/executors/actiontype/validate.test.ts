// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/validate.test.ts — Fase 8.4
//
// Cubre validateActionType con los 4 contratos. El validator consulta
// contractBehavior para decidir qué checks aplican. Tests aseguran:
//   · stepped no exige OT
//   · outbound no exige PK mapping
//   · inbound no exige required-input mapping
//   · reciprocal sigue siendo el más estricto (= comportamiento Fase 0-7)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { validateActionType } from './validate';
import type {
  ActionTypeRecord,
  ConnectorConfig,
  Contract,
  LoadedActionType,
  MappingRowRuntime,
  OtSchema,
} from './types';

// ─── Factory de LoadedActionType mínimo ──────────────────────────────

function makeOt(overrides: Partial<OtSchema> = {}): OtSchema {
  return {
    id:   'ot-1',
    name: 'Contact',
    primaryKeyColumn: 'email',
    titleColumn:      'name',
    properties: [
      { columnName: 'email', displayName: 'Email', dataType: 'text', isPrimaryKey: true, isTitle: false },
      { columnName: 'name',  displayName: 'Name',  dataType: 'text', isPrimaryKey: false, isTitle: true  },
    ],
    ...overrides,
  };
}

function makeRow(partial: Partial<MappingRowRuntime> & {
  key?: string;
  direction?: 'input' | 'output' | 'bidirectional';
  required?: boolean;
  strategy?: string;
  propertyColumn?: string;
}): MappingRowRuntime {
  const key = partial.key ?? 'f1';
  const direction = partial.direction ?? 'input';
  const required = partial.required ?? false;
  const strategy = (partial.strategy ?? 'unmapped') as any;
  const propertyColumn = partial.propertyColumn ?? 'email';

  return {
    id: `row-${key}`,
    field: {
      key,
      displayName: key,
      type: 'text',
      required,
      direction,
    },
    mapping: strategy === 'unmapped'
      ? { strategy: 'unmapped' }
      : { strategy, propertyColumn, propertyDisplayName: propertyColumn } as any,
  };
}

function makeLoaded(input: {
  contract:        Contract;
  ot?:             OtSchema | null;
  rows?:           MappingRowRuntime[];
  operation?:      string;
  persistToOntology?: boolean;
}): LoadedActionType {
  const operation = input.operation ?? 'get';
  const config: ConnectorConfig = {
    service:         'airtable',
    resource:        'table',
    operation,
    sourceNodeName:  'Airtable',
    mapping:         { rows: input.rows ?? [] },
    persistToOntology: input.persistToOntology ?? true,
    contract:        input.contract,
  };
  const record: ActionTypeRecord = {
    id: 'at-1',
    workspace_id: 'ws-1',
    kind: 'connector',
    operation,
    target_object_type_id: input.ot?.id ?? null,
    name: 'Test',
    description: '',
    icon: '',
    color: '',
    status: 'active',
    config: {},
    submission: {},
    metadata: {},
    contract: input.contract,
  };
  const direction = operation === 'get' ? 'read' : 'write';
  return {
    record,
    version: null,
    config,
    ot: input.ot === undefined ? makeOt() : input.ot,
    direction,
    contract: input.contract,
  };
}

// ─── Tests ──────────────────────────────────────────────────────────

describe('validateActionType — reciprocal (Q1, strictest)', () => {
  it('passes with OT + PK mapping + required inputs mapped', () => {
    const r = validateActionType(makeLoaded({
      contract: 'reciprocal',
      rows: [
        makeRow({ key: 'id', direction: 'output', strategy: 'direct', propertyColumn: 'email' }),
      ],
    }));
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('fails when OT is missing', () => {
    const r = validateActionType(makeLoaded({ contract: 'reciprocal', ot: null }));
    expect(r.ok).toBe(false);
    expect(r.errors[0].code).toBe('missing_ot');
  });

  it('fails when PK mapping is absent', () => {
    const r = validateActionType(makeLoaded({
      contract: 'reciprocal',
      rows: [
        // Output row but NOT mapped to primary key
        makeRow({ key: 'x', direction: 'output', strategy: 'direct', propertyColumn: 'name' }),
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.code === 'missing_pk_mapping')).toBe(true);
  });

  it('fails when required input is unmapped', () => {
    const r = validateActionType(makeLoaded({
      contract: 'reciprocal',
      rows: [
        makeRow({ key: 'email', direction: 'output', strategy: 'direct', propertyColumn: 'email' }),
        makeRow({ key: 'reqField', direction: 'input', required: true, strategy: 'unmapped' }),
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.code === 'missing_required_input')).toBe(true);
  });
});

describe('validateActionType — inbound (Q3, no input map required)', () => {
  it('passes without input mapping but with PK mapping', () => {
    const r = validateActionType(makeLoaded({
      contract: 'inbound',
      rows: [
        makeRow({ key: 'email', direction: 'output', strategy: 'direct', propertyColumn: 'email' }),
        // Required input unmapped → would fail in reciprocal; but inbound skips the check
        makeRow({ key: 'reqField', direction: 'input', required: true, strategy: 'unmapped' }),
      ],
    }));
    expect(r.ok).toBe(true);
  });

  it('still requires PK mapping (service→OT sync needs upsert identity)', () => {
    const r = validateActionType(makeLoaded({
      contract: 'inbound',
      rows: [
        makeRow({ key: 'x', direction: 'output', strategy: 'direct', propertyColumn: 'name' }),
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.code === 'missing_pk_mapping')).toBe(true);
  });

  it('still requires OT', () => {
    const r = validateActionType(makeLoaded({ contract: 'inbound', ot: null }));
    expect(r.ok).toBe(false);
    expect(r.errors[0].code).toBe('missing_ot');
  });
});

describe('validateActionType — outbound (Q2, no PK, no output map)', () => {
  it('passes without PK mapping or output rows', () => {
    const r = validateActionType(makeLoaded({
      contract: 'outbound',
      operation: 'create',
      rows: [
        makeRow({ key: 'email', direction: 'input', required: true, strategy: 'direct', propertyColumn: 'email' }),
      ],
    }));
    expect(r.ok).toBe(true);
  });

  it('still requires OT (OT dicta la acción)', () => {
    const r = validateActionType(makeLoaded({ contract: 'outbound', ot: null }));
    expect(r.ok).toBe(false);
    expect(r.errors[0].code).toBe('missing_ot');
  });

  it('still requires required input mapping', () => {
    const r = validateActionType(makeLoaded({
      contract: 'outbound',
      operation: 'create',
      rows: [
        makeRow({ key: 'reqField', direction: 'input', required: true, strategy: 'unmapped' }),
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.code === 'missing_required_input')).toBe(true);
  });
});

describe('validateActionType — stepped (Q4, workflow-scoped)', () => {
  it('passes with NO OT', () => {
    const r = validateActionType(makeLoaded({
      contract: 'stepped',
      ot: null,
      rows: [
        makeRow({ key: 'packageName', direction: 'input', strategy: 'computed' } as any),
      ],
    }));
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('does not require PK mapping (no sync-back)', () => {
    const r = validateActionType(makeLoaded({
      contract: 'stepped',
      ot: null,
    }));
    expect(r.ok).toBe(true);
  });

  it('does not raise unknown_property warning when ot is null', () => {
    const r = validateActionType(makeLoaded({
      contract: 'stepped',
      ot: null,
      // Would normally raise warning — but without ot the check is skipped
      rows: [
        makeRow({ key: 'x', direction: 'input', strategy: 'direct', propertyColumn: 'bogus_column' }),
      ],
    }));
    expect(r.warnings).toEqual([]);
  });

  it('still enforces required-input check (stepped needs input params)', () => {
    const r = validateActionType(makeLoaded({
      contract: 'stepped',
      ot: null,
      rows: [
        makeRow({ key: 'reqField', direction: 'input', required: true, strategy: 'unmapped' }),
      ],
    }));
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.code === 'missing_required_input')).toBe(true);
  });
});

describe('validateActionType — warnings (unknown OT columns)', () => {
  it('emits warning for direct mapping to unknown column', () => {
    const r = validateActionType(makeLoaded({
      contract: 'reciprocal',
      rows: [
        makeRow({ key: 'email', direction: 'output', strategy: 'direct', propertyColumn: 'email' }),
        makeRow({ key: 'bogus', direction: 'output', strategy: 'direct', propertyColumn: 'does_not_exist' }),
      ],
    }));
    // Still ok (warnings don't fail), but warning should be present
    expect(r.ok).toBe(true);
    expect(r.warnings.some(w => w.code === 'unknown_property')).toBe(true);
  });
});
