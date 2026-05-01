// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/hubspot.test.ts — Fase 11.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/hubspot/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/hubspot/schema')
  >('@/lib/services/hubspot/schema');
  return {
    ...actual,
    getProperties: vi.fn(),
    getPipelines: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  hubspotHandshakeAdapter,
  hubspotIdentityKindFor,
} from './hubspot';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getProperties,
  getPipelines,
  type HubSpotPipelineInfo,
  type HubSpotPropertyInfo,
} from '@/lib/services/hubspot/schema';

const mockGetProperties = getProperties as ReturnType<typeof vi.fn>;
const mockGetPipelines  = getPipelines  as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { accessToken: 'oauth-token-x' };

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeContactProperties(): HubSpotPropertyInfo[] {
  return [
    { name: 'email',     label: 'Email',      type: 'string',      fieldType: 'text',
      nativeType: 'hubspot:string',     groupName: 'contactinformation' },
    { name: 'firstname', label: 'First Name', type: 'string',      fieldType: 'text',
      nativeType: 'hubspot:string',     groupName: 'contactinformation' },
    { name: 'phone',     label: 'Phone',      type: 'string',      fieldType: 'phonenumber',
      nativeType: 'hubspot:phone',      groupName: 'contactinformation' },
    { name: 'lifecyclestage', label: 'Lifecycle Stage', type: 'enumeration', fieldType: 'select',
      nativeType: 'hubspot:enumeration',
      options: [
        { value: 'lead',     label: 'Lead',     displayOrder: 0 },
        { value: 'customer', label: 'Customer', displayOrder: 1 },
      ] },
    { name: 'createdate', label: 'Created', type: 'datetime', fieldType: 'date',
      nativeType: 'hubspot:datetime', calculated: true, hubspotDefined: true },
  ];
}

function makeDealPipelines(): HubSpotPipelineInfo[] {
  return [{
    id: 'default', label: 'Sales Pipeline',
    stages: [
      { id: 'qualified',   label: 'Qualified',  displayOrder: 0 },
      { id: 'proposalsent', label: 'Proposal',  displayOrder: 1 },
      { id: 'closedwon',   label: 'Closed Won', displayOrder: 2 },
    ],
  }];
}

const SNAPSHOT_CONTACT = {
  objectType: 'contact',
  properties: [
    { name: 'email',     label: 'Email',      type: 'string', fieldType: 'text',
      nativeType: 'hubspot:string' },
    { name: 'firstname', label: 'First Name', type: 'string', fieldType: 'text',
      nativeType: 'hubspot:string' },
  ],
};

const SNAPSHOT_DEAL = {
  objectType: 'deal',
  properties: [
    { name: 'dealname', label: 'Deal Name', type: 'string', fieldType: 'text',
      nativeType: 'hubspot:string' },
    { name: 'dealstage', label: 'Stage', type: 'enumeration', fieldType: 'select',
      nativeType: 'hubspot:enumeration' },
    { name: 'amount', label: 'Amount', type: 'number', fieldType: 'currency',
      nativeType: 'hubspot:currency' },
  ],
};

const SNAPSHOT_TICKET = {
  objectType: 'ticket',
  properties: [
    { name: 'subject',          type: 'string', fieldType: 'text', label: 'Subject',
      nativeType: 'hubspot:string' },
    { name: 'hs_pipeline',      type: 'string', fieldType: 'text', label: 'Pipeline',
      nativeType: 'hubspot:string' },
    { name: 'hs_pipeline_stage', type: 'string', fieldType: 'text', label: 'Stage',
      nativeType: 'hubspot:string' },
  ],
};

const SNAPSHOT_ENGAGEMENT = {
  objectType: 'engagement',
  properties: [],
};

const SNAPSHOT_FORM = {
  objectType: 'form',
  properties: [],
  form: { id: 'form-xyz', name: 'Newsletter' },
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 23 ops matrix
// ════════════════════════════════════════════════════════════════════

describe('hubspotHandshakeAdapter.actionProfile — CRM core', () => {
  it.each([
    ['contact', 'create',  'reciprocal', false, 'none',       true,  true,  false],
    ['contact', 'update',  'reciprocal', true,  'externalId', true,  true,  false],
    ['contact', 'get',     'inbound',    true,  'externalId', false, true,  false],
    ['contact', 'getAll',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['contact', 'search',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['company', 'create',  'reciprocal', false, 'none',       true,  true,  false],
    ['company', 'update',  'reciprocal', true,  'externalId', true,  true,  false],
    ['company', 'get',     'inbound',    true,  'externalId', false, true,  false],
    ['company', 'getAll',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['company', 'search',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['deal',    'create',  'reciprocal', false, 'none',       true,  true,  false],
    ['deal',    'update',  'reciprocal', true,  'externalId', true,  true,  false],
    ['deal',    'get',     'inbound',    true,  'externalId', false, true,  false],
    ['deal',    'getAll',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['deal',    'search',  'inbound',    false, 'insertOnly', true,  true,  true ],
    ['ticket',  'create',  'reciprocal', false, 'none',       true,  true,  false],
    ['ticket',  'update',  'reciprocal', true,  'externalId', true,  true,  false],
    ['ticket',  'get',     'inbound',    true,  'externalId', false, true,  false],
    ['ticket',  'getAll',  'inbound',    false, 'insertOnly', true,  true,  true ],
  ] as const)('%s:%s → %s/%s/%s/out=%s/in=%s/batch=%s',
    (resource, op, contract, needsId, idKind, hasOut, hasIn, batch) => {
      const p = hubspotHandshakeAdapter.actionProfile(resource, op);
      expect(p).toMatchObject({
        service: 'hubspot', resource, operation: op,
        contract, needsIdentity: needsId, identityKind: idKind,
        hasOutbound: hasOut, hasInbound: hasIn, batchInbound: batch,
      });
    },
  );

  it('ticket has NO search', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('ticket', 'search'))
      .toThrow(UnsupportedOperationError);
  });
});

describe('hubspotHandshakeAdapter.actionProfile — engagement + form', () => {
  it.each([
    ['engagement', 'create', 'outbound', false, 'none',       true,  false, false],
    // Fase 11.4 — hasOutbound:true para que user bindee engagementType (v3 routing)
    ['engagement', 'get',    'inbound',  true,  'externalId', true,  true,  false],
    ['engagement', 'getAll', 'inbound',  false, 'insertOnly', true,  true,  true ],
    ['form', 'getSubmissions','inbound', false, 'insertOnly', true,  true,  true ],
  ] as const)('%s:%s → %s/%s/%s/out=%s/in=%s/batch=%s',
    (resource, op, contract, needsId, idKind, hasOut, hasIn, batch) => {
      const p = hubspotHandshakeAdapter.actionProfile(resource, op);
      expect(p).toMatchObject({
        contract, needsIdentity: needsId, identityKind: idKind,
        hasOutbound: hasOut, hasInbound: hasIn, batchInbound: batch,
      });
    },
  );

  it('engagement has NO update or search', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('engagement', 'update'))
      .toThrow(UnsupportedOperationError);
    expect(() => hubspotHandshakeAdapter.actionProfile('engagement', 'search'))
      .toThrow(UnsupportedOperationError);
  });

  it('form only has getSubmissions', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('form', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => hubspotHandshakeAdapter.actionProfile('form', 'getAll'))
      .toThrow(UnsupportedOperationError);
  });
});

describe('hubspotHandshakeAdapter — governed ops are excluded', () => {
  it.each(['delete'])(
    'all CRM resources reject :delete (governed)',
    (op) => {
      for (const r of ['contact', 'company', 'deal', 'ticket', 'engagement']) {
        expect(() => hubspotHandshakeAdapter.actionProfile(r, op))
          .toThrow(UnsupportedOperationError);
      }
    },
  );

  it('form:get and form:getAll are governed (rejected)', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('form', 'get'))
      .toThrow(UnsupportedOperationError);
    expect(() => hubspotHandshakeAdapter.actionProfile('form', 'getAll'))
      .toThrow(UnsupportedOperationError);
  });

  it('trigger:webhook is governed (rejected)', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('trigger', 'webhook'))
      .toThrow(UnsupportedOperationError);
  });

  it('total handshake-driven ops = 23', () => {
    const opsList = [
      ['contact', ['create', 'update', 'get', 'getAll', 'search']],
      ['company', ['create', 'update', 'get', 'getAll', 'search']],
      ['deal',    ['create', 'update', 'get', 'getAll', 'search']],
      ['ticket',  ['create', 'update', 'get', 'getAll']],
      ['engagement', ['create', 'get', 'getAll']],
      ['form',    ['getSubmissions']],
    ] as const;
    let total = 0;
    for (const [r, ops] of opsList) {
      for (const o of ops) {
        expect(hubspotHandshakeAdapter.actionProfile(r, o)).toBeTruthy();
        total++;
      }
    }
    expect(total).toBe(23);
  });

  it('hubspotIdentityKindFor helper', () => {
    expect(hubspotIdentityKindFor('contact', 'create')).toBe('none');
    expect(hubspotIdentityKindFor('contact', 'update')).toBe('externalId');
    expect(hubspotIdentityKindFor('engagement', 'create')).toBe('none');
    expect(hubspotIdentityKindFor('form', 'getSubmissions')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type translation
// ════════════════════════════════════════════════════════════════════

describe('hubspotHandshakeAdapter — type translation', () => {
  it('nativeTypeToCanonical: data-cell types', () => {
    const a = hubspotHandshakeAdapter;
    expect(a.nativeTypeToCanonical('hubspot:string')).toBe('String');
    expect(a.nativeTypeToCanonical('hubspot:phone')).toBe('Phone');
    expect(a.nativeTypeToCanonical('hubspot:html')).toBe('Text');
    expect(a.nativeTypeToCanonical('hubspot:number')).toBe('Double');
    expect(a.nativeTypeToCanonical('hubspot:currency')).toBe('Decimal');
    expect(a.nativeTypeToCanonical('hubspot:date')).toBe('Date');
    expect(a.nativeTypeToCanonical('hubspot:datetime')).toBe('Timestamp');
    expect(a.nativeTypeToCanonical('hubspot:bool')).toBe('Boolean');
    expect(a.nativeTypeToCanonical('hubspot:enumeration')).toBe('Enum');
    expect(a.nativeTypeToCanonical('hubspot:multipleEnums')).toBe('Array');
    expect(a.nativeTypeToCanonical('hubspot:json')).toBe('Object');
    expect(a.nativeTypeToCanonical('hubspot:objectCoordinates')).toBe('Object');
  });

  it('nativeTypeToCanonical: unknown returns null', () => {
    expect(hubspotHandshakeAdapter.nativeTypeToCanonical('hubspot:bogus')).toBeNull();
    expect(hubspotHandshakeAdapter.nativeTypeToCanonical('foreign:thing')).toBeNull();
  });

  it('canonicalToNativeType: defaults', () => {
    const a = hubspotHandshakeAdapter;
    expect(a.canonicalToNativeType('String')).toBe('hubspot:string');
    expect(a.canonicalToNativeType('Text')).toBe('hubspot:html');
    expect(a.canonicalToNativeType('Email')).toBe('hubspot:string');
    expect(a.canonicalToNativeType('Phone')).toBe('hubspot:phone');
    expect(a.canonicalToNativeType('Boolean')).toBe('hubspot:bool');
    expect(a.canonicalToNativeType('Integer')).toBe('hubspot:number');
    expect(a.canonicalToNativeType('Double')).toBe('hubspot:number');
    expect(a.canonicalToNativeType('Decimal')).toBe('hubspot:currency');
    expect(a.canonicalToNativeType('Date')).toBe('hubspot:date');
    expect(a.canonicalToNativeType('Timestamp')).toBe('hubspot:datetime');
    expect(a.canonicalToNativeType('Object')).toBe('hubspot:json');
    expect(a.canonicalToNativeType('Array')).toBe('hubspot:multipleEnums');
    expect(a.canonicalToNativeType('Enum')).toBe('hubspot:enumeration');
  });

  it('canonicalToNativeType: unsupported returns null', () => {
    const a = hubspotHandshakeAdapter;
    expect(a.canonicalToNativeType('Vector')).toBeNull();
    expect(a.canonicalToNativeType('Time')).toBeNull();
    expect(a.canonicalToNativeType('Binary')).toBeNull();
    expect(a.canonicalToNativeType('Attachment')).toBeNull();
    expect(a.canonicalToNativeType('GeoPoint')).toBeNull();
  });

  it('isWritable: all data-cell + system types are writable', () => {
    const a = hubspotHandshakeAdapter;
    expect(a.isWritable('hubspot:string')).toBe(true);
    expect(a.isWritable('hubspot:bool')).toBe(true);
    expect(a.isWritable('hubspot:enumeration')).toBe(true);
    expect(a.isWritable('hubspot:objectType')).toBe(true);
    expect(a.isWritable('hubspot:bogus')).toBe(false);
  });

  it('nativeTypes: defensive copy', () => {
    const a = hubspotHandshakeAdapter.nativeTypes();
    a[0].canonical = 'Vector';
    expect(hubspotHandshakeAdapter.nativeTypes()[0].canonical).not.toBe('Vector');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('hubspotHandshakeAdapter.discoverSchema', () => {
  it('contact: returns snapshot with properties (no pipelines)', async () => {
    mockGetProperties.mockResolvedValueOnce(makeContactProperties());

    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'contact',
    });

    expect(snap.service).toBe('hubspot');
    expect(snap.version).toBe('v3');
    expect(snap.serviceData.objectType).toBe('contact');
    expect(snap.serviceData.properties).toHaveLength(5);
    expect(snap.serviceData.properties[0]).toMatchObject({
      name: 'email', nativeType: 'hubspot:string', groupName: 'contactinformation',
    });
    expect(snap.serviceData.pipelines).toBeUndefined();
    expect(mockGetPipelines).not.toHaveBeenCalled();
  });

  it('deal: returns snapshot with properties + pipelines', async () => {
    mockGetProperties.mockResolvedValueOnce([
      { name: 'dealname', label: 'Deal Name', type: 'string', fieldType: 'text',
        nativeType: 'hubspot:string' },
    ]);
    mockGetPipelines.mockResolvedValueOnce(makeDealPipelines());

    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'deal',
    });
    expect(snap.serviceData.pipelines).toBeDefined();
    expect(snap.serviceData.pipelines).toHaveLength(1);
    expect(snap.serviceData.pipelines![0].stages).toHaveLength(3);
  });

  it('ticket: also fetches pipelines', async () => {
    mockGetProperties.mockResolvedValueOnce([]);
    mockGetPipelines.mockResolvedValueOnce(makeDealPipelines());

    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'ticket',
    });
    expect(snap.serviceData.pipelines).toBeDefined();
  });

  it('pipelines failure is best-effort (warn but proceed)', async () => {
    mockGetProperties.mockResolvedValueOnce([]);
    mockGetPipelines.mockRejectedValueOnce(new Error('Pipeline fetch failed'));

    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'deal',
    });
    expect(snap.serviceData.pipelines).toBeUndefined(); // skipped silently
    expect(snap.serviceData.properties).toEqual([]);
  });

  it('engagement: fetches properties baseline (notes)', async () => {
    mockGetProperties.mockResolvedValueOnce([]);
    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'engagement',
    });
    expect(snap.serviceData.objectType).toBe('engagement');
    expect(mockGetProperties).toHaveBeenCalledWith(FAKE_CREDS, 'engagement');
  });

  it('form: returns minimal snapshot with form id', async () => {
    const snap = await hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      objectType: 'form', formId: 'form-abc',
    });
    expect(snap.serviceData.objectType).toBe('form');
    expect(snap.serviceData.properties).toEqual([]);
    expect(snap.serviceData.form).toEqual({ id: 'form-abc', name: 'form-abc' });
    expect(mockGetProperties).not.toHaveBeenCalled();
  });

  it('throws SchemaDiscoveryError when objectType missing', async () => {
    await expect(
      hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, {}),
    ).rejects.toThrow(/missing objectType/);
  });

  it('form: throws when formId missing', async () => {
    await expect(
      hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, { objectType: 'form' }),
    ).rejects.toThrow(/missing formId/);
  });

  it('wraps upstream errors as SchemaDiscoveryError', async () => {
    mockGetProperties.mockRejectedValueOnce(new Error('Upstream 401'));
    await expect(
      hubspotHandshakeAdapter.discoverSchema(FAKE_CREDS, { objectType: 'contact' }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — create per resource
// ════════════════════════════════════════════════════════════════════

const PROFILE_CONTACT_CREATE = hubspotHandshakeAdapter.actionProfile('contact', 'create');
const PROFILE_CONTACT_UPDATE = hubspotHandshakeAdapter.actionProfile('contact', 'update');
const PROFILE_CONTACT_GET    = hubspotHandshakeAdapter.actionProfile('contact', 'get');
const PROFILE_CONTACT_GETALL = hubspotHandshakeAdapter.actionProfile('contact', 'getAll');
const PROFILE_CONTACT_SEARCH = hubspotHandshakeAdapter.actionProfile('contact', 'search');
const PROFILE_DEAL_CREATE    = hubspotHandshakeAdapter.actionProfile('deal',    'create');
const PROFILE_TICKET_CREATE  = hubspotHandshakeAdapter.actionProfile('ticket',  'create');
const PROFILE_ENG_CREATE     = hubspotHandshakeAdapter.actionProfile('engagement', 'create');
const PROFILE_ENG_GETALL     = hubspotHandshakeAdapter.actionProfile('engagement', 'getAll');
const PROFILE_FORM_GETSUBS   = hubspotHandshakeAdapter.actionProfile('form', 'getSubmissions');

describe('assembleRequest — contact:create', () => {
  it('promotes email to top-level + rest under additionalFields', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {
        email:     'alice@x.com',
        firstname: 'Alice',
        lastname:  'Smith',
        phone:     '+1-555-0100',
      },
      identity: { kind: 'none' },
      profile: PROFILE_CONTACT_CREATE,
    });

    expect(out).toEqual({
      email: 'alice@x.com',
      additionalFields: {
        firstname: 'Alice',
        lastname:  'Smith',
        phone:     '+1-555-0100',
      },
    });
  });

  it('omits additionalFields when only required field bound', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { email: 'alice@x.com' },
      identity: { kind: 'none' },
      profile: PROFILE_CONTACT_CREATE,
    });
    expect(out).toEqual({ email: 'alice@x.com' });
  });

  it('drops associations defensively (CRM v3 uses separate batch)', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {
        email: 'alice@x.com', firstname: 'A',
        associations: [{ to: 'company-1' }],
      },
      identity: { kind: 'none' },
      profile: PROFILE_CONTACT_CREATE,
    });
    expect(out).not.toHaveProperty('associations');
    expect((out.additionalFields as any)?.associations).toBeUndefined();
  });
});

describe('assembleRequest — deal:create', () => {
  it('promotes dealName + stage + amount goes to additional', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DEAL,
      resolvedOutbound: {
        dealName: 'Q4 Renewal',
        stage:    'qualified',
        amount:   '50000',
        dealtype: 'newbusiness',
      },
      identity: { kind: 'none' },
      profile: PROFILE_DEAL_CREATE,
    });
    expect(out).toEqual({
      dealName: 'Q4 Renewal',
      stage:    'qualified',
      additionalFields: {
        amount:   '50000',
        dealtype: 'newbusiness',
      },
    });
  });
});

describe('assembleRequest — ticket:create', () => {
  it('promotes ticketName + pipelineId + stageId', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_TICKET,
      resolvedOutbound: {
        ticketName: 'Login broken',
        pipelineId: 'support',
        stageId:    'new',
        priority:   'HIGH',
      },
      identity: { kind: 'none' },
      profile: PROFILE_TICKET_CREATE,
    });
    expect(out).toEqual({
      ticketName: 'Login broken',
      pipelineId: 'support',
      stageId:    'new',
      additionalFields: { priority: 'HIGH' },
    });
  });
});

describe('assembleRequest — engagement:create', () => {
  it('extracts engagementType + useV3 flag + rest under additionalFields', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_ENGAGEMENT,
      resolvedOutbound: {
        engagementType: 'NOTE',
        hs_note_body:   'Follow up next week',
        contactIds:     '12345',
        hs_timestamp:   1730000000000,
      },
      identity: { kind: 'none' },
      profile: PROFILE_ENG_CREATE,
    });
    expect(out).toEqual({
      useV3:          true,
      engagementType: 'NOTE',
      additionalFields: {
        hs_note_body: 'Follow up next week',
        contactIds:   '12345',
        hs_timestamp: 1730000000000,
      },
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update / get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — update', () => {
  it('contact:update produces contactId + id + updateFields', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { firstname: 'Updated', lifecyclestage: 'customer' },
      identity: { kind: 'externalId', value: '101', serviceField: 'id' },
      profile: PROFILE_CONTACT_UPDATE,
    });
    expect(out).toMatchObject({
      contactId: '101',
      id:        '101',
      updateFields: { firstname: 'Updated', lifecyclestage: 'customer' },
    });
  });

  it('deal:update uses dealId field name', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DEAL,
      resolvedOutbound: { amount: '60000' },
      identity: { kind: 'externalId', value: 'D-777', serviceField: 'id' },
      profile: hubspotHandshakeAdapter.actionProfile('deal', 'update'),
    });
    expect(out.dealId).toBe('D-777');
    expect(out.id).toBe('D-777');
  });

  it('engagement:update would use engagementId — but engagement has no update', () => {
    expect(() => hubspotHandshakeAdapter.actionProfile('engagement', 'update'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws on non-externalId identity', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: {},
        identity: { kind: 'none' },
        profile: PROFILE_CONTACT_UPDATE,
      }),
    ).toThrow(/identity.kind=externalId/);
  });

  it('throws on empty identity.value', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: {},
        identity: { kind: 'externalId', value: '', serviceField: 'id' },
        profile: PROFILE_CONTACT_UPDATE,
      }),
    ).toThrow(/identity.value is empty/);
  });
});

describe('assembleRequest — get', () => {
  it('contact:get only the locator id', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: '42', serviceField: 'id' },
      profile: PROFILE_CONTACT_GET,
    });
    expect(out).toEqual({ contactId: '42', id: '42' });
  });

  it('engagement:get uses engagementId', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_ENGAGEMENT,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'eng-1', serviceField: 'id' },
      profile: hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    });
    expect(out.engagementId).toBe('eng-1');
  });

  it('engagement:get passes engagementType for v3 routing (Fase 11.4)', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_ENGAGEMENT,
      resolvedOutbound: { engagementType: 'CALL' },
      identity: { kind: 'externalId', value: 'eng-1', serviceField: 'id' },
      profile: hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    });
    expect(out.engagementType).toBe('CALL');
    expect(out.engagementId).toBe('eng-1');
  });

  it('engagement:get without engagementType — executor falls back to v1', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_ENGAGEMENT,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'eng-1', serviceField: 'id' },
      profile: hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    });
    expect(out.engagementType).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll / search
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — getAll', () => {
  it('default: limit=100, singlePage:true, no after', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_GETALL,
    });
    expect(out).toEqual({ limit: 100, singlePage: true });
  });

  it('respects limit override', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { limit: 50 },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_GETALL,
    });
    expect(out.limit).toBe(50);
  });

  it('passes archived flag', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { archived: true },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_GETALL,
    });
    expect(out.archived).toBe(true);
  });

  it('decodes v3 cursor → after', () => {
    const cursor = encodeCursor({ a: 'tok-abc', v: 'v3' });
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_GETALL,
      continuationToken: cursor,
    });
    expect(out.after).toBe('tok-abc');
  });

  it('engagement:getAll decodes v1 cursor → offset', () => {
    const cursor = encodeCursor({ o: 250, v: 'v1' });
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_ENGAGEMENT,
      resolvedOutbound: { engagementType: 'NOTE' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_ENG_GETALL,
      continuationToken: cursor,
    });
    expect(out.offset).toBe(250);
    expect(out.engagementType).toBe('NOTE');
  });

  it('invalid cursor is silently ignored', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_GETALL,
      continuationToken: 'not-json',
    });
    expect(out.after).toBeUndefined();
  });
});

describe('assembleRequest — search', () => {
  it('maps query → searchTerm (legacy convention) + limit + singlePage', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { query: 'alice' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_SEARCH,
    });
    expect(out).toEqual({
      limit: 100,
      searchTerm: 'alice',
      singlePage: true,
    });
  });

  it('passes filterGroups when set (Fase 11.5 opt-in)', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: {
        query: '',
        filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: 'a@b.com' }] }],
      },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_SEARCH,
    });
    expect(out.filterGroups).toBeDefined();
  });

  it('decodes v3 cursor → after', () => {
    const cursor = encodeCursor({ a: 'next-50', v: 'v3' });
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CONTACT,
      resolvedOutbound: { query: 'a' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_CONTACT_SEARCH,
      continuationToken: cursor,
    });
    expect(out.after).toBe('next-50');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — form:getSubmissions
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — form:getSubmissions', () => {
  it('uses formId from snapshot.form.id', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_FORM,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_FORM_GETSUBS,
    });
    expect(out).toEqual({
      formId: 'form-xyz',
      limit:  50,
      singlePage: true,
    });
  });

  it('outbound formId override wins over snapshot', () => {
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_FORM,
      resolvedOutbound: { formId: 'form-override' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_FORM_GETSUBS,
    });
    expect(out.formId).toBe('form-override');
  });

  it('throws when neither outbound formId nor snapshot.form.id present', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: { objectType: 'form', properties: [] },
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile: PROFILE_FORM_GETSUBS,
      }),
    ).toThrow(/formId required/);
  });

  it('decodes cursor → after', () => {
    const cursor = encodeCursor({ a: 'sub-cursor', v: 'v3' });
    const out = hubspotHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_FORM,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_FORM_GETSUBS,
      continuationToken: cursor,
    });
    expect(out.after).toBe('sub-cursor');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — type-safety pass
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — outbound binding type-safety', () => {
  it('valid bindings pass without throw', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: { email: 'a@b.com', firstname: 'A' },
        outboundBindings: [
          { serviceField: 'email',     serviceNativeType: 'hubspot:email',  required: true },
          { serviceField: 'firstname', serviceNativeType: 'hubspot:string', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_CONTACT_CREATE,
      }),
    ).not.toThrow();
  });

  it('throws UnknownNativeTypeError for unknown nativeType', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: { email: 'a@b.com' },
        outboundBindings: [
          { serviceField: 'email', serviceNativeType: 'hubspot:bogus', required: true },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_CONTACT_CREATE,
      }),
    ).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError for object → :string', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: { firstname: { nested: 'data' } },
        outboundBindings: [
          { serviceField: 'firstname', serviceNativeType: 'hubspot:string', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_CONTACT_CREATE,
      }),
    ).toThrow(UnsafeSerializationError);
  });

  it('skips type-check for system fields', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: { limit: 50, archived: false },
        outboundBindings: [
          { serviceField: 'limit',    serviceNativeType: 'hubspot:limit',    required: false },
          { serviceField: 'archived', serviceNativeType: 'hubspot:archived', required: false },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_CONTACT_GETALL,
      }),
    ).not.toThrow();
  });

  it('skips type-check when value is null', () => {
    expect(() =>
      hubspotHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_CONTACT,
        resolvedOutbound: { firstname: null },
        outboundBindings: [
          { serviceField: 'firstname', serviceNativeType: 'hubspot:string', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_CONTACT_CREATE,
      }),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — single-item ops', () => {
  it('contact:create extracts id → externalId, flattens properties', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          id: '101',
          properties: { email: 'alice@x.com', firstname: 'Alice' },
          createdAt: '2026-04-27T10:00:00Z',
          updatedAt: '2026-04-27T11:00:00Z',
          archived:  false,
        },
      },
      PROFILE_CONTACT_CREATE,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      fields: {
        email: 'alice@x.com',
        firstname: 'Alice',
        id: '101',
        createdAt: '2026-04-27T10:00:00Z',
        updatedAt: '2026-04-27T11:00:00Z',
        archived: false,
      },
      identity: { externalId: '101' },
      raw: expect.any(Object),
    });
  });

  it('contact:get same flatten + identity capture', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      { success: true, data: { id: '101', properties: { email: 'a@b.com' } } },
      PROFILE_CONTACT_GET,
    );
    expect(items[0].identity).toEqual({ externalId: '101' });
    expect(items[0].fields).toMatchObject({ email: 'a@b.com', id: '101' });
  });

  it('engagement:get parses v1 shape (engagement.id + metadata + associations)', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          engagement:   { id: '999', type: 'NOTE', timestamp: 1730000000000 },
          metadata:     { body: 'Follow up' },
          associations: { contactIds: [12345] },
        },
      },
      hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    );
    expect(items).toHaveLength(1);
    expect(items[0].identity).toEqual({ externalId: '999' });
    expect(items[0].fields).toMatchObject({
      id: '999', type: 'NOTE',
      body: 'Follow up',
      associations: { contactIds: [12345] },
    });
  });

  // Fase 11.6 audit fix — engagement v3 shape parsing
  it('engagement:get parses v3 shape (post-Fase 11.4 migration)', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          id: 'note-456',
          properties: {
            hs_note_body: 'Customer follow-up scheduled',
            hs_timestamp: '2026-04-28T10:00:00Z',
          },
          createdAt: '2026-04-28T10:00:00Z',
          updatedAt: '2026-04-28T10:05:00Z',
        },
      },
      hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    );
    expect(items).toHaveLength(1);
    expect(items[0].identity).toEqual({ externalId: 'note-456' });
    // CRITICAL: properties must be flattened into fields bag (v3 shape)
    expect(items[0].fields).toMatchObject({
      id: 'note-456',
      hs_note_body: 'Customer follow-up scheduled',
      hs_timestamp: '2026-04-28T10:00:00Z',
      createdAt: '2026-04-28T10:00:00Z',
      updatedAt: '2026-04-28T10:05:00Z',
    });
  });

  it('engagement:get v3 shape detection: presence of `properties` + absence of `engagement`', () => {
    // Defensa: si por alguna razón v1 + v3 wrapper aparecen mezclados,
    // priorizamos v1 (preserva backward-compat con responses extrañas).
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          engagement: { id: 'v1-id' },
          properties: { foo: 'bar' },
          metadata: { body: 'v1 body' },
        },
      },
      hubspotHandshakeAdapter.actionProfile('engagement', 'get'),
    );
    expect(items[0].identity?.externalId).toBe('v1-id');
    expect(items[0].fields).toMatchObject({ id: 'v1-id', body: 'v1 body' });
  });

  it('returns [] for null/undefined response', () => {
    expect(hubspotHandshakeAdapter.parseResponse(null, PROFILE_CONTACT_CREATE)).toEqual([]);
    expect(hubspotHandshakeAdapter.parseResponse({ success: true }, PROFILE_CONTACT_CREATE)).toEqual([]);
  });

  it('handles non-object record defensively', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      { success: true, data: 'unexpected' },
      PROFILE_CONTACT_CREATE,
    );
    expect(items[0]).toEqual({ fields: {}, identity: null, raw: 'unexpected' });
  });
});

describe('parseResponse — batch ops', () => {
  it('contact:getAll flat array → maps each', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { id: '1', properties: { email: 'a@b.com' } },
          { id: '2', properties: { email: 'c@d.com' } },
        ],
      },
      PROFILE_CONTACT_GETALL,
    );
    expect(items).toHaveLength(2);
    expect(items[0].identity).toEqual({ externalId: '1' });
    expect(items[1].identity).toEqual({ externalId: '2' });
  });

  it('contact:search results array → maps each', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: { results: [{ id: 'X', properties: { firstname: 'X' } }] },
      },
      PROFILE_CONTACT_SEARCH,
    );
    expect(items).toHaveLength(1);
    expect(items[0].fields.firstname).toBe('X');
  });

  it('engagement:getAll uses engagement parser', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { engagement: { id: '11', type: 'CALL' }, metadata: { duration: 300 } },
          { engagement: { id: '12', type: 'EMAIL' }, metadata: { subject: 'Hi' } },
        ],
      },
      PROFILE_ENG_GETALL,
    );
    expect(items[0].fields).toMatchObject({ id: '11', type: 'CALL', duration: 300 });
    expect(items[1].fields).toMatchObject({ id: '12', subject: 'Hi' });
  });

  // Fase 11.6 audit fix — v3 engagement batch shape
  it('engagement:getAll v3 shape: results array with {id, properties} (post-11.4 migration)', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          results: [
            { id: 'n-1', properties: { hs_note_body: 'First' } },
            { id: 'n-2', properties: { hs_note_body: 'Second' } },
          ],
          paging: { next: { after: 'next-page' } },
        },
      },
      PROFILE_ENG_GETALL,
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      identity: { externalId: 'n-1' },
      fields: { id: 'n-1', hs_note_body: 'First' },
    });
    expect(items[1]).toMatchObject({
      identity: { externalId: 'n-2' },
      fields: { id: 'n-2', hs_note_body: 'Second' },
    });
  });

  it('empty array → []', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      { success: true, data: [] },
      PROFILE_CONTACT_GETALL,
    );
    expect(items).toEqual([]);
  });

  it('non-array data → []', () => {
    const items = hubspotHandshakeAdapter.parseResponse(
      { success: true, data: 'not array' },
      PROFILE_CONTACT_GETALL,
    );
    expect(items).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('v3 path: reads paging.next.after from data', () => {
    const tok = hubspotHandshakeAdapter.extractContinuationToken!(
      {
        success: true,
        data: { results: [], paging: { next: { after: 'cursor-xyz' } } },
      },
      PROFILE_CONTACT_GETALL,
    );
    expect(tok).toBe(JSON.stringify({ a: 'cursor-xyz', v: 'v3', s: 'hubspot' }));
  });

  it('v3 path: reads from meta.pageToken (Fase 11.4 surface)', () => {
    const tok = hubspotHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { pageToken: 'after-zzz' } },
      PROFILE_CONTACT_GETALL,
    );
    expect(tok).toBe(JSON.stringify({ a: 'after-zzz', v: 'v3', s: 'hubspot' }));
  });

  it('engagement v1: reads meta.offset + hasMore', () => {
    const tok = hubspotHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { offset: 250, hasMore: true } },
      PROFILE_ENG_GETALL,
    );
    expect(tok).toBe(JSON.stringify({ o: 250, v: 'v1', s: 'hubspot' }));
  });

  it('engagement v1: hasMore=false → null (last page)', () => {
    expect(hubspotHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { offset: 250, hasMore: false } },
      PROFILE_ENG_GETALL,
    )).toBeNull();
  });

  it('returns null when no after / no pageToken / no offset', () => {
    expect(hubspotHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [] }, PROFILE_CONTACT_GETALL,
    )).toBeNull();
    expect(hubspotHandshakeAdapter.extractContinuationToken!(
      null, PROFILE_CONTACT_GETALL,
    )).toBeNull();
  });

  it('returns null when profile is not batchInbound', () => {
    expect(hubspotHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { paging: { next: { after: 'x' } } } },
      PROFILE_CONTACT_CREATE,
    )).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Cursor encode/decode roundtrip
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('v3 cursor roundtrip (Fase 25 — service-tag tagged)', () => {
    const tok = encodeCursor({ a: 'x-cursor', v: 'v3' });
    const back = decodeCursor(tok);
    expect(back).toEqual({ a: 'x-cursor', o: undefined, v: 'v3', s: 'hubspot' });
  });

  it('v1 cursor roundtrip (Fase 25 — service-tag tagged)', () => {
    const tok = encodeCursor({ o: 100, v: 'v1' });
    const back = decodeCursor(tok);
    expect(back).toEqual({ a: undefined, o: 100, v: 'v1', s: 'hubspot' });
  });

  it('decodeCursor: invalid input → null', () => {
    expect(decodeCursor('not-json')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null as any)).toBeNull();
    expect(decodeCursor('{"v":"vBOGUS"}')).toBeNull();
    expect(decodeCursor('{"missing":"v"}')).toBeNull();
  });

  // Fase 25 — cross-service cursor reuse defense
  it('decodeCursor: REJECTS cursor without service tag (legacy/cross-service)', () => {
    expect(decodeCursor('{"v":"v3","a":"x"}')).toBeNull();   // missing s
    expect(decodeCursor('{"v":"v1","o":1}')).toBeNull();     // missing s
  });

  it('decodeCursor: REJECTS cursor with foreign service tag', () => {
    expect(decodeCursor('{"v":"v3","a":"x","s":"salesforce"}')).toBeNull();
    expect(decodeCursor('{"v":"v3","a":"x","s":"excel"}')).toBeNull();
    expect(decodeCursor('{"v":"v3","a":"x","s":"dynamics"}')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-registration
// ════════════════════════════════════════════════════════════════════

describe('auto-registration', () => {
  it('adapter is registered under "hubspot" key', async () => {
    const { tryGetAdapter } = await import('./registry');
    expect(tryGetAdapter('hubspot')).toBe(hubspotHandshakeAdapter);
  });
});
