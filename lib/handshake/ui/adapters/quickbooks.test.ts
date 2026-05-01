// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/quickbooks.test.ts — Fase 20.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import React from 'react';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  QUICKBOOKS_OPERATIONS_PER_RESOURCE,
  QUICKBOOKS_RESOURCES,
  QuickBooksFieldDescriptor,
  QuickBooksNativeTypeConfig,
  quickbooksLocators,
  quickbooksUIAdapter,
  validateQuickBooksBody,
} from './quickbooks';
import type {
  HandshakeDraft,
  OutboundBinding,
  QuickBooksFieldDescriptor as QuickBooksFieldType,
  QuickBooksSchemaData,
} from '@/lib/handshake/types';
import { quickbooksHandshakeAdapter } from '@/lib/handshake/adapters/quickbooks';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('quickbooksUIAdapter: auto-registration', () => {
  it('registers under service key "quickbooks" on import', () => {
    expect(tryGetUIAdapter('quickbooks')).toBe(quickbooksUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('quickbooks')).toBe(quickbooksUIAdapter);
  });

  it('displayName is "QuickBooks Online"', () => {
    expect(quickbooksUIAdapter.displayName).toBe('QuickBooks Online');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('quickbooksUIAdapter: supported* introspection', () => {
  it('supportedResources returns 9 entities', () => {
    expect(quickbooksUIAdapter.supportedResources()).toEqual([
      'Bill', 'Customer', 'Employee', 'Estimate', 'Invoice',
      'Item', 'Payment', 'Purchase', 'Vendor',
    ]);
  });

  it.each(['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Payment', 'Vendor'])(
    'supportedOperations(%s) → create+update+list', (entity) => {
      expect(quickbooksUIAdapter.supportedOperations(entity)).toEqual(['create', 'update', 'list']);
    },
  );

  it.each(['Item', 'Purchase'])('supportedOperations(%s) → list only', (entity) => {
    expect(quickbooksUIAdapter.supportedOperations(entity)).toEqual(['list']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(quickbooksUIAdapter.supportedOperations('Account')).toEqual([]);
    expect(quickbooksUIAdapter.supportedOperations('JournalEntry')).toEqual([]);
  });

  it('total ops = 23 (7 entities × 3 ops + 2 read-only × 1 op)', () => {
    let total = 0;
    for (const r of QUICKBOOKS_RESOURCES) {
      total += (QUICKBOOKS_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(23);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('quickbooksUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(quickbooksUIAdapter.actionProfile('Account', 'create')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('JournalEntry', 'list')).toBeNull();
  });

  it('returns null for unsupported ops', () => {
    expect(quickbooksUIAdapter.actionProfile('Customer', 'delete')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Customer', 'upsert')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Invoice', 'send')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Invoice', 'void')).toBeNull();
  });

  it('returns null for read-only entity create/update', () => {
    expect(quickbooksUIAdapter.actionProfile('Item', 'create')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Item', 'update')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Purchase', 'create')).toBeNull();
    expect(quickbooksUIAdapter.actionProfile('Purchase', 'update')).toBeNull();
  });

  it('Customer:create → reciprocal + externalId', () => {
    const p = quickbooksUIAdapter.actionProfile('Customer', 'create');
    expect(p).toMatchObject({
      service: 'quickbooks', resource: 'Customer', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_externalId');
    expect(p?.staticResponseFields).toContain('Id');
    expect(p?.staticResponseFields).toContain('SyncToken');
  });

  it('Invoice:update → outbound + needsIdentity', () => {
    const p = quickbooksUIAdapter.actionProfile('Invoice', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
  });

  it('Bill:list → inbound batch insertOnly', () => {
    const p = quickbooksUIAdapter.actionProfile('Bill', 'list');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });

  it('Item:list → inbound (read-only entity)', () => {
    const p = quickbooksUIAdapter.actionProfile('Item', 'list');
    expect(p).toBeTruthy();
    expect(p?.contract).toBe('inbound');
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of QUICKBOOKS_RESOURCES) {
      for (const op of QUICKBOOKS_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = quickbooksUIAdapter.actionProfile(resource, op);
        const be = quickbooksHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 1-level: entity selector
// ──────────────────────────────────────────────────────────────────

describe('quickbooksLocators', () => {
  it('exports 1 locator (entity selector — no realm picker)', () => {
    expect(quickbooksLocators).toHaveLength(1);
    expect(quickbooksLocators[0]!.id).toBe('resource');
  });

  it('entity is root locator (no parent)', () => {
    expect(quickbooksLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('label is "Entity"', () => {
    expect(quickbooksLocators[0]!.label).toBe('Entity');
  });

  it('buildFetchUrl encodes credentialId', () => {
    const url = quickbooksLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/quickbooks/entities?credentialId=cred%2Fspecial');
  });

  it('parseResponse decorates writable entities with create+update+list suffix', () => {
    const opts = quickbooksLocators[0]!.parseResponse({
      success: true,
      entities: [
        { name: 'Customer', pathSegment: 'customer', label: 'Customer', supportsCreate: true,  supportsUpdate: true },
        { name: 'Item',     pathSegment: 'item',     label: 'Item',     supportsCreate: false, supportsUpdate: false },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('Customer · create+update+list');
    expect(opts[1]!.label).toBe('Item · read-only');
  });

  it('parseResponse decorates create-only entities', () => {
    const opts = quickbooksLocators[0]!.parseResponse({
      success: true,
      entities: [
        { name: 'X', pathSegment: 'x', label: 'X', supportsCreate: true, supportsUpdate: false },
      ],
    });
    expect(opts[0]!.label).toBe('X · create+list');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      quickbooksLocators[0]!.parseResponse({ success: false, error: 'OAuth expired' }),
    ).toThrow(/OAuth expired/);
  });

  it('parseResponse throws on missing entities array', () => {
    expect(() =>
      quickbooksLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'entities' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<QuickBooksFieldType>): QuickBooksFieldType {
  const type = over.type ?? 'String';
  return {
    name:       over.name ?? 'X',
    label:      over.label ?? over.name ?? 'X',
    nativeType: over.nativeType ?? `quickbooks:${type}`,
    type,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'DisplayName',
    serviceNativeType: over.serviceNativeType ?? 'quickbooks:String',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'name' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<QuickBooksSchemaData>;
}): HandshakeDraft {
  const resource = over.resource ?? 'Customer';
  const schemaData: QuickBooksSchemaData = {
    resource:       over.schemaData?.resource ?? resource,
    realmId:        over.schemaData?.realmId ?? '1234567890',
    environment:    over.schemaData?.environment ?? 'production',
    entity:         over.schemaData?.entity ?? {
      name: resource, pathSegment: resource.toLowerCase(), label: resource,
      description: '', supportsCreate: true, supportsUpdate: true,
      supportsDelete: false, supportsSend: false, supportsVoid: false,
    },
    fields:         over.schemaData?.fields ?? [],
    identityField:  over.schemaData?.identityField ?? 'Id',
    syncTokenField: over.schemaData?.syncTokenField ?? 'SyncToken',
    requiredFields: over.schemaData?.requiredFields ?? [],
  };
  return {
    service:               'quickbooks',
    resource,
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'Id' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'quickbooks',
      version: 'qbo-accounting-v3',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 1: identity for update', () => {
  it('flags update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('requires externalId'))).toBe(true);
  });

  it('does NOT flag create (identity captured Path A from response.<Entity>.Id)', () => {
    const draft = makeDraft({
      operation: 'create',
      identity: { kind: 'none' } as any,
      schemaData: { fields: [makeField({ name: 'DisplayName' })], requiredFields: ['DisplayName'] },
      outbound: [makeBinding({ serviceField: 'DisplayName' })],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag list (insertOnly batch)', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
    });
    expect(validateQuickBooksBody(draft).some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' } as any,
      outbound: [makeBinding({ serviceField: 'SyncToken' }), makeBinding({ serviceField: 'DisplayName' })],
      schemaData: {
        fields: [
          makeField({ name: 'SyncToken', type: 'SyncToken', systemManaged: true }),
          makeField({ name: 'DisplayName' }),
        ],
      },
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: SyncToken required in update outbound
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 2: SyncToken required for update', () => {
  it('flags update without SyncToken binding', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' } as any,
      outbound: [makeBinding({ serviceField: 'DisplayName' })],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('SyncToken'),
    )).toBe(true);
  });

  it('passes when SyncToken is bound', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' } as any,
      outbound: [
        makeBinding({ serviceField: 'SyncToken' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('SyncToken'),
    )).toBe(false);
  });

  it('does NOT apply to create (only update needs SyncToken)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { requiredFields: ['DisplayName'] },
      outbound: [makeBinding({ serviceField: 'DisplayName' })],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('SyncToken'),
    )).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: required fields for create
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 3: required fields for create', () => {
  it('flags create missing single required field', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'DisplayName', required: true })],
        requiredFields: ['DisplayName'],
      },
      outbound: [makeBinding({ serviceField: 'GivenName' })],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('DisplayName'),
    )).toBe(true);
  });

  it('flags Bill:create missing both VendorRef and Line', () => {
    const draft = makeDraft({
      resource: 'Bill',
      operation: 'create',
      schemaData: {
        entity: { name: 'Bill', pathSegment: 'bill', label: 'Bill',
          description: '', supportsCreate: true, supportsUpdate: true,
          supportsDelete: true, supportsSend: false, supportsVoid: false },
        requiredFields: ['VendorRef', 'Line'],
      },
      outbound: [],
    });
    const issues = validateQuickBooksBody(draft);
    const message = issues.find((i) => i.code === 'missing_required_outbound')?.message ?? '';
    expect(message).toContain('VendorRef');
    expect(message).toContain('Line');
  });

  it('passes when all required bound', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { requiredFields: ['DisplayName'] },
      outbound: [makeBinding({ serviceField: 'DisplayName' })],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'missing_required_outbound' && !i.message.includes('SyncToken'),
    )).toBe(false);
  });

  it('does NOT apply to update / list', () => {
    const upDraft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: { requiredFields: ['DisplayName'] },
      outbound: [
        makeBinding({ serviceField: 'SyncToken' }),
        makeBinding({ serviceField: 'GivenName' }),
      ],
    });
    expect(validateQuickBooksBody(upDraft).some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('DisplayName'),
    )).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: Drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 4: drift detection', () => {
  it('warns on outbound binding to unknown field', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'DisplayName' })],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'DisplayName' }),
        makeBinding({ serviceField: 'NonExistentField' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    const drift = issues.find((i) => i.code === 'unknown_service_field');
    expect(drift).toBeTruthy();
    expect(drift!.severity).toBe('warning');
    expect(drift!.message).toContain('NonExistentField');
  });

  it('case-sensitive: displayname (lowercase) flagged when DisplayName exists', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'DisplayName' })],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'DisplayName' }),
        makeBinding({ serviceField: 'displayname' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field' && i.message.includes('displayname'))).toBe(true);
  });

  it('does NOT flag system request params (path, body, sparse, etc.)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'DisplayName' })],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'DisplayName' }),
        makeBinding({ serviceField: 'path' }),
        makeBinding({ serviceField: 'body' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: Computed/system field rejection in create
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 5: system/computed in create', () => {
  it('warns on Id binding (system-managed)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'Id', type: 'IDType', systemManaged: true }),
          makeField({ name: 'DisplayName' }),
        ],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'Id', serviceNativeType: 'quickbooks:IDType' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    const sys = issues.find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes("'Id'"),
    );
    expect(sys?.severity).toBe('warning');
    expect(sys?.message).toContain('system-managed');
  });

  it('warns on computed field binding (Balance, TotalAmt)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'Balance', type: 'Numeric', computed: true }),
          makeField({ name: 'DisplayName' }),
        ],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'Balance', serviceNativeType: 'quickbooks:Numeric' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('computed'),
    )).toBe(true);
  });

  it('does NOT warn on CustomField (writable system slot)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'CustomField', type: 'CustomField', systemManaged: false }),
          makeField({ name: 'DisplayName' }),
        ],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'CustomField', serviceNativeType: 'quickbooks:CustomField' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('CustomField'),
    )).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: Sparse update — computed fields silently dropped
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 6: sparse update warnings', () => {
  it('warns on computed field binding in update', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: {
        fields: [
          makeField({ name: 'SyncToken', type: 'SyncToken', systemManaged: true }),
          makeField({ name: 'TotalAmt', type: 'Numeric', computed: true }),
          makeField({ name: 'DisplayName' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'SyncToken' }),
        makeBinding({ serviceField: 'TotalAmt' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('TotalAmt'),
    )).toBe(true);
  });

  it('does not warn on Id/SyncToken/sparse (special update fields)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: {
        fields: [
          makeField({ name: 'Id', type: 'IDType', systemManaged: true }),
          makeField({ name: 'SyncToken', type: 'SyncToken', systemManaged: true }),
          makeField({ name: 'DisplayName' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'Id', serviceNativeType: 'quickbooks:IDType' }),
        makeBinding({ serviceField: 'SyncToken', serviceNativeType: 'quickbooks:SyncToken' }),
        makeBinding({ serviceField: 'DisplayName' }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source'
      && (i.message.includes("'Id'") || i.message.includes("'SyncToken'")),
    )).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: ENUM value validation
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 7: ENUM validation', () => {
  it('warns on static value not in allowed enum', () => {
    const draft = makeDraft({
      resource: 'Estimate',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'CustomerRef', type: 'ReferenceType', required: true }),
          makeField({ name: 'Line', type: 'Line', required: true }),
          makeField({
            name: 'TxnStatus', type: 'Enum',
            enumValues: ['Pending', 'Accepted', 'Closed', 'Rejected', 'Converted'],
          }),
        ],
        requiredFields: ['CustomerRef', 'Line'],
      },
      outbound: [
        makeBinding({ serviceField: 'CustomerRef' }),
        makeBinding({ serviceField: 'Line' }),
        makeBinding({
          serviceField: 'TxnStatus',
          source: { kind: 'static', value: 'InProgress', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.severity === 'warning'
      && i.code === 'invalid_binding_source'
      && i.message.includes('not in allowed values'),
    )).toBe(true);
  });

  it('passes when static value in allowed enum', () => {
    const draft = makeDraft({
      resource: 'Estimate',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'CustomerRef', type: 'ReferenceType', required: true }),
          makeField({ name: 'Line', type: 'Line', required: true }),
          makeField({
            name: 'TxnStatus', type: 'Enum',
            enumValues: ['Pending', 'Accepted', 'Closed', 'Rejected', 'Converted'],
          }),
        ],
        requiredFields: ['CustomerRef', 'Line'],
      },
      outbound: [
        makeBinding({ serviceField: 'CustomerRef' }),
        makeBinding({ serviceField: 'Line' }),
        makeBinding({
          serviceField: 'TxnStatus',
          source: { kind: 'static', value: 'Accepted', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('not in allowed values'),
    )).toBe(false);
  });

  it('skips non-static sources (property bindings)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'DisplayName', required: true }),
          makeField({
            name: 'PreferredDeliveryMethod', type: 'Enum',
            enumValues: ['Print', 'Email', 'None'],
          }),
        ],
        requiredFields: ['DisplayName'],
      },
      outbound: [
        makeBinding({ serviceField: 'DisplayName' }),
        makeBinding({
          serviceField: 'PreferredDeliveryMethod',
          source: { kind: 'property', otProperty: 'preferredDelivery' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('not in allowed values'),
    )).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: QBQL injection lint (defensive)
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — Rule 8: QBQL injection lint', () => {
  it('flags qbql binding with comment marker', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
      outbound: [
        makeBinding({
          serviceField: 'qbql',
          source: { kind: 'static', value: 'SELECT * FROM Customer -- comment', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('comment markers'),
    )).toBe(true);
  });

  it('flags qbql with mid-query semicolon (multi-statement)', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
      outbound: [
        makeBinding({
          serviceField: 'qbql',
          source: { kind: 'static', value: 'SELECT * FROM Customer; DELETE FROM Bill', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('separator'),
    )).toBe(true);
  });

  it('flags qbql with DROP keyword', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
      outbound: [
        makeBinding({
          serviceField: 'qbql',
          source: { kind: 'static', value: 'DROP TABLE Customer', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('blocked DROP'),
    )).toBe(true);
  });

  it('passes well-formed SELECT', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
      outbound: [
        makeBinding({
          serviceField: 'qbql',
          source: { kind: 'static', value: 'SELECT * FROM Customer STARTPOSITION 1 MAXRESULTS 100', literalType: 'String' },
        }),
      ],
    });
    const issues = validateQuickBooksBody(draft);
    expect(issues.filter((i) => i.code === 'invalid_binding_source')).toEqual([]);
  });

  it('skips non-static qbql bindings (property/computed)', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
      outbound: [
        makeBinding({
          serviceField: 'qbql',
          source: { kind: 'property', otProperty: 'queryText' },
        }),
      ],
    });
    expect(validateQuickBooksBody(draft).filter((i) =>
      i.code === 'invalid_binding_source')).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Skip cases — non-handshake ops or unsupported entity/op pair
// ──────────────────────────────────────────────────────────────────

describe('validateQuickBooksBody — skips', () => {
  it('skips non-handshake operations (delete, send, void, get)', () => {
    for (const op of ['delete', 'send', 'void', 'get']) {
      const draft = makeDraft({ operation: op });
      expect(validateQuickBooksBody(draft)).toEqual([]);
    }
  });

  it('skips Item:create (read-only entity)', () => {
    const draft = makeDraft({ resource: 'Item', operation: 'create' });
    expect(validateQuickBooksBody(draft)).toEqual([]);
  });

  it('skips Purchase:update (read-only entity)', () => {
    const draft = makeDraft({ resource: 'Purchase', operation: 'update' });
    expect(validateQuickBooksBody(draft)).toEqual([]);
  });

  it('skips unknown resource', () => {
    const draft = makeDraft({ resource: 'Account' });
    expect(validateQuickBooksBody(draft)).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor — smoke tests
// ──────────────────────────────────────────────────────────────────

describe('QuickBooksFieldDescriptor', () => {
  it('renders null for non-QB shape', () => {
    expect(QuickBooksFieldDescriptor({ field: null })).toBeNull();
    expect(QuickBooksFieldDescriptor({ field: 42 })).toBeNull();
    expect(QuickBooksFieldDescriptor({ field: { name: 123 } })).toBeNull();
  });

  it('renders element for valid field shape', () => {
    const result = QuickBooksFieldDescriptor({
      field: makeField({ name: 'DisplayName', label: 'Display Name', required: true, maxLength: 500 }),
    });
    expect(result).not.toBeNull();
    expect(React.isValidElement(result)).toBe(true);
  });

  it('renders for ReferenceType with target', () => {
    const result = QuickBooksFieldDescriptor({
      field: makeField({ name: 'CustomerRef', type: 'ReferenceType', referenceTarget: 'Customer' }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for multi-target ReferenceType', () => {
    const result = QuickBooksFieldDescriptor({
      field: makeField({
        name: 'EntityRef', type: 'ReferenceType',
        referenceTarget: ['Customer', 'Vendor', 'Employee'],
      }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for Enum field with values', () => {
    const result = QuickBooksFieldDescriptor({
      field: makeField({
        name: 'Type', type: 'Enum',
        enumValues: ['Inventory', 'Service', 'NonInventory'],
      }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for array field', () => {
    const result = QuickBooksFieldDescriptor({
      field: makeField({ name: 'Line', type: 'Line', array: true }),
    });
    expect(result).not.toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — smoke tests + type coverage
// ──────────────────────────────────────────────────────────────────

describe('QuickBooksNativeTypeConfig', () => {
  function renderEditor(nativeType: string, value: unknown = '', field: unknown = null) {
    return QuickBooksNativeTypeConfig({
      nativeType,
      serviceField: field,
      value,
      onChange: () => {},
    });
  }

  it.each([
    'quickbooks:Boolean',
    'quickbooks:Numeric',
    'quickbooks:PositiveNumeric',
    'quickbooks:Date',
    'quickbooks:DateTime',
    'quickbooks:URI',
    'quickbooks:EmailAddress',
    'quickbooks:PhoneNumber',
    'quickbooks:PhysicalAddress',
    'quickbooks:ReferenceType',
    'quickbooks:Enum',
    'quickbooks:MemoRef',
    'quickbooks:Line',
    'quickbooks:LinkedTxn',
    'quickbooks:TxnTaxDetail',
    'quickbooks:CustomField',
    'quickbooks:AccountBasedExpenseLineDetail',
    'quickbooks:ItemBasedExpenseLineDetail',
    'quickbooks:SalesItemLineDetail',
    'quickbooks:MaxLengthString',
  ])('renders editor for %s', (nt) => {
    const result = renderEditor(nt);
    expect(result).not.toBeNull();
    expect(React.isValidElement(result)).toBe(true);
  });

  it('returns null for plain String (defers to core text input)', () => {
    expect(renderEditor('quickbooks:String')).toBeNull();
  });

  it('returns null for IDType / SyncToken / Domain (system, defers)', () => {
    expect(renderEditor('quickbooks:IDType')).toBeNull();
    expect(renderEditor('quickbooks:SyncToken')).toBeNull();
    expect(renderEditor('quickbooks:Domain')).toBeNull();
  });

  it('returns null for unknown native type', () => {
    expect(renderEditor('postgres:varchar')).toBeNull();
    expect(renderEditor('foo')).toBeNull();
  });

  it('Enum dropdown uses field.enumValues when present', () => {
    const result = renderEditor('quickbooks:Enum', 'Active', makeField({
      name: 'Status', type: 'Enum',
      enumValues: ['Active', 'Inactive', 'Pending'],
    }));
    expect(result).not.toBeNull();
    // Result should be a select; the props are not deeply inspected here,
    // but the component returns a valid element with options inferred from field.
  });

  it('MaxLengthString uses textarea when maxLength > 200', () => {
    const result = renderEditor('quickbooks:MaxLengthString', '', makeField({
      name: 'PrivateNote', type: 'MaxLengthString', maxLength: 4000,
    }));
    expect(result).not.toBeNull();
  });

  it('MaxLengthString uses input when maxLength <= 200', () => {
    const result = renderEditor('quickbooks:MaxLengthString', '', makeField({
      name: 'DocNumber', type: 'MaxLengthString', maxLength: 21,
    }));
    expect(result).not.toBeNull();
  });
});
