// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/googleSheets.test.ts — Fase 10.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  GOOGLE_SHEETS_OPERATIONS,
  columnIndexToLetter,
  googleSheetsLocators,
  googleSheetsUIAdapter,
  validateGoogleSheetsBody,
} from './googleSheets';
import type {
  GoogleSheetsSchemaData,
  HandshakeDraft,
  OutboundBinding,
} from '@/lib/handshake/types';
import { googleSheetsHandshakeAdapter } from '@/lib/handshake/adapters/googleSheets';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsUIAdapter: auto-registration', () => {
  it('registers under service key "googlesheets" on import', () => {
    expect(tryGetUIAdapter('googlesheets')).toBe(googleSheetsUIAdapter);
  });

  it('getUIAdapter("googlesheets") returns the same adapter instance', () => {
    expect(getUIAdapter('googlesheets')).toBe(googleSheetsUIAdapter);
  });

  it('adapter has displayName "Google Sheets"', () => {
    expect(googleSheetsUIAdapter.displayName).toBe('Google Sheets');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsUIAdapter: supported* introspection', () => {
  it('supportedResources returns ["sheet"]', () => {
    expect(googleSheetsUIAdapter.supportedResources()).toEqual(['sheet']);
  });

  it('supportedOperations(sheet) returns the 4 handshake-driven ops', () => {
    expect(googleSheetsUIAdapter.supportedOperations('sheet')).toEqual([
      'read', 'append', 'appendOrUpdate', 'update',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(googleSheetsUIAdapter.supportedOperations('document')).toEqual([]);
    expect(googleSheetsUIAdapter.supportedOperations('record')).toEqual([]);
  });

  it('GOOGLE_SHEETS_OPERATIONS has length 4', () => {
    expect(GOOGLE_SHEETS_OPERATIONS).toHaveLength(4);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(googleSheetsUIAdapter.actionProfile('document', 'create')).toBeNull();
    expect(googleSheetsUIAdapter.actionProfile('record', 'read')).toBeNull();
  });

  it('returns null for governed/unsupported operations', () => {
    expect(googleSheetsUIAdapter.actionProfile('sheet', 'create')).toBeNull();
    expect(googleSheetsUIAdapter.actionProfile('sheet', 'delete')).toBeNull();
    expect(googleSheetsUIAdapter.actionProfile('sheet', 'clear')).toBeNull();
    expect(googleSheetsUIAdapter.actionProfile('sheet', 'remove')).toBeNull();
  });

  it('read: inbound batch + insertOnly', () => {
    const p = googleSheetsUIAdapter.actionProfile('sheet', 'read');
    expect(p).toMatchObject({
      service: 'googlesheets', resource: 'sheet', operation: 'read',
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    });
  });

  it('append: outbound + none', () => {
    const p = googleSheetsUIAdapter.actionProfile('sheet', 'append');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
  });

  it('appendOrUpdate: reciprocal + fieldMatch', () => {
    const p = googleSheetsUIAdapter.actionProfile('sheet', 'appendOrUpdate');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: true,
    });
  });

  it('update: outbound + externalId', () => {
    const p = googleSheetsUIAdapter.actionProfile('sheet', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsUIAdapter: parity with backend HandshakeServiceAdapter', () => {
  it.each(['read', 'append', 'appendOrUpdate', 'update'])(
    '%s: contract / identity / batch flags match backend',
    (operation) => {
      const ui = googleSheetsUIAdapter.actionProfile('sheet', operation)!;
      const be = googleSheetsHandshakeAdapter.actionProfile('sheet', operation);
      expect(ui.contract).toBe(be.contract);
      expect(ui.needsIdentity).toBe(be.needsIdentity);
      expect(ui.identityKind).toBe(be.identityKind);
      expect(ui.hasOutbound).toBe(be.hasOutbound);
      expect(ui.hasInbound).toBe(be.hasInbound);
      expect(ui.batchInbound).toBe(be.batchInbound);
    },
  );
});

// ──────────────────────────────────────────────────────────────────
// columnIndexToLetter
// ──────────────────────────────────────────────────────────────────

describe('columnIndexToLetter', () => {
  it.each([
    [0,   'A'],
    [1,   'B'],
    [25,  'Z'],
    [26,  'AA'],
    [27,  'AB'],
    [51,  'AZ'],
    [52,  'BA'],
    [701, 'ZZ'],
    [702, 'AAA'],
  ])('idx=%d → %s', (idx, letter) => {
    expect(columnIndexToLetter(idx)).toBe(letter);
  });

  it('returns "" for negative or non-integer', () => {
    expect(columnIndexToLetter(-1)).toBe('');
    expect(columnIndexToLetter(1.5)).toBe('');
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — shape
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsLocators: shape', () => {
  it('exposes 2 locators: spreadsheet → sheet', () => {
    expect(googleSheetsLocators).toHaveLength(2);
    expect(googleSheetsLocators.map((l) => l.id)).toEqual(['spreadsheetId', 'sheetTitle']);
  });

  it('spreadsheetId is root (no parent)', () => {
    expect(googleSheetsLocators[0].parentLocatorId).toBeUndefined();
  });

  it('sheetTitle depends on spreadsheetId', () => {
    expect(googleSheetsLocators[1].parentLocatorId).toBe('spreadsheetId');
  });

  it('every locator has label and placeholder', () => {
    for (const loc of googleSheetsLocators) {
      expect(loc.label).toBeTruthy();
      expect(loc.placeholder).toBeTruthy();
    }
  });

  it('adapter exposes locators on the contract', () => {
    expect(googleSheetsUIAdapter.locators).toBe(googleSheetsLocators);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — buildFetchUrl
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsLocators: buildFetchUrl', () => {
  const sp = googleSheetsLocators[0];
  const sh = googleSheetsLocators[1];

  it('spreadsheetId URL embeds credentialId', () => {
    expect(sp.buildFetchUrl({ credentialId: 'cred-1', parentValues: {} }))
      .toBe('/api/services/googleSheets/spreadsheets?credentialId=cred-1');
  });

  it('spreadsheetId URL encodes credentialId', () => {
    expect(sp.buildFetchUrl({ credentialId: 'cred with space', parentValues: {} }))
      .toBe('/api/services/googleSheets/spreadsheets?credentialId=cred%20with%20space');
  });

  it('sheetTitle URL embeds credentialId + spreadsheetId', () => {
    const url = sh.buildFetchUrl({
      credentialId: 'cred-1',
      parentValues: { spreadsheetId: 'sp-a' },
    });
    expect(url).toBe(
      '/api/services/googleSheets/sheets?credentialId=cred-1&spreadsheetId=sp-a',
    );
  });

  it('sheetTitle returns null when spreadsheetId missing', () => {
    expect(sh.buildFetchUrl({ credentialId: 'c', parentValues: {} })).toBeNull();
  });

  it('encodes path components with special chars', () => {
    const url = sh.buildFetchUrl({
      credentialId: 'c',
      parentValues: { spreadsheetId: 'sp/with-slash' },
    });
    expect(url).toContain('spreadsheetId=sp%2Fwith-slash');
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — parseResponse
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsLocators: parseResponse', () => {
  const sp = googleSheetsLocators[0];
  const sh = googleSheetsLocators[1];

  it('spreadsheetId surfaces modifiedTime YYYY-MM-DD in label', () => {
    const opts = sp.parseResponse({
      success: true,
      spreadsheets: [
        { id: 'sp-a', name: 'CRM Tracker',  modifiedTime: '2026-04-27T10:00:00Z' },
        { id: 'sp-b', name: 'Inventory',    modifiedTime: '2026-04-26T08:30:00Z' },
        { id: 'sp-c', name: 'No Date' },
      ],
    });
    expect(opts).toEqual([
      { value: 'sp-a', label: 'CRM Tracker · modified 2026-04-27' },
      { value: 'sp-b', label: 'Inventory · modified 2026-04-26' },
      { value: 'sp-c', label: 'No Date' },
    ]);
  });

  it('spreadsheetId throws on success=false', () => {
    expect(() => sp.parseResponse({ success: false, error: 'denied' }))
      .toThrow('denied');
  });

  it('spreadsheetId throws on missing spreadsheets array', () => {
    expect(() => sp.parseResponse({ success: true }))
      .toThrow(/missing 'spreadsheets' array/);
  });

  it('spreadsheetId throws on null/non-object', () => {
    expect(() => sp.parseResponse(null)).toThrow(/Empty response/);
    expect(() => sp.parseResponse('garbage')).toThrow(/Empty response/);
  });

  it('sheetTitle filters to GRID + adds rowCount sufijo', () => {
    const opts = sh.parseResponse({
      success: true,
      sheets: [
        { id: 0, title: 'Customers', type: 'GRID',    rowCount: 1000 },
        { id: 1, title: 'Orders',    type: 'GRID',    rowCount: 5000 },
        { id: 2, title: 'Chart',     type: 'OBJECT' },        // filtered out
        { id: 3, title: 'Mystery',   type: 'UNKNOWN' },        // filtered out
        { id: 4, title: 'Empty',     type: 'GRID' },           // no rowCount
      ],
    });
    expect(opts).toEqual([
      { value: 'Customers', label: 'Customers · 1000 rows' },
      { value: 'Orders',    label: 'Orders · 5000 rows' },
      { value: 'Empty',     label: 'Empty' },
    ]);
  });

  it('sheetTitle uses title as VALUE (matches discovery params)', () => {
    const opts = sh.parseResponse({
      success: true,
      sheets: [{ id: 99, title: 'Customers', type: 'GRID' }],
    });
    expect(opts[0].value).toBe('Customers'); // not the numeric id
  });

  it('sheetTitle throws on success=false', () => {
    expect(() => sh.parseResponse({ success: false, error: 'no perms' }))
      .toThrow('no perms');
  });
});

// ──────────────────────────────────────────────────────────────────
// React slots
// ──────────────────────────────────────────────────────────────────

describe('googleSheetsUIAdapter: React slots', () => {
  it('exposes FieldDescriptor', () => {
    expect(typeof googleSheetsUIAdapter.FieldDescriptor).toBe('function');
  });

  it('does NOT expose NativeTypeConfig (Sheets cells son atómicos)', () => {
    expect(googleSheetsUIAdapter.NativeTypeConfig).toBeUndefined();
  });

  it('does NOT expose ResourceLocator (uses declarative locators)', () => {
    expect(googleSheetsUIAdapter.ResourceLocator).toBeUndefined();
  });

  it('exposes validateBody', () => {
    expect(typeof googleSheetsUIAdapter.validateBody).toBe('function');
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 10.5
// ──────────────────────────────────────────────────────────────────

function makeOutbound(serviceField: string, id?: string): OutboundBinding {
  return {
    id:                id ?? `ob_${serviceField}`,
    handshakeId:       'hs_test',
    serviceField,
    serviceNativeType: `googlesheets:${serviceField === 'matchColumn' ? 'string' : 'string'}`,
    required:          false,
    source:            { kind: 'static', value: '', literalType: 'String' },
    sortOrder:         0,
  };
}

function makeDraft(overrides: {
  operation?:  string;
  identity?:   HandshakeDraft['identity'];
  outbound?:   OutboundBinding[];
  schemaData?: GoogleSheetsSchemaData | null;
} = {}): HandshakeDraft {
  const defaultSchema: GoogleSheetsSchemaData = {
    spreadsheet: { id: 'sp-a', name: 'CRM Tracker' },
    sheet:       { id: 0, title: 'Customers', rowCount: 100, columnCount: 4 },
    headerRow:   1,
    fields: [
      { name: 'name',       position: 0, nativeType: 'googlesheets:string',  observedCount: 5 },
      { name: 'age',        position: 1, nativeType: 'googlesheets:number',  observedCount: 5 },
      { name: 'active',     position: 2, nativeType: 'googlesheets:boolean', observedCount: 5 },
      { name: 'created_at', position: 3, nativeType: 'googlesheets:date',    observedCount: 5 },
    ],
  };
  const schema = overrides.schemaData === null
    ? null
    : overrides.schemaData ?? defaultSchema;

  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:    'inbound',
    service:     'googlesheets',
    resource:    'sheet',
    operation:   overrides.operation ?? 'read',
    identity:    overrides.identity ?? { kind: 'insertOnly' },
    outbound:    overrides.outbound ?? [],
    inbound:     [],
    policies:    {},
    serviceSchemaSnapshot: {
      service:      'googlesheets',
      version:      'v4',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData:  schema as any,
    },
  };
}

// ── Out-of-scope operations ─────────────────────────────────────────

describe('validateGoogleSheetsBody — out of scope', () => {
  it('returns [] for non-handshake operations', () => {
    expect(validateGoogleSheetsBody(makeDraft({ operation: 'create' }))).toEqual([]);
    expect(validateGoogleSheetsBody(makeDraft({ operation: 'clear' }))).toEqual([]);
    expect(validateGoogleSheetsBody(makeDraft({ operation: 'remove' }))).toEqual([]);
  });
});

// ── Drift detection ─────────────────────────────────────────────────

describe('validateGoogleSheetsBody — drift detection', () => {
  it('warns when outbound binding references column not in snapshot', () => {
    const draft = makeDraft({
      operation: 'append',
      outbound: [
        makeOutbound('name'),
        makeOutbound('phantom_column'), // not in snapshot
      ],
    });
    const issues = validateGoogleSheetsBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(1);
    expect(drift[0].severity).toBe('warning');
    expect(drift[0].message).toContain('phantom_column');
    expect(drift[0].message).toContain('Customers');
  });

  it('does NOT warn for system field bindings (range, headerRow, etc.)', () => {
    const draft = makeDraft({
      operation: 'read',
      outbound: [
        makeOutbound('range'),
        makeOutbound('headerRow'),
        makeOutbound('valueRenderOption'),
      ],
    });
    const issues = validateGoogleSheetsBody(draft);
    expect(issues.filter((i) => i.code === 'unknown_service_field')).toEqual([]);
  });

  it('does NOT warn when snapshot.fields is empty (pre-discovery)', () => {
    const draft = makeDraft({
      operation: 'append',
      outbound: [makeOutbound('anything')],
      schemaData: {
        spreadsheet: { id: 'sp', name: 'X' },
        sheet:       { id: 0, title: 'Empty' },
        headerRow:   1,
        fields:      [],
      },
    });
    const issues = validateGoogleSheetsBody(draft);
    expect(issues.filter((i) => i.code === 'unknown_service_field')).toEqual([]);
  });

  it('warns once per drifted binding', () => {
    const draft = makeDraft({
      operation: 'append',
      outbound: [
        makeOutbound('name'),
        makeOutbound('phantom_a'),
        makeOutbound('phantom_b'),
      ],
    });
    const issues = validateGoogleSheetsBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(2);
  });
});

// NOTE: A1 cell notation regex check NO vive en validateBody — el draft
// Identity solo expone otProperty/serviceField, no el value resuelto.
// El check vive en el backend adapter `assembleRequest` (runtime check
// con ResolvedIdentity.value). Tests del A1 check viven en
// `lib/handshake/adapters/googleSheets.test.ts`.

// ── appendOrUpdate: arity + merge key column ────────────────────────

describe('validateGoogleSheetsBody — appendOrUpdate identity', () => {
  it('returns ERROR when mergeKeys is empty', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  { kind: 'fieldMatch', mergeKeys: [] },
    });
    const errors = validateGoogleSheetsBody(draft).filter((i) => i.severity === 'error');
    expect(errors[0].message).toMatch(/exactly 1 merge key/);
    expect(errors[0].message).toMatch(/Add 1 to match/);
  });

  it('returns ERROR when mergeKeys has 2+', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [
          { outboundBindingId: 'ob_a', priority: 0 },
          { outboundBindingId: 'ob_b', priority: 1 },
        ],
      },
    });
    const errors = validateGoogleSheetsBody(draft).filter((i) => i.severity === 'error');
    expect(errors[0].message).toMatch(/got 2/);
    expect(errors[0].message).toMatch(/Remove 1 to match/);
  });

  it('returns ERROR when merge key column not in snapshot', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_phantom', priority: 0 }],
      },
      outbound: [
        { ...makeOutbound('phantom_column'), id: 'ob_phantom' },
      ],
    });
    const errors = validateGoogleSheetsBody(draft).filter((i) => i.severity === 'error');
    const issue = errors.find((e) => e.code === 'missing_outbound_for_merge_key');
    expect(issue).toBeDefined();
    expect(issue!.message).toContain('phantom_column');
    expect(issue!.message).toContain('Customers');
  });

  it('accepts arity=1 with valid column', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_name', priority: 0 }],
      },
      outbound: [{ ...makeOutbound('name'), id: 'ob_name' }],
    });
    const errors = validateGoogleSheetsBody(draft).filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });
});

// ── update: unbound columns warning ─────────────────────────────────

describe('validateGoogleSheetsBody — update unbound columns', () => {
  it('warns when 1 column is unbound', () => {
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      // Only 3 of 4 columns bound
      outbound: [makeOutbound('name'), makeOutbound('age'), makeOutbound('active')],
    });
    const warnings = validateGoogleSheetsBody(draft).filter((i) => i.severity === 'warning');
    const unbound = warnings.find((w) => w.message.includes('unbound'));
    expect(unbound).toBeDefined();
    expect(unbound!.message).toContain('1 unbound column');
    expect(unbound!.message).toContain("'created_at'");
  });

  it('warns with sample + count when many unbound', () => {
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      outbound:  [makeOutbound('name')], // 3 of 4 unbound
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.message.includes('unbound'),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('3 unbound columns');
    expect(warnings[0].message).toContain("'age'");
    expect(warnings[0].message).toContain("'active'");
    expect(warnings[0].message).toContain("'created_at'");
  });

  it('warns with truncated +N more when >3 unbound', () => {
    const fields = [];
    for (let i = 0; i < 8; i++) {
      fields.push({
        name: `col_${i}`, position: i,
        nativeType: 'googlesheets:string', observedCount: 1,
      });
    }
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      outbound:  [makeOutbound('col_0')], // 7 of 8 unbound
      schemaData: {
        spreadsheet: { id: 'sp', name: 'X' },
        sheet:       { id: 0, title: 'Wide' },
        headerRow:   1,
        fields,
      },
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.message.includes('unbound'),
    );
    expect(warnings[0].message).toContain('7 unbound columns');
    expect(warnings[0].message).toContain('+4 more');
  });

  it('NO warning when all columns bound', () => {
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      outbound: [
        makeOutbound('name'), makeOutbound('age'),
        makeOutbound('active'), makeOutbound('created_at'),
      ],
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.message.includes('unbound'),
    );
    expect(warnings).toEqual([]);
  });

  it('system field bindings do NOT count as bound for unbound check', () => {
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      outbound: [
        makeOutbound('range'),       // system field — doesn't count
        makeOutbound('valueInputOption'), // idem
        makeOutbound('name'),        // 1 of 4 data columns
      ],
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.message.includes('unbound'),
    );
    expect(warnings[0].message).toContain('3 unbound columns');
  });
});

// ── Empty header columns warning (Fase 10.6 audit fix) ─────────────

describe('validateGoogleSheetsBody — empty header columns', () => {
  it('warns when snapshot contains a column with empty name', () => {
    const draft = makeDraft({
      operation: 'append',
      schemaData: {
        spreadsheet: { id: 'sp', name: 'X' },
        sheet:       { id: 0, title: 'Sparse' },
        headerRow:   1,
        fields: [
          { name: 'name',  position: 0, nativeType: 'googlesheets:string', observedCount: 5 },
          { name: '',      position: 1, nativeType: 'googlesheets:string', observedCount: 0 },
          { name: 'email', position: 2, nativeType: 'googlesheets:string', observedCount: 5 },
        ],
      },
    });
    const issues = validateGoogleSheetsBody(draft);
    const warning = issues.find(
      (i) => i.severity === 'warning' && i.message.includes('empty header'),
    );
    expect(warning).toBeDefined();
    expect(warning!.message).toContain('1 column');
    expect(warning!.path).toBe('$.serviceSchemaSnapshot.fields');
  });

  it('warns with plural when 2+ empty headers', () => {
    const draft = makeDraft({
      operation: 'append',
      schemaData: {
        spreadsheet: { id: 'sp', name: 'X' },
        sheet:       { id: 0, title: 'Sparse' },
        headerRow:   1,
        fields: [
          { name: 'name', position: 0, nativeType: 'googlesheets:string', observedCount: 5 },
          { name: '',     position: 1, nativeType: 'googlesheets:string', observedCount: 0 },
          { name: '',     position: 2, nativeType: 'googlesheets:string', observedCount: 0 },
        ],
      },
    });
    const issues = validateGoogleSheetsBody(draft);
    const warning = issues.find((i) => i.message.includes('empty header'));
    expect(warning!.message).toContain('2 columns');
  });

  it('NO warning when all headers populated', () => {
    const draft = makeDraft({ operation: 'append' });
    const issues = validateGoogleSheetsBody(draft);
    expect(issues.find((i) => i.message.includes('empty header'))).toBeUndefined();
  });
});

// ── matchColumn static drift (Fase 10.6 audit fix) ──────────────────

describe('validateGoogleSheetsBody — matchColumn static drift', () => {
  function makeMatchColumnBinding(staticValue: string | null | undefined): OutboundBinding {
    return {
      id:                'ob_matchColumn',
      handshakeId:       'hs_test',
      serviceField:      'matchColumn',
      serviceNativeType: 'googlesheets:matchColumn',
      required:          false,
      source: { kind: 'static', value: staticValue, literalType: 'String' },
      sortOrder: 0,
    };
  }

  it('warns when matchColumn static value not in snapshot fields', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_name', priority: 0 }],
      },
      outbound: [
        { ...makeOutbound('name'), id: 'ob_name' },
        makeMatchColumnBinding('phantom_column'),
      ],
    });
    const issues = validateGoogleSheetsBody(draft);
    const warning = issues.find(
      (i) => i.path === '$.outbound.matchColumn' && i.severity === 'warning',
    );
    expect(warning).toBeDefined();
    expect(warning!.message).toContain('phantom_column');
    expect(warning!.message).toContain('silently fall through to append');
  });

  it('NO warning when matchColumn matches a snapshot column', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_name', priority: 0 }],
      },
      outbound: [
        { ...makeOutbound('name'), id: 'ob_name' },
        makeMatchColumnBinding('name'),
      ],
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.path === '$.outbound.matchColumn',
    );
    expect(warnings).toEqual([]);
  });

  it('NO warning when matchColumn source is non-static (dynamic at runtime)', () => {
    const draft = makeDraft({
      operation: 'appendOrUpdate',
      identity:  {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_name', priority: 0 }],
      },
      outbound: [
        { ...makeOutbound('name'), id: 'ob_name' },
        {
          id: 'ob_matchColumn',
          handshakeId: 'hs_test',
          serviceField: 'matchColumn',
          serviceNativeType: 'googlesheets:matchColumn',
          required: false,
          source: { kind: 'property', otProperty: 'columnName' },
          sortOrder: 0,
        },
      ],
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.path === '$.outbound.matchColumn',
    );
    expect(warnings).toEqual([]);
  });

  it('NO warning for matchColumn check on non-appendOrUpdate ops', () => {
    const draft = makeDraft({
      operation: 'append', // not appendOrUpdate
      outbound: [makeMatchColumnBinding('phantom_column')],
    });
    const warnings = validateGoogleSheetsBody(draft).filter(
      (i) => i.path === '$.outbound.matchColumn',
    );
    expect(warnings).toEqual([]);
  });
});

// ── Severity discrimination ─────────────────────────────────────────

describe('validateGoogleSheetsBody — severity discrimination', () => {
  it('warnings do NOT block sign (no errors when valid setup with unbound)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity:  { kind: 'externalId', otProperty: 'rowId', serviceField: 'A1ref' },
      outbound:  [makeOutbound('name')], // some unbound
    });
    const issues = validateGoogleSheetsBody(draft);
    expect(issues.some((i) => i.severity === 'error')).toBe(false);
    expect(issues.some((i) => i.severity === 'warning')).toBe(true);
  });

  it('happy path: read with no outbound bindings → no issues', () => {
    const draft = makeDraft({ operation: 'read', outbound: [] });
    expect(validateGoogleSheetsBody(draft)).toEqual([]);
  });

  it('happy path: append with all valid column bindings → no issues', () => {
    const draft = makeDraft({
      operation: 'append',
      outbound: [
        makeOutbound('name'), makeOutbound('age'),
        makeOutbound('active'), makeOutbound('created_at'),
      ],
    });
    expect(validateGoogleSheetsBody(draft)).toEqual([]);
  });
});
