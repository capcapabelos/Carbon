// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/salesforce.test.ts — Fase 12.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  SALESFORCE_OPERATIONS_PER_RESOURCE,
  SALESFORCE_RESOURCES,
  salesforceLocators,
  salesforceUIAdapter,
  validateSalesforceBody,
} from './salesforce';
import type {
  HandshakeDraft,
  OutboundBinding,
  SalesforceFieldDescriptor,
  SalesforceRecordTypeDescriptor,
  SalesforceSchemaData,
} from '@/lib/handshake/types';
import { salesforceHandshakeAdapter } from '@/lib/handshake/adapters/salesforce';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('salesforceUIAdapter: auto-registration', () => {
  it('registers under service key "salesforce" on import', () => {
    expect(tryGetUIAdapter('salesforce')).toBe(salesforceUIAdapter);
  });

  it('getUIAdapter("salesforce") returns same instance', () => {
    expect(getUIAdapter('salesforce')).toBe(salesforceUIAdapter);
  });

  it('displayName is "Salesforce"', () => {
    expect(salesforceUIAdapter.displayName).toBe('Salesforce');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('salesforceUIAdapter: supported* introspection', () => {
  it('supportedResources returns the 8 supported resources', () => {
    expect(salesforceUIAdapter.supportedResources()).toEqual([
      'lead', 'contact', 'account', 'opportunity', 'case', 'task', 'customObject', 'user',
    ]);
  });

  it.each([
    ['lead',         ['create', 'upsert', 'update', 'get', 'getAll', 'addNote']],
    ['contact',      ['create', 'upsert', 'update', 'get', 'getAll', 'addNote']],
    ['account',      ['create', 'upsert', 'update', 'get', 'getAll', 'addNote']],
    ['opportunity',  ['create', 'upsert', 'update', 'get', 'getAll', 'addNote']],
    ['case',         ['create', 'update', 'get', 'getAll', 'addComment']],
    ['task',         ['create', 'update', 'get', 'getAll']],
    ['customObject', ['create', 'upsert', 'update', 'get', 'getAll']],
    ['user',         ['get', 'getAll']],
  ])('supportedOperations(%s) → %j', (resource, ops) => {
    expect(salesforceUIAdapter.supportedOperations(resource)).toEqual(ops);
  });

  it('unknown resource returns []', () => {
    expect(salesforceUIAdapter.supportedOperations('attachment')).toEqual([]);
  });

  it('total ops = 40 (matches backend)', () => {
    let total = 0;
    for (const r of SALESFORCE_RESOURCES) {
      total += (SALESFORCE_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(40);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('salesforceUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(salesforceUIAdapter.actionProfile('attachment', 'create')).toBeNull();
  });

  it('returns null for governed ops', () => {
    expect(salesforceUIAdapter.actionProfile('lead', 'delete')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('lead', 'addToCampaign')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('lead', 'getSummary')).toBeNull();
  });

  it('returns null for resource-specific unsupported ops', () => {
    expect(salesforceUIAdapter.actionProfile('case', 'upsert')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('case', 'addNote')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('task', 'upsert')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('task', 'addNote')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('user', 'create')).toBeNull();
    expect(salesforceUIAdapter.actionProfile('customObject', 'addNote')).toBeNull();
  });

  it('lead:create → reciprocal + none', () => {
    const p = salesforceUIAdapter.actionProfile('lead', 'create');
    expect(p).toMatchObject({
      service: 'salesforce', resource: 'lead', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('Id');
    expect(p?.staticResponseFields).toContain('CreatedDate');
  });

  it('contact:upsert → reciprocal + fieldMatch', () => {
    const p = salesforceUIAdapter.actionProfile('contact', 'upsert');
    expect(p?.identityKind).toBe('fieldMatch');
    expect(p?.contract).toBe('reciprocal');
  });

  it('lead:getAll → inbound batch insertOnly', () => {
    const p = salesforceUIAdapter.actionProfile('lead', 'getAll');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      batchInbound: true,
    });
  });

  it('lead:addNote → outbound + externalId', () => {
    const p = salesforceUIAdapter.actionProfile('lead', 'addNote');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
  });

  it('case:addComment → outbound + externalId', () => {
    const p = salesforceUIAdapter.actionProfile('case', 'addComment');
    expect(p?.contract).toBe('outbound');
  });

  it('user:get/getAll: hasOutbound=false (read-only directory)', () => {
    expect(salesforceUIAdapter.actionProfile('user', 'get')?.hasOutbound).toBe(false);
    expect(salesforceUIAdapter.actionProfile('user', 'getAll')?.hasOutbound).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  // Cross-check: para cada resource×op del UI, el backend debe tener el mismo profile.
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of SALESFORCE_RESOURCES) {
      for (const op of SALESFORCE_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = salesforceUIAdapter.actionProfile(resource, op);
        const be = salesforceHandshakeAdapter.actionProfile(resource, op);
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

describe('salesforceLocators', () => {
  it('exports 2 locators in order: sObjectName, recordTypeId', () => {
    expect(salesforceLocators).toHaveLength(2);
    expect(salesforceLocators[0]!.id).toBe('sObjectName');
    expect(salesforceLocators[1]!.id).toBe('recordTypeId');
  });

  it('sObjectName is root locator (no parent)', () => {
    expect(salesforceLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('recordTypeId has parent=sObjectName', () => {
    expect(salesforceLocators[1]!.parentLocatorId).toBe('sObjectName');
  });

  it('sObjectName.buildFetchUrl encodes credentialId', () => {
    const url = salesforceLocators[0]!.buildFetchUrl({
      credentialId: 'abc/def',
      parentValues: {},
    });
    expect(url).toBe('/api/services/salesforce/sObjects?credentialId=abc%2Fdef');
  });

  it('recordTypeId.buildFetchUrl returns null without parent value', () => {
    const url = salesforceLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('recordTypeId.buildFetchUrl includes sObject when parent is set', () => {
    const url = salesforceLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { sObjectName: 'Account' },
    });
    expect(url).toBe('/api/services/salesforce/recordTypes?credentialId=abc&sObject=Account');
  });

  it('sObjectName.parseResponse parses standard sObject row', () => {
    const opts = salesforceLocators[0]!.parseResponse({
      success: true,
      sObjects: [
        { name: 'Account', label: 'Account', custom: false },
        { name: 'Lead',    label: 'Lead',    custom: false },
      ],
    });
    expect(opts).toEqual([
      { value: 'Account', label: 'Account (Account)' },
      { value: 'Lead',    label: 'Lead (Lead)' },
    ]);
  });

  it('sObjectName.parseResponse marks custom sObjects with " · custom" suffix', () => {
    const opts = salesforceLocators[0]!.parseResponse({
      success: true,
      sObjects: [
        { name: 'MyThing__c', label: 'My Thing', custom: true },
      ],
    });
    expect(opts[0]!.label).toContain('custom');
    expect(opts[0]!.label).toContain('MyThing__c');
  });

  it('recordTypeId.parseResponse marks default RT', () => {
    const opts = salesforceLocators[1]!.parseResponse({
      success: true,
      recordTypes: [
        { recordTypeId: 'A', name: 'Standard', developerName: 'Std', defaultRecordTypeMapping: true },
        { recordTypeId: 'B', name: 'VIP',      developerName: 'VIP', defaultRecordTypeMapping: false },
      ],
    });
    expect(opts).toEqual([
      { value: 'A', label: 'Standard · default' },
      { value: 'B', label: 'VIP' },
    ]);
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      salesforceLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      salesforceLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'sObjects' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<SalesforceFieldDescriptor>): SalesforceFieldDescriptor {
  return {
    name:              over.name ?? 'Foo',
    label:             over.label ?? over.name ?? 'Foo',
    type:              over.type ?? 'string',
    nativeType:        over.nativeType ?? 'salesforce:string',
    custom:            over.custom ?? false,
    calculated:        over.calculated ?? false,
    nillable:          over.nillable ?? true,
    createable:        over.createable ?? true,
    updateable:        over.updateable ?? true,
    defaultedOnCreate: over.defaultedOnCreate ?? false,
    writable:          over.writable ?? true,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'Foo',
    serviceNativeType: over.serviceNativeType ?? 'salesforce:string',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'foo' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<SalesforceSchemaData>;
}): HandshakeDraft {
  const schemaData: SalesforceSchemaData = {
    resource:      over.schemaData?.resource ?? over.resource ?? 'lead',
    sObjectName:   over.schemaData?.sObjectName ?? 'Lead',
    sObjectLabel:  over.schemaData?.sObjectLabel ?? 'Lead',
    sObjectCustom: over.schemaData?.sObjectCustom ?? false,
    fields:        over.schemaData?.fields ?? [],
    ...(over.schemaData?.recordTypes ? { recordTypes: over.schemaData.recordTypes } : {}),
    ...(over.schemaData?.selectedRecordTypeId ? { selectedRecordTypeId: over.schemaData.selectedRecordTypeId } : {}),
  };
  return {
    service:               'salesforce',
    resource:              over.resource ?? 'lead',
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'salesforce',
      version: 'v59.0',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 1: required fields
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 1: required fields', () => {
  it('flags missing required field on create', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'Email', nillable: false, createable: true, defaultedOnCreate: false, writable: true }),
          makeField({ name: 'FirstName', nillable: true, createable: true }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'FirstName' })],
    });
    const issues = validateSalesforceBody(draft);
    const required = issues.find((i) => i.code === 'missing_required_outbound');
    expect(required).toBeTruthy();
    expect(required!.message).toContain("'Email'");
    expect(required!.severity).toBe('error');
  });

  it('skips fields with defaultedOnCreate (SF auto-fills)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'OwnerId', nillable: false, defaultedOnCreate: true }),
        ],
      },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });

  it('skips read-only fields (Id is read-only by definition)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'Id', nillable: false, createable: false, updateable: false, writable: false }),
        ],
      },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });

  it('does not run for non-create ops', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      schemaData: {
        fields: [
          makeField({ name: 'Email', nillable: false, createable: true, writable: true }),
        ],
      },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 2: upsert needs externalIdField + Value
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 2: upsert externalId fields', () => {
  it('flags missing externalIdField + externalIdValue on upsert', () => {
    const draft = makeDraft({
      operation: 'upsert',
      identity: { kind: 'fieldMatch', mergeKeys: [] },
      outbound: [makeBinding({ serviceField: 'Email' })],
    });
    const issues = validateSalesforceBody(draft);
    const issuesByMsg = issues.map((i) => i.message);
    expect(issuesByMsg.some((m) => m.includes("'externalIdField'"))).toBe(true);
    expect(issuesByMsg.some((m) => m.includes("'externalIdValue'"))).toBe(true);
  });

  it('passes when both bindings present', () => {
    const draft = makeDraft({
      operation: 'upsert',
      identity: { kind: 'fieldMatch', mergeKeys: [] },
      outbound: [
        makeBinding({ serviceField: 'externalIdField', serviceNativeType: 'salesforce:externalIdField',
                      source: { kind: 'static', value: 'External_Id__c', literalType: 'String' } }),
        makeBinding({ serviceField: 'externalIdValue', serviceNativeType: 'salesforce:externalIdValue' }),
      ],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 3: identity for update/get
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 3: identity for update/get', () => {
  it('flags update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'none' },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')).toBeTruthy();
  });

  it('flags get without externalId identity', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'fieldMatch', mergeKeys: [] },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')).toBeTruthy();
  });

  it('passes update with externalId', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', otProperty: 'sfId', serviceField: 'Id' },
      outbound: [makeBinding({ serviceField: 'Email' })],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'invalid_identity')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 4: record type required when multi-RT
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 4: record type for multi-RT sObjects', () => {
  const recordTypes: SalesforceRecordTypeDescriptor[] = [
    { recordTypeId: 'A', name: 'Standard', developerName: 'Std', defaultRecordTypeMapping: true },
    { recordTypeId: 'B', name: 'VIP',      developerName: 'VIP', defaultRecordTypeMapping: false },
  ];

  it('warns when create on multi-RT without recordTypeId binding/selection', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { recordTypes, sObjectName: 'Account' },
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes('record types'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('passes when recordTypeId is in outbound', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { recordTypes, sObjectName: 'Account' },
      outbound: [
        makeBinding({ serviceField: 'recordTypeId', serviceNativeType: 'salesforce:recordTypeId' }),
      ],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.find((i) => i.message.includes('record types'))).toBeUndefined();
  });

  it('passes when selectedRecordTypeId in snapshot', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { recordTypes, sObjectName: 'Account', selectedRecordTypeId: 'A' },
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.find((i) => i.message.includes('record types'))).toBeUndefined();
  });

  it('does not warn for sObjects with single (master) RT', () => {
    const draft = makeDraft({
      operation: 'create',
      // schemaData omits recordTypes (only 1 RT means UI omits the field)
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.find((i) => i.message.includes('record types'))).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 5: read-only field rejection
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 5: read-only / formula fields', () => {
  it('flags formula field in outbound (calculated=true)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'Total__c', calculated: true, writable: false }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Total__c' })],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes('formula'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('flags non-writable field that is not calculated', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'CreatedDate', createable: false, updateable: false, writable: false }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'CreatedDate' })],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes('read-only'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('passes writable field', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'Email', writable: true })],
      },
      outbound: [makeBinding({ serviceField: 'Email' })],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'invalid_binding_source')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 6: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 6: drift detection', () => {
  it('warns when outbound binds field not in snapshot', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'Email' })],
      },
      outbound: [makeBinding({ serviceField: 'Phantom__c' })],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.code === 'unknown_service_field',
    );
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toContain('Phantom__c');
  });

  it('does not warn for system fields (sObjectName, recordTypeId, etc.)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'Email', nillable: false, defaultedOnCreate: false })],
      },
      outbound: [
        makeBinding({ serviceField: 'sObjectName', serviceNativeType: 'salesforce:sObjectName' }),
        makeBinding({ serviceField: 'recordTypeId', serviceNativeType: 'salesforce:recordTypeId' }),
        makeBinding({ serviceField: 'limit', serviceNativeType: 'salesforce:limit' }),
        makeBinding({ serviceField: 'Email' }),
      ],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'unknown_service_field')).toHaveLength(0);
  });

  it('does not run when fields are empty (no snapshot to compare)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { fields: [] },
      outbound: [makeBinding({ serviceField: 'Anything' })],
    });
    const issues = validateSalesforceBody(draft);
    expect(issues.filter((i) => i.code === 'unknown_service_field')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 7: picklist value membership
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 7: picklist values', () => {
  it('flags static value not in restricted picklist', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'Type', type: 'picklist', nativeType: 'salesforce:enumeration',
            restrictedPicklist: true,
            picklistValues: [
              { value: 'Customer', label: 'Customer', active: true,  defaultValue: false },
              { value: 'Prospect', label: 'Prospect', active: true,  defaultValue: true  },
            ],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'Type',
          serviceNativeType: 'salesforce:enumeration',
          source: { kind: 'static', value: 'InvalidType', literalType: 'String' },
        }),
      ],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.code === 'type_mismatch',
    );
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('InvalidType');
  });

  it('passes valid picklist value', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'Type', restrictedPicklist: true,
            picklistValues: [{ value: 'Customer', label: 'Customer', active: true, defaultValue: false }],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'Type',
          source: { kind: 'static', value: 'Customer', literalType: 'String' },
        }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) => i.code === 'type_mismatch')).toHaveLength(0);
  });

  it('multipicklist: rejects array with invalid picks', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'Tags__c', type: 'multipicklist',
            nativeType: 'salesforce:multipleEnums',
            restrictedPicklist: true,
            picklistValues: [
              { value: 'A', label: 'A', active: true, defaultValue: false },
              { value: 'B', label: 'B', active: true, defaultValue: false },
            ],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'Tags__c',
          source: { kind: 'static', value: ['A', 'X', 'Y'], literalType: 'Array' },
        }),
      ],
    });
    const issue = validateSalesforceBody(draft).find((i) => i.code === 'type_mismatch');
    expect(issue?.message).toContain('X');
    expect(issue?.message).toContain('Y');
  });

  it('does NOT validate non-restricted picklist (SF accepts new values)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'Industry',
            restrictedPicklist: false,
            picklistValues: [{ value: 'Tech', label: 'Tech', active: true, defaultValue: false }],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'Industry',
          source: { kind: 'static', value: 'Cottage Industry', literalType: 'String' },
        }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) => i.code === 'type_mismatch')).toHaveLength(0);
  });

  it('skips inactive picklist values from "allowed" set', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'Status', restrictedPicklist: true,
            picklistValues: [
              { value: 'Open',     label: 'Open',     active: true,  defaultValue: false },
              { value: 'Archived', label: 'Archived', active: false, defaultValue: false },
            ],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'Status',
          source: { kind: 'static', value: 'Archived', literalType: 'String' },
        }),
      ],
    });
    const issue = validateSalesforceBody(draft).find((i) => i.code === 'type_mismatch');
    expect(issue).toBeTruthy();
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 8: SOQL injection check
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 8: SOQL injection', () => {
  it.each([
    ["Status = 'Open'; DROP TABLE", 'getAll', 'where', /;|DROP/],
    ['CreatedDate DESC; UNION SELECT', 'getAll', 'orderBy', /;|UNION/],
    ["X = 'Y' /* comment */", 'getAll', 'where', /\/\*/],
    ['DELETE FROM Lead', 'getAll', 'where', /DELETE/],
  ])('flags %s in %s.%s', (val, op, field, _patternIgnored) => {
    const draft = makeDraft({
      operation: op as 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: field,
          serviceNativeType: `salesforce:${field}`,
          source: { kind: 'static', value: val, literalType: 'String' },
        }),
      ],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes('forbidden SOQL pattern'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('passes safe where clause', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: 'where',
          serviceNativeType: 'salesforce:where',
          source: { kind: 'static', value: "Status = 'Open' AND Type = 'Customer'", literalType: 'String' },
        }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) =>
      i.message.includes('forbidden SOQL pattern'),
    )).toHaveLength(0);
  });

  it('passes safe orderBy clause', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: 'orderBy',
          serviceNativeType: 'salesforce:orderBy',
          source: { kind: 'static', value: 'CreatedDate DESC', literalType: 'String' },
        }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) =>
      i.message.includes('forbidden SOQL pattern'),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 9: polymorphic lookup hint
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 9: polymorphic lookups', () => {
  it('warns about polymorphic ref with static value', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'WhoId', type: 'reference', nativeType: 'salesforce:reference',
            referenceTo: ['Lead', 'Contact'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'WhoId',
          serviceNativeType: 'salesforce:reference',
          source: { kind: 'static', value: '003ABC', literalType: 'String' },
        }),
      ],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes('polymorphic'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('does NOT warn on single-target reference', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'OwnerId', type: 'reference',
            referenceTo: ['User'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'OwnerId',
          source: { kind: 'static', value: '005ABC', literalType: 'String' },
        }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) =>
      i.message.includes('polymorphic'),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Rule 10: addNote/addComment require body
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — Rule 10: body for note/comment', () => {
  it('flags addNote without body binding', () => {
    const draft = makeDraft({
      operation: 'addNote',
      identity: { kind: 'externalId', otProperty: 'leadId', serviceField: 'Id' },
      outbound: [makeBinding({ serviceField: 'title', serviceNativeType: 'salesforce:title' })],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes("'body'"),
    );
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('Note.Body');
  });

  it('flags addComment without body binding', () => {
    const draft = makeDraft({
      resource: 'case',
      operation: 'addComment',
      identity: { kind: 'externalId', otProperty: 'caseId', serviceField: 'Id' },
      outbound: [],
    });
    const issue = validateSalesforceBody(draft).find((i) =>
      i.message.includes("'body'"),
    );
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('CaseComment.CommentBody');
  });

  it('passes addNote with body binding', () => {
    const draft = makeDraft({
      operation: 'addNote',
      identity: { kind: 'externalId', otProperty: 'leadId', serviceField: 'Id' },
      outbound: [
        makeBinding({ serviceField: 'body', serviceNativeType: 'salesforce:body' }),
      ],
    });
    expect(validateSalesforceBody(draft).filter((i) =>
      i.message.includes("'body'"),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — opt-out & sanity
// ──────────────────────────────────────────────────────────────────

describe('validateSalesforceBody — opt-out / sanity', () => {
  it('returns [] for unsupported ops (delete, addToCampaign, etc.)', () => {
    const draft = makeDraft({ operation: 'delete' });
    expect(validateSalesforceBody(draft)).toEqual([]);
  });

  it('handles missing serviceSchemaSnapshot gracefully', () => {
    const draft = {
      service: 'salesforce',
      resource: 'lead',
      operation: 'create',
      contract: 'reciprocal',
      identity: { kind: 'none' },
      outbound: [],
      inbound: [],
    } as unknown as HandshakeDraft;
    const issues = validateSalesforceBody(draft);
    expect(Array.isArray(issues)).toBe(true);
  });
});
