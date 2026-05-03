// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/sharepoint.test.ts — Fase 15.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/sharepoint/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/sharepoint/schema')
  >('@/lib/services/sharepoint/schema');
  return {
    ...actual,
    getListSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  sharepointHandshakeAdapter,
  sharepointIdentityKindFor,
  sharepointInferredTypeOf,
} from './sharepoint';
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
  getListSchema,
  type SharePointListSchema,
} from '@/lib/services/sharepoint/schema';

const mockGetListSchema = getListSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { accessToken: 'oauth-token-x' };

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeTasksListSchema(): SharePointListSchema {
  return {
    site: { id: 'site-1' },
    list: {
      id:          'list-1',
      name:        'tasks',
      displayName: 'Project Tasks',
      template:    'genericList',
      hidden:      false,
    },
    columns: [
      { id: 'c1', name: 'Title', displayName: 'Title',
        required: true, readOnly: false, hidden: false, enforceUniqueValues: false,
        inferredType: 'text', nativeType: 'sharepoint:text',
        textOptions: { allowMultipleLines: false, maxLength: 255 } },
      { id: 'c2', name: 'Priority', displayName: 'Priority',
        required: false, readOnly: false, hidden: false, enforceUniqueValues: false,
        inferredType: 'choice', nativeType: 'sharepoint:choice',
        choiceOptions: { choices: ['Low', 'Medium', 'High'], allowTextEntry: false } },
      { id: 'c3', name: 'AssignedTo', displayName: 'Assigned To',
        required: false, readOnly: false, hidden: false, enforceUniqueValues: false,
        inferredType: 'lookup', nativeType: 'sharepoint:lookup',
        lookupOptions: { listId: 'people-list', columnName: 'Name', allowMultipleValues: false } },
      { id: 'c4', name: 'Total', displayName: 'Total',
        required: false, readOnly: true, hidden: false, enforceUniqueValues: false,
        inferredType: 'calculated', nativeType: 'sharepoint:calculated',
        calculatedOptions: { formula: '=[Price]*[Qty]', outputType: 'number' } },
    ],
  };
}

const SNAPSHOT_TASKS: any = {
  resource: 'item',
  siteId:   'site-1',
  listId:   'list-1',
  list: {
    id: 'list-1', name: 'tasks', displayName: 'Project Tasks',
    template: 'genericList', hidden: false,
  },
  columns: [
    { id: 'c1', name: 'Title', displayName: 'Title',
      required: true, readOnly: false, hidden: false,
      inferredType: 'text', nativeType: 'sharepoint:text' },
    { id: 'c2', name: 'Priority', displayName: 'Priority',
      required: false, readOnly: false, hidden: false,
      inferredType: 'choice', nativeType: 'sharepoint:choice',
      choices: ['Low', 'Medium', 'High'] },
    { id: 'c3', name: 'AssignedTo', displayName: 'Assigned To',
      required: false, readOnly: false, hidden: false,
      inferredType: 'lookup', nativeType: 'sharepoint:lookup',
      lookupListId: 'people-list' },
    { id: 'c4', name: 'Total', displayName: 'Total',
      required: false, readOnly: true, hidden: false,
      inferredType: 'calculated', nativeType: 'sharepoint:calculated' },
  ],
};

const SNAPSHOT_LIST_RESOURCE: any = {
  resource: 'list',
  siteId:   'site-1',
};

beforeEach(() => {
  mockGetListSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('sharepointHandshakeAdapter — metadata', () => {
  it('service key is "sharepoint"', () => {
    expect(sharepointHandshakeAdapter.service).toBe('sharepoint');
  });

  it('displayName is human-friendly', () => {
    expect(sharepointHandshakeAdapter.displayName).toBe('Microsoft SharePoint');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 5 mappable ops
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 5 mappable ops', () => {
  it.each([
    // [resource, operation, contract, identityKind, needsIdentity, hasOutbound, hasInbound, batchInbound]
    ['item', 'create',  'reciprocal', 'externalId', false, true,  true,  false],
    ['item', 'update',  'reciprocal', 'externalId', true,  true,  true,  false],
    ['item', 'get',     'inbound',    'externalId', true,  false, true,  false],
    ['item', 'getMany', 'inbound',    'insertOnly', false, false, true,  true ],
    ['list', 'getMany', 'inbound',    'insertOnly', false, false, true,  true ],
  ] as const)('%s:%s → contract=%s, identityKind=%s', (
    resource, operation, contract, identityKind,
    needsIdentity, hasOutbound, hasInbound, batchInbound,
  ) => {
    const p = sharepointHandshakeAdapter.actionProfile(resource, operation);
    expect(p.service).toBe('sharepoint');
    expect(p.contract).toBe(contract);
    expect(p.identityKind).toBe(identityKind);
    expect(p.needsIdentity).toBe(needsIdentity);
    expect(p.hasOutbound).toBe(hasOutbound);
    expect(p.hasInbound).toBe(hasInbound);
    expect(p.batchInbound).toBe(batchInbound);
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => sharepointHandshakeAdapter.actionProfile('item', 'delete'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => sharepointHandshakeAdapter.actionProfile('site', 'getMany'))
      .toThrow(UnsupportedOperationError);
  });

  it('helper sharepointIdentityKindFor matches profile', () => {
    expect(sharepointIdentityKindFor('item', 'create')).toBe('externalId');
    expect(sharepointIdentityKindFor('item', 'getMany')).toBe('insertOnly');
    expect(sharepointIdentityKindFor('list', 'getMany')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypes catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes catalog', () => {
  it('exposes 5 system-level + 11 data-cell types', () => {
    const types = sharepointHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(16);
    const system = types.filter((t) => t.systemField);
    const data   = types.filter((t) => !t.systemField);
    expect(system).toHaveLength(5);
    expect(data).toHaveLength(11);
  });

  it('returns deep clones (mutation-safe)', () => {
    const a = sharepointHandshakeAdapter.nativeTypes();
    a[0]!.canonical = 'Boolean';
    const b = sharepointHandshakeAdapter.nativeTypes();
    expect(b[0]!.canonical).not.toBe('Boolean');
  });

  it('all data types have canonical mapping (no null)', () => {
    const data = sharepointHandshakeAdapter.nativeTypes().filter((t) => !t.systemField);
    for (const t of data) {
      expect(t.canonical).not.toBeNull();
    }
  });

  it('calculated is read-only (writable=false)', () => {
    const calc = sharepointHandshakeAdapter.nativeTypes().find((t) => t.nativeType === 'sharepoint:calculated');
    expect(calc?.writable).toBe(false);
  });

  it('all other data types are writable', () => {
    const writableData = sharepointHandshakeAdapter.nativeTypes()
      .filter((t) => !t.systemField && t.nativeType !== 'sharepoint:calculated');
    for (const t of writableData) {
      expect(t.writable).toBe(true);
    }
  });

  it('all system types are writable', () => {
    const sys = sharepointHandshakeAdapter.nativeTypes().filter((t) => t.systemField);
    for (const t of sys) {
      expect(t.writable).toBe(true);
    }
  });
});

describe('nativeTypeToCanonical / canonicalToNativeType / isWritable', () => {
  it('text → String', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:text')).toBe('String');
  });

  it('hyperlink → URL', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:hyperlink')).toBe('URL');
  });

  it('currency → Decimal', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:currency')).toBe('Decimal');
  });

  it('boolean → Boolean', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:boolean')).toBe('Boolean');
  });

  it('dateTime → Timestamp', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:dateTime')).toBe('Timestamp');
  });

  it('unknown native → null', () => {
    expect(sharepointHandshakeAdapter.nativeTypeToCanonical('sharepoint:unknown')).toBeNull();
  });

  it.each([
    ['String',    'sharepoint:text'],
    ['Boolean',   'sharepoint:boolean'],
    ['Integer',   'sharepoint:number'],
    ['Double',    'sharepoint:number'],
    ['Decimal',   'sharepoint:currency'],
    ['Date',      'sharepoint:date'],
    ['Timestamp', 'sharepoint:dateTime'],
    ['URL',       'sharepoint:hyperlink'],
    ['Enum',      'sharepoint:choice'],
  ] as const)('canonical %s → %s', (canonical, expected) => {
    expect(sharepointHandshakeAdapter.canonicalToNativeType(canonical)).toBe(expected);
  });

  it('canonical Vector → null (no equivalent)', () => {
    expect(sharepointHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
  });

  it('isWritable: text/number/choice → true', () => {
    expect(sharepointHandshakeAdapter.isWritable('sharepoint:text')).toBe(true);
    expect(sharepointHandshakeAdapter.isWritable('sharepoint:number')).toBe(true);
    expect(sharepointHandshakeAdapter.isWritable('sharepoint:choice')).toBe(true);
  });

  it('isWritable: calculated → false', () => {
    expect(sharepointHandshakeAdapter.isWritable('sharepoint:calculated')).toBe(false);
  });

  it('isWritable: unknown → false', () => {
    expect(sharepointHandshakeAdapter.isWritable('sharepoint:unknown')).toBe(false);
  });
});

describe('sharepointInferredTypeOf', () => {
  it('parses known types', () => {
    expect(sharepointInferredTypeOf('sharepoint:text')).toBe('text');
    expect(sharepointInferredTypeOf('sharepoint:choice')).toBe('choice');
    expect(sharepointInferredTypeOf('sharepoint:calculated')).toBe('calculated');
  });

  it('returns null for unknown SP types', () => {
    expect(sharepointInferredTypeOf('sharepoint:siteId')).toBeNull();
  });

  it('returns null for non-SP namespaces', () => {
    expect(sharepointInferredTypeOf('excel:string')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema — resource=item happy path
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — resource=item', () => {
  it('calls getListSchema and produces serviceData with descriptors', async () => {
    mockGetListSchema.mockResolvedValueOnce(makeTasksListSchema());

    const snap = await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'item',
      siteId:   'site-1',
      listId:   'list-1',
    });

    expect(snap.service).toBe('sharepoint');
    expect(snap.version).toBe('v1.0');
    expect(snap.discoveredAt).toMatch(/^\d{4}-/);
    const data = snap.serviceData;
    expect(data.resource).toBe('item');
    expect(data.siteId).toBe('site-1');
    expect(data.listId).toBe('list-1');
    expect(data.list?.displayName).toBe('Project Tasks');
    expect(data.columns).toHaveLength(4);

    // Choices propagated for choice column
    expect(data.columns![1]!.choices).toEqual(['Low', 'Medium', 'High']);
    // lookupListId propagated for lookup column
    expect(data.columns![2]!.lookupListId).toBe('people-list');
    // Calculated column readOnly preserved
    expect(data.columns![3]!.readOnly).toBe(true);
  });

  it('passes includeSystemColumns option through', async () => {
    mockGetListSchema.mockResolvedValueOnce(makeTasksListSchema());

    await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource:             'item',
      siteId:               'site-1',
      listId:               'list-1',
      includeSystemColumns: true,
    });

    expect(mockGetListSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'site-1', 'list-1',
      { includeSystemColumns: true },
    );
  });

  it('omits includeSystemColumns when not specified', async () => {
    mockGetListSchema.mockResolvedValueOnce(makeTasksListSchema());

    await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'item',
      siteId:   'site-1',
      listId:   'list-1',
    });

    expect(mockGetListSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'site-1', 'list-1', {},
    );
  });

  it('B.2: propagates allowTextEntry=true from choice column metadata', async () => {
    mockGetListSchema.mockResolvedValueOnce({
      site: { id: 'site-1' },
      list: { id: 'list-1', name: 'l', displayName: 'L' },
      columns: [
        { id: 'c1', name: 'Status', displayName: 'Status',
          required: false, readOnly: false, hidden: false, enforceUniqueValues: false,
          inferredType: 'choice', nativeType: 'sharepoint:choice',
          choiceOptions: { choices: ['Open', 'Closed'], allowTextEntry: true } },
      ],
    } as any);

    const snap = await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'item', siteId: 'site-1', listId: 'list-1',
    });

    expect(snap.serviceData.columns![0]!.choices).toEqual(['Open', 'Closed']);
    expect(snap.serviceData.columns![0]!.allowTextEntry).toBe(true);
  });

  it('B.2: omits allowTextEntry when false (default)', async () => {
    mockGetListSchema.mockResolvedValueOnce({
      site: { id: 'site-1' },
      list: { id: 'list-1', name: 'l', displayName: 'L' },
      columns: [
        { id: 'c1', name: 'Priority', displayName: 'Priority',
          required: false, readOnly: false, hidden: false, enforceUniqueValues: false,
          inferredType: 'choice', nativeType: 'sharepoint:choice',
          choiceOptions: { choices: ['Low', 'High'], allowTextEntry: false } },
      ],
    } as any);

    const snap = await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'item', siteId: 'site-1', listId: 'list-1',
    });

    expect(snap.serviceData.columns![0]!.allowTextEntry).toBeUndefined();
  });

  it('throws SchemaDiscoveryError when getListSchema fails', async () => {
    mockGetListSchema.mockRejectedValueOnce(new Error('Graph 404: list not found'));

    await expect(
      sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'item',
        siteId:   'site-1',
        listId:   'list-1',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves underlying error in cause chain', async () => {
    const inner = new Error('Forbidden');
    mockGetListSchema.mockRejectedValueOnce(inner);

    try {
      await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'item',
        siteId:   'site-1',
        listId:   'list-1',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaDiscoveryError);
      expect((e as SchemaDiscoveryError).cause).toBe(inner);
    }
  });

  it('throws when missing listId', async () => {
    await expect(
      sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'item',
        siteId:   'site-1',
      }),
    ).rejects.toThrow(/missing listId/);
  });
});

describe('discoverSchema — resource=list', () => {
  it('does not call getListSchema and stores siteId only', async () => {
    const snap = await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'list',
      siteId:   'site-1',
    });

    expect(mockGetListSchema).not.toHaveBeenCalled();
    expect(snap.serviceData.resource).toBe('list');
    expect(snap.serviceData.siteId).toBe('site-1');
    expect(snap.serviceData.listId).toBeUndefined();
    expect(snap.serviceData.columns).toBeUndefined();
  });

  it('ignores listId when resource=list', async () => {
    const snap = await sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'list',
      siteId:   'site-1',
      listId:   'should-be-ignored',
    });
    expect(snap.serviceData.listId).toBeUndefined();
  });
});

describe('discoverSchema — error handling', () => {
  it('throws when missing resource', async () => {
    await expect(
      sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, { siteId: 'site-1' } as any),
    ).rejects.toThrow(/missing resource/);
  });

  it('throws when missing siteId', async () => {
    await expect(
      sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'item' } as any),
    ).rejects.toThrow(/missing siteId/);
  });

  it('throws on unsupported resource', async () => {
    await expect(
      sharepointHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'attachment',
        siteId:   'site-1',
      }),
    ).rejects.toThrow(/unsupported resource/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — item:create
// ════════════════════════════════════════════════════════════════════

function buildInput(
  partial: Partial<AssembleRequestInput> & { profile: ActionProfile },
): AssembleRequestInput {
  return {
    serviceSchemaSnapshot: SNAPSHOT_TASKS,
    resolvedOutbound:      {},
    identity:              { kind: 'none' } as ResolvedIdentity,
    ...partial,
  };
}

describe('assembleRequest — item:create', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'create');

  it('wraps body in fields envelope and adds locator + useExactFieldNames', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: {
        Title:    'Task A',
        Priority: 'High',
      },
    }));

    expect(out.siteId).toBe('site-1');
    expect(out.listId).toBe('list-1');
    expect(out.useExactFieldNames).toBe(true);
    expect(out.fields).toEqual({
      Title:    'Task A',
      Priority: 'High',
    });
  });

  it('strips system fields from body', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: {
        Title:  'Task B',
        siteId: 'override-ignored',
        listId: 'override-ignored',
        limit:  10,
      },
    }));

    expect(out.fields).toEqual({ Title: 'Task B' });
    expect(out.siteId).toBe('site-1');  // from snapshot, not body
    expect(out.listId).toBe('list-1');
  });

  it('throws when snapshot missing listId', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'item', siteId: 'site-1' },
      })),
    ).toThrow(/missing listId in serviceSchemaSnapshot/);
  });

  it('rejects unknown nativeType binding', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { Title: 'X' },
        outboundBindings: [
          { serviceField: 'Title', serviceNativeType: 'sharepoint:imaginary', required: false },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('rejects object value for text-class native (UnsafeSerializationError)', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { Title: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'Title', serviceNativeType: 'sharepoint:text', required: false },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('rejects array value for text-class native', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { Priority: ['Low', 'High'] },
        outboundBindings: [
          { serviceField: 'Priority', serviceNativeType: 'sharepoint:choice', required: false },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('allows object value for non-text-class natives (e.g. choice with text-only would reject; number is non-text)', () => {
    // number is non-text-class — passing object should NOT throw on text-class check
    // (it would fail downstream typecheck but adapter is permissive here).
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { someNumberField: { x: 1 } },
        outboundBindings: [
          { serviceField: 'someNumberField', serviceNativeType: 'sharepoint:number', required: false },
        ],
      })),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — item:update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — item:update', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'update');

  it('extracts itemId from identity.value (externalId)', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '42', serviceField: 'itemId' },
      resolvedOutbound: { Title: 'Updated Task' },
    }));

    expect(out.itemId).toBe('42');
    expect(out.fields).toEqual({ Title: 'Updated Task' });
    expect(out.siteId).toBe('site-1');
    expect(out.listId).toBe('list-1');
  });

  it('prefers system field itemId over identity.value', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: 'from-identity', serviceField: 'itemId' },
      resolvedOutbound: { Title: 'X', itemId: 'from-system' },
    }));

    expect(out.itemId).toBe('from-system');
  });

  it('coerces numeric itemId to string', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: 42, serviceField: 'itemId' },
      resolvedOutbound: { Title: 'X' },
    }));
    expect(out.itemId).toBe('42');
  });

  it('throws when itemId empty', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '', serviceField: 'itemId' },
        resolvedOutbound: { Title: 'X' },
      })),
    ).toThrow(/requires itemId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — item:get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — item:get', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'get');

  it('extracts itemId from externalId identity', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '42', serviceField: 'itemId' },
    }));

    expect(out.itemId).toBe('42');
    expect(out.siteId).toBe('site-1');
    expect(out.listId).toBe('list-1');
    expect(out.useExactFieldNames).toBe(true);  // B.1: routes to handshake path
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'insertOnly' },
      })),
    ).toThrow(/requires externalId identity/);
  });

  it('throws when itemId empty', () => {
    expect(() =>
      sharepointHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '', serviceField: 'itemId' },
      })),
    ).toThrow(/itemId is empty/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — item:getMany
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — item:getMany', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'getMany');

  it('builds initial page params with default limit=50', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({ profile }));

    expect(out.siteId).toBe('site-1');
    expect(out.listId).toBe('list-1');
    expect(out.limit).toBe(50);
    expect(out.singlePage).toBe(true);
    expect(out.nextLink).toBeUndefined();
    expect(out.useExactFieldNames).toBe(true);  // B.1: routes to handshake path
  });

  it('preserves useExactFieldNames=true on cursor continuation', () => {
    const cursor = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/.../items?$skiptoken=A' });
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: cursor,
    }));
    expect(out.useExactFieldNames).toBe(true);  // B.1: cursor path also handshake
    expect(out.nextLink).toContain('skiptoken=A');
  });

  it('respects user-provided limit', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { limit: 200 },
    }));
    expect(out.limit).toBe(200);
  });

  it('uses nextLink from continuation cursor', () => {
    const cursor = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=abc' });

    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: cursor,
    }));

    expect(out.nextLink).toContain('skiptoken=abc');
    expect(out.singlePage).toBe(true);
    expect(out.limit).toBeUndefined();
  });

  it('ignores invalid cursor (falls back to initial page)', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: 'not-json',
    }));

    expect(out.nextLink).toBeUndefined();
    expect(out.limit).toBe(50);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — list:getMany
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — list:getMany', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('list', 'getMany');

  it('builds initial page with siteId only', () => {
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_LIST_RESOURCE,
    }));

    expect(out.siteId).toBe('site-1');
    expect(out.listId).toBeUndefined();
    expect(out.limit).toBe(50);
    expect(out.singlePage).toBe(true);
    expect(out.useExactFieldNames).toBe(true);  // B.1: routes to handshake path
  });

  it('respects continuation cursor', () => {
    const cursor = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/sites/x/lists?$skiptoken=def' });
    const out = sharepointHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_LIST_RESOURCE,
      continuationToken: cursor,
    }));
    expect(out.nextLink).toContain('skiptoken=def');
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — item:create / item:update', () => {
  const createProfile = sharepointHandshakeAdapter.actionProfile('item', 'create');

  it('captures externalId from response.id', () => {
    const raw = { id: '42', fields: { Title: 'Task A', Priority: 'High' } };
    const items = sharepointHandshakeAdapter.parseResponse(raw, createProfile);

    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields.Title).toBe('Task A');
    expect(items[0]!.fields.Priority).toBe('High');
    expect(items[0]!.fields._itemId).toBe('42');
  });

  it('handles envelope shape {success, data}', () => {
    const raw = { success: true, data: { id: '5', fields: { Title: 'Y' } } };
    const items = sharepointHandshakeAdapter.parseResponse(raw, createProfile);

    expect(items[0]!.identity).toEqual({ externalId: '5' });
    expect(items[0]!.fields.Title).toBe('Y');
  });

  it('returns empty when rawResponse null', () => {
    expect(sharepointHandshakeAdapter.parseResponse(null, createProfile)).toEqual([]);
  });

  it('returns empty when envelope.data null', () => {
    expect(sharepointHandshakeAdapter.parseResponse({ success: true, data: null }, createProfile)).toEqual([]);
  });

  it('coerces numeric id to string', () => {
    const raw = { id: 42, fields: { Title: 'X' } };
    const items = sharepointHandshakeAdapter.parseResponse(raw, createProfile);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields._itemId).toBe('42');
  });
});

describe('parseResponse — item:get', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'get');

  it('flattens fields object and preserves _itemId', () => {
    const raw = { id: '7', fields: { Title: 'Task X', Priority: 'Medium' } };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(1);
    expect(items[0]!.fields.Title).toBe('Task X');
    expect(items[0]!.fields.Priority).toBe('Medium');
    expect(items[0]!.fields._itemId).toBe('7');
    expect(items[0]!.identity).toEqual({ externalId: '7' });
  });

  it('handles missing fields object gracefully', () => {
    const raw = { id: '7' };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.fields._itemId).toBe('7');
  });

  it('handles fields that is not an object (defensive)', () => {
    const raw = { id: '7', fields: 'not-an-object' };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.fields._itemId).toBe('7');
  });
});

describe('parseResponse — item:getMany', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('item', 'getMany');

  it('parses array of items from response.value', () => {
    const raw = {
      value: [
        { id: '1', fields: { Title: 'A' } },
        { id: '2', fields: { Title: 'B' } },
        { id: '3', fields: { Title: 'C' } },
      ],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/...?skiptoken=XYZ',
    };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(3);
    expect(items[0]!.fields.Title).toBe('A');
    expect(items[2]!.fields._itemId).toBe('3');
    // No identity capture in batch (insertOnly)
    expect(items[0]!.identity).toBeNull();
  });

  it('handles direct array (no envelope value)', () => {
    const raw = [{ id: '1', fields: { Title: 'A' } }];
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
  });

  it('handles {success, data: {value: [...]}} envelope', () => {
    const raw = { success: true, data: { value: [{ id: '1', fields: { Title: 'A' } }] } };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields.Title).toBe('A');
  });

  it('returns empty array when value missing', () => {
    const raw = { value: undefined };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toEqual([]);
  });
});

describe('parseResponse — list:getMany', () => {
  const profile = sharepointHandshakeAdapter.actionProfile('list', 'getMany');

  it('elevates list.template/hidden to top-level fields', () => {
    const raw = {
      value: [
        {
          id: 'l1', name: 'tasks', displayName: 'Tasks', webUrl: 'https://x',
          list: { template: 'genericList', hidden: false },
        },
        {
          id: 'l2', name: 'docs', displayName: 'Documents',
          list: { template: 'documentLibrary', hidden: false },
        },
      ],
    };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(2);
    expect(items[0]!.fields.id).toBe('l1');
    expect(items[0]!.fields.displayName).toBe('Tasks');
    expect(items[0]!.fields.template).toBe('genericList');
    expect(items[0]!.fields.hidden).toBe(false);
    // list sub-object should NOT remain as nested field after flattening
    expect(items[0]!.fields.list).toBeUndefined();
  });

  it('preserves all top-level fields verbatim except list', () => {
    const raw = {
      value: [{
        id: 'l1', name: 'tasks', displayName: 'Tasks',
        description: 'Desc', webUrl: 'https://x',
        createdDateTime: '2026-01-01T00:00:00Z',
        list: { template: 'tasks' },
      }],
    };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);

    expect(items[0]!.fields.description).toBe('Desc');
    expect(items[0]!.fields.webUrl).toBe('https://x');
    expect(items[0]!.fields.createdDateTime).toBe('2026-01-01T00:00:00Z');
    expect(items[0]!.fields.template).toBe('tasks');
  });

  it('no identity capture in list:getMany batch', () => {
    const raw = { value: [{ id: 'l1', name: 'tasks', displayName: 'Tasks' }] };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toBeNull();
  });

  it('M.1: filters Graph metadata leaks (@odata.etag, parentReference, system)', () => {
    const raw = {
      value: [{
        id: 'l1',
        name: 'tasks',
        displayName: 'Tasks',
        '@odata.etag': '"abc-123"',
        '@microsoft.graph.downloadUrl': 'https://leak.example/file',
        parentReference: { siteId: 'site-x', driveId: 'drive-y' },
        system: { lastModifiedDateTime: '2026-01-01' },
        list: { template: 'genericList' },
      }],
    };
    const items = sharepointHandshakeAdapter.parseResponse(raw, profile);

    expect(items[0]!.fields.id).toBe('l1');
    expect(items[0]!.fields.name).toBe('tasks');
    expect(items[0]!.fields.displayName).toBe('Tasks');
    expect(items[0]!.fields.template).toBe('genericList');
    // Graph internals MUST NOT leak to inbound binding namespace
    expect(items[0]!.fields['@odata.etag']).toBeUndefined();
    expect(items[0]!.fields['@microsoft.graph.downloadUrl']).toBeUndefined();
    expect(items[0]!.fields.parentReference).toBeUndefined();
    expect(items[0]!.fields.system).toBeUndefined();
    // The `list` envelope itself should NOT remain after flattening
    expect(items[0]!.fields.list).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  const batchProfile = sharepointHandshakeAdapter.actionProfile('item', 'getMany');
  const singleProfile = sharepointHandshakeAdapter.actionProfile('item', 'get');

  it('encodes nextLink as cursor when present', () => {
    const raw = {
      value: [],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=ABC',
    };
    const token = sharepointHandshakeAdapter.extractContinuationToken!(raw, batchProfile);

    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.v).toBe('graph');
    expect(decoded?.n).toContain('skiptoken=ABC');
  });

  it('handles {success, data} envelope', () => {
    const raw = {
      success: true,
      data: { value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/...?skiptoken=Z' },
    };
    const token = sharepointHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(token).not.toBeNull();
  });

  it('returns null when no nextLink', () => {
    const raw = { value: [{ id: '1', fields: {} }] };
    expect(sharepointHandshakeAdapter.extractContinuationToken!(raw, batchProfile)).toBeNull();
  });

  it('returns null for non-batch profile', () => {
    const raw = { '@odata.nextLink': 'https://...' };
    expect(sharepointHandshakeAdapter.extractContinuationToken!(raw, singleProfile)).toBeNull();
  });

  it('returns null on null raw', () => {
    expect(sharepointHandshakeAdapter.extractContinuationToken!(null, batchProfile)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trips nextLink', () => {
    const enc = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/sites/x?$skiptoken=ABC' });
    const dec = decodeCursor(enc);
    expect(dec?.v).toBe('graph');
    expect(dec?.n).toBe('https://graph.microsoft.com/v1.0/sites/x?$skiptoken=ABC');
  });

  it('hardcodes v="graph" + s="sharepoint" inside encode (Fase 25 service-tag)', () => {
    const enc = encodeCursor({ n: 'X' });
    const obj = JSON.parse(enc);
    expect(obj.v).toBe('graph');
    expect(obj.s).toBe('sharepoint');
  });

  it('rejects non-graph cursors', () => {
    const wrong = JSON.stringify({ n: 'X', v: 'rest', s: 'sharepoint' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  // Fase 25 — cross-service cursor reuse defense
  it('REJECTS cursor without service tag (legacy/cross-service)', () => {
    expect(decodeCursor(JSON.stringify({ n: 'X', v: 'graph' }))).toBeNull();
  });

  it('REJECTS cursor with foreign service tag', () => {
    expect(decodeCursor(JSON.stringify({ n: 'X', v: 'graph', s: 'excel' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ n: 'X', v: 'graph', s: 'hubspot' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ n: 'X', v: 'graph', s: 'dynamics' }))).toBeNull();
  });

  it('rejects malformed JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
  });

  it('rejects empty/non-string tokens', () => {
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-registration (side-effect)
// ════════════════════════════════════════════════════════════════════

describe('auto-registration', () => {
  it('adapter is registered in the registry on import', async () => {
    const { getAdapter } = await import('./registry');
    const found = getAdapter('sharepoint');
    expect(found).toBe(sharepointHandshakeAdapter);
  });
});
