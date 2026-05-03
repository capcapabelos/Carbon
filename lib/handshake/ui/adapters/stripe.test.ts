// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/stripe.test.ts — Fase 21.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import React from 'react';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  STRIPE_OPERATIONS_PER_RESOURCE,
  STRIPE_RESOURCES,
  StripeFieldDescriptor,
  StripeNativeTypeConfig,
  stripeLocators,
  stripeUIAdapter,
  validateStripeBody,
} from './stripe';
import type {
  HandshakeDraft,
  OutboundBinding,
  StripeFieldDescriptor as StripeFieldType,
  StripeSchemaData,
} from '@/lib/handshake/types';
import { stripeHandshakeAdapter } from '@/lib/handshake/adapters/stripe';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('stripeUIAdapter: auto-registration', () => {
  it('registers under service key "stripe" on import', () => {
    expect(tryGetUIAdapter('stripe')).toBe(stripeUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('stripe')).toBe(stripeUIAdapter);
  });

  it('displayName is "Stripe"', () => {
    expect(stripeUIAdapter.displayName).toBe('Stripe');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('stripeUIAdapter: supported* introspection', () => {
  it('supportedResources returns 5 entities', () => {
    expect(stripeUIAdapter.supportedResources()).toEqual([
      'Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token',
    ]);
  });

  it.each(['Customer', 'Charge', 'Coupon'])(
    'supportedOperations(%s) → create+update+list', (entity) => {
      expect(stripeUIAdapter.supportedOperations(entity)).toEqual(['create', 'update', 'list']);
    },
  );

  it('supportedOperations(MeterEvent) → create only (write-only stream)', () => {
    expect(stripeUIAdapter.supportedOperations('MeterEvent')).toEqual(['create']);
  });

  it('supportedOperations(Token) → create only (single-use PCI)', () => {
    expect(stripeUIAdapter.supportedOperations('Token')).toEqual(['create']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(stripeUIAdapter.supportedOperations('PaymentIntent')).toEqual([]);
    expect(stripeUIAdapter.supportedOperations('Subscription')).toEqual([]);
  });

  it('total ops = 11 (3 entities × 3 ops + 2 write-only × 1 op)', () => {
    let total = 0;
    for (const r of STRIPE_RESOURCES) {
      total += (STRIPE_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(11);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('stripeUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(stripeUIAdapter.actionProfile('PaymentIntent', 'create')).toBeNull();
    expect(stripeUIAdapter.actionProfile('Subscription', 'list')).toBeNull();
  });

  it('returns null for unsupported ops', () => {
    expect(stripeUIAdapter.actionProfile('Customer', 'delete')).toBeNull();
    expect(stripeUIAdapter.actionProfile('Customer', 'upsert')).toBeNull();
    expect(stripeUIAdapter.actionProfile('Charge', 'capture')).toBeNull();
  });

  it('returns null for write-only entity update/list', () => {
    expect(stripeUIAdapter.actionProfile('MeterEvent', 'update')).toBeNull();
    expect(stripeUIAdapter.actionProfile('MeterEvent', 'list')).toBeNull();
    expect(stripeUIAdapter.actionProfile('Token', 'update')).toBeNull();
    expect(stripeUIAdapter.actionProfile('Token', 'list')).toBeNull();
  });

  it('Customer:create → reciprocal + externalId', () => {
    const p = stripeUIAdapter.actionProfile('Customer', 'create');
    expect(p).toMatchObject({
      service: 'stripe', resource: 'Customer', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_externalId');
    expect(p?.staticResponseFields).toContain('id');
  });

  it('MeterEvent:create → outbound (write-only stream, no identity)', () => {
    const p = stripeUIAdapter.actionProfile('MeterEvent', 'create');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false,
    });
    expect(p?.staticResponseFields).toEqual([]);
  });

  it('Token:create → reciprocal (Path A capture for tok_*)', () => {
    const p = stripeUIAdapter.actionProfile('Token', 'create');
    expect(p?.contract).toBe('reciprocal');
    expect(p?.identityKind).toBe('externalId');
  });

  it('Charge:update → outbound + needsIdentity', () => {
    const p = stripeUIAdapter.actionProfile('Charge', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
    });
  });

  it('Customer:list → inbound batch insertOnly', () => {
    const p = stripeUIAdapter.actionProfile('Customer', 'list');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'insertOnly',
      batchInbound: true,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of STRIPE_RESOURCES) {
      for (const op of STRIPE_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = stripeUIAdapter.actionProfile(resource, op);
        const be = stripeHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 1 level entity selector
// ──────────────────────────────────────────────────────────────────

describe('stripeLocators', () => {
  it('exports 1 locator (entity selector — no realm picker)', () => {
    expect(stripeLocators).toHaveLength(1);
    expect(stripeLocators[0]!.id).toBe('resource');
  });

  it('entity is root locator (no parent)', () => {
    expect(stripeLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('label is "Entity"', () => {
    expect(stripeLocators[0]!.label).toBe('Entity');
  });

  it('buildFetchUrl encodes credentialId', () => {
    const url = stripeLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/stripe/entities?credentialId=cred%2Fspecial');
  });

  it('parseResponse decorates writable entities with create+update+list suffix', () => {
    const opts = stripeLocators[0]!.parseResponse({
      success: true,
      entities: [
        { name: 'Customer', pathSegment: 'customers', idPrefix: 'cus_', label: 'Customer',
          supportsCreate: true,  supportsUpdate: true,  supportsList: true },
        { name: 'Token',    pathSegment: 'tokens',    idPrefix: 'tok_', label: 'Token',
          supportsCreate: true,  supportsUpdate: false, supportsList: false },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('Customer · create+update+list');
    expect(opts[1]!.label).toBe('Token · create');
  });

  it('parseResponse decorates read-only entities', () => {
    const opts = stripeLocators[0]!.parseResponse({
      success: true,
      entities: [
        { name: 'X', pathSegment: 'xs', idPrefix: '', label: 'X',
          supportsCreate: false, supportsUpdate: false, supportsList: true },
      ],
    });
    expect(opts[0]!.label).toBe('X · list');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      stripeLocators[0]!.parseResponse({ success: false, error: 'Invalid API key' }),
    ).toThrow(/Invalid API key/);
  });

  it('parseResponse throws on missing entities array', () => {
    expect(() =>
      stripeLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'entities' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<StripeFieldType>): StripeFieldType {
  const type = over.type ?? 'String';
  return {
    name:       over.name ?? 'x',
    label:      over.label ?? over.name ?? 'X',
    nativeType: over.nativeType ?? `stripe:${type}`,
    type,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'name',
    serviceNativeType: over.serviceNativeType ?? 'stripe:String',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'name' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<StripeSchemaData>;
}): HandshakeDraft {
  const resource = over.resource ?? 'Customer';
  const schemaData: StripeSchemaData = {
    resource:       over.schemaData?.resource ?? resource,
    environment:    over.schemaData?.environment ?? 'test',
    apiVersion:     over.schemaData?.apiVersion ?? '2024-04-10',
    entity:         over.schemaData?.entity ?? {
      name: resource, pathSegment: resource.toLowerCase() + 's', idPrefix: 'cus_',
      label: resource, description: '',
      supportsCreate: true, supportsUpdate: true, supportsDelete: false, supportsList: true,
    },
    fields:         over.schemaData?.fields ?? [],
    identityField:  over.schemaData?.identityField ?? 'id',
    requiredFields: over.schemaData?.requiredFields ?? [],
  };
  return {
    service:               'stripe',
    resource,
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'id' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'stripe',
      version: 'stripe-2024-04-10',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 1: identity for update', () => {
  it('flags update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateStripeBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('requires externalId'))).toBe(true);
  });

  it('does NOT flag create (Path A from response.id)', () => {
    const draft = makeDraft({
      operation: 'create',
      identity: { kind: 'none' } as any,
      schemaData: { fields: [makeField({ name: 'name' })] },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    expect(validateStripeBody(draft).some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag list (insertOnly batch)', () => {
    const draft = makeDraft({
      operation: 'list',
      identity: { kind: 'insertOnly' } as any,
    });
    expect(validateStripeBody(draft).some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: 'cus_42', serviceField: 'id' } as any,
      outbound: [makeBinding({ serviceField: 'name' })],
      schemaData: { fields: [makeField({ name: 'name' })] },
    });
    expect(validateStripeBody(draft).some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: required fields for create
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 2: required fields for create', () => {
  it('flags Charge:create missing amount + currency', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        entity: { name: 'Charge', pathSegment: 'charges', idPrefix: 'ch_', label: 'Charge',
          description: '', supportsCreate: true, supportsUpdate: true, supportsDelete: false,
          supportsList: true },
        requiredFields: ['amount', 'currency'],
      },
      outbound: [],
    });
    const issues = validateStripeBody(draft);
    const message = issues.find((i) => i.code === 'missing_required_outbound')?.message ?? '';
    expect(message).toContain('amount');
    expect(message).toContain('currency');
  });

  it('passes when all required bound', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        entity: { name: 'Charge', pathSegment: 'charges', idPrefix: 'ch_', label: 'Charge',
          description: '', supportsCreate: true, supportsUpdate: true, supportsDelete: false,
          supportsList: true },
        fields: [
          makeField({ name: 'amount', type: 'Money', required: true }),
          makeField({ name: 'currency', type: 'String', required: true, maxLength: 3 }),
        ],
        requiredFields: ['amount', 'currency'],
      },
      outbound: [
        makeBinding({ serviceField: 'amount' }),
        makeBinding({ serviceField: 'currency' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('Customer:create has NO required fields → no flag', () => {
    const draft = makeDraft({
      resource: 'Customer',
      operation: 'create',
      schemaData: { requiredFields: [] },
      outbound: [],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'missing_required_outbound' && !i.message.includes('Token'))).toBe(false);
  });

  it('does NOT apply to update / list', () => {
    const upDraft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: 'cus_1', serviceField: 'id' } as any,
      schemaData: { requiredFields: ['name'] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    expect(validateStripeBody(upDraft).some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: Drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown field', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'name' })],
      },
      outbound: [
        makeBinding({ serviceField: 'name' }),
        makeBinding({ serviceField: 'nonExistentField' }),
      ],
    });
    const issues = validateStripeBody(draft);
    const drift = issues.find((i) => i.code === 'unknown_service_field');
    expect(drift).toBeTruthy();
    expect(drift!.severity).toBe('warning');
    expect(drift!.message).toContain('nonExistentField');
  });

  it('case-sensitive: Name (TitleCase) flagged when name (snake_case) exists', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'name' })],
      },
      outbound: [
        makeBinding({ serviceField: 'name' }),
        makeBinding({ serviceField: 'Name' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'unknown_service_field' && i.message.includes('Name'))).toBe(true);
  });

  it('does NOT flag system request params', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { fields: [makeField({ name: 'name' })] },
      outbound: [
        makeBinding({ serviceField: 'name' }),
        makeBinding({ serviceField: 'method' }),
        makeBinding({ serviceField: 'path' }),
        makeBinding({ serviceField: 'body' }),
        makeBinding({ serviceField: 'limit' }),
        makeBinding({ serviceField: 'startingAfter' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: Money currency validation
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 4: Money currency ISO 4217', () => {
  it('flags invalid currency code (uppercase)', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'amount', type: 'Money', required: true }),
          makeField({ name: 'currency', type: 'String', required: true, maxLength: 3 }),
        ],
        requiredFields: ['amount', 'currency'],
      },
      outbound: [
        makeBinding({ serviceField: 'amount' }),
        makeBinding({
          serviceField: 'currency',
          source: { kind: 'static', value: 'USD', literalType: 'String' },  // uppercase
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('Currency'))).toBe(true);
  });

  it('flags non-3-letter currency code', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'amount', type: 'Money' }),
          makeField({ name: 'currency', type: 'String' }),
        ],
        requiredFields: [],
      },
      outbound: [
        makeBinding({
          serviceField: 'currency',
          source: { kind: 'static', value: 'us', literalType: 'String' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('Currency'))).toBe(true);
  });

  it('passes valid lowercase 3-letter currency (usd, eur, gbp)', () => {
    for (const cur of ['usd', 'eur', 'gbp', 'jpy']) {
      const draft = makeDraft({
        resource: 'Charge',
        operation: 'create',
        schemaData: {
          fields: [
            makeField({ name: 'amount', type: 'Money' }),
            makeField({ name: 'currency', type: 'String' }),
          ],
          requiredFields: [],
        },
        outbound: [
          makeBinding({
            serviceField: 'currency',
            source: { kind: 'static', value: cur, literalType: 'String' },
          }),
        ],
      });
      expect(validateStripeBody(draft).some((i) =>
        i.code === 'invalid_binding_source' && i.message.includes('Currency'))).toBe(false);
    }
  });

  it('skips non-static currency bindings (property)', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'amount', type: 'Money' }),
          makeField({ name: 'currency', type: 'String' }),
        ],
        requiredFields: [],
      },
      outbound: [
        makeBinding({
          serviceField: 'currency',
          source: { kind: 'property', otProperty: 'preferredCurrency' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('Currency'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: Metadata cap validation
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 5: Metadata caps (50 keys × 40c × 500c)', () => {
  it('flags metadata with >50 keys', () => {
    const bigDict: Record<string, string> = {};
    for (let i = 0; i < 51; i++) bigDict[`key_${i}`] = 'value';
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'metadata', type: 'MetadataDict' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'metadata',
          serviceNativeType: 'stripe:MetadataDict',
          source: { kind: 'static', value: bigDict, literalType: 'Object' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('51 keys'))).toBe(true);
  });

  it('flags metadata key longer than 40 chars', () => {
    const tooLongKey = 'a'.repeat(41);
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'metadata', type: 'MetadataDict' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'metadata',
          serviceNativeType: 'stripe:MetadataDict',
          source: { kind: 'static', value: { [tooLongKey]: 'x' }, literalType: 'Object' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('exceeds 40 chars'))).toBe(true);
  });

  it('flags metadata value longer than 500 chars', () => {
    const tooLongValue = 'x'.repeat(501);
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'metadata', type: 'MetadataDict' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'metadata',
          serviceNativeType: 'stripe:MetadataDict',
          source: { kind: 'static', value: { key1: tooLongValue }, literalType: 'Object' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('500 chars'))).toBe(true);
  });

  it('passes within all caps', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'metadata', type: 'MetadataDict' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'metadata',
          serviceNativeType: 'stripe:MetadataDict',
          source: { kind: 'static', value: { order_id: 'abc', tier: 'premium' }, literalType: 'Object' },
        }),
      ],
    });
    expect(validateStripeBody(draft).filter((i) =>
      i.code === 'invalid_binding_source' && i.path.includes('metadata'))).toEqual([]);
  });

  it('skips non-static metadata bindings', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'metadata', type: 'MetadataDict' })],
      },
      outbound: [
        makeBinding({
          serviceField: 'metadata',
          serviceNativeType: 'stripe:MetadataDict',
          source: { kind: 'property', otProperty: 'props' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) => i.path.includes('metadata'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: ENUM validation
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 6: ENUM validation', () => {
  it('warns on Coupon.duration value not in [forever, once, repeating]', () => {
    const draft = makeDraft({
      resource: 'Coupon',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'duration', type: 'CouponDuration',
            enumValues: ['forever', 'once', 'repeating'], required: true,
          }),
        ],
        requiredFields: ['duration'],
      },
      outbound: [
        makeBinding({
          serviceField: 'duration',
          source: { kind: 'static', value: 'monthly', literalType: 'String' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.severity === 'warning'
      && i.code === 'invalid_binding_source'
      && i.message.includes('not in allowed values'))).toBe(true);
  });

  it('passes when value in allowed enum', () => {
    const draft = makeDraft({
      resource: 'Coupon',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'duration', type: 'CouponDuration',
            enumValues: ['forever', 'once', 'repeating'], required: true,
          }),
        ],
        requiredFields: ['duration'],
      },
      outbound: [
        makeBinding({
          serviceField: 'duration',
          source: { kind: 'static', value: 'forever', literalType: 'String' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('not in allowed values'))).toBe(false);
  });

  it('warns on Customer.tax_exempt out of [none, exempt, reverse]', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({
            name: 'tax_exempt', type: 'Enum',
            enumValues: ['none', 'exempt', 'reverse'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'tax_exempt',
          source: { kind: 'static', value: 'maybe', literalType: 'String' },
        }),
      ],
    });
    expect(validateStripeBody(draft).some((i) => i.message.includes('not in allowed values'))).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: Computed/system field rejection
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 7: system/computed fields', () => {
  it('warns on id binding (system-managed) — but skips because id never bound', () => {
    // id is special-cased: we skip validation for it entirely (never bound directly).
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'id', type: 'ID', systemManaged: true }),
          makeField({ name: 'name' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'id', serviceNativeType: 'stripe:ID' }),
        makeBinding({ serviceField: 'name' }),
      ],
    });
    const issues = validateStripeBody(draft);
    expect(issues.some((i) => i.message.includes("'id'"))).toBe(false);
  });

  it('warns on object/created/livemode binding', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'object', type: 'Object', systemManaged: true }),
          makeField({ name: 'name' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'object', serviceNativeType: 'stripe:Object' }),
        makeBinding({ serviceField: 'name' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes("'object'") && i.message.includes('system-managed'))).toBe(true);
  });

  it('warns on computed field binding (paid, refunded, balance_transaction)', () => {
    const draft = makeDraft({
      resource: 'Charge',
      operation: 'create',
      schemaData: {
        fields: [
          makeField({ name: 'paid', type: 'Boolean', computed: true }),
          makeField({ name: 'amount', type: 'Money', required: true }),
          makeField({ name: 'currency', type: 'String', required: true, maxLength: 3 }),
        ],
        requiredFields: ['amount', 'currency'],
      },
      outbound: [
        makeBinding({ serviceField: 'paid', serviceNativeType: 'stripe:Boolean' }),
        makeBinding({ serviceField: 'amount' }),
        makeBinding({ serviceField: 'currency',
          source: { kind: 'static', value: 'usd', literalType: 'String' } }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('computed'))).toBe(true);
  });

  it('warns also on update (not just create)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: 'cus_1', serviceField: 'id' } as any,
      schemaData: {
        fields: [
          makeField({ name: 'created', type: 'Created', systemManaged: true }),
          makeField({ name: 'name' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'created', serviceNativeType: 'stripe:Created' }),
        makeBinding({ serviceField: 'name' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes("'created'"))).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: Token mutual exclusion (card ⊕ bank_account)
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — Rule 8: Token mutual exclusion', () => {
  it('flags both card and bank_account bound (XOR violation)', () => {
    const draft = makeDraft({
      resource: 'Token',
      operation: 'create',
      schemaData: {
        entity: { name: 'Token', pathSegment: 'tokens', idPrefix: 'tok_', label: 'Token',
          description: '', supportsCreate: true, supportsUpdate: false, supportsDelete: false,
          supportsList: false },
        fields: [
          makeField({ name: 'card', type: 'BillingDetails' }),
          makeField({ name: 'bank_account', type: 'BillingDetails' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'card', serviceNativeType: 'stripe:BillingDetails' }),
        makeBinding({ serviceField: 'bank_account', serviceNativeType: 'stripe:BillingDetails' }),
      ],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('either') && i.message.includes('not both'))).toBe(true);
  });

  it('flags neither card nor bank_account bound', () => {
    const draft = makeDraft({
      resource: 'Token',
      operation: 'create',
      schemaData: {
        entity: { name: 'Token', pathSegment: 'tokens', idPrefix: 'tok_', label: 'Token',
          description: '', supportsCreate: true, supportsUpdate: false, supportsDelete: false,
          supportsList: false },
        fields: [makeField({ name: 'card' }), makeField({ name: 'bank_account' })],
      },
      outbound: [],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('card') && i.message.includes('bank_account'))).toBe(true);
  });

  it('passes with only card bound', () => {
    const draft = makeDraft({
      resource: 'Token',
      operation: 'create',
      schemaData: {
        entity: { name: 'Token', pathSegment: 'tokens', idPrefix: 'tok_', label: 'Token',
          description: '', supportsCreate: true, supportsUpdate: false, supportsDelete: false,
          supportsList: false },
        fields: [makeField({ name: 'card', type: 'BillingDetails' })],
      },
      outbound: [
        makeBinding({ serviceField: 'card', serviceNativeType: 'stripe:BillingDetails' }),
      ],
    });
    expect(validateStripeBody(draft).filter((i) =>
      i.message.includes('Token:create'))).toEqual([]);
  });

  it('passes with only bank_account bound', () => {
    const draft = makeDraft({
      resource: 'Token',
      operation: 'create',
      schemaData: {
        entity: { name: 'Token', pathSegment: 'tokens', idPrefix: 'tok_', label: 'Token',
          description: '', supportsCreate: true, supportsUpdate: false, supportsDelete: false,
          supportsList: false },
        fields: [makeField({ name: 'bank_account', type: 'BillingDetails' })],
      },
      outbound: [
        makeBinding({ serviceField: 'bank_account', serviceNativeType: 'stripe:BillingDetails' }),
      ],
    });
    expect(validateStripeBody(draft).filter((i) =>
      i.message.includes('Token:create'))).toEqual([]);
  });

  it('does NOT apply to non-Token entities', () => {
    const draft = makeDraft({
      resource: 'Customer',
      operation: 'create',
      schemaData: {
        fields: [makeField({ name: 'name' })],
      },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    expect(validateStripeBody(draft).some((i) =>
      i.message.includes('card') && i.message.includes('bank_account'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Skip cases
// ──────────────────────────────────────────────────────────────────

describe('validateStripeBody — skips', () => {
  it('skips non-handshake operations (delete, retrieve)', () => {
    for (const op of ['delete', 'retrieve', 'capture', 'refund']) {
      const draft = makeDraft({ operation: op });
      expect(validateStripeBody(draft)).toEqual([]);
    }
  });

  it('skips MeterEvent:update (write-only entity)', () => {
    const draft = makeDraft({ resource: 'MeterEvent', operation: 'update' });
    expect(validateStripeBody(draft)).toEqual([]);
  });

  it('skips Token:list (single-use entity)', () => {
    const draft = makeDraft({ resource: 'Token', operation: 'list' });
    expect(validateStripeBody(draft)).toEqual([]);
  });

  it('skips unknown resource', () => {
    const draft = makeDraft({ resource: 'PaymentIntent' });
    expect(validateStripeBody(draft)).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor — smoke tests
// ──────────────────────────────────────────────────────────────────

describe('StripeFieldDescriptor', () => {
  it('renders null for non-Stripe shape', () => {
    expect(StripeFieldDescriptor({ field: null })).toBeNull();
    expect(StripeFieldDescriptor({ field: 42 })).toBeNull();
    expect(StripeFieldDescriptor({ field: { name: 123 } })).toBeNull();
  });

  it('renders element for valid field shape', () => {
    const result = StripeFieldDescriptor({
      field: makeField({ name: 'name', label: 'Name', maxLength: 256 }),
    });
    expect(result).not.toBeNull();
    expect(React.isValidElement(result)).toBe(true);
  });

  it('renders for Money field with cents chip', () => {
    const result = StripeFieldDescriptor({
      field: makeField({ name: 'amount', type: 'Money', required: true }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for StripeIdRef with target', () => {
    const result = StripeFieldDescriptor({
      field: makeField({ name: 'customer', type: 'StripeIdRef', referenceTarget: 'Customer' }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for CouponDuration with enum values', () => {
    const result = StripeFieldDescriptor({
      field: makeField({
        name: 'duration', type: 'CouponDuration',
        enumValues: ['forever', 'once', 'repeating'],
      }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for MetadataDict (renders cap hint)', () => {
    const result = StripeFieldDescriptor({
      field: makeField({ name: 'metadata', type: 'MetadataDict' }),
    });
    expect(result).not.toBeNull();
  });

  it('renders for array field (StringList)', () => {
    const result = StripeFieldDescriptor({
      field: makeField({ name: 'preferred_locales', type: 'StringList', array: true }),
    });
    expect(result).not.toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — smoke tests + type coverage
// ──────────────────────────────────────────────────────────────────

describe('StripeNativeTypeConfig', () => {
  function renderEditor(nativeType: string, value: unknown = '', field: unknown = null) {
    return StripeNativeTypeConfig({
      nativeType,
      serviceField: field,
      value,
      onChange: () => {},
    });
  }

  it.each([
    'stripe:Boolean',
    'stripe:Money',
    'stripe:Numeric',
    'stripe:PositiveNumeric',
    'stripe:Timestamp',
    'stripe:Email',
    'stripe:URL',
    'stripe:Address',
    'stripe:BillingDetails',
    'stripe:ShippingDetails',
    'stripe:MetadataDict',
    'stripe:StripeIdRef',
    'stripe:Source',
    'stripe:PaymentMethod',
    'stripe:Enum',
    'stripe:CouponDuration',
    'stripe:StringList',
    'stripe:IDList',
    'stripe:MaxLengthString',
  ])('renders editor for %s', (nt) => {
    const result = renderEditor(nt);
    expect(result).not.toBeNull();
    expect(React.isValidElement(result)).toBe(true);
  });

  it('returns null for plain String (defers to core text input)', () => {
    expect(renderEditor('stripe:String')).toBeNull();
  });

  it('returns null for system fields ID/Object/Created/Livemode', () => {
    expect(renderEditor('stripe:ID')).toBeNull();
    expect(renderEditor('stripe:Object')).toBeNull();
    expect(renderEditor('stripe:Created')).toBeNull();
    expect(renderEditor('stripe:Livemode')).toBeNull();
  });

  it('returns null for unknown native type', () => {
    expect(renderEditor('quickbooks:String')).toBeNull();
    expect(renderEditor('foo')).toBeNull();
  });

  it('Enum dropdown uses field.enumValues when present', () => {
    const result = renderEditor('stripe:Enum', 'forever', makeField({
      name: 'duration', type: 'CouponDuration',
      enumValues: ['forever', 'once', 'repeating'],
    }));
    expect(result).not.toBeNull();
  });

  it('StripeIdRef shows prefix hint per reference target', () => {
    const result = renderEditor('stripe:StripeIdRef', '', makeField({
      name: 'customer', type: 'StripeIdRef', referenceTarget: 'Customer',
    }));
    expect(result).not.toBeNull();
  });

  it('MaxLengthString uses textarea when maxLength > 200', () => {
    const result = renderEditor('stripe:MaxLengthString', '', makeField({
      name: 'description', type: 'MaxLengthString', maxLength: 1000,
    }));
    expect(result).not.toBeNull();
  });
});
