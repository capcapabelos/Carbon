// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/excel.test.ts — Fase 14.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  EXCEL_OPERATIONS_PER_RESOURCE,
  EXCEL_RESOURCES,
  excelLocators,
  excelUIAdapter,
  validateExcelBody,
} from './excel';
import type {
  ExcelColumnDescriptor,
  ExcelSchemaData,
  HandshakeDraft,
  OutboundBinding,
} from '@/lib/handshake/types';
import { excelHandshakeAdapter } from '@/lib/handshake/adapters/excel';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('excelUIAdapter: auto-registration', () => {
  it('registers under service key "excel" on import', () => {
    expect(tryGetUIAdapter('excel')).toBe(excelUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('excel')).toBe(excelUIAdapter);
  });

  it('displayName is "Microsoft Excel 365"', () => {
    expect(excelUIAdapter.displayName).toBe('Microsoft Excel 365');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('excelUIAdapter: supported* introspection', () => {
  it('supportedResources returns [table] (Fase 14 baseline)', () => {
    expect(excelUIAdapter.supportedResources()).toEqual(['table']);
  });

  it('supportedOperations(table) → 3 ops', () => {
    expect(excelUIAdapter.supportedOperations('table')).toEqual([
      'addRow', 'getRows', 'lookup',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(excelUIAdapter.supportedOperations('worksheet')).toEqual([]);
    expect(excelUIAdapter.supportedOperations('workbook')).toEqual([]);
  });

  it('total ops = 3 (matches backend)', () => {
    let total = 0;
    for (const r of EXCEL_RESOURCES) {
      total += (EXCEL_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(3);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('excelUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(excelUIAdapter.actionProfile('worksheet', 'append')).toBeNull();
    expect(excelUIAdapter.actionProfile('workbook', 'getAll')).toBeNull();
  });

  it('returns null for governed/unsupported ops on table', () => {
    expect(excelUIAdapter.actionProfile('table', 'deleteRow')).toBeNull();
    expect(excelUIAdapter.actionProfile('table', 'getColumns')).toBeNull();
    expect(excelUIAdapter.actionProfile('table', 'getAll')).toBeNull();
    expect(excelUIAdapter.actionProfile('table', 'convertToRange')).toBeNull();
  });

  it('table:addRow → outbound + none + hasInbound:false', () => {
    const p = excelUIAdapter.actionProfile('table', 'addRow');
    expect(p).toMatchObject({
      service: 'excel', resource: 'table', operation: 'addRow',
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('index');
  });

  it('table:getRows → inbound batch insertOnly', () => {
    const p = excelUIAdapter.actionProfile('table', 'getRows');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    });
  });

  it('table:lookup → inbound + externalId', () => {
    const p = excelUIAdapter.actionProfile('table', 'lookup');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of EXCEL_RESOURCES) {
      for (const op of EXCEL_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = excelUIAdapter.actionProfile(resource, op);
        const be = excelHandshakeAdapter.actionProfile(resource, op);
        expect(ui).toBeTruthy();
        expect(ui!.contract).toBe(be.contract);
        expect(ui!.identityKind).toBe(be.identityKind);
        expect(ui!.hasOutbound).toBe(be.hasOutbound);
        expect(ui!.hasInbound).toBe(be.hasInbound);
        expect(ui!.batchInbound).toBe(be.batchInbound);
      }
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators
// ──────────────────────────────────────────────────────────────────

describe('excelLocators', () => {
  it('exports 2 locators: workbookId (root), tableName (parent: workbookId)', () => {
    expect(excelLocators).toHaveLength(2);
    expect(excelLocators[0]!.id).toBe('workbookId');
    expect(excelLocators[1]!.id).toBe('tableName');
  });

  it('workbookId is root locator (no parent)', () => {
    expect(excelLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('tableName has parent=workbookId', () => {
    expect(excelLocators[1]!.parentLocatorId).toBe('workbookId');
  });

  it('workbookId.buildFetchUrl encodes credentialId', () => {
    const url = excelLocators[0]!.buildFetchUrl({
      credentialId: 'abc/def',
      parentValues: {},
    });
    expect(url).toBe('/api/services/excel/workbooks?credentialId=abc%2Fdef');
  });

  it('tableName.buildFetchUrl returns null without parent value', () => {
    const url = excelLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('tableName.buildFetchUrl includes workbookId when parent is set', () => {
    const url = excelLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { workbookId: 'wb-1' },
    });
    expect(url).toBe('/api/services/excel/tables?credentialId=abc&workbookId=wb-1');
  });

  it('workbookId.parseResponse parses workbook list with relative time hint', () => {
    const recent = new Date(Date.now() - 30 * 60_000).toISOString();
    const opts = excelLocators[0]!.parseResponse({
      success: true,
      workbooks: [
        { id: 'a', name: 'Q1.xlsx', lastModifiedDateTime: recent },
        { id: 'b', name: 'Old.xlsx' },  // no lastModified
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.value).toBe('a');
    expect(opts[0]!.label).toContain('Q1.xlsx');
    expect(opts[0]!.label).toContain('ago');  // relative time
    expect(opts[1]!.label).toBe('Old.xlsx');  // no time suffix when missing
  });

  it('tableName.parseResponse uses Table name as both value and label', () => {
    const opts = excelLocators[1]!.parseResponse({
      success: true,
      tables: [
        { id: 't1', name: 'Customers', showHeaders: true },
        { id: 't2', name: 'Orders',    showHeaders: true },
      ],
    });
    expect(opts).toEqual([
      { value: 'Customers', label: 'Customers' },
      { value: 'Orders',    label: 'Orders' },
    ]);
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      excelLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      excelLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'workbooks' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<ExcelColumnDescriptor>): ExcelColumnDescriptor {
  return {
    id:            over.id ?? `c${over.index ?? 0}`,
    name:          over.name ?? 'Col',
    index:         over.index ?? 0,
    inferredType:  over.inferredType ?? 'string',
    nativeType:    over.nativeType ?? 'excel:string',
    observedCount: over.observedCount ?? 10,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'Email',
    serviceNativeType: over.serviceNativeType ?? 'excel:string',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'email' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<ExcelSchemaData>;
}): HandshakeDraft {
  const schemaData: ExcelSchemaData = {
    resource:    over.schemaData?.resource ?? over.resource ?? 'table',
    workbookId:  over.schemaData?.workbookId ?? 'wb-1',
    table: {
      id:          over.schemaData?.table?.id ?? 'tbl-1',
      name:        over.schemaData?.table?.name ?? 'Customers',
      showHeaders: over.schemaData?.table?.showHeaders ?? true,
      showTotals:  over.schemaData?.table?.showTotals ?? false,
    },
    columns: over.schemaData?.columns ?? [],
  };
  return {
    service:               'excel',
    resource:              over.resource ?? 'table',
    operation:             over.operation ?? 'addRow',
    contract:              over.contract ?? 'outbound',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'excel',
      version: 'v1.0',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for lookup
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 1: identity for lookup', () => {
  it('flags lookup without externalId identity', () => {
    const draft = makeDraft({ operation: 'lookup', identity: { kind: 'none' } });
    const issue = validateExcelBody(draft).find((i) => i.code === 'invalid_identity');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('externalId identity');
  });

  it('flags lookup with insertOnly identity', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'insertOnly' },
    });
    expect(validateExcelBody(draft).find((i) => i.code === 'invalid_identity'))
      .toBeTruthy();
  });

  it('passes lookup with externalId', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'email', serviceField: 'Email' },
      outbound: [
        makeBinding({
          serviceField: 'lookupColumn',
          source: { kind: 'static', value: 'Email', literalType: 'String' },
        }),
      ],
      schemaData: {
        columns: [makeColumn({ name: 'Email' })],
      },
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'invalid_identity'))
      .toHaveLength(0);
  });

  it('does not check identity for addRow / getRows', () => {
    const draftAdd = makeDraft({
      operation: 'addRow',
      identity: { kind: 'none' },
      outbound: [makeBinding({ serviceField: 'Email' })],
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
    });
    expect(validateExcelBody(draftAdd).filter((i) => i.code === 'invalid_identity'))
      .toHaveLength(0);

    const draftGet = makeDraft({
      operation: 'getRows',
      identity: { kind: 'insertOnly' },
    });
    expect(validateExcelBody(draftGet).filter((i) => i.code === 'invalid_identity'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: lookup needs lookupColumn binding + valid name
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 2: lookupColumn binding', () => {
  it('flags missing lookupColumn binding on lookup', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'x', serviceField: 'Email' },
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('lookupColumn'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('flags lookupColumn static value not in snapshot columns', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'x', serviceField: 'Phantom' },
      outbound: [
        makeBinding({
          serviceField: 'lookupColumn',
          source: { kind: 'static', value: 'Phantom', literalType: 'String' },
        }),
      ],
      schemaData: {
        columns: [
          makeColumn({ name: 'Email' }),
          makeColumn({ name: 'FirstName', index: 1 }),
        ],
      },
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes("'Phantom' not found"),
    );
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('Email');
    expect(issue?.message).toContain('FirstName');
  });

  it('passes lookupColumn when value matches snapshot column', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'x', serviceField: 'Email' },
      outbound: [
        makeBinding({
          serviceField: 'lookupColumn',
          source: { kind: 'static', value: 'Email', literalType: 'String' },
        }),
      ],
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'invalid_binding_source'))
      .toHaveLength(0);
  });

  it('skips column existence check when lookupColumn source is non-static', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'x', serviceField: 'X' },
      outbound: [
        makeBinding({
          serviceField: 'lookupColumn',
          source: { kind: 'property', otProperty: 'lookupCol' },
        }),
      ],
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'invalid_binding_source'))
      .toHaveLength(0);
  });

  it('skips column existence check when columns empty (test stubs)', () => {
    const draft = makeDraft({
      operation: 'lookup',
      identity: { kind: 'externalId', otProperty: 'x', serviceField: 'X' },
      outbound: [
        makeBinding({
          serviceField: 'lookupColumn',
          source: { kind: 'static', value: 'Anything', literalType: 'String' },
        }),
      ],
      schemaData: { columns: [] },
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'invalid_binding_source'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: read-only field rejection (formula/error)
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 3: read-only fields', () => {
  it('flags formula column in outbound (error)', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [
          makeColumn({ name: 'Total', inferredType: 'formula', nativeType: 'excel:formula' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Total', serviceNativeType: 'excel:formula' })],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('formula'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('warns about error column in outbound', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [
          makeColumn({ name: 'Lookup', inferredType: 'error', nativeType: 'excel:error' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Lookup', serviceNativeType: 'excel:error' })],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('error values'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('passes string/number/boolean column outbound', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [
          makeColumn({ name: 'Email', inferredType: 'string' }),
          makeColumn({ name: 'Age', index: 1, inferredType: 'number', nativeType: 'excel:number' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'Email' }),
        makeBinding({ serviceField: 'Age', serviceNativeType: 'excel:number' }),
      ],
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'invalid_binding_source'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 4: drift detection', () => {
  it('warns when outbound binds column not in snapshot', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
      outbound: [makeBinding({ serviceField: 'Phantom' })],
    });
    const issue = validateExcelBody(draft).find((i) => i.code === 'unknown_service_field');
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toContain("'Phantom'");
  });

  it('does not warn for system fields (workbookId, lookupColumn, etc.)', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
      outbound: [
        makeBinding({ serviceField: 'workbookId', serviceNativeType: 'excel:workbookId' }),
        makeBinding({ serviceField: 'tableName', serviceNativeType: 'excel:tableName' }),
        makeBinding({ serviceField: 'limit', serviceNativeType: 'excel:limit' }),
        makeBinding({ serviceField: 'lookupColumn', serviceNativeType: 'excel:lookupColumn' }),
        makeBinding({ serviceField: 'driveId', serviceNativeType: 'excel:driveId' }),
        makeBinding({ serviceField: 'Email' }),
      ],
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });

  it('does not run when columns empty (no snapshot to compare)', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [] },
      outbound: [makeBinding({ serviceField: 'anything' })],
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: addRow non-empty bindings
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 5: addRow empty row warning', () => {
  it('warns when addRow has no column bindings', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
      outbound: [
        makeBinding({ serviceField: 'workbookId', serviceNativeType: 'excel:workbookId' }),
        makeBinding({ serviceField: 'tableName', serviceNativeType: 'excel:tableName' }),
      ],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('empty row'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('passes addRow with at least one column binding', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
      outbound: [makeBinding({ serviceField: 'Email' })],
    });
    expect(validateExcelBody(draft).filter((i) => i.message.includes('empty row')))
      .toHaveLength(0);
  });

  it('skips when no columns in snapshot (test stubs)', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: { columns: [] },
      outbound: [],
    });
    expect(validateExcelBody(draft).filter((i) => i.message.includes('empty row')))
      .toHaveLength(0);
  });

  it('does not warn for getRows / lookup', () => {
    const draftGet = makeDraft({
      operation: 'getRows',
      identity: { kind: 'insertOnly' },
      schemaData: { columns: [makeColumn({ name: 'Email' })] },
      outbound: [],
    });
    expect(validateExcelBody(draftGet).filter((i) => i.message.includes('empty row')))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: low-coverage / mixed / empty column warnings
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — Rule 6: low coverage / mixed / empty', () => {
  it('warns about empty-sample column', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [makeColumn({
          name: 'Notes', inferredType: 'empty', observedCount: 0,
        })],
      },
      outbound: [makeBinding({ serviceField: 'Notes' })],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'type_mismatch' && i.message.includes('no sample values'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('warns about mixed-type column', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [makeColumn({
          name: 'Mixed', inferredType: 'mixed', observedCount: 5,
        })],
      },
      outbound: [makeBinding({ serviceField: 'Mixed' })],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'type_mismatch' && i.message.includes('mixed types'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('warns about low-coverage column (<3 observed)', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [makeColumn({
          name: 'Sparse', inferredType: 'string', observedCount: 1,
        })],
      },
      outbound: [makeBinding({ serviceField: 'Sparse' })],
    });
    const issue = validateExcelBody(draft).find((i) =>
      i.code === 'type_mismatch' && i.message.includes('low sample coverage'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('does not warn for high-coverage column', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [makeColumn({
          name: 'Dense', inferredType: 'string', observedCount: 50,
        })],
      },
      outbound: [makeBinding({ serviceField: 'Dense' })],
    });
    expect(validateExcelBody(draft).filter((i) => i.code === 'type_mismatch'))
      .toHaveLength(0);
  });

  it('does not warn when binding does not target a snapshot column', () => {
    const draft = makeDraft({
      operation: 'addRow',
      schemaData: {
        columns: [makeColumn({
          name: 'Email', inferredType: 'string', observedCount: 10,
        })],
      },
      outbound: [makeBinding({ serviceField: 'Phantom' })],
    });
    // Drift warning yes; coverage warning no
    expect(validateExcelBody(draft).filter((i) => i.code === 'type_mismatch'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — opt-out / sanity
// ──────────────────────────────────────────────────────────────────

describe('validateExcelBody — opt-out / sanity', () => {
  it('returns [] for unsupported ops (deleteRow, getColumns, etc.)', () => {
    const draft = makeDraft({ operation: 'deleteRow' });
    expect(validateExcelBody(draft)).toEqual([]);
  });

  it('handles missing serviceSchemaSnapshot gracefully', () => {
    const draft = {
      service: 'excel',
      resource: 'table',
      operation: 'addRow',
      contract: 'outbound',
      identity: { kind: 'none' },
      outbound: [],
      inbound: [],
    } as unknown as HandshakeDraft;
    expect(Array.isArray(validateExcelBody(draft))).toBe(true);
  });
});
