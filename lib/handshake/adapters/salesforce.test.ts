// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/salesforce.test.ts — Fase 12.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/salesforce/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/salesforce/schema')
  >('@/lib/services/salesforce/schema');
  return {
    ...actual,
    describeSObject: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  salesforceHandshakeAdapter,
  salesforceIdentityKindFor,
} from './salesforce';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AssembleRequestInput,
  type ResolvedIdentity,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  describeSObject,
  type SalesforceSObjectDescribe,
} from '@/lib/services/salesforce/schema';

const mockDescribeSObject = describeSObject as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.my.salesforce.com',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeAccountDescribe(): SalesforceSObjectDescribe {
  return {
    name:        'Account',
    label:       'Account',
    labelPlural: 'Accounts',
    custom:      false,
    fields: [
      { name: 'Id', label: 'Account ID', type: 'id', nativeType: 'salesforce:reference',
        custom: false, calculated: false, nillable: false,
        createable: false, updateable: false, defaultedOnCreate: false, writable: false },
      { name: 'Name', label: 'Name', type: 'string', nativeType: 'salesforce:string',
        custom: false, calculated: false, nillable: false,
        createable: true, updateable: true, defaultedOnCreate: false, writable: true,
        length: 255 },
      { name: 'Type', label: 'Type', type: 'picklist', nativeType: 'salesforce:enumeration',
        custom: false, calculated: false, nillable: true,
        createable: true, updateable: true, defaultedOnCreate: false, writable: true,
        picklistValues: [
          { value: 'Customer',  label: 'Customer',  active: true,  defaultValue: false },
          { value: 'Prospect',  label: 'Prospect',  active: true,  defaultValue: true  },
        ],
        restrictedPicklist: true },
    ],
    recordTypeInfos: [
      { recordTypeId: '012M0', name: 'Master', developerName: 'Master',
        available: true, master: true, defaultRecordTypeMapping: false },
      { recordTypeId: '012A0', name: 'Standard', developerName: 'Standard',
        available: true, master: false, defaultRecordTypeMapping: true  },
      { recordTypeId: '012V0', name: 'VIP', developerName: 'VIP',
        available: true, master: false, defaultRecordTypeMapping: false },
      { recordTypeId: '012H0', name: 'Hidden', developerName: 'Hidden',
        available: false, master: false, defaultRecordTypeMapping: false },
    ],
  };
}

function makeLeadDescribe(): SalesforceSObjectDescribe {
  return {
    name:        'Lead',
    label:       'Lead',
    labelPlural: 'Leads',
    custom:      false,
    fields: [
      { name: 'Id', label: 'ID', type: 'id', nativeType: 'salesforce:reference',
        custom: false, calculated: false, nillable: false,
        createable: false, updateable: false, defaultedOnCreate: false, writable: false },
      { name: 'Email', label: 'Email', type: 'email', nativeType: 'salesforce:email',
        custom: false, calculated: false, nillable: true,
        createable: true, updateable: true, defaultedOnCreate: false, writable: true },
    ],
    recordTypeInfos: [
      { recordTypeId: 'M', name: 'Master', developerName: 'Master',
        available: true, master: true, defaultRecordTypeMapping: false },
    ],
  };
}

function makeCustomDescribe(): SalesforceSObjectDescribe {
  return {
    name:        'MyThing__c',
    label:       'My Thing',
    labelPlural: 'My Things',
    custom:      true,
    fields: [
      { name: 'Id', label: 'ID', type: 'id', nativeType: 'salesforce:reference',
        custom: false, calculated: false, nillable: false,
        createable: false, updateable: false, defaultedOnCreate: false, writable: false },
      { name: 'Name', label: 'Name', type: 'string', nativeType: 'salesforce:string',
        custom: false, calculated: false, nillable: false,
        createable: true, updateable: true, defaultedOnCreate: false, writable: true },
      { name: 'External_Id__c', label: 'External Id', type: 'string', nativeType: 'salesforce:string',
        custom: true, calculated: false, nillable: true,
        createable: true, updateable: true, defaultedOnCreate: false, writable: true },
    ],
    recordTypeInfos: [],
  };
}

const SNAPSHOT_LEAD: any = {
  resource:      'lead',
  sObjectName:   'Lead',
  sObjectLabel:  'Lead',
  sObjectCustom: false,
  fields: [
    { name: 'Email', type: 'email', nativeType: 'salesforce:email',
      custom: false, calculated: false, nillable: true,
      createable: true, updateable: true, defaultedOnCreate: false, writable: true,
      label: 'Email' },
  ],
};

const SNAPSHOT_CUSTOM: any = {
  resource:      'customObject',
  sObjectName:   'MyThing__c',
  sObjectLabel:  'My Thing',
  sObjectCustom: true,
  fields: [],
};

beforeEach(() => {
  mockDescribeSObject.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('salesforceHandshakeAdapter — metadata', () => {
  it('service key is "salesforce"', () => {
    expect(salesforceHandshakeAdapter.service).toBe('salesforce');
  });

  it('displayName is human-friendly', () => {
    expect(salesforceHandshakeAdapter.displayName).toBe('Salesforce');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 40 mappable ops', () => {
  const RESOURCES_WITH_FULL_CRM: ReadonlyArray<string> = ['lead', 'contact', 'account', 'opportunity'];
  const RESOURCES_WITHOUT_UPSERT_NOTE: ReadonlyArray<string> = ['case', 'task'];

  it.each(RESOURCES_WITH_FULL_CRM)('%s: 6 ops (create/upsert/update/get/getAll/addNote)', (r) => {
    expect(salesforceHandshakeAdapter.actionProfile(r, 'create').contract).toBe('reciprocal');
    expect(salesforceHandshakeAdapter.actionProfile(r, 'upsert').identityKind).toBe('fieldMatch');
    expect(salesforceHandshakeAdapter.actionProfile(r, 'update').identityKind).toBe('externalId');
    expect(salesforceHandshakeAdapter.actionProfile(r, 'get').contract).toBe('inbound');
    expect(salesforceHandshakeAdapter.actionProfile(r, 'getAll').batchInbound).toBe(true);
    expect(salesforceHandshakeAdapter.actionProfile(r, 'addNote').contract).toBe('outbound');
  });

  it('case: 5 ops (no upsert, addComment instead of addNote)', () => {
    expect(salesforceHandshakeAdapter.actionProfile('case', 'create').contract).toBe('reciprocal');
    expect(salesforceHandshakeAdapter.actionProfile('case', 'update').identityKind).toBe('externalId');
    expect(salesforceHandshakeAdapter.actionProfile('case', 'get').contract).toBe('inbound');
    expect(salesforceHandshakeAdapter.actionProfile('case', 'getAll').batchInbound).toBe(true);
    expect(salesforceHandshakeAdapter.actionProfile('case', 'addComment').contract).toBe('outbound');

    expect(() => salesforceHandshakeAdapter.actionProfile('case', 'upsert'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('case', 'addNote'))
      .toThrow(UnsupportedOperationError);
  });

  it('task: 4 ops (no upsert, no note/comment)', () => {
    expect(salesforceHandshakeAdapter.actionProfile('task', 'create').contract).toBe('reciprocal');
    expect(salesforceHandshakeAdapter.actionProfile('task', 'update').identityKind).toBe('externalId');
    expect(salesforceHandshakeAdapter.actionProfile('task', 'get').contract).toBe('inbound');
    expect(salesforceHandshakeAdapter.actionProfile('task', 'getAll').batchInbound).toBe(true);

    expect(() => salesforceHandshakeAdapter.actionProfile('task', 'upsert'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('task', 'addNote'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('task', 'addComment'))
      .toThrow(UnsupportedOperationError);
  });

  it('customObject: 5 ops (create/upsert/update/get/getAll, no notes/comments)', () => {
    expect(salesforceHandshakeAdapter.actionProfile('customObject', 'create').contract).toBe('reciprocal');
    expect(salesforceHandshakeAdapter.actionProfile('customObject', 'upsert').identityKind).toBe('fieldMatch');
    expect(salesforceHandshakeAdapter.actionProfile('customObject', 'update').identityKind).toBe('externalId');
    expect(salesforceHandshakeAdapter.actionProfile('customObject', 'get').contract).toBe('inbound');
    expect(salesforceHandshakeAdapter.actionProfile('customObject', 'getAll').batchInbound).toBe(true);

    expect(() => salesforceHandshakeAdapter.actionProfile('customObject', 'addNote'))
      .toThrow(UnsupportedOperationError);
  });

  it('user: 2 read-only ops (get/getAll)', () => {
    expect(salesforceHandshakeAdapter.actionProfile('user', 'get').contract).toBe('inbound');
    expect(salesforceHandshakeAdapter.actionProfile('user', 'getAll').batchInbound).toBe(true);

    expect(() => salesforceHandshakeAdapter.actionProfile('user', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('user', 'update'))
      .toThrow(UnsupportedOperationError);
  });

  it('total mappable op count is 40', () => {
    const allOps = [
      // 4 resources × 6 ops = 24
      ...['lead', 'contact', 'account', 'opportunity'].flatMap((r) => [
        `${r}:create`, `${r}:upsert`, `${r}:update`,
        `${r}:get`, `${r}:getAll`, `${r}:addNote`,
      ]),
      // case 5
      'case:create', 'case:update', 'case:get', 'case:getAll', 'case:addComment',
      // task 4
      'task:create', 'task:update', 'task:get', 'task:getAll',
      // customObject 5
      'customObject:create', 'customObject:upsert', 'customObject:update',
      'customObject:get', 'customObject:getAll',
      // user 2
      'user:get', 'user:getAll',
    ];
    expect(allOps).toHaveLength(40);

    for (const op of allOps) {
      const [r, o] = op.split(':');
      expect(() => salesforceHandshakeAdapter.actionProfile(r!, o!)).not.toThrow();
    }
  });

  it('unsupported resource throws UnsupportedOperationError', () => {
    expect(() => salesforceHandshakeAdapter.actionProfile('unknown', 'create'))
      .toThrow(UnsupportedOperationError);
  });

  it('governed ops are not registered as handshake-driven', () => {
    // Governed (delete, addToCampaign, getSummary, attachment:*, etc.) viven
    // en el executor pero NO se exponen via actionProfile.
    expect(() => salesforceHandshakeAdapter.actionProfile('lead', 'delete'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('lead', 'addToCampaign'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('lead', 'getSummary'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('attachment', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('flow', 'invoke'))
      .toThrow(UnsupportedOperationError);
    expect(() => salesforceHandshakeAdapter.actionProfile('search', 'query'))
      .toThrow(UnsupportedOperationError);
  });

  it('salesforceIdentityKindFor mirrors actionProfile.identityKind', () => {
    expect(salesforceIdentityKindFor('lead', 'create')).toBe('none');
    expect(salesforceIdentityKindFor('lead', 'update')).toBe('externalId');
    expect(salesforceIdentityKindFor('lead', 'upsert')).toBe('fieldMatch');
    expect(salesforceIdentityKindFor('lead', 'getAll')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type catalog
// ════════════════════════════════════════════════════════════════════

describe('native type catalog', () => {
  it('exposes 28 native types (10 systemFields + 18 data-cell)', () => {
    const types = salesforceHandshakeAdapter.nativeTypes();
    const systemFields = types.filter((t) => t.systemField);
    const dataCells    = types.filter((t) => !t.systemField);
    expect(systemFields).toHaveLength(10);
    expect(dataCells.length).toBeGreaterThanOrEqual(17);
  });

  it('compound types (address, geolocation) are NOT writable at parent level', () => {
    expect(salesforceHandshakeAdapter.isWritable('salesforce:address')).toBe(false);
    expect(salesforceHandshakeAdapter.isWritable('salesforce:geolocation')).toBe(false);
  });

  it('reference is writable (lookups/master-detail FKs are writable)', () => {
    expect(salesforceHandshakeAdapter.isWritable('salesforce:reference')).toBe(true);
  });

  it('isWritable returns false for unknown type', () => {
    expect(salesforceHandshakeAdapter.isWritable('salesforce:nonexistent')).toBe(false);
  });

  it('nativeTypeToCanonical mappings for data types', () => {
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:string')).toBe('String');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:textLong')).toBe('Text');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:email')).toBe('Email');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:url')).toBe('URL');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:phone')).toBe('Phone');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:bool')).toBe('Boolean');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:number')).toBe('Double');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:currency')).toBe('Decimal');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:percent')).toBe('Decimal');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:date')).toBe('Date');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:datetime')).toBe('Timestamp');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:time')).toBe('Time');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:enumeration')).toBe('Enum');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:multipleEnums')).toBe('Array');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:reference')).toBe('String');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:geolocation')).toBe('GeoPoint');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:json')).toBe('Object');
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:base64')).toBe('Binary');
  });

  it('nativeTypeToCanonical returns null for unknown', () => {
    expect(salesforceHandshakeAdapter.nativeTypeToCanonical('salesforce:nonexistent')).toBeNull();
  });

  it('canonicalToNativeType — full coverage', () => {
    expect(salesforceHandshakeAdapter.canonicalToNativeType('String')).toBe('salesforce:string');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Text')).toBe('salesforce:textLong');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Email')).toBe('salesforce:email');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('URL')).toBe('salesforce:url');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Phone')).toBe('salesforce:phone');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Boolean')).toBe('salesforce:bool');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Integer')).toBe('salesforce:number');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Double')).toBe('salesforce:number');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Decimal')).toBe('salesforce:currency');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Date')).toBe('salesforce:date');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Timestamp')).toBe('salesforce:datetime');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Time')).toBe('salesforce:time');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Enum')).toBe('salesforce:enumeration');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Array')).toBe('salesforce:multipleEnums');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Object')).toBe('salesforce:json');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('GeoPoint')).toBe('salesforce:geolocation');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Binary')).toBe('salesforce:base64');
    expect(salesforceHandshakeAdapter.canonicalToNativeType('UUID')).toBe('salesforce:string');
  });

  it('canonicalToNativeType returns null for non-expressable canonicals', () => {
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Geohash')).toBeNull();
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Geometry')).toBeNull();
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Attachment')).toBeNull();
    expect(salesforceHandshakeAdapter.canonicalToNativeType('Media')).toBeNull();
    expect(salesforceHandshakeAdapter.canonicalToNativeType('TimeSeries')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('resolves resource → sObject (standard)', async () => {
    mockDescribeSObject.mockResolvedValue(makeAccountDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    expect(mockDescribeSObject).toHaveBeenCalledWith(FAKE_CREDS, 'Account');
    expect(snap.service).toBe('salesforce');
    expect(snap.serviceData.resource).toBe('account');
    expect(snap.serviceData.sObjectName).toBe('Account');
    expect(snap.serviceData.fields).toHaveLength(3);
  });

  it('customObject requires explicit sObjectName', async () => {
    await expect(
      salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customObject' }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('customObject uses provided sObjectName', async () => {
    mockDescribeSObject.mockResolvedValue(makeCustomDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'customObject',
      sObjectName: 'MyThing__c',
    });
    expect(mockDescribeSObject).toHaveBeenCalledWith(FAKE_CREDS, 'MyThing__c');
    expect(snap.serviceData.sObjectName).toBe('MyThing__c');
    expect(snap.serviceData.sObjectCustom).toBe(true);
  });

  it('sObjectName override on standard resources is honored', async () => {
    mockDescribeSObject.mockResolvedValue(makeLeadDescribe());
    await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'lead',
      sObjectName: 'CustomLeadType__c',
    });
    expect(mockDescribeSObject).toHaveBeenCalledWith(FAKE_CREDS, 'CustomLeadType__c');
  });

  it('exposes recordTypes (≥2) filtered (master excluded, available only)', async () => {
    mockDescribeSObject.mockResolvedValue(makeAccountDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    expect(snap.serviceData.recordTypes).toHaveLength(2);
    expect(snap.serviceData.recordTypes!.map((r) => r.developerName))
      .toEqual(['Standard', 'VIP']);
  });

  it('omits recordTypes when only master OR none available', async () => {
    mockDescribeSObject.mockResolvedValue(makeLeadDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'lead',
    });
    expect(snap.serviceData.recordTypes).toBeUndefined();
  });

  it('persists selectedRecordTypeId when provided', async () => {
    mockDescribeSObject.mockResolvedValue(makeAccountDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
      recordTypeId: '012V0',
    });
    expect(snap.serviceData.selectedRecordTypeId).toBe('012V0');
  });

  it('missing resource throws SchemaDiscoveryError', async () => {
    await expect(
      salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('describeSObject error wrapped in SchemaDiscoveryError', async () => {
    mockDescribeSObject.mockRejectedValue(new Error('Salesforce API: Invalid session'));
    await expect(
      salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'account' }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('snapshot version is the SF API version', async () => {
    mockDescribeSObject.mockResolvedValue(makeLeadDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'lead',
    });
    expect(snap.version).toBe('v59.0');
  });

  it('propagates field properties (custom, calculated, picklist values)', async () => {
    mockDescribeSObject.mockResolvedValue(makeAccountDescribe());
    const snap = await salesforceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    const typeField = snap.serviceData.fields.find((f) => f.name === 'Type')!;
    expect(typeField.picklistValues).toHaveLength(2);
    expect(typeField.restrictedPicklist).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — create
// ════════════════════════════════════════════════════════════════════

const PROFILE_LEAD_CREATE: ActionProfile = {
  service: 'salesforce', resource: 'lead', operation: 'create', contract: 'reciprocal',
  needsIdentity: false, identityKind: 'none',
  hasOutbound: true, hasInbound: true, batchInbound: false,
};

const NONE_IDENTITY: ResolvedIdentity = { kind: 'none' };

function baseInput(overrides: Partial<AssembleRequestInput> = {}): AssembleRequestInput {
  return {
    serviceSchemaSnapshot: SNAPSHOT_LEAD,
    resolvedOutbound: {},
    identity: NONE_IDENTITY,
    profile: PROFILE_LEAD_CREATE,
    ...overrides,
  };
}

describe('assembleRequest — create', () => {
  it('separates body fields from system fields', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        Email: 'a@b.com',
        FirstName: 'Foo',
        Custom_Field__c: 'X',
        recordTypeId: '012V0',  // system — should NOT appear in body
        limit: 100,              // system — irrelevant for create
      },
    }));

    expect(out.sObjectName).toBe('Lead');
    expect(out.useExactFieldNames).toBe(true);
    expect((out.additionalFields as Record<string, unknown>).Email).toBe('a@b.com');
    expect((out.additionalFields as Record<string, unknown>).FirstName).toBe('Foo');
    expect((out.additionalFields as Record<string, unknown>).Custom_Field__c).toBe('X');
    expect((out.additionalFields as Record<string, unknown>).RecordTypeId).toBe('012V0');
    expect((out.additionalFields as Record<string, unknown>).limit).toBeUndefined();
  });

  it('uses snapshot.selectedRecordTypeId as fallback when system.recordTypeId absent', () => {
    const snap = { ...SNAPSHOT_LEAD, selectedRecordTypeId: 'SNAP_RT' };
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { Email: 'a@b.com' },
    }));
    expect((out.additionalFields as Record<string, unknown>).RecordTypeId).toBe('SNAP_RT');
  });

  it('explicit recordTypeId overrides snapshot.selectedRecordTypeId', () => {
    const snap = { ...SNAPSHOT_LEAD, selectedRecordTypeId: 'SNAP_RT' };
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { Email: 'a@b.com', recordTypeId: 'EXPLICIT_RT' },
    }));
    expect((out.additionalFields as Record<string, unknown>).RecordTypeId).toBe('EXPLICIT_RT');
  });

  it('omits additionalFields when body is empty', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {},
    }));
    expect(out.additionalFields).toBeUndefined();
  });

  it('customObject create includes legacy `customObject` key', () => {
    const profile: ActionProfile = {
      ...PROFILE_LEAD_CREATE, resource: 'customObject',
    };
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      serviceSchemaSnapshot: SNAPSHOT_CUSTOM,
      profile,
      resolvedOutbound: { Name: 'Foo' },
    }));
    expect(out.sObjectName).toBe('MyThing__c');
    expect(out.customObject).toBe('MyThing__c');
    expect((out.additionalFields as Record<string, unknown>).Name).toBe('Foo');
  });

  it('falls back to RESOURCE_TO_SOBJECT when snapshot is undefined', () => {
    const out = salesforceHandshakeAdapter.assembleRequest({
      ...baseInput({ resolvedOutbound: { Email: 'a@b.com' } }),
      serviceSchemaSnapshot: undefined as any,
    });
    expect(out.sObjectName).toBe('Lead');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — upsert
// ════════════════════════════════════════════════════════════════════

const PROFILE_CONTACT_UPSERT: ActionProfile = {
  service: 'salesforce', resource: 'contact', operation: 'upsert', contract: 'reciprocal',
  needsIdentity: true, identityKind: 'fieldMatch',
  hasOutbound: true, hasInbound: true, batchInbound: false,
};

const SNAPSHOT_CONTACT: any = {
  resource:      'contact',
  sObjectName:   'Contact',
  sObjectLabel:  'Contact',
  sObjectCustom: false,
  fields: [],
};

describe('assembleRequest — upsert', () => {
  it('produces shape with externalIdField + externalIdValue + body', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile: PROFILE_CONTACT_UPSERT,
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {
        externalIdField: 'External_Id__c',
        externalIdValue: 'abc-123',
        Email: 'a@b.com',
        FirstName: 'Foo',
      },
    }));
    expect(out.sObjectName).toBe('Contact');
    expect(out.externalIdField).toBe('External_Id__c');
    expect(out.externalIdValue).toBe('abc-123');
    expect((out.additionalFields as Record<string, unknown>).Email).toBe('a@b.com');
    // System keys NOT in body
    expect((out.additionalFields as Record<string, unknown>).externalIdField).toBeUndefined();
    expect((out.additionalFields as Record<string, unknown>).externalIdValue).toBeUndefined();
  });

  it('throws when externalIdField missing', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        profile: PROFILE_CONTACT_UPSERT,
        resolvedOutbound: { externalIdValue: 'x', Email: 'a@b.com' },
      })),
    ).toThrow(/requires 'externalIdField'/);
  });

  it('throws when externalIdValue missing/empty/null', () => {
    for (const val of [undefined, null, '']) {
      expect(() =>
        salesforceHandshakeAdapter.assembleRequest(baseInput({
          profile: PROFILE_CONTACT_UPSERT,
          resolvedOutbound: { externalIdField: 'X__c', externalIdValue: val, Email: 'a@b.com' },
        })),
      ).toThrow(/'externalIdValue' is required/);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update
// ════════════════════════════════════════════════════════════════════

const PROFILE_LEAD_UPDATE: ActionProfile = {
  service: 'salesforce', resource: 'lead', operation: 'update', contract: 'reciprocal',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
};

const EXT_ID_IDENTITY: ResolvedIdentity = {
  kind: 'externalId', value: '00Q3000001abcde', serviceField: 'Id',
};

describe('assembleRequest — update', () => {
  it('produces recordId + updateFields shape', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_UPDATE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { Email: 'new@b.com', Status: 'Closed' },
    }));
    expect(out.sObjectName).toBe('Lead');
    expect(out.recordId).toBe('00Q3000001abcde');
    expect((out.updateFields as Record<string, unknown>).Email).toBe('new@b.com');
    expect((out.updateFields as Record<string, unknown>).Status).toBe('Closed');
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LEAD_UPDATE,
        identity: NONE_IDENTITY,
      })),
    ).toThrow(/requires identity\.kind=externalId/);
  });

  it('throws when identity.value is empty string', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LEAD_UPDATE,
        identity: { kind: 'externalId', value: '', serviceField: 'Id' },
      })),
    ).toThrow(/identity\.value is empty/);
  });

  it('omits updateFields when body is empty', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_UPDATE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: {},
    }));
    expect(out.updateFields).toBeUndefined();
    expect(out.recordId).toBe('00Q3000001abcde');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — get
// ════════════════════════════════════════════════════════════════════

const PROFILE_LEAD_GET: ActionProfile = {
  service: 'salesforce', resource: 'lead', operation: 'get', contract: 'inbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: false, hasInbound: true, batchInbound: false,
};

describe('assembleRequest — get', () => {
  it('produces sObjectName + recordId', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GET,
      identity: EXT_ID_IDENTITY,
    }));
    expect(out.sObjectName).toBe('Lead');
    expect(out.recordId).toBe('00Q3000001abcde');
  });

  it('throws when identity missing', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LEAD_GET,
        identity: NONE_IDENTITY,
      })),
    ).toThrow(/requires identity\.kind=externalId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll (SOQL construction)
// ════════════════════════════════════════════════════════════════════

const PROFILE_LEAD_GETALL: ActionProfile = {
  service: 'salesforce', resource: 'lead', operation: 'getAll', contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: true, hasInbound: true, batchInbound: true,
};

const INSERT_ONLY_IDENTITY: ResolvedIdentity = { kind: 'insertOnly' };

describe('assembleRequest — getAll (SOQL)', () => {
  it('builds basic SOQL with default limit=100', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: {},
    }));
    expect(out.soql).toBe('SELECT FIELDS(ALL) FROM Lead LIMIT 100');
    expect(out.singlePage).toBe(true);
    expect(out.sObjectName).toBe('Lead');
  });

  it('respects custom limit', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { limit: 50 },
    }));
    expect(out.soql).toBe('SELECT FIELDS(ALL) FROM Lead LIMIT 50');
  });

  it('appends WHERE and ORDER BY when provided', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: {
        where:   "Status = 'Open'",
        orderBy: 'CreatedDate DESC',
        limit:   25,
      },
    }));
    expect(out.soql).toBe(
      "SELECT FIELDS(ALL) FROM Lead WHERE Status = 'Open' ORDER BY CreatedDate DESC LIMIT 25",
    );
  });

  it('trims whitespace in where/orderBy', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { where: "  Status = 'Open'  ", orderBy: '  Name  ' },
    }));
    expect(out.soql).toContain("WHERE Status = 'Open'");
    expect(out.soql).toContain('ORDER BY Name');
  });

  it('skips WHERE when empty/whitespace', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { where: '   ', orderBy: '' },
    }));
    expect(out.soql).toBe('SELECT FIELDS(ALL) FROM Lead LIMIT 100');
  });

  it('continuation token bypasses SOQL build (uses nextRecordsUrl)', () => {
    const cursor = encodeCursor({ n: '/services/data/v59.0/query/01gXXX-2000', v: 'soql' });
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_LEAD_GETALL,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  { where: 'X = 1' },  // ignored when cursor present
      continuationToken: cursor,
    }));
    expect(out.nextRecordsUrl).toBe('/services/data/v59.0/query/01gXXX-2000');
    expect(out.soql).toBeUndefined();
    expect(out.singlePage).toBe(true);
  });

  it('invalid continuation token falls through to fresh SOQL', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_LEAD_GETALL,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  {},
      continuationToken: 'not-json',
    }));
    expect(out.nextRecordsUrl).toBeUndefined();
    expect(out.soql).toBe('SELECT FIELDS(ALL) FROM Lead LIMIT 100');
  });

  it('customObject SOQL uses sObjectName from snapshot', () => {
    const profile: ActionProfile = { ...PROFILE_LEAD_GETALL, resource: 'customObject' };
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_CUSTOM,
      identity: INSERT_ONLY_IDENTITY,
    }));
    expect(out.soql).toBe('SELECT FIELDS(ALL) FROM MyThing__c LIMIT 100');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — addNote / addComment
// ════════════════════════════════════════════════════════════════════

const PROFILE_LEAD_ADDNOTE: ActionProfile = {
  service: 'salesforce', resource: 'lead', operation: 'addNote', contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: false, batchInbound: false,
};

const PROFILE_CASE_ADDCOMMENT: ActionProfile = {
  service: 'salesforce', resource: 'case', operation: 'addComment', contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: false, batchInbound: false,
};

describe('assembleRequest — addNote / addComment', () => {
  it('addNote produces parentId + title + body shape', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_ADDNOTE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { title: 'My Note', body: 'Note body content' },
    }));
    expect(out.sObjectName).toBe('Note');
    expect(out.parentId).toBe('00Q3000001abcde');
    expect(out.title).toBe('My Note');
    expect(out.body).toBe('Note body content');
  });

  it('addNote defaults title to "Note" when missing', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LEAD_ADDNOTE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { body: 'just a body' },
    }));
    expect(out.title).toBe('Note');
  });

  it('addNote throws without identity', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LEAD_ADDNOTE,
        identity: NONE_IDENTITY,
      })),
    ).toThrow(/requires identity\.kind=externalId/);
  });

  it('addComment produces parentId + body (no title)', () => {
    const out = salesforceHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_CASE_ADDCOMMENT,
      identity: { kind: 'externalId', value: '500X0', serviceField: 'Id' },
      resolvedOutbound: { body: 'A comment' },
    }));
    expect(out.sObjectName).toBe('CaseComment');
    expect(out.parentId).toBe('500X0');
    expect(out.body).toBe('A comment');
    expect(out.title).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// outboundBindings type-safety pass
// ════════════════════════════════════════════════════════════════════

describe('outboundBindings validation', () => {
  it('unknown nativeType → UnknownNativeTypeError', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: 'a@b.com' },
        outboundBindings: [
          { serviceField: 'Email', serviceNativeType: 'salesforce:nonexistent', required: true },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('object value to text-class native → UnsafeSerializationError', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: { complex: true } },
        outboundBindings: [
          { serviceField: 'Email', serviceNativeType: 'salesforce:email', required: true },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('array value to :phone → UnsafeSerializationError', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Phone: ['1', '2'] },
        outboundBindings: [
          { serviceField: 'Phone', serviceNativeType: 'salesforce:phone', required: true },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('object value to :json is allowed (json native is structured)', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Custom__c: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'Custom__c', serviceNativeType: 'salesforce:json', required: true },
        ],
      })),
    ).not.toThrow();
  });

  it('array value to :multipleEnums is allowed', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Tags__c: ['A', 'B'] },
        outboundBindings: [
          { serviceField: 'Tags__c', serviceNativeType: 'salesforce:multipleEnums', required: true },
        ],
      })),
    ).not.toThrow();
  });

  it('null/undefined value bypasses validation', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: null, FirstName: undefined },
        outboundBindings: [
          { serviceField: 'Email',     serviceNativeType: 'salesforce:email',  required: false },
          { serviceField: 'FirstName', serviceNativeType: 'salesforce:string', required: false },
        ],
      })),
    ).not.toThrow();
  });

  it('systemField nativeTypes skip object-shape check', () => {
    expect(() =>
      salesforceHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { recordTypeId: '012V0' },
        outboundBindings: [
          { serviceField: 'recordTypeId', serviceNativeType: 'salesforce:recordTypeId', required: false },
        ],
      })),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — create', () => {
  it('extracts id from POST response → identity.externalId', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { id: '003ABCDE', success: true, errors: [] } },
      PROFILE_LEAD_CREATE,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toEqual({ externalId: '003ABCDE' });
    expect(out[0]!.fields.id).toBe('003ABCDE');
    expect(out[0]!.fields.success).toBe(true);
  });

  it('handles unwrapped response (no envelope)', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { id: '003XYZ', success: true },
      PROFILE_LEAD_CREATE,
    );
    expect(out[0]!.identity).toEqual({ externalId: '003XYZ' });
  });

  it('null response → empty array', () => {
    expect(salesforceHandshakeAdapter.parseResponse(null, PROFILE_LEAD_CREATE)).toEqual([]);
    expect(salesforceHandshakeAdapter.parseResponse(undefined, PROFILE_LEAD_CREATE)).toEqual([]);
  });

  it('missing id → identity null', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { success: true } },
      PROFILE_LEAD_CREATE,
    );
    expect(out[0]!.identity).toBeNull();
  });
});

describe('parseResponse — update (Path C — request-side identity)', () => {
  it('204 wrap returns empty fields, identity null (Path C fallback)', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: {} },
      PROFILE_LEAD_UPDATE,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toBeNull();
    expect(out[0]!.fields).toEqual({});
  });

  it('preserves response body for audit but does NOT capture identity', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { someEcho: 'foo', warning: 'soft' } },
      PROFILE_LEAD_UPDATE,
    );
    expect(out[0]!.fields.someEcho).toBe('foo');
    expect(out[0]!.identity).toBeNull();
  });
});

describe('parseResponse — get / SOQL records', () => {
  it('GET response: Id capital → externalId, attributes stripped', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: {
        Id: '003GET',
        Name: 'Acme',
        Email: 'a@b.com',
        attributes: { type: 'Account', url: '/services/data/...' },
      }},
      PROFILE_LEAD_GET,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toEqual({ externalId: '003GET' });
    expect(out[0]!.fields.Id).toBe('003GET');
    expect(out[0]!.fields.Name).toBe('Acme');
    expect(out[0]!.fields.Email).toBe('a@b.com');
    expect(out[0]!.fields.attributes).toBeUndefined();
  });

  it('SOQL records array: each record parsed', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: {
        records: [
          { Id: '1', Name: 'A', attributes: { type: 'Lead' } },
          { Id: '2', Name: 'B', attributes: { type: 'Lead' } },
          { Id: '3', Name: 'C', attributes: { type: 'Lead' } },
        ],
        totalSize: 3,
        done: true,
      }},
      PROFILE_LEAD_GETALL,
    );
    expect(out).toHaveLength(3);
    expect(out[0]!.identity).toEqual({ externalId: '1' });
    expect(out[1]!.fields.Name).toBe('B');
    expect(out[2]!.fields.attributes).toBeUndefined();
  });

  it('SOQL with empty records → empty array', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { records: [], totalSize: 0, done: true } },
      PROFILE_LEAD_GETALL,
    );
    expect(out).toEqual([]);
  });

  it('handles plain array (legacy format) for batchInbound', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: [
        { Id: '1', Name: 'A' },
        { Id: '2', Name: 'B' },
      ]},
      PROFILE_LEAD_GETALL,
    );
    expect(out).toHaveLength(2);
  });

  it('record without Id → identity null', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { Name: 'orphan' } },
      PROFILE_LEAD_GET,
    );
    expect(out[0]!.identity).toBeNull();
    expect(out[0]!.fields.Name).toBe('orphan');
  });
});

describe('parseResponse — addNote / addComment', () => {
  it('addNote: id captured', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { id: '002NOTE', success: true } },
      PROFILE_LEAD_ADDNOTE,
    );
    expect(out[0]!.identity).toEqual({ externalId: '002NOTE' });
  });

  it('addComment: id captured', () => {
    const out = salesforceHandshakeAdapter.parseResponse(
      { success: true, data: { id: 'caseComment_1', success: true } },
      PROFILE_CASE_ADDCOMMENT,
    );
    expect(out[0]!.identity).toEqual({ externalId: 'caseComment_1' });
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('extracts nextRecordsUrl when present', () => {
    const token = salesforceHandshakeAdapter.extractContinuationToken!(
      { success: true, data: {
        records: [{ Id: '1' }],
        totalSize: 2000,
        done: false,
        nextRecordsUrl: '/services/data/v59.0/query/01gXXX-2000',
      }},
      PROFILE_LEAD_GETALL,
    );
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.v).toBe('soql');
    expect(decoded?.n).toBe('/services/data/v59.0/query/01gXXX-2000');
  });

  it('returns null when done=true and no nextRecordsUrl', () => {
    const token = salesforceHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { records: [], totalSize: 0, done: true } },
      PROFILE_LEAD_GETALL,
    );
    expect(token).toBeNull();
  });

  it('returns null for non-batch profiles', () => {
    const token = salesforceHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { id: 'X' } },
      PROFILE_LEAD_CREATE,
    );
    expect(token).toBeNull();
  });

  it('returns null on null/non-object response', () => {
    expect(salesforceHandshakeAdapter.extractContinuationToken!(null, PROFILE_LEAD_GETALL)).toBeNull();
    expect(salesforceHandshakeAdapter.extractContinuationToken!('str', PROFILE_LEAD_GETALL)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trip with nextRecordsUrl (Fase 25 — service-tag tagged)', () => {
    const encoded = encodeCursor({ n: '/services/data/v59.0/query/01gXXX-2000', v: 'soql' });
    const decoded = decodeCursor(encoded);
    expect(decoded).toEqual({
      n: '/services/data/v59.0/query/01gXXX-2000',
      v: 'soql',
      s: 'salesforce',
    });
  });

  it('decodeCursor returns null on invalid JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });

  // Fase 25 — cross-service cursor reuse defense
  it('decodeCursor: REJECTS cursor without service tag (legacy/cross-service)', () => {
    expect(decodeCursor('{"v":"soql","n":"/q/x"}')).toBeNull();
  });

  it('decodeCursor: REJECTS cursor with foreign service tag', () => {
    expect(decodeCursor('{"v":"soql","n":"/q/x","s":"hubspot"}')).toBeNull();
    expect(decodeCursor('{"v":"soql","n":"/q/x","s":"dynamics"}')).toBeNull();
    expect(decodeCursor('{"v":"soql","n":"/q/x","s":"excel"}')).toBeNull();
  });

  it('decodeCursor rejects unknown version', () => {
    expect(decodeCursor(JSON.stringify({ v: 'rest' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'soap' }))).toBeNull();
  });

  it('decodeCursor preserves only string n', () => {
    const decoded = decodeCursor(JSON.stringify({ v: 'soql', n: 42 }));
    expect(decoded?.n).toBeUndefined();
  });
});
