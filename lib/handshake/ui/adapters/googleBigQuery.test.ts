// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/googleBigQuery.test.ts — Fase 9.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  GOOGLE_BIGQUERY_OPERATIONS,
  googleBigQueryLocators,
  googleBigQueryUIAdapter,
  validateGoogleBigQueryBody,
} from './googleBigQuery';
import type {
  GoogleBigQuerySchemaData,
  HandshakeDraft,
  OutboundBinding,
} from '@/lib/handshake/types';
import { googleBigQueryHandshakeAdapter } from '@/lib/handshake/adapters/googleBigQuery';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryUIAdapter: auto-registration', () => {
  it('registers under service key "googlebigquery" on import', () => {
    expect(tryGetUIAdapter('googlebigquery')).toBe(googleBigQueryUIAdapter);
  });

  it('getUIAdapter("googlebigquery") returns the same adapter instance', () => {
    expect(getUIAdapter('googlebigquery')).toBe(googleBigQueryUIAdapter);
  });

  it('adapter has displayName "Google BigQuery"', () => {
    expect(googleBigQueryUIAdapter.displayName).toBe('Google BigQuery');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryUIAdapter: supported* introspection', () => {
  it('supportedResources returns ["record"]', () => {
    expect(googleBigQueryUIAdapter.supportedResources()).toEqual(['record']);
  });

  it('supportedOperations(record) returns ["getAll"]', () => {
    expect(googleBigQueryUIAdapter.supportedOperations('record')).toEqual(['getAll']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(googleBigQueryUIAdapter.supportedOperations('table')).toEqual([]);
    expect(googleBigQueryUIAdapter.supportedOperations('item')).toEqual([]);
  });

  it('GOOGLE_BIGQUERY_OPERATIONS has length 1 (getAll only)', () => {
    expect(GOOGLE_BIGQUERY_OPERATIONS).toHaveLength(1);
    expect(GOOGLE_BIGQUERY_OPERATIONS[0]).toBe('getAll');
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(googleBigQueryUIAdapter.actionProfile('item', 'getAll')).toBeNull();
  });

  it('returns null for unknown operation (create/upsert are governed/unsupported)', () => {
    expect(googleBigQueryUIAdapter.actionProfile('record', 'create')).toBeNull();
    expect(googleBigQueryUIAdapter.actionProfile('record', 'upsert')).toBeNull();
    expect(googleBigQueryUIAdapter.actionProfile('record', 'get')).toBeNull();
    expect(googleBigQueryUIAdapter.actionProfile('record', 'delete')).toBeNull();
  });

  it('getAll: inbound batch + insertOnly + outbound + inbound', () => {
    const p = googleBigQueryUIAdapter.actionProfile('record', 'getAll');
    expect(p).toMatchObject({
      service:       'googlebigquery',
      resource:      'record',
      operation:     'getAll',
      contract:      'inbound',
      needsIdentity: false,
      identityKind:  'insertOnly',
      hasOutbound:   true,
      hasInbound:    true,
      batchInbound:  true,
    });
    expect(p?.staticResponseFields).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity (drift detection)
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryUIAdapter: parity with backend HandshakeServiceAdapter', () => {
  it('getAll: contract / identity / batch flags match backend', () => {
    const ui = googleBigQueryUIAdapter.actionProfile('record', 'getAll')!;
    const be = googleBigQueryHandshakeAdapter.actionProfile('record', 'getAll');
    expect(ui.contract).toBe(be.contract);
    expect(ui.needsIdentity).toBe(be.needsIdentity);
    expect(ui.identityKind).toBe(be.identityKind);
    expect(ui.hasOutbound).toBe(be.hasOutbound);
    expect(ui.hasInbound).toBe(be.hasInbound);
    expect(ui.batchInbound).toBe(be.batchInbound);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — shape
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryLocators: shape', () => {
  it('exposes 3 locators: project → dataset → table', () => {
    expect(googleBigQueryLocators).toHaveLength(3);
    expect(googleBigQueryLocators.map((l) => l.id)).toEqual([
      'projectId', 'datasetId', 'tableId',
    ]);
  });

  it('projectId is root (no parent)', () => {
    const proj = googleBigQueryLocators.find((l) => l.id === 'projectId')!;
    expect(proj.parentLocatorId).toBeUndefined();
  });

  it('datasetId depends on projectId', () => {
    const ds = googleBigQueryLocators.find((l) => l.id === 'datasetId')!;
    expect(ds.parentLocatorId).toBe('projectId');
  });

  it('tableId depends on datasetId', () => {
    const t = googleBigQueryLocators.find((l) => l.id === 'tableId')!;
    expect(t.parentLocatorId).toBe('datasetId');
  });

  it('every locator has label and placeholder', () => {
    for (const loc of googleBigQueryLocators) {
      expect(loc.label).toBeTruthy();
      expect(loc.placeholder).toBeTruthy();
    }
  });

  it('adapter exposes locators on the contract', () => {
    expect(googleBigQueryUIAdapter.locators).toBe(googleBigQueryLocators);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — buildFetchUrl
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryLocators: buildFetchUrl', () => {
  const proj = googleBigQueryLocators[0];
  const ds   = googleBigQueryLocators[1];
  const tbl  = googleBigQueryLocators[2];

  it('projectId URL embeds credentialId', () => {
    expect(proj.buildFetchUrl({ credentialId: 'cred-1', parentValues: {} }))
      .toBe('/api/services/googleBigQuery/projects?credentialId=cred-1');
  });

  it('projectId URL encodes credentialId for safety', () => {
    expect(proj.buildFetchUrl({ credentialId: 'cred with space', parentValues: {} }))
      .toBe('/api/services/googleBigQuery/projects?credentialId=cred%20with%20space');
  });

  it('datasetId URL embeds projectId from parentValues', () => {
    const url = ds.buildFetchUrl({
      credentialId: 'cred-1',
      parentValues: { projectId: 'proj-a' },
    });
    expect(url).toBe(
      '/api/services/googleBigQuery/datasets?credentialId=cred-1&projectId=proj-a',
    );
  });

  it('datasetId returns null when projectId missing (gates fetch)', () => {
    expect(ds.buildFetchUrl({ credentialId: 'c', parentValues: {} })).toBeNull();
  });

  it('tableId URL embeds projectId + datasetId', () => {
    const url = tbl.buildFetchUrl({
      credentialId: 'cred-1',
      parentValues: { projectId: 'proj-a', datasetId: 'analytics' },
    });
    expect(url).toBe(
      '/api/services/googleBigQuery/tables' +
      '?credentialId=cred-1&projectId=proj-a&datasetId=analytics',
    );
  });

  it('tableId returns null when projectId or datasetId missing', () => {
    expect(tbl.buildFetchUrl({
      credentialId: 'c', parentValues: { projectId: 'p' },
    })).toBeNull();
    expect(tbl.buildFetchUrl({
      credentialId: 'c', parentValues: { datasetId: 'd' },
    })).toBeNull();
    expect(tbl.buildFetchUrl({ credentialId: 'c', parentValues: {} })).toBeNull();
  });

  it('encodes path components with special chars', () => {
    const url = tbl.buildFetchUrl({
      credentialId: 'c',
      parentValues: { projectId: 'proj-a/b', datasetId: 'analytics with space' },
    });
    expect(url).toContain('projectId=proj-a%2Fb');
    expect(url).toContain('datasetId=analytics%20with%20space');
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — parseResponse
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryLocators: parseResponse', () => {
  const proj = googleBigQueryLocators[0];
  const ds   = googleBigQueryLocators[1];
  const tbl  = googleBigQueryLocators[2];

  it('projectId parses successful envelope (friendlyName surfaced)', () => {
    const opts = proj.parseResponse({
      success: true,
      projects: [
        { id: 'proj-a', friendlyName: 'Production' },
        { id: 'proj-b' },
      ],
    });
    expect(opts).toEqual([
      { value: 'proj-a', label: 'Production (proj-a)' },
      { value: 'proj-b', label: 'proj-b' },
    ]);
  });

  it('projectId throws on success=false with adapter error', () => {
    expect(() => proj.parseResponse({ success: false, error: 'no perms' }))
      .toThrow('no perms');
  });

  it('projectId throws on missing projects array', () => {
    expect(() => proj.parseResponse({ success: true }))
      .toThrow(/missing 'projects' array/);
  });

  it('projectId throws on null/non-object', () => {
    expect(() => proj.parseResponse(null)).toThrow(/Empty response/);
    expect(() => proj.parseResponse('garbage')).toThrow(/Empty response/);
  });

  it('datasetId parses with location surfaced in label', () => {
    const opts = ds.parseResponse({
      success: true,
      datasets: [
        { id: 'analytics', location: 'US' },
        { id: 'eu_data',   location: 'EU' },
        { id: 'no_loc' },
      ],
    });
    expect(opts).toEqual([
      { value: 'analytics', label: 'analytics · US' },
      { value: 'eu_data',   label: 'eu_data · EU' },
      { value: 'no_loc',    label: 'no_loc' },
    ]);
  });

  it('tableId surfaces non-TABLE type in label', () => {
    const opts = tbl.parseResponse({
      success: true,
      tables: [
        { id: 'orders',                 type: 'TABLE' },
        { id: 'orders_summary',         type: 'VIEW' },
        { id: 'orders_mv',              type: 'MATERIALIZED_VIEW' },
        { id: 'external_csv',           type: 'EXTERNAL' },
        { id: 'plain' },
      ],
    });
    expect(opts).toEqual([
      { value: 'orders',         label: 'orders' },
      { value: 'orders_summary', label: 'orders_summary · view' },
      { value: 'orders_mv',      label: 'orders_mv · materialized view' },
      { value: 'external_csv',   label: 'external_csv · external' },
      { value: 'plain',          label: 'plain' },
    ]);
  });

  it('tableId throws on success=false', () => {
    expect(() => tbl.parseResponse({ success: false, error: 'denied' }))
      .toThrow('denied');
  });
});

// ──────────────────────────────────────────────────────────────────
// React slots presence
// ──────────────────────────────────────────────────────────────────

describe('googleBigQueryUIAdapter: React slots', () => {
  it('exposes FieldDescriptor', () => {
    expect(typeof googleBigQueryUIAdapter.FieldDescriptor).toBe('function');
  });

  it('exposes NativeTypeConfig', () => {
    expect(typeof googleBigQueryUIAdapter.NativeTypeConfig).toBe('function');
  });

  it('does NOT expose ResourceLocator (uses declarative locators)', () => {
    expect(googleBigQueryUIAdapter.ResourceLocator).toBeUndefined();
  });

  it('exposes validateBody', () => {
    expect(typeof googleBigQueryUIAdapter.validateBody).toBe('function');
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 9.5
// ──────────────────────────────────────────────────────────────────

function makeOutbound(serviceField: string, value: unknown = null): OutboundBinding {
  return {
    id:              `ob_${serviceField}`,
    handshakeId:     'hs_test',
    serviceField,
    serviceNativeType: `googlebigquery:${serviceField}`,
    required:        false,
    source:          { kind: 'static', value, literalType: 'String' },
    sortOrder:       0,
  };
}

function makeDraft(overrides: {
  operation?: string;
  outbound?:  OutboundBinding[];
  schemaData?: GoogleBigQuerySchemaData | null;
} = {}): HandshakeDraft {
  const defaultSchema: GoogleBigQuerySchemaData = {
    project: { id: 'proj-a' },
    dataset: { id: 'analytics' },
    table:   { id: 'events', type: 'TABLE' },
    location: 'US',
    fields: [],
  };
  const schema = overrides.schemaData === null
    ? null
    : overrides.schemaData ?? defaultSchema;

  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:  'inbound',
    service:   'googlebigquery',
    resource:  'record',
    operation: overrides.operation ?? 'getAll',
    identity:  { kind: 'insertOnly' },
    outbound:  overrides.outbound ?? [],
    inbound:   [],
    policies:  {},
    serviceSchemaSnapshot: {
      service: 'googlebigquery',
      version: 'v2',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: schema as any,
    },
  };
}

describe('validateGoogleBigQueryBody', () => {
  it('returns [] for non-getAll operation (out of scope)', () => {
    const draft = makeDraft({ operation: 'create', outbound: [] });
    expect(validateGoogleBigQueryBody(draft)).toEqual([]);
  });

  it('returns ERROR when sqlQuery binding is missing', () => {
    const draft = makeDraft({ outbound: [] });
    const issues = validateGoogleBigQueryBody(draft);
    const errors = issues.filter((i) => i.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      severity: 'error',
      code:     'missing_required_outbound',
      path:     '$.outbound',
    });
    expect(errors[0].message).toContain('sqlQuery');
  });

  it('returns ERROR when sqlQuery static value is empty string', () => {
    const draft = makeDraft({
      outbound: [
        makeOutbound('sqlQuery', ''),
        makeOutbound('maximumBytesBilled', '1000000000'),
      ],
    });
    const issues = validateGoogleBigQueryBody(draft);
    const errors = issues.filter((i) => i.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/static empty string/);
  });

  it('returns ERROR when sqlQuery static value is whitespace-only', () => {
    const draft = makeDraft({
      outbound: [
        makeOutbound('sqlQuery', '   \n  '),
        makeOutbound('maximumBytesBilled', '1000000000'),
      ],
    });
    const errors = validateGoogleBigQueryBody(draft).filter((i) => i.severity === 'error');
    expect(errors).toHaveLength(1);
  });

  it('returns ERROR when sqlQuery static value is null', () => {
    const draft = makeDraft({
      outbound: [
        makeOutbound('sqlQuery', null),
        makeOutbound('maximumBytesBilled', '1000000000'),
      ],
    });
    const errors = validateGoogleBigQueryBody(draft).filter((i) => i.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/null\/undefined/);
  });

  it('returns WARNING when maximumBytesBilled missing (cost guard)', () => {
    const draft = makeDraft({
      outbound: [makeOutbound('sqlQuery', 'SELECT 1')],
    });
    const issues = validateGoogleBigQueryBody(draft);
    const warnings = issues.filter((i) => i.severity === 'warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('maximumBytesBilled');
    expect(warnings[0].message).toContain('events'); // table name from snapshot
  });

  it('returns [] when both sqlQuery (valid) + maximumBytesBilled bound', () => {
    const draft = makeDraft({
      outbound: [
        makeOutbound('sqlQuery', 'SELECT * FROM `proj-a.analytics.events`'),
        makeOutbound('maximumBytesBilled', '1000000000'),
      ],
    });
    expect(validateGoogleBigQueryBody(draft)).toEqual([]);
  });

  it('does NOT validate the SQL itself (only presence + non-empty)', () => {
    // Even nonsense SQL passes — server runtime catches syntax errors.
    const draft = makeDraft({
      outbound: [
        makeOutbound('sqlQuery', 'NOT VALID SQL ZZZ'),
        makeOutbound('maximumBytesBilled', '1000'),
      ],
    });
    expect(validateGoogleBigQueryBody(draft)).toEqual([]);
  });

  it('skips empty-string check for non-static sources (property/computed)', () => {
    const draft = makeDraft({
      outbound: [
        {
          id: 'ob_sqlQuery',
          handshakeId: 'hs_test',
          serviceField: 'sqlQuery',
          serviceNativeType: 'googlebigquery:sqlQuery',
          required: true,
          source: { kind: 'property', otProperty: 'query_text' },
          sortOrder: 0,
        },
        makeOutbound('maximumBytesBilled', '1000'),
      ],
    });
    // Property source resolves at runtime — we can't check empty-string statically.
    expect(validateGoogleBigQueryBody(draft)).toEqual([]);
  });

  it('uses <table> placeholder when snapshot empty', () => {
    const draft = makeDraft({
      outbound: [makeOutbound('sqlQuery', 'SELECT 1')],
      schemaData: null,
    });
    const issues = validateGoogleBigQueryBody(draft);
    const warnings = issues.filter((i) => i.severity === 'warning');
    expect(warnings[0].message).toContain('<table>');
  });

  it('warning severity does NOT block sign (non-error issues)', () => {
    const draft = makeDraft({
      outbound: [makeOutbound('sqlQuery', 'SELECT 1')],
    });
    const issues = validateGoogleBigQueryBody(draft);
    expect(issues.some((i) => i.severity === 'error')).toBe(false);
    expect(issues.some((i) => i.severity === 'warning')).toBe(true);
  });
});
