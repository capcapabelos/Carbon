// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/woocommerce.test.ts — Fase 29.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

import {
  WOOCOMMERCE_OPERATIONS_PER_RESOURCE,
  WOOCOMMERCE_RESOURCES,
  validateWooCommerceBody,
  woocommerceUIAdapter,
} from './woocommerce';
import type {
  HandshakeDraft,
  OutboundBinding,
  WooCommerceFieldDescriptor,
  WooCommerceSchemaData,
} from '@/lib/handshake/types';
import { woocommerceHandshakeAdapter } from '@/lib/handshake/adapters/woocommerce';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('woocommerceUIAdapter: auto-registration', () => {
  it('registers under service key "woocommerce"', () => {
    expect(tryGetUIAdapter('woocommerce')).toBe(woocommerceUIAdapter);
  });
  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('woocommerce')).toBe(woocommerceUIAdapter);
  });
  it('displayName is "WooCommerce"', () => {
    expect(woocommerceUIAdapter.displayName).toBe('WooCommerce');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('woocommerceUIAdapter: supported* introspection', () => {
  it('supportedResources returns [customer, product, order, trigger]', () => {
    expect(woocommerceUIAdapter.supportedResources()).toEqual(['customer', 'product', 'order', 'trigger']);
  });

  it.each([
    ['customer', ['create', 'update', 'get', 'getAll']],
    ['product',  ['create', 'update', 'get', 'getAll']],
    ['order',    ['create', 'update', 'get', 'getAll']],
    ['trigger',  ['webhook']],
  ])('supportedOperations(%s) → %j', (resource, expected) => {
    expect(woocommerceUIAdapter.supportedOperations(resource)).toEqual(expected);
  });

  it('supportedOperations(unknown) → []', () => {
    expect(woocommerceUIAdapter.supportedOperations('unknown')).toEqual([]);
  });

  it('exports WOOCOMMERCE_RESOURCES + WOOCOMMERCE_OPERATIONS_PER_RESOURCE', () => {
    expect(WOOCOMMERCE_RESOURCES).toHaveLength(4);
    expect(Object.keys(WOOCOMMERCE_OPERATIONS_PER_RESOURCE)).toEqual(['customer', 'product', 'order', 'trigger']);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile — sync con backend ACTION_PROFILES
// ──────────────────────────────────────────────────────────────────

describe('woocommerceUIAdapter: actionProfile', () => {
  it.each([
    ['customer', 'create',  'reciprocal', false, 'externalId', false],
    ['customer', 'update',  'reciprocal', true,  'externalId', false],
    ['customer', 'get',     'inbound',    true,  'externalId', false],
    ['customer', 'getAll',  'inbound',    false, 'insertOnly', true ],
    ['product',  'create',  'reciprocal', false, 'externalId', false],
    ['product',  'update',  'reciprocal', true,  'externalId', false],
    ['product',  'get',     'inbound',    true,  'externalId', false],
    ['product',  'getAll',  'inbound',    false, 'insertOnly', true ],
    ['order',    'create',  'reciprocal', false, 'externalId', false],
    ['order',    'update',  'reciprocal', true,  'externalId', false],
    ['order',    'get',     'inbound',    true,  'externalId', false],
    ['order',    'getAll',  'inbound',    false, 'insertOnly', true ],
    ['trigger',  'webhook', 'inbound',    false, 'insertOnly', true ],
  ])('%s:%s matches backend matrix',
    (resource, operation, contract, needsIdentity, identityKind, batchInbound) => {
      const ui = woocommerceUIAdapter.actionProfile?.(resource, operation);
      expect(ui).toBeTruthy();
      expect(ui?.service).toBe('woocommerce');
      expect(ui?.contract).toBe(contract);
      expect(ui?.needsIdentity).toBe(needsIdentity);
      expect(ui?.identityKind).toBe(identityKind);
      expect(ui?.batchInbound).toBe(batchInbound);

      const backend = woocommerceHandshakeAdapter.actionProfile(resource, operation);
      expect(ui?.contract).toBe(backend.contract);
      expect(ui?.needsIdentity).toBe(backend.needsIdentity);
      expect(ui?.identityKind).toBe(backend.identityKind);
      expect(ui?.batchInbound).toBe(backend.batchInbound);
    });

  it('returns null on unknown op', () => {
    expect(woocommerceUIAdapter.actionProfile?.('foo', 'bar')).toBeNull();
  });

  it('returns null on customer:delete (governed)', () => {
    expect(woocommerceUIAdapter.actionProfile?.('customer', 'delete')).toBeNull();
  });

  it('staticResponseFields for create includes _externalId', () => {
    for (const resource of ['customer', 'product', 'order']) {
      const profile = woocommerceUIAdapter.actionProfile?.(resource, 'create');
      expect(profile?.staticResponseFields).toContain('_externalId');
      expect(profile?.staticResponseFields).toContain('id');
    }
  });

  it('staticResponseFields for trigger:webhook includes flatten fields', () => {
    const profile = woocommerceUIAdapter.actionProfile?.('trigger', 'webhook');
    expect(profile?.staticResponseFields).toEqual(expect.arrayContaining([
      'topic', 'entity', 'action', 'id', 'source', 'signature', 'delivery_id', '_topic',
    ]));
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<WooCommerceFieldDescriptor>): WooCommerceFieldDescriptor {
  return {
    name:       over.name ?? 'field',
    nativeType: over.nativeType ?? 'woocommerce:Text',
    dataType:   over.dataType ?? 'Text',
    required:   over.required ?? false,
    enumValues: over.enumValues,
    maxLength:  over.maxLength,
    description: over.description,
  };
}

function makeStaticBinding(field: string, value: unknown): OutboundBinding {
  return {
    serviceField:      field,
    serviceNativeType: 'woocommerce:Text',
    required:          false,
    source: { kind: 'static', value },
  } as unknown as OutboundBinding;
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<WooCommerceSchemaData>;
}): HandshakeDraft {
  const resource  = over.resource  ?? 'customer';
  const operation = over.operation ?? 'create';
  const schemaData: WooCommerceSchemaData = {
    resource:       over.schemaData?.resource ?? resource,
    operation:      over.schemaData?.operation ?? operation,
    fields:         over.schemaData?.fields ?? [],
    requiredFields: over.schemaData?.requiredFields ?? [],
    ...(over.schemaData?.opDescriptor !== undefined ? { opDescriptor: over.schemaData.opDescriptor } : {}),
    ...(over.schemaData?.storeInfo !== undefined ? { storeInfo: over.schemaData.storeInfo } : {}),
  };
  return {
    service:               'woocommerce',
    resource,
    operation,
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'woocommerce',
      version: 'wc-rest-v3',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

const CUSTOMER_CREATE_FIELDS: WooCommerceFieldDescriptor[] = [
  makeField({ name: 'email', nativeType: 'woocommerce:Email', dataType: 'String', required: true, maxLength: 320 }),
  makeField({ name: 'first_name', nativeType: 'woocommerce:Text', dataType: 'Text', required: false, maxLength: 100 }),
  makeField({ name: 'role', nativeType: 'woocommerce:CustomerRole', dataType: 'CustomerRole',
    required: false, enumValues: ['customer', 'shop_manager', 'administrator'] }),
  makeField({ name: 'billing', nativeType: 'woocommerce:MetaData', dataType: 'MetaData', required: false }),
];

const PRODUCT_CREATE_FIELDS: WooCommerceFieldDescriptor[] = [
  makeField({ name: 'name', nativeType: 'woocommerce:Text', dataType: 'Text', required: true, maxLength: 200 }),
  makeField({ name: 'sku', nativeType: 'woocommerce:Sku', dataType: 'Sku', required: false, maxLength: 100 }),
  makeField({ name: 'regular_price', nativeType: 'woocommerce:Price', dataType: 'Price', required: false }),
  makeField({ name: 'status', nativeType: 'woocommerce:ProductStatus', dataType: 'ProductStatus',
    required: false, enumValues: ['draft', 'pending', 'private', 'publish'] }),
  makeField({ name: 'images', nativeType: 'woocommerce:Image', dataType: 'Image', required: false }),
];

const ORDER_CREATE_FIELDS: WooCommerceFieldDescriptor[] = [
  makeField({ name: 'customer_id', nativeType: 'woocommerce:CustomerId', dataType: 'CustomerId', required: false }),
  makeField({ name: 'status', nativeType: 'woocommerce:OrderStatus', dataType: 'OrderStatus',
    required: false, enumValues: ['pending', 'processing', 'completed', 'cancelled', 'refunded'] }),
  makeField({ name: 'line_items', nativeType: 'woocommerce:LineItem', dataType: 'LineItem', required: true }),
  makeField({ name: 'currency', nativeType: 'woocommerce:Currency', dataType: 'Currency', required: false }),
];

const ORDER_GETALL_FIELDS: WooCommerceFieldDescriptor[] = [
  makeField({ name: 'per_page', nativeType: 'woocommerce:Limit', dataType: 'Limit', required: false }),
  makeField({ name: 'status', nativeType: 'woocommerce:OrderStatus', dataType: 'OrderStatus', required: false }),
];

// ──────────────────────────────────────────────────────────────────
// Rule 1: update/get require externalId identity
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 1: update/get require externalId', () => {
  it('emits error when update with identity.kind=none', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'update',
      identity: { kind: 'none' },
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
    });
    const issues = validateWooCommerceBody(draft);
    const id = issues.find((i) => i.code === 'invalid_identity');
    expect(id?.severity).toBe('error');
    expect(id?.message).toMatch(/wp_post_id/);
  });

  it('emits error when get with identity.kind=fieldMatch', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'get',
      identity: { kind: 'fieldMatch', fields: { sku: 'X' } } as any,
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')?.severity).toBe('error');
  });

  it('passes when update has externalId identity', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'update',
      identity: { kind: 'externalId', value: '100' } as any,
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')).toBeUndefined();
  });

  it('skips identity check for create (no identity required)', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      identity: { kind: 'none' },
      outbound: [makeStaticBinding('email', 'jane@example.com')],
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 2: drift detection', () => {
  it('warns when binding references unknown field', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('email', 'jane@example.com'),
        makeStaticBinding('typo_field', 'x'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    const drift = issues.find((i) => i.code === 'unknown_service_field');
    expect(drift?.severity).toBe('warning');
    expect(drift?.message).toMatch(/typo_field/);
    expect(drift?.message).toMatch(/snake_case/);
  });

  it('exempts adapter system fields', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('email', 'jane@example.com'),
        makeStaticBinding('resource', 'customer'),
        makeStaticBinding('operation', 'create'),
        makeStaticBinding('useExactFieldNames', true),
        makeStaticBinding('cursor', '{}'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.code === 'unknown_service_field')).toBeUndefined();
  });

  it('skips drift check when fields list empty', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: [] },
      outbound: [makeStaticBinding('typo_field', 'x')],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.code === 'unknown_service_field')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: Status enum validation per kind
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 3: status enum per kind', () => {
  it('rejects invalid customer role', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('email', 'a@b.com'),
        makeStaticBinding('role', 'unknown_role'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.role');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/invalid for customer/);
  });

  it.each(['customer', 'shop_manager', 'administrator'])('accepts customer role "%s"', (role) => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('email', 'a@b.com'),
        makeStaticBinding('role', role),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.role')).toBeUndefined();
  });

  it('rejects invalid product status', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'Widget'),
        makeStaticBinding('status', 'archived'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.status' && i.message.includes('invalid for product')
    )?.severity).toBe('error');
  });

  it('rejects invalid order status', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([{ product_id: 1, quantity: 1 }])),
        makeStaticBinding('status', 'archived'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.status' && i.message.includes('invalid for order')
    )?.severity).toBe('error');
  });

  it('accepts valid order status', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'update',
      identity: { kind: 'externalId', value: '999' } as any,
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [makeStaticBinding('status', 'completed')],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.status' && i.code === 'invalid_binding_source'
    )).toBeUndefined();
  });

  it('case-insensitive status check', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('status', 'PUBLISH'),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.status')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: Money decimal-as-string format
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 4: Money decimal-as-string', () => {
  it.each(['19.99', '0', '0.01', '-5.50', '100', '1234567.89'])('accepts "%s"', (price) => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('regular_price', price),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.regular_price')).toBeUndefined();
  });

  it.each(['$19.99', '19.99 USD', 'free', '19,99', '19.', '.99'])('rejects "%s"', (price) => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('regular_price', price),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.regular_price');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/decimal-as-string/);
  });

  it('skips empty/null', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('regular_price', ''),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.regular_price')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: Email RFC validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 5: Email RFC validation', () => {
  it.each(['jane@example.com', 'user.name+tag@sub.example.co.uk'])('accepts "%s"', (email) => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [makeStaticBinding('email', email)],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.email' && i.code === 'invalid_binding_source'
    )).toBeUndefined();
  });

  it.each(['plain', '@example.com', 'jane@', 'jane@example'])('rejects "%s"', (email) => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [makeStaticBinding('email', email)],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.email' && i.code === 'invalid_binding_source'
    );
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/RFC 5321/);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: Required fields per entity (create only)
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 6: required fields per entity', () => {
  it('customer:create requires email', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'create',
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [makeStaticBinding('first_name', 'Jane')],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes("'email'")
    );
    expect(err?.severity).toBe('error');
  });

  it('product:create requires name', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [makeStaticBinding('regular_price', '19.99')],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes("'name'")
    );
    expect(err?.severity).toBe('error');
  });

  it('order:create requires line_items', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [makeStaticBinding('customer_id', 100)],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes("'line_items'")
    );
    expect(err?.severity).toBe('error');
  });

  it('skips required check on update (only create enforces)', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'update',
      identity: { kind: 'externalId', value: '100' } as any,
      schemaData: { fields: CUSTOMER_CREATE_FIELDS },
      outbound: [makeStaticBinding('first_name', 'Jane')],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes("'email'")
    )).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: Image URL HTTPS warning
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 7: image src HTTPS', () => {
  it('warns when image src starts with http://', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('images', JSON.stringify([{ src: 'http://example.com/a.jpg' }])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    const warn = issues.find((i) =>
      i.path === '$.outbound.images[0].src' && i.message.includes('HTTP')
    );
    expect(warn?.severity).toBe('warning');
  });

  it('does NOT warn for HTTPS', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('images', JSON.stringify([{ src: 'https://example.com/a.jpg' }])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path?.startsWith('$.outbound.images'))).toBeUndefined();
  });

  it('handles array form (not just JSON string)', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('images', [{ src: 'http://example.com/x.jpg' }]),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path?.startsWith('$.outbound.images') && i.severity === 'warning'
    )).toBeDefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: line_items shape validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 8: line_items shape', () => {
  it('errors when line_item missing product_id', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([{ quantity: 1 }])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.line_items[0].product_id'
    )?.severity).toBe('error');
  });

  it('errors when line_item missing quantity', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([{ product_id: 5 }])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.line_items[0].quantity'
    )?.severity).toBe('error');
  });

  it('errors when line_item is not an object', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([5])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.line_items[0]')?.severity).toBe('error');
  });

  it('passes valid line_items', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([
          { product_id: 5, quantity: 2 },
          { product_id: 6, quantity: 1, variation_id: 12 },
        ])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.filter((i) => i.path?.startsWith('$.outbound.line_items'))).toHaveLength(0);
  });

  it('also runs on order:update', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'update',
      identity: { kind: 'externalId', value: '999' } as any,
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([{}])),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.filter((i) => i.path?.startsWith('$.outbound.line_items')).length).toBeGreaterThan(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 9: SKU format validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 9: SKU format', () => {
  it.each(['ABC-123', 'sku_001', 'WIDGET.1.5'])('accepts "%s"', (sku) => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('sku', sku),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.sku')).toBeUndefined();
  });

  it.each(['sku with space', 'sku!special', 'a'.repeat(101)])('rejects "%s"', (sku) => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('sku', sku),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.sku')?.severity).toBe('error');
  });

  it('skips empty SKU (optional field)', () => {
    const draft = makeDraft({
      resource: 'product', operation: 'create',
      schemaData: { fields: PRODUCT_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('name', 'X'),
        makeStaticBinding('sku', ''),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.sku')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 10: Cursor service-tag validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 10: cursor service-tag', () => {
  it('errors on cross-service cursor reuse (s: "shopify")', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'getAll',
      schemaData: { fields: ORDER_GETALL_FIELDS },
      outbound: [
        makeStaticBinding('cursor', JSON.stringify({ p: 1, l: 50, s: 'shopify' })),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.cursor');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/Cursor service-tag mismatch/);
  });

  it('passes on correct cursor', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'getAll',
      schemaData: { fields: ORDER_GETALL_FIELDS },
      outbound: [
        makeStaticBinding('cursor', JSON.stringify({ p: 2, l: 100, s: 'woocommerce' })),
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.cursor')).toBeUndefined();
  });

  it('errors on malformed JSON cursor', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'getAll',
      schemaData: { fields: ORDER_GETALL_FIELDS },
      outbound: [makeStaticBinding('cursor', '{not-json')],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.cursor')?.severity).toBe('error');
  });

  it('skips cursor check on non-getAll ops', () => {
    const draft = makeDraft({
      resource: 'order', operation: 'create',
      schemaData: { fields: ORDER_CREATE_FIELDS },
      outbound: [
        makeStaticBinding('line_items', JSON.stringify([{ product_id: 1, quantity: 1 }])),
        makeStaticBinding('cursor', JSON.stringify({ s: 'wrong' })),  // ignored on create
      ],
    });
    const issues = validateWooCommerceBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.cursor')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — non-handshake ops short-circuit
// ──────────────────────────────────────────────────────────────────

describe('validateBody — non-handshake ops short-circuit', () => {
  it('returns [] for customer:delete (governed)', () => {
    const draft = makeDraft({
      resource: 'customer', operation: 'delete',
      schemaData: { fields: [] },
    });
    expect(validateWooCommerceBody(draft)).toEqual([]);
  });

  it('returns [] for unknown resource', () => {
    const draft = makeDraft({
      resource: 'subscription', operation: 'create',
      schemaData: { fields: [] },
    });
    expect(validateWooCommerceBody(draft)).toEqual([]);
  });
});
