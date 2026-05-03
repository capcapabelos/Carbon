// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/supabase.test.ts — Fase 22.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  SUPABASE_OPERATIONS_PER_RESOURCE,
  SUPABASE_RESOURCES,
  supabaseLocators,
  supabaseUIAdapter,
  validateSupabaseBody,
} from './supabase';
import type {
  HandshakeDraft,
  OutboundBinding,
  SupabaseColumnDescriptor,
  SupabaseSchemaData,
} from '@/lib/handshake/types';
import { supabaseHandshakeAdapter } from '@/lib/handshake/adapters/supabase';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('supabaseUIAdapter: auto-registration', () => {
  it('registers under service key "supabase" on import', () => {
    expect(tryGetUIAdapter('supabase')).toBe(supabaseUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('supabase')).toBe(supabaseUIAdapter);
  });

  it('displayName is "Supabase"', () => {
    expect(supabaseUIAdapter.displayName).toBe('Supabase');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('supabaseUIAdapter: supported* introspection', () => {
  it('supportedResources returns [row]', () => {
    expect(supabaseUIAdapter.supportedResources()).toEqual(['row']);
  });

  it('supportedOperations(row) → 5 ops in declaration order', () => {
    expect(supabaseUIAdapter.supportedOperations('row')).toEqual([
      'create', 'update', 'upsert', 'get', 'getAll',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(supabaseUIAdapter.supportedOperations('table')).toEqual([]);
    expect(supabaseUIAdapter.supportedOperations('query')).toEqual([]);
  });

  it('total ops = 5 (matches backend handshake count)', () => {
    let total = 0;
    for (const r of SUPABASE_RESOURCES) {
      total += (SUPABASE_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(5);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('supabaseUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(supabaseUIAdapter.actionProfile('table', 'create')).toBeNull();
    expect(supabaseUIAdapter.actionProfile('query', 'execute')).toBeNull();
  });

  it('returns null for unsupported ops (delete is governed)', () => {
    expect(supabaseUIAdapter.actionProfile('row', 'delete')).toBeNull();
    expect(supabaseUIAdapter.actionProfile('row', 'merge')).toBeNull();
    expect(supabaseUIAdapter.actionProfile('row', 'select')).toBeNull();
  });

  it('row:create → reciprocal + externalId', () => {
    const p = supabaseUIAdapter.actionProfile('row', 'create');
    expect(p).toMatchObject({
      service: 'supabase', resource: 'row', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_externalId');
  });

  it('row:update → outbound + needsIdentity', () => {
    const p = supabaseUIAdapter.actionProfile('row', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
  });

  it('row:upsert → outbound + fieldMatch', () => {
    const p = supabaseUIAdapter.actionProfile('row', 'upsert');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: false, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
  });

  it('row:get → inbound single + externalId', () => {
    const p = supabaseUIAdapter.actionProfile('row', 'get');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    });
  });

  it('row:getAll → inbound batch insertOnly', () => {
    const p = supabaseUIAdapter.actionProfile('row', 'getAll');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of SUPABASE_RESOURCES) {
      for (const op of SUPABASE_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = supabaseUIAdapter.actionProfile(resource, op);
        const be = supabaseHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 2-level chain schema → table
// ──────────────────────────────────────────────────────────────────

describe('supabaseLocators', () => {
  it('exports 2 locators with correct parent chain', () => {
    expect(supabaseLocators).toHaveLength(2);
    expect(supabaseLocators[0]!.id).toBe('schema');
    expect(supabaseLocators[1]!.id).toBe('table');
  });

  it('schema is root locator (no parentLocatorId)', () => {
    expect(supabaseLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('table parent = schema', () => {
    expect(supabaseLocators[1]!.parentLocatorId).toBe('schema');
  });

  it('schema.buildFetchUrl encodes credentialId', () => {
    const url = supabaseLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/supabase/schemas?credentialId=cred%2Fspecial');
  });

  it('table.buildFetchUrl returns null without schema parent', () => {
    const url = supabaseLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('table.buildFetchUrl includes schema when parent set', () => {
    const url = supabaseLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { schema: 'public' },
    });
    expect(url).toBe('/api/services/supabase/tables?credentialId=abc&schema=public');
  });

  it('schema.parseResponse marks "public" as default', () => {
    const opts = supabaseLocators[0]!.parseResponse({
      success: true,
      schemas: [
        { name: 'public', probed: true },
        { name: 'storage', probed: true },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('public (default)');
    expect(opts[1]!.label).toBe('storage');
  });

  it('table.parseResponse appends "view" hint', () => {
    const opts = supabaseLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'users',         schema: 'public', tableType: 'BASE TABLE' },
        { name: 'active_users',  schema: 'public', tableType: 'VIEW' },
      ],
    });
    expect(opts[0]!.label).toBe('users');
    expect(opts[1]!.label).toBe('active_users · view');
  });

  it('table.parseResponse uses table name as label without modifier for BASE TABLE', () => {
    const opts = supabaseLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'orders', schema: 'public', tableType: 'BASE TABLE' },
      ],
    });
    expect(opts[0]!.label).toBe('orders');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      supabaseLocators[0]!.parseResponse({ success: false, error: 'JWT expired' }),
    ).toThrow(/JWT expired/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      supabaseLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'schemas' array/);
    expect(() =>
      supabaseLocators[1]!.parseResponse({ success: true }),
    ).toThrow(/missing 'tables' array/);
  });

  it('parseResponse throws on null/non-object', () => {
    expect(() => supabaseLocators[0]!.parseResponse(null)).toThrow(/Empty response/);
    expect(() => supabaseLocators[0]!.parseResponse('string')).toThrow(/Empty response/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<SupabaseColumnDescriptor>): SupabaseColumnDescriptor {
  const dataType = over.dataType ?? 'varchar';
  return {
    name:            over.name ?? 'X',
    ordinalPosition: over.ordinalPosition ?? 1,
    dataType,
    nativeType:      over.nativeType ?? `supabase:${dataType}`,
    rawFormat:       over.rawFormat ?? dataType,
    rawType:         over.rawType ?? 'string',
    nullable:        over.nullable ?? false,
    isIdentity:      over.isIdentity ?? false,
    isPrimaryKey:    over.isPrimaryKey ?? false,
    isForeignKey:    over.isForeignKey ?? false,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'email',
    serviceNativeType: over.serviceNativeType ?? 'supabase:varchar',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'email' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<SupabaseSchemaData>;
}): HandshakeDraft {
  const schemaData: SupabaseSchemaData = {
    resource: 'row',
    schema:   over.schemaData?.schema ?? 'public',
    table:    over.schemaData?.table ?? {
      name: 'users', schema: 'public', tableType: 'BASE TABLE',
    },
    columns: over.schemaData?.columns ?? [],
    primaryKey: over.schemaData?.primaryKey ?? ['id'],
    ...(over.schemaData?.identityColumn !== undefined
      ? { identityColumn: over.schemaData.identityColumn }
      : { identityColumn: 'id' }),
  };
  return {
    service:               'supabase',
    resource:              over.resource ?? 'row',
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'id' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'supabase',
      version: 'postgrest12+',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update/get
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 1: identity for update/get', () => {
  it('flags row:update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('row:update requires externalId'))).toBe(true);
  });

  it('flags row:get without externalId identity', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'none' } as any,
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('row:get requires externalId'))).toBe(true);
  });

  it('does NOT flag row:create (identity captured from return=representation)', () => {
    const draft = makeDraft({
      operation: 'create',
      identity: { kind: 'none' } as any,
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag row:upsert (fieldMatch)', () => {
    const draft = makeDraft({
      operation: 'upsert',
      identity: { kind: 'fieldMatch', mergeFields: {} } as any,
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag row:getAll (insertOnly batch)', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when row:update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'id' } as any,
      schemaData: { columns: [makeColumn({ name: 'id', isPrimaryKey: true })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: IDENTITY column rejection in create
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 2: IDENTITY rejection in create', () => {
  it('flags binding to IDENTITY column in create', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', dataType: 'bigint', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'id', serviceNativeType: 'supabase:bigint' }),
        makeBinding({ serviceField: 'email' }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    const errs = issues.filter((i) => i.severity === 'error' && i.message.includes('IDENTITY column'));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/return=representation/);
    expect(errs[0]!.message).toMatch(/Path A/);
  });

  it('does NOT flag IDENTITY in update (writes valid via SET)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'id', serviceNativeType: 'supabase:bigint' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY column'))).toBe(false);
  });

  it('does NOT flag IDENTITY in upsert (semantically valid for re-write)', () => {
    const draft = makeDraft({
      operation: 'upsert',
      identity: { kind: 'fieldMatch', mergeFields: {} } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'id', serviceNativeType: 'supabase:bigint' }),
        makeBinding({ serviceField: 'email' }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY column'))).toBe(false);
  });

  it('does NOT flag non-IDENTITY columns', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'email', isIdentity: false })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown column', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'GhostColumn' })],
    });
    const issues = validateSupabaseBody(draft);
    const w = issues.filter((i) => i.code === 'unknown_service_field');
    expect(w).toHaveLength(1);
    expect(w[0]!.severity).toBe('warning');
    expect(w[0]!.message).toMatch(/GhostColumn/);
    expect(w[0]!.message).toMatch(/PostgREST preserves case/);
  });

  it('does NOT warn on system fields (request params)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [
        makeBinding({ serviceField: 'schema' }),
        makeBinding({ serviceField: 'tableId' }),
        makeBinding({ serviceField: 'limit' }),
        makeBinding({ serviceField: 'onConflict' }),
        makeBinding({ serviceField: 'filterString' }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('case-sensitive: "Email" vs "email" trigger drift warning', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'Email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(true);
  });

  it('does NOT warn when columns array is empty (no snapshot to compare)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [] },
      outbound: [makeBinding({ serviceField: 'whatever' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: ENUM value validation
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 4: ENUM validation', () => {
  it('warns when static value not in enumValues', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({
            name: 'status', dataType: 'enum', nativeType: 'supabase:enum',
            enumValues: ['pending', 'shipped', 'delivered'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'status', serviceNativeType: 'supabase:enum',
          source: { kind: 'static', value: 'invalid_value', literalType: 'String' },
        }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    const w = issues.filter((i) => i.message.includes('ENUM column'));
    expect(w).toHaveLength(1);
    expect(w[0]!.severity).toBe('warning');
    expect(w[0]!.message).toMatch(/pending, shipped, delivered/);
  });

  it('does NOT warn when static value IS in enumValues', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({
            name: 'status', dataType: 'enum', nativeType: 'supabase:enum',
            enumValues: ['pending', 'shipped'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'status', serviceNativeType: 'supabase:enum',
          source: { kind: 'static', value: 'shipped', literalType: 'String' },
        }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('ENUM column'))).toBe(false);
  });

  it('does NOT warn when source.kind is property (dynamic)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({
            name: 'status', dataType: 'enum', nativeType: 'supabase:enum',
            enumValues: ['pending'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'status', serviceNativeType: 'supabase:enum',
          source: { kind: 'property', otProperty: 'orderStatus' },
        }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('ENUM column'))).toBe(false);
  });

  it('does NOT warn for non-ENUM columns', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({ name: 'name', dataType: 'text' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'name', serviceNativeType: 'supabase:text',
          source: { kind: 'static', value: 'whatever', literalType: 'String' },
        }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('ENUM column'))).toBe(false);
  });

  it('truncates long enumValues list with ellipsis', () => {
    const longList = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({
            name: 's', dataType: 'enum', nativeType: 'supabase:enum',
            enumValues: longList,
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 's', serviceNativeType: 'supabase:enum',
          source: { kind: 'static', value: 'invalid', literalType: 'String' },
        }),
      ],
    });
    const issues = validateSupabaseBody(draft);
    const w = issues.find((i) => i.message.includes('ENUM column'));
    expect(w!.message).toMatch(/a, b, c, d, e, …/);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: empty bindings warning (create/upsert)
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 5: empty bindings', () => {
  it('warns on create with no data column bindings', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [],
    });
    const issues = validateSupabaseBody(draft);
    const w = issues.filter((i) => i.code === 'missing_required_outbound');
    expect(w).toHaveLength(1);
    expect(w[0]!.severity).toBe('warning');
    expect(w[0]!.message).toMatch(/IDENTITY\/default values/);
  });

  it('warns on upsert with no data column bindings', () => {
    const draft = makeDraft({
      operation: 'upsert',
      identity: { kind: 'fieldMatch', mergeFields: {} } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isIdentity: true, isPrimaryKey: true }),
        ],
      },
      outbound: [],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('does NOT warn when at least one non-IDENTITY column is bound', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('does NOT warn for update or get (no row creation)', () => {
    const draftUpdate = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: { columns: [makeColumn({ name: 'id', isPrimaryKey: true })] },
      outbound: [],
    });
    expect(validateSupabaseBody(draftUpdate).some((i) => i.code === 'missing_required_outbound')).toBe(false);

    const draftGet = makeDraft({
      operation: 'get',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: { columns: [makeColumn({ name: 'id', isPrimaryKey: true })] },
      outbound: [],
    });
    expect(validateSupabaseBody(draftGet).some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('does NOT count system field bindings as data bindings', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'schema' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: composite/missing PK detection
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — Rule 6: PK detection for update/get', () => {
  it('flags composite PK in update', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'org_id', isPrimaryKey: true }),
          makeColumn({ name: 'user_id', isPrimaryKey: true }),
        ],
        primaryKey: ['org_id', 'user_id'],
      },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    const issues = validateSupabaseBody(draft);
    const errs = issues.filter((i) => i.code === 'invalid_identity'
      && i.message.includes('composite primary key'));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/org_id, user_id/);
  });

  it('flags composite PK in get', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [makeColumn({ name: 'a', isPrimaryKey: true }), makeColumn({ name: 'b', isPrimaryKey: true })],
        primaryKey: ['a', 'b'],
      },
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(true);
  });

  it('flags missing PK in update', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [makeColumn({ name: 'name' })],
        primaryKey: [],
      },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    const issues = validateSupabaseBody(draft);
    const errs = issues.filter((i) => i.message.includes('no primary key'));
    expect(errs).toHaveLength(1);
  });

  it('does NOT flag composite PK in create (no identity required)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({ name: 'a' }), makeColumn({ name: 'b' })],
        primaryKey: ['a', 'b'],
      },
      outbound: [makeBinding({ serviceField: 'a' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(false);
  });

  it('does NOT flag single PK in update', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [makeColumn({ name: 'id', isPrimaryKey: true })],
        primaryKey: ['id'],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateSupabaseBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(false);
    expect(issues.some((i) => i.message.includes('no primary key'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — gating
// ──────────────────────────────────────────────────────────────────

describe('validateSupabaseBody — gating', () => {
  it('returns empty for non-row resource', () => {
    const draft = makeDraft({ resource: 'unknown' as any });
    expect(validateSupabaseBody(draft)).toEqual([]);
  });

  it('returns empty for row:delete (governed, not handshake)', () => {
    const draft = makeDraft({ operation: 'delete' as any });
    expect(validateSupabaseBody(draft)).toEqual([]);
  });
});
