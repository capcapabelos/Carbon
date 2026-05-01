// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/microsoftDynamics.test.ts — Fase 13.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/microsoftDynamics/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/microsoftDynamics/schema')
  >('@/lib/services/microsoftDynamics/schema');
  return {
    ...actual,
    describeEntity: vi.fn(),
  };
});

import {
  decodeCursor,
  dynamicsIdentityKindFor,
  encodeCursor,
  microsoftDynamicsHandshakeAdapter,
  pluralize,
} from './microsoftDynamics';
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
  describeEntity,
  type DataverseEntityDescribe,
} from '@/lib/services/microsoftDynamics/schema';

const mockDescribeEntity = describeEntity as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.crm.dynamics.com',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeAccountDescribe(): DataverseEntityDescribe {
  return {
    entity: {
      logicalName:        'account',
      entitySetName:      'accounts',
      schemaName:         'Account',
      displayName:        'Account',
      isCustomEntity:     false,
      isActivity:         false,
      primaryIdAttribute: 'accountid',
      primaryNameAttribute: 'name',
    },
    attributes: [
      { logicalName: 'accountid', displayName: 'Account ID',
        attributeType: 'Uniqueidentifier', nativeType: 'dynamics:guid',
        isCustom: false, isLogical: false,
        isValidForCreate: false, isValidForUpdate: false, isValidForRead: true,
        writable: false, requiredLevel: 'SystemRequired' },
      { logicalName: 'name', displayName: 'Account Name',
        attributeType: 'String', nativeType: 'dynamics:string',
        isCustom: false, isLogical: false,
        isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
        writable: true, requiredLevel: 'ApplicationRequired',
        format: 'Text', maxLength: 160 },
      { logicalName: 'emailaddress1', displayName: 'Email',
        attributeType: 'String', nativeType: 'dynamics:email',
        isCustom: false, isLogical: false,
        isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
        writable: true, format: 'Email' },
      { logicalName: 'revenue', displayName: 'Annual Revenue',
        attributeType: 'Money', nativeType: 'dynamics:money',
        isCustom: false, isLogical: false,
        isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
        writable: true, precision: 2 },
      { logicalName: 'primarycontactid', displayName: 'Primary Contact',
        attributeType: 'Lookup', nativeType: 'dynamics:lookup',
        isCustom: false, isLogical: false,
        isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
        writable: true, targets: ['contact'] },
      { logicalName: 'ownerid', displayName: 'Owner',
        attributeType: 'Owner', nativeType: 'dynamics:lookup',
        isCustom: false, isLogical: false,
        isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
        writable: true, targets: ['systemuser', 'team'] },
    ],
  };
}

const SNAPSHOT_ACCOUNT: any = {
  resource:           'account',
  entityLogicalName:  'account',
  entitySetName:      'accounts',
  entityLabel:        'Account',
  isCustomEntity:     false,
  primaryIdAttribute: 'accountid',
  primaryNameAttribute: 'name',
  attributes: [
    { logicalName: 'accountid', displayName: 'Account ID',
      attributeType: 'Uniqueidentifier', nativeType: 'dynamics:guid',
      isCustom: false, isLogical: false,
      isValidForCreate: false, isValidForUpdate: false, isValidForRead: true,
      writable: false },
    { logicalName: 'name', displayName: 'Account Name',
      attributeType: 'String', nativeType: 'dynamics:string',
      isCustom: false, isLogical: false,
      isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
      writable: true },
    { logicalName: 'primarycontactid', displayName: 'Primary Contact',
      attributeType: 'Lookup', nativeType: 'dynamics:lookup',
      isCustom: false, isLogical: false,
      isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
      writable: true, targets: ['contact'] },
    { logicalName: 'ownerid', displayName: 'Owner',
      attributeType: 'Owner', nativeType: 'dynamics:lookup',
      isCustom: false, isLogical: false,
      isValidForCreate: true, isValidForUpdate: true, isValidForRead: true,
      writable: true, targets: ['systemuser', 'team'] },
  ],
};

beforeEach(() => {
  mockDescribeEntity.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('microsoftDynamicsHandshakeAdapter — metadata', () => {
  it('service key is "microsoftdynamicscrm"', () => {
    expect(microsoftDynamicsHandshakeAdapter.service).toBe('microsoftdynamicscrm');
  });

  it('displayName is human-friendly', () => {
    expect(microsoftDynamicsHandshakeAdapter.displayName).toBe('Microsoft Dynamics 365');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 4 mappable ops', () => {
  it.each([
    ['create', 'reciprocal', 'none', false],
    ['update', 'reciprocal', 'externalId', false],
    ['get',    'inbound',    'externalId', false],
    ['getAll', 'inbound',    'insertOnly', true],
  ])('account:%s → %s + %s + batch=%s', (op, contract, identity, batch) => {
    const p = microsoftDynamicsHandshakeAdapter.actionProfile('account', op);
    expect(p.contract).toBe(contract);
    expect(p.identityKind).toBe(identity);
    expect(p.batchInbound).toBe(batch);
  });

  it('account:delete is governed (NOT registered as handshake op)', () => {
    expect(() => microsoftDynamicsHandshakeAdapter.actionProfile('account', 'delete'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws for unsupported resources (Fase 13 baseline = solo account)', () => {
    expect(() => microsoftDynamicsHandshakeAdapter.actionProfile('contact', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => microsoftDynamicsHandshakeAdapter.actionProfile('lead', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => microsoftDynamicsHandshakeAdapter.actionProfile('opportunity', 'create'))
      .toThrow(UnsupportedOperationError);
  });

  it('dynamicsIdentityKindFor mirrors actionProfile.identityKind', () => {
    expect(dynamicsIdentityKindFor('account', 'create')).toBe('none');
    expect(dynamicsIdentityKindFor('account', 'update')).toBe('externalId');
    expect(dynamicsIdentityKindFor('account', 'getAll')).toBe('insertOnly');
  });

  it('hasOutbound:false for get (inbound-only, identity from request)', () => {
    expect(microsoftDynamicsHandshakeAdapter.actionProfile('account', 'get').hasOutbound).toBe(false);
    expect(microsoftDynamicsHandshakeAdapter.actionProfile('account', 'get').hasInbound).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type catalog
// ════════════════════════════════════════════════════════════════════

describe('native type catalog', () => {
  it('exposes data-cell + system field types', () => {
    const types = microsoftDynamicsHandshakeAdapter.nativeTypes();
    const systemFields = types.filter((t) => t.systemField);
    const dataCells    = types.filter((t) => !t.systemField);
    expect(systemFields.length).toBeGreaterThanOrEqual(6);
    expect(dataCells.length).toBeGreaterThanOrEqual(15);
  });

  it('guid is NOT writable (system-assigned IDs)', () => {
    expect(microsoftDynamicsHandshakeAdapter.isWritable('dynamics:guid')).toBe(false);
  });

  it('binary is NOT writable (file blobs need multipart, Fase 14+)', () => {
    expect(microsoftDynamicsHandshakeAdapter.isWritable('dynamics:binary')).toBe(false);
  });

  it('lookup IS writable (FK assignments are common)', () => {
    expect(microsoftDynamicsHandshakeAdapter.isWritable('dynamics:lookup')).toBe(true);
  });

  it('isWritable returns false for unknown', () => {
    expect(microsoftDynamicsHandshakeAdapter.isWritable('dynamics:phantom')).toBe(false);
  });

  it('nativeTypeToCanonical mappings', () => {
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:string')).toBe('String');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:textLong')).toBe('Text');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:email')).toBe('Email');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:url')).toBe('URL');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:phone')).toBe('Phone');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:integer')).toBe('Integer');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:decimal')).toBe('Decimal');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:double')).toBe('Double');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:money')).toBe('Decimal');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:boolean')).toBe('Boolean');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:date')).toBe('Date');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:datetime')).toBe('Timestamp');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:enumeration')).toBe('Enum');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:multipleEnums')).toBe('Array');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:lookup')).toBe('String');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:guid')).toBe('UUID');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:json')).toBe('Object');
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:binary')).toBe('Binary');
  });

  it('nativeTypeToCanonical returns null for unknown', () => {
    expect(microsoftDynamicsHandshakeAdapter.nativeTypeToCanonical('dynamics:phantom')).toBeNull();
  });

  it('canonicalToNativeType — full coverage', () => {
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('String')).toBe('dynamics:string');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Text')).toBe('dynamics:textLong');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Email')).toBe('dynamics:email');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('URL')).toBe('dynamics:url');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Phone')).toBe('dynamics:phone');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('UUID')).toBe('dynamics:guid');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Boolean')).toBe('dynamics:boolean');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Integer')).toBe('dynamics:integer');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Double')).toBe('dynamics:double');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Decimal')).toBe('dynamics:money');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Date')).toBe('dynamics:date');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Timestamp')).toBe('dynamics:datetime');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Enum')).toBe('dynamics:enumeration');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Array')).toBe('dynamics:multipleEnums');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Object')).toBe('dynamics:json');
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Binary')).toBe('dynamics:binary');
  });

  it('canonicalToNativeType returns null for non-expressable', () => {
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Time')).toBeNull();
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('GeoPoint')).toBeNull();
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('Attachment')).toBeNull();
    expect(microsoftDynamicsHandshakeAdapter.canonicalToNativeType('TimeSeries')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// pluralize
// ════════════════════════════════════════════════════════════════════

describe('pluralize', () => {
  it.each([
    ['account',     'accounts'],
    ['contact',     'contacts'],
    ['lead',        'leads'],
    ['opportunity', 'opportunities'],  // y after consonant → ies
    ['activity',    'activities'],
    ['address',     'addresses'],     // ss → sses
    ['box',         'boxes'],          // x → xes
    ['branch',      'branches'],       // ch → ches
    ['dish',        'dishes'],         // sh → shes
    ['systemuser',  'systemusers'],    // standard +s
    ['new_project', 'new_projects'],   // custom +s
    ['day',         'days'],           // y after vowel → just +s
  ])('%s → %s', (input, expected) => {
    expect(pluralize(input)).toBe(expected);
  });

  it('handles empty string', () => {
    expect(pluralize('')).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('resolves resource → entity logical name (standard)', async () => {
    mockDescribeEntity.mockResolvedValue(makeAccountDescribe());
    const snap = await microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    expect(mockDescribeEntity).toHaveBeenCalledWith(FAKE_CREDS, 'account');
    expect(snap.service).toBe('microsoftdynamicscrm');
    expect(snap.serviceData.resource).toBe('account');
    expect(snap.serviceData.entityLogicalName).toBe('account');
    expect(snap.serviceData.entitySetName).toBe('accounts');
    expect(snap.serviceData.attributes).toHaveLength(6);
  });

  it('honors explicit entityLogicalName override', async () => {
    mockDescribeEntity.mockResolvedValue({
      ...makeAccountDescribe(),
      entity: { ...makeAccountDescribe().entity,
                logicalName: 'new_account_subtype',
                entitySetName: 'new_account_subtypes' },
    });
    await microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
      entityLogicalName: 'new_account_subtype',
    });
    expect(mockDescribeEntity).toHaveBeenCalledWith(FAKE_CREDS, 'new_account_subtype');
  });

  it('exposes attribute metadata (writable, targets, requiredLevel)', async () => {
    mockDescribeEntity.mockResolvedValue(makeAccountDescribe());
    const snap = await microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    const id = snap.serviceData.attributes.find((a) => a.logicalName === 'accountid')!;
    expect(id.writable).toBe(false);
    expect(id.requiredLevel).toBe('SystemRequired');

    const name = snap.serviceData.attributes.find((a) => a.logicalName === 'name')!;
    expect(name.writable).toBe(true);
    expect(name.requiredLevel).toBe('ApplicationRequired');
    expect(name.maxLength).toBe(160);

    const owner = snap.serviceData.attributes.find((a) => a.logicalName === 'ownerid')!;
    expect(owner.targets).toEqual(['systemuser', 'team']);  // polymorphic
  });

  it('missing resource throws SchemaDiscoveryError', async () => {
    await expect(
      microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('describeEntity error wrapped in SchemaDiscoveryError', async () => {
    mockDescribeEntity.mockRejectedValue(new Error('Dynamics API: Authentication failed'));
    await expect(
      microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'account' }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('snapshot version is the Dataverse API version', async () => {
    mockDescribeEntity.mockResolvedValue(makeAccountDescribe());
    const snap = await microsoftDynamicsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'account',
    });
    expect(snap.version).toBe('v9.2');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — create
// ════════════════════════════════════════════════════════════════════

const PROFILE_ACCOUNT_CREATE: ActionProfile = {
  service: 'microsoftdynamicscrm', resource: 'account', operation: 'create',
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'none',
  hasOutbound: true, hasInbound: true, batchInbound: false,
};

const PROFILE_ACCOUNT_UPDATE: ActionProfile = {
  ...PROFILE_ACCOUNT_CREATE, operation: 'update',
  needsIdentity: true, identityKind: 'externalId',
};

const PROFILE_ACCOUNT_GET: ActionProfile = {
  ...PROFILE_ACCOUNT_CREATE, operation: 'get',
  contract: 'inbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: false, hasInbound: true, batchInbound: false,
};

const PROFILE_ACCOUNT_GETALL: ActionProfile = {
  ...PROFILE_ACCOUNT_CREATE, operation: 'getAll',
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: true, hasInbound: true, batchInbound: true,
};

const NONE_IDENTITY: ResolvedIdentity = { kind: 'none' };
const EXT_ID_IDENTITY: ResolvedIdentity = {
  kind: 'externalId', value: 'aaaaaaaa-1111-2222-3333-444444444444', serviceField: 'accountid',
};

function baseInput(overrides: Partial<AssembleRequestInput> = {}): AssembleRequestInput {
  return {
    serviceSchemaSnapshot: SNAPSHOT_ACCOUNT,
    resolvedOutbound: {},
    identity: NONE_IDENTITY,
    profile: PROFILE_ACCOUNT_CREATE,
    ...overrides,
  };
}

describe('assembleRequest — create', () => {
  it('produces body with logical names + useExactFieldNames + returnRepresentation', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
        revenue: 1000000,
      },
    }));

    expect(out.entitySetName).toBe('accounts');
    expect(out.useExactFieldNames).toBe(true);
    expect(out.returnRepresentation).toBe(true);
    expect(out.body).toEqual({
      name: 'Contoso',
      emailaddress1: 'info@contoso.com',
      revenue: 1000000,
    });
  });

  it('emits @odata.bind for Lookup attribute (single target)', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        name: 'Contoso',
        primarycontactid: 'cccccccc-1111-2222-3333-444444444444',
      },
    }));

    const body = out.body as Record<string, unknown>;
    expect(body['primarycontactid@odata.bind']).toBe('/contacts(cccccccc-1111-2222-3333-444444444444)');
    expect(body.primarycontactid).toBeUndefined();
  });

  it('emits @odata.bind for Owner (polymorphic, uses first target)', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        name: 'Contoso',
        ownerid: 'uuuuuuuu-1111-2222-3333-444444444444',
      },
    }));

    const body = out.body as Record<string, unknown>;
    // First target = 'systemuser' → 'systemusers'
    expect(body['ownerid@odata.bind']).toBe('/systemusers(uuuuuuuu-1111-2222-3333-444444444444)');
  });

  it('separates system fields from body', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        name: 'Contoso',
        limit: 100,           // system — should NOT appear in body
        select: ['name'],     // system — should NOT appear in body
        filter: "name eq 'X'", // system
      },
    }));

    const body = out.body as Record<string, unknown>;
    expect(body.name).toBe('Contoso');
    expect(body.limit).toBeUndefined();
    expect(body.select).toBeUndefined();
    expect(body.filter).toBeUndefined();
  });

  it('omits body when no fields provided', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {},
    }));
    expect(out.body).toBeUndefined();
    expect(out.entitySetName).toBe('accounts');
  });

  it('falls back to pluralize when snapshot is undefined', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest({
      ...baseInput({ resolvedOutbound: { name: 'X' } }),
      serviceSchemaSnapshot: undefined as any,
    });
    expect(out.entitySetName).toBe('accounts');
  });

  it('non-lookup field with same-named attribute does NOT get @odata.bind', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: { name: 'Contoso' },  // 'name' is String, not Lookup
    }));
    const body = out.body as Record<string, unknown>;
    expect(body.name).toBe('Contoso');
    expect(body['name@odata.bind']).toBeUndefined();
  });

  it('lookup with empty value does NOT get @odata.bind (skipped)', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: { name: 'X', primarycontactid: '' },
    }));
    const body = out.body as Record<string, unknown>;
    expect(body['primarycontactid@odata.bind']).toBeUndefined();
    // Empty value passes through as-is (executor will filter null/empty later)
    expect(body.primarycontactid).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — update', () => {
  it('produces recordId + body + useExactFieldNames', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_UPDATE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { name: 'Updated', emailaddress1: 'new@b.com' },
    }));

    expect(out.entitySetName).toBe('accounts');
    expect(out.recordId).toBe('aaaaaaaa-1111-2222-3333-444444444444');
    expect(out.useExactFieldNames).toBe(true);
    expect(out.body).toEqual({ name: 'Updated', emailaddress1: 'new@b.com' });
  });

  it('@odata.bind also applies for update lookups', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_UPDATE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { primarycontactid: 'cccccccc-1111-2222-3333-444444444444' },
    }));
    const body = out.body as Record<string, unknown>;
    expect(body['primarycontactid@odata.bind']).toBe('/contacts(cccccccc-1111-2222-3333-444444444444)');
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_ACCOUNT_UPDATE,
        identity: NONE_IDENTITY,
      })),
    ).toThrow(/requires identity\.kind=externalId/);
  });

  it('throws when identity.value is empty', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_ACCOUNT_UPDATE,
        identity: { kind: 'externalId', value: '', serviceField: 'accountid' },
      })),
    ).toThrow(/identity\.value is empty/);
  });

  it('omits body when no fields provided', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_UPDATE,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: {},
    }));
    expect(out.body).toBeUndefined();
    expect(out.recordId).toBe('aaaaaaaa-1111-2222-3333-444444444444');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — get', () => {
  it('produces entitySetName + recordId', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GET,
      identity: EXT_ID_IDENTITY,
    }));
    expect(out.entitySetName).toBe('accounts');
    expect(out.recordId).toBe('aaaaaaaa-1111-2222-3333-444444444444');
  });

  it('honors $select projection from outbound (Array)', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GET,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { select: ['name', 'emailaddress1', 'revenue'] },
    }));
    expect(out.select).toEqual(['name', 'emailaddress1', 'revenue']);
  });

  it('parses comma-separated string select', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GET,
      identity: EXT_ID_IDENTITY,
      resolvedOutbound: { select: 'name, emailaddress1, revenue' },
    }));
    expect(out.select).toEqual(['name', 'emailaddress1', 'revenue']);
  });

  it('throws without identity', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_ACCOUNT_GET,
        identity: NONE_IDENTITY,
      })),
    ).toThrow(/requires identity\.kind=externalId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll
// ════════════════════════════════════════════════════════════════════

const INSERT_ONLY_IDENTITY: ResolvedIdentity = { kind: 'insertOnly' };

describe('assembleRequest — getAll', () => {
  it('builds basic params with default limit=100 + singlePage', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: {},
    }));
    expect(out.entitySetName).toBe('accounts');
    expect(out.limit).toBe(100);
    expect(out.singlePage).toBe(true);
    expect(out.filter).toBeUndefined();
    expect(out.orderBy).toBeUndefined();
  });

  it('respects custom limit', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { limit: 50 },
    }));
    expect(out.limit).toBe(50);
  });

  it('passes filter and orderBy when provided (trimmed)', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: {
        filter:  "  name eq 'Contoso'  ",
        orderBy: '  createdon desc  ',
      },
    }));
    expect(out.filter).toBe("name eq 'Contoso'");
    expect(out.orderBy).toBe('createdon desc');
  });

  it('continuation token bypasses query build (uses nextLink)', () => {
    const cursor = encodeCursor({
      n: 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
      v: 'odata',
    });
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_ACCOUNT_GETALL,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  { filter: "name eq 'X'" },  // ignored when cursor present
      continuationToken: cursor,
    }));
    expect(out.nextLink).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie');
    expect(out.filter).toBeUndefined();
    expect(out.singlePage).toBe(true);
  });

  it('invalid cursor falls through to fresh query', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_ACCOUNT_GETALL,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  {},
      continuationToken: 'not-json',
    }));
    expect(out.nextLink).toBeUndefined();
    expect(out.entitySetName).toBe('accounts');
    expect(out.limit).toBe(100);
  });

  it('select array passes through', () => {
    const out = microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_ACCOUNT_GETALL,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { select: ['name', 'createdon'] },
    }));
    expect(out.select).toEqual(['name', 'createdon']);
  });
});

// ════════════════════════════════════════════════════════════════════
// outboundBindings type-safety pass
// ════════════════════════════════════════════════════════════════════

describe('outboundBindings validation', () => {
  it('unknown nativeType → UnknownNativeTypeError', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { name: 'X' },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'dynamics:phantom', required: true },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('object value to text-class native → UnsafeSerializationError', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { name: { complex: true } },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'dynamics:string', required: true },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('array value to :phone → UnsafeSerializationError', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { telephone1: ['1', '2'] },
        outboundBindings: [
          { serviceField: 'telephone1', serviceNativeType: 'dynamics:phone', required: true },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('object value to :json is allowed (structured native)', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { custom__c: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'custom__c', serviceNativeType: 'dynamics:json', required: true },
        ],
      })),
    ).not.toThrow();
  });

  it('array value to :multipleEnums is allowed', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { tags: ['a', 'b'] },
        outboundBindings: [
          { serviceField: 'tags', serviceNativeType: 'dynamics:multipleEnums', required: true },
        ],
      })),
    ).not.toThrow();
  });

  it('null/undefined value bypasses validation', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { name: null, emailaddress1: undefined },
        outboundBindings: [
          { serviceField: 'name',          serviceNativeType: 'dynamics:string', required: false },
          { serviceField: 'emailaddress1', serviceNativeType: 'dynamics:email',  required: false },
        ],
      })),
    ).not.toThrow();
  });

  it('systemField nativeTypes skip object-shape check', () => {
    expect(() =>
      microsoftDynamicsHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { select: ['name', 'createdon'] },
        outboundBindings: [
          { serviceField: 'select', serviceNativeType: 'dynamics:select', required: false },
        ],
      })),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — create', () => {
  it('extracts accountid → identity.externalId', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        '@odata.context': 'https://acme/$metadata#accounts/$entity',
        '@odata.etag': 'W/"123"',
        accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc',
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
      }},
      PROFILE_ACCOUNT_CREATE,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toEqual({ externalId: 'aaaaaaaa-1111-2222-3333-cccccccccccc' });
    expect(out[0]!.fields.name).toBe('Contoso');
    expect(out[0]!.fields.emailaddress1).toBe('info@contoso.com');
    // OData annotations stripped
    expect(out[0]!.fields['@odata.context']).toBeUndefined();
    expect(out[0]!.fields['@odata.etag']).toBeUndefined();
  });

  it('handles unwrapped response (no envelope)', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc', name: 'X' },
      PROFILE_ACCOUNT_CREATE,
    );
    // Without envelope, isEnvelope=false (no `data` key) → uses top-level
    expect(out[0]!.identity).toEqual({ externalId: 'aaaaaaaa-1111-2222-3333-cccccccccccc' });
  });

  it('null/empty → empty array', () => {
    expect(microsoftDynamicsHandshakeAdapter.parseResponse(null, PROFILE_ACCOUNT_CREATE)).toEqual([]);
    expect(microsoftDynamicsHandshakeAdapter.parseResponse(undefined, PROFILE_ACCOUNT_CREATE)).toEqual([]);
  });

  it('promotes _lookup_value → lookup (matches binding key)', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc',
        name: 'Contoso',
        '_primarycontactid_value': 'cccccccc-1111-2222-3333-cccccccccccc',
        '_ownerid_value': 'dddddddd-1111-2222-3333-cccccccccccc',
      }},
      PROFILE_ACCOUNT_CREATE,
    );
    expect(out[0]!.fields.primarycontactid).toBe('cccccccc-1111-2222-3333-cccccccccccc');
    expect(out[0]!.fields.ownerid).toBe('dddddddd-1111-2222-3333-cccccccccccc');
    // Original _value keys stripped
    expect(out[0]!.fields['_primarycontactid_value']).toBeUndefined();
    expect(out[0]!.fields['_ownerid_value']).toBeUndefined();
  });

  it('preserves OData formatted values renamed to _formatted suffix', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc',
        name: 'Contoso',
        statuscode: 1,
        'statuscode@OData.Community.Display.V1.FormattedValue': 'Active',
        '_primarycontactid_value': 'cccccccc-1111-2222-3333-cccccccccccc',
        '_primarycontactid_value@OData.Community.Display.V1.FormattedValue': 'John Doe',
      }},
      PROFILE_ACCOUNT_CREATE,
    );
    expect(out[0]!.fields.statuscode).toBe(1);
    expect(out[0]!.fields.statuscode_formatted).toBe('Active');
    expect(out[0]!.fields.primarycontactid).toBe('cccccccc-1111-2222-3333-cccccccccccc');
    expect(out[0]!.fields['_primarycontactid_value_formatted']).toBe('John Doe');
  });

  it('does NOT overwrite already-promoted lookup with _value', () => {
    // Edge case: if a snapshot field's logical name happens to match a
    // promoted key, the explicit one wins.
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc',
        primarycontactid: 'EXPLICIT',  // unusual but possible
        '_primarycontactid_value': 'cccccccc-1111-2222-3333-cccccccccccc',
      }},
      PROFILE_ACCOUNT_CREATE,
    );
    // For this implementation, iteration order matters: `primarycontactid`
    // explicit comes first, _value does not overwrite.
    expect(out[0]!.fields.primarycontactid).toBe('EXPLICIT');
  });

  it('identity capture via GUID fallback when primaryId not in snapshot', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        contactid: 'cccccccc-1111-2222-3333-444444444444',
        firstname: 'Jane',
      }},
      PROFILE_ACCOUNT_CREATE,
    );
    // Even though primaryId='accountid' (from action profile), fallback
    // matches 'contactid' (ends in 'id' + valid GUID).
    expect(out[0]!.identity).toEqual({ externalId: 'cccccccc-1111-2222-3333-444444444444' });
  });

  it('returns null identity when no GUID-shaped id field exists', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: { name: 'Orphan', randomfield: 42 } },
      PROFILE_ACCOUNT_CREATE,
    );
    expect(out[0]!.identity).toBeNull();
    expect(out[0]!.fields.name).toBe('Orphan');
  });
});

describe('parseResponse — update (Path C — request-side identity)', () => {
  it('204 wrap (deleted: true) returns empty fields, identity null', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: { deleted: true } },
      PROFILE_ACCOUNT_UPDATE,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toBeNull();
    expect(out[0]!.fields.deleted).toBe(true);  // preserved for audit
  });

  it('preserves response body for audit, never captures identity', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: { someEcho: 'foo', accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc' } },
      PROFILE_ACCOUNT_UPDATE,
    );
    expect(out[0]!.fields.someEcho).toBe('foo');
    expect(out[0]!.fields.accountid).toBe('aaaaaaaa-1111-2222-3333-cccccccccccc');
    expect(out[0]!.identity).toBeNull();  // Path C — never capture from update
  });
});

describe('parseResponse — get / getAll (records)', () => {
  it('GET single record: parses with identity', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        accountid: 'aaaaaaaa-1111-2222-3333-cccccccccccc',
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
      }},
      PROFILE_ACCOUNT_GET,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toEqual({ externalId: 'aaaaaaaa-1111-2222-3333-cccccccccccc' });
    expect(out[0]!.fields.name).toBe('Contoso');
  });

  it('getAll: parses each record from value[] array', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: {
        '@odata.context': 'https://acme/$metadata#accounts',
        value: [
          { accountid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'A' },
          { accountid: 'bbbbbbbb-1111-2222-3333-444444444444', name: 'B' },
          { accountid: 'cccccccc-1111-2222-3333-444444444444', name: 'C' },
        ],
      }},
      PROFILE_ACCOUNT_GETALL,
    );
    expect(out).toHaveLength(3);
    expect(out[0]!.identity?.externalId).toBe('aaaaaaaa-1111-2222-3333-444444444444');
    expect(out[1]!.fields.name).toBe('B');
  });

  it('getAll with empty value[] → empty array', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: { value: [] } },
      PROFILE_ACCOUNT_GETALL,
    );
    expect(out).toEqual([]);
  });

  it('getAll handles plain array (legacy executor format)', () => {
    const out = microsoftDynamicsHandshakeAdapter.parseResponse(
      { success: true, data: [
        { accountid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'A' },
        { accountid: 'bbbbbbbb-1111-2222-3333-444444444444', name: 'B' },
      ]},
      PROFILE_ACCOUNT_GETALL,
    );
    expect(out).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('extracts @odata.nextLink when present', () => {
    const token = microsoftDynamicsHandshakeAdapter.extractContinuationToken!(
      { success: true, data: {
        value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444' }],
        '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
      }},
      PROFILE_ACCOUNT_GETALL,
    );
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.v).toBe('odata');
    expect(decoded?.n).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie');
  });

  it('returns null when no nextLink present', () => {
    const token = microsoftDynamicsHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { value: [] } },
      PROFILE_ACCOUNT_GETALL,
    );
    expect(token).toBeNull();
  });

  it('returns null for non-batch profiles', () => {
    const token = microsoftDynamicsHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } },
      PROFILE_ACCOUNT_CREATE,
    );
    expect(token).toBeNull();
  });

  it('returns null on null/non-object response', () => {
    expect(microsoftDynamicsHandshakeAdapter.extractContinuationToken!(null, PROFILE_ACCOUNT_GETALL)).toBeNull();
    expect(microsoftDynamicsHandshakeAdapter.extractContinuationToken!('str', PROFILE_ACCOUNT_GETALL)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trip with nextLink (Fase 25 — service-tag tagged)', () => {
    const encoded = encodeCursor({
      n: 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
      v: 'odata',
    });
    const decoded = decodeCursor(encoded);
    expect(decoded).toEqual({
      n: 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
      v: 'odata',
      s: 'dynamics',
    });
  });

  it('decodeCursor returns null on invalid JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });

  it('decodeCursor rejects unknown version', () => {
    expect(decodeCursor(JSON.stringify({ v: 'soql', s: 'dynamics' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'rest', s: 'dynamics' }))).toBeNull();
  });

  it('decodeCursor preserves only string n', () => {
    const decoded = decodeCursor(JSON.stringify({ v: 'odata', n: 42, s: 'dynamics' }));
    expect(decoded?.n).toBeUndefined();
  });

  // Fase 25 — cross-service cursor reuse defense
  it('REJECTS cursor without service tag (legacy/cross-service)', () => {
    expect(decodeCursor(JSON.stringify({ v: 'odata', n: 'x' }))).toBeNull();
  });

  it('REJECTS cursor with foreign service tag', () => {
    expect(decodeCursor(JSON.stringify({ v: 'odata', n: 'x', s: 'sharepoint' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'odata', n: 'x', s: 'salesforce' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'odata', n: 'x', s: 'excel' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'odata', n: 'x', s: 'hubspot' }))).toBeNull();
  });
});
