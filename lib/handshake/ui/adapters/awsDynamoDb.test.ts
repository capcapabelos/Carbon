// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/awsDynamoDb.test.ts — Fase 7.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  AWS_DYNAMODB_OPERATIONS,
  awsDynamoDbLocators,
  awsDynamoDbUIAdapter,
  validateAwsDynamoDbBody,
} from './awsDynamoDb';
import type {
  AwsDynamoDbSchemaData,
  HandshakeDraft,
} from '@/lib/handshake/types';
import { awsDynamoDbHandshakeAdapter } from '@/lib/handshake/adapters/awsDynamoDb';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbUIAdapter: auto-registration', () => {
  it('registers under service key "awsdynamodb" on import', () => {
    expect(tryGetUIAdapter('awsdynamodb')).toBe(awsDynamoDbUIAdapter);
  });

  it('getUIAdapter("awsdynamodb") returns the same adapter instance', () => {
    expect(getUIAdapter('awsdynamodb')).toBe(awsDynamoDbUIAdapter);
  });

  it('adapter has displayName "AWS DynamoDB"', () => {
    expect(awsDynamoDbUIAdapter.displayName).toBe('AWS DynamoDB');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbUIAdapter: supported* introspection', () => {
  it('supportedResources returns ["item"]', () => {
    expect(awsDynamoDbUIAdapter.supportedResources()).toEqual(['item']);
  });

  it('supportedOperations(item) returns the 4 canonical ops', () => {
    expect(awsDynamoDbUIAdapter.supportedOperations('item')).toEqual([
      'upsert', 'get', 'getAll', 'delete',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(awsDynamoDbUIAdapter.supportedOperations('table')).toEqual([]);
    expect(awsDynamoDbUIAdapter.supportedOperations('user')).toEqual([]);
  });

  it('AWS_DYNAMODB_OPERATIONS is a frozen list of length 4', () => {
    expect(AWS_DYNAMODB_OPERATIONS).toHaveLength(4);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(awsDynamoDbUIAdapter.actionProfile('table', 'create')).toBeNull();
  });

  it('returns null for unknown operation', () => {
    expect(awsDynamoDbUIAdapter.actionProfile('item', 'merge')).toBeNull();
  });

  it('upsert: reciprocal + fieldMatch + outbound + inbound', () => {
    const p = awsDynamoDbUIAdapter.actionProfile('item', 'upsert');
    expect(p).toMatchObject({
      service: 'awsdynamodb',
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toEqual([]);
  });

  it('get: inbound + fieldMatch, single', () => {
    const p = awsDynamoDbUIAdapter.actionProfile('item', 'get');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'fieldMatch',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    });
  });

  it('getAll: inbound batch + insertOnly', () => {
    const p = awsDynamoDbUIAdapter.actionProfile('item', 'getAll');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });

  it('delete: outbound + fieldMatch, no inbound', () => {
    const p = awsDynamoDbUIAdapter.actionProfile('item', 'delete');
    expect(p).toMatchObject({
      contract: 'outbound',
      identityKind: 'fieldMatch',
      hasOutbound: false, hasInbound: false,
    });
    expect(p?.staticResponseFields).toEqual([]);
  });

  it('every supported operation has a profile', () => {
    for (const op of AWS_DYNAMODB_OPERATIONS) {
      expect(awsDynamoDbUIAdapter.actionProfile('item', op)).not.toBeNull();
    }
  });

  it('profile.service is always "awsdynamodb"', () => {
    for (const op of AWS_DYNAMODB_OPERATIONS) {
      expect(awsDynamoDbUIAdapter.actionProfile('item', op)?.service).toBe('awsdynamodb');
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity (drift detection)
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbUIAdapter: parity with backend HandshakeServiceAdapter', () => {
  it.each(['upsert', 'get', 'getAll', 'delete'])(
    '%s: contract / identity / batch flags match backend',
    (operation) => {
      const ui = awsDynamoDbUIAdapter.actionProfile('item', operation)!;
      const be = awsDynamoDbHandshakeAdapter.actionProfile('item', operation);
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
// Locators — shape
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbLocators: shape', () => {
  it('exposes 2 locators: region + tableName', () => {
    expect(awsDynamoDbLocators).toHaveLength(2);
    expect(awsDynamoDbLocators.map((l) => l.id)).toEqual(['region', 'tableName']);
  });

  it('tableName depends on region', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    expect(tn.parentLocatorId).toBe('region');
  });

  it('region is root (no parent)', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    expect(reg.parentLocatorId).toBeUndefined();
  });

  it('every locator has label and placeholder', () => {
    for (const loc of awsDynamoDbLocators) {
      expect(loc.label).toBeTruthy();
      expect(loc.placeholder).toBeTruthy();
    }
  });

  it('adapter exposes locators on the contract', () => {
    expect(awsDynamoDbUIAdapter.locators).toBe(awsDynamoDbLocators);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — buildFetchUrl
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbLocators: buildFetchUrl', () => {
  it('region URL embeds credentialId', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    const url = reg.buildFetchUrl({ credentialId: 'cred-1', parentValues: {} });
    expect(url).toBe('/api/services/awsDynamoDb/regions?credentialId=cred-1');
  });

  it('region URL encodes credentialId for safety', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    const url = reg.buildFetchUrl({
      credentialId: 'cred with space', parentValues: {},
    });
    expect(url).toBe('/api/services/awsDynamoDb/regions?credentialId=cred%20with%20space');
  });

  it('tableName URL embeds credentialId + region from parentValues', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    const url = tn.buildFetchUrl({
      credentialId: 'cred-1',
      parentValues: { region: 'eu-west-1' },
    });
    expect(url).toBe(
      '/api/services/awsDynamoDb/tables?credentialId=cred-1&region=eu-west-1',
    );
  });

  it('tableName returns null when region is missing (gates fetch)', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    const url = tn.buildFetchUrl({
      credentialId: 'cred-1',
      parentValues: {},
    });
    expect(url).toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — parseResponse
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbLocators: parseResponse', () => {
  it('region parses successful envelope into options', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    const opts = reg.parseResponse({
      success: true,
      regions: [
        { id: 'us-east-1', label: 'US East (N. Virginia)' },
        { id: 'eu-west-1', label: 'Europe (Ireland)' },
      ],
    });
    expect(opts).toEqual([
      { value: 'us-east-1', label: 'US East (N. Virginia)' },
      { value: 'eu-west-1', label: 'Europe (Ireland)' },
    ]);
  });

  it('region falls back to id when label is missing', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    const opts = reg.parseResponse({
      success: true,
      regions: [{ id: 'us-east-1', label: '' }],
    });
    expect(opts).toEqual([{ value: 'us-east-1', label: 'us-east-1' }]);
  });

  it('region throws on success=false with adapter error', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    expect(() => reg.parseResponse({ success: false, error: 'access denied' }))
      .toThrow('access denied');
  });

  it('region throws on missing regions array', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    expect(() => reg.parseResponse({ success: true }))
      .toThrow(/missing 'regions' array/);
  });

  it('region throws on null/non-object response', () => {
    const reg = awsDynamoDbLocators.find((l) => l.id === 'region')!;
    expect(() => reg.parseResponse(null)).toThrow(/Empty response/);
    expect(() => reg.parseResponse('garbage')).toThrow(/Empty response/);
  });

  it('tableName parses successful envelope into options', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    const opts = tn.parseResponse({
      success: true,
      tables: [
        { name: 'Customers' },
        { name: 'Orders' },
      ],
    });
    expect(opts).toEqual([
      { value: 'Customers', label: 'Customers' },
      { value: 'Orders',    label: 'Orders' },
    ]);
  });

  it('tableName throws on success=false', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    expect(() => tn.parseResponse({ success: false, error: 'no perms' }))
      .toThrow('no perms');
  });

  it('tableName throws on missing tables array', () => {
    const tn = awsDynamoDbLocators.find((l) => l.id === 'tableName')!;
    expect(() => tn.parseResponse({ success: true }))
      .toThrow(/missing 'tables' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// React slots presence
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbUIAdapter: React slots', () => {
  it('exposes FieldDescriptor', () => {
    expect(typeof awsDynamoDbUIAdapter.FieldDescriptor).toBe('function');
  });

  it('exposes NativeTypeConfig', () => {
    expect(typeof awsDynamoDbUIAdapter.NativeTypeConfig).toBe('function');
  });

  it('does NOT expose ResourceLocator (prefers declarative locators)', () => {
    expect(awsDynamoDbUIAdapter.ResourceLocator).toBeUndefined();
  });

  it('exposes validateBody (Fase 8.5)', () => {
    expect(typeof awsDynamoDbUIAdapter.validateBody).toBe('function');
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 8.5: arity check para fieldMatch identity
// ──────────────────────────────────────────────────────────────────

function makeDraft(overrides: {
  identity?: HandshakeDraft['identity'];
  schemaData?: AwsDynamoDbSchemaData | null;
} = {}): HandshakeDraft {
  const defaultSchema: AwsDynamoDbSchemaData = {
    region: 'us-east-1',
    table:  { name: 'Customers', arn: 'arn:test', status: 'ACTIVE' },
    keySchema: { hashKey: 'customerId', hashType: 'S' },
    fields: [],
    indexes: [],
  };
  const schema = overrides.schemaData === null
    ? null
    : overrides.schemaData ?? defaultSchema;

  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:  'reciprocal',
    service:   'awsdynamodb',
    resource:  'item',
    operation: 'upsert',
    identity:  overrides.identity ?? { kind: 'none' },
    outbound:  [],
    inbound:   [],
    policies:  {},
    serviceSchemaSnapshot: {
      service: 'awsdynamodb',
      version: '2012-08-10',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: schema as any,
    },
  };
}

describe('validateAwsDynamoDbBody (Fase 8.5)', () => {
  it('returns [] for non-fieldMatch identity (no arity to check)', () => {
    const cases: HandshakeDraft['identity'][] = [
      { kind: 'none' },
      { kind: 'externalId', otProperty: 'id', serviceField: 'customerId' },
      { kind: 'insertOnly' },
    ];
    for (const id of cases) {
      expect(validateAwsDynamoDbBody(makeDraft({ identity: id }))).toEqual([]);
    }
  });

  it('returns [] when fieldMatch arity matches HASH-only schema', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_1', priority: 0 }],
      },
    });
    expect(validateAwsDynamoDbBody(draft)).toEqual([]);
  });

  it('returns [] when fieldMatch arity matches HASH+RANGE schema', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [
          { outboundBindingId: 'ob_pk', priority: 0 },
          { outboundBindingId: 'ob_sk', priority: 1 },
        ],
      },
      schemaData: {
        region: 'us-east-1',
        table: { name: 'Events', arn: 'arn:t', status: 'ACTIVE' },
        keySchema: { hashKey: 'pk', rangeKey: 'sk', hashType: 'S', rangeType: 'S' },
        fields: [], indexes: [],
      },
    });
    expect(validateAwsDynamoDbBody(draft)).toEqual([]);
  });

  it('returns error when fieldMatch has 1 key but table is composite (HASH+RANGE)', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_pk', priority: 0 }],
      },
      schemaData: {
        region: 'us-east-1',
        table: { name: 'Events', arn: 'arn:t', status: 'ACTIVE' },
        keySchema: { hashKey: 'pk', rangeKey: 'sk', hashType: 'S', rangeType: 'N' },
        fields: [], indexes: [],
      },
    });
    const issues = validateAwsDynamoDbBody(draft);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'error',
      code:     'invalid_identity',
      path:     '$.identity.mergeKeys',
    });
    expect(issues[0].message).toContain('Events');
    expect(issues[0].message).toContain('HASH+RANGE');
    expect(issues[0].message).toContain('2 keys');
    expect(issues[0].message).toMatch(/Add 1 to match/);
  });

  it('returns error when fieldMatch has 2 keys but table is HASH-only', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [
          { outboundBindingId: 'ob_pk', priority: 0 },
          { outboundBindingId: 'ob_extra', priority: 1 },
        ],
      },
    });
    const issues = validateAwsDynamoDbBody(draft);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('error');
    expect(issues[0].message).toContain('Customers');
    expect(issues[0].message).toContain('HASH (customerId)');
    expect(issues[0].message).toContain('1 key');
    expect(issues[0].message).toMatch(/Remove 1 to match/);
  });

  it('returns [] when snapshot is empty/placeholder (pre-discovery)', () => {
    // Snapshot sin keySchema → no podemos validar arity. Skip silently;
    // el sign endpoint re-valida server-side.
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_1', priority: 0 }],
      },
      schemaData: null,
    });
    expect(validateAwsDynamoDbBody(draft)).toEqual([]);
  });

  it('returns [] when keySchema.hashKey missing (defensive)', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'ob_1', priority: 0 }],
      },
      schemaData: {
        region: 'us-east-1',
        table: { name: 'X', arn: 'arn:t', status: 'ACTIVE' },
        keySchema: { hashKey: '', hashType: 'S' },
        fields: [], indexes: [],
      } as AwsDynamoDbSchemaData,
    });
    expect(validateAwsDynamoDbBody(draft)).toEqual([]);
  });

  it('error message hints at HASH-only key name for clarity', () => {
    const draft = makeDraft({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [
          { outboundBindingId: 'a', priority: 0 },
          { outboundBindingId: 'b', priority: 1 },
        ],
      },
    });
    const issues = validateAwsDynamoDbBody(draft);
    // 'HASH (customerId)' makes it obvious which field is the PK.
    expect(issues[0].message).toMatch(/HASH \(customerId\)/);
  });
});
