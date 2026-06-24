// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/woocommerce.tsx — Fase 29.3
//
// Decimonoveno HandshakeUIAdapter — WooCommerce. Primer service de la
// categoría "E-commerce REST" (paridad QB accounting Fase 20 + Stripe
// payment Fase 21 entity-catalog static, pero self-hosted per-tenant).
// 13 ops handshake-driven sobre 3 entities × 4 ops + 1 trigger.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `WOOCOMMERCE_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/woocommerce.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 29.0-29.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain UI 2-level — store URL viene del credential
//      (single-tenant per WP install, paridad QB realmId-from-OAuth);
//      UI muestra solo `entity` selector + entityId locator para
//      update/get.
//   2. FieldDescriptor con chips: `required`, `enum` (status types ×
//      kind / type variant), `composite` (LineItem/Image/Category/Tag/
//      Coupon/ShippingLine/FeeLine/MetaData), `runtime` (id/customer_id
//      runtime input para identity locator), `decimal-string` (Price/
//      Tax money fields).
//   3. NativeTypeConfig: 13+ editor types — Email con RFC validation
//      badge, Sku con alphanumeric validation, Slug con lowercase hint,
//      Price/Tax decimal-string input, Currency 3-char ISO 4217 dropdown,
//      CustomerRole/ProductStatus/OrderStatus enum dropdowns per kind,
//      Address fields (Street/City/State/Postcode/Country), Composite
//      types (LineItem/Image/Category/Tag/Coupon/ShippingLine/FeeLine/
//      MetaData) JSON textarea con per-type real placeholders, Identity
//      types (CustomerId/ProductId/OrderId/VariationId/MetaId) numeric.
//   4. validateBody con 10 rules: identity required / drift detection /
//      status enum per kind / Money decimal-string format / Email RFC /
//      required fields / Image URL HTTPS warning / line_items shape /
//      SKU format / cursor service-tag.
//
// Categoría arquitectónica única
// ──────────────────────────────
// Self-hosted per-tenant (vs SaaS multi-tenant). URL ES tenant scope —
// store URL spoof detection en `getStoreInfo` Fase 29.1.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  NativeTypeConfigProps,
  UIActionProfile,
} from './types';
import type {
  HandshakeDraft,
  HandshakeValidationIssue,
  WooCommerceFieldDescriptor,
  WooCommerceSchemaData,
} from '@/lib/handshake/types';
import {
  CUSTOMER_ROLES,
  ORDER_STATUSES,
  PRODUCT_STATUSES,
} from '@/lib/services/woocommerce/schema';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix — 13 ops
// ──────────────────────────────────────────────────────────────────

type WCProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Single-entity create/update/get response surface — id + flat fields
const WC_ENTITY_RESPONSE_FIELDS = [
  '_externalId', 'id',
  'date_created', 'date_modified',
];
const WC_GET_ALL_RESPONSE_FIELDS = ['_externalId', 'id'];
const WC_WEBHOOK_RESPONSE_FIELDS = [
  'topic', 'entity', 'action',
  'id', 'source', 'signature', 'delivery_id',
  '_topic',
];

const RECIPROCAL_TEMPLATE: WCProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: WC_ENTITY_RESPONSE_FIELDS,
};

const UPDATE_TEMPLATE: WCProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: WC_ENTITY_RESPONSE_FIELDS,
};

const GET_TEMPLATE: WCProfileTemplate = {
  contract: 'inbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: false, hasInbound: true, batchInbound: false,
  staticResponseFields: WC_ENTITY_RESPONSE_FIELDS,
};

const GET_ALL_TEMPLATE: WCProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: WC_GET_ALL_RESPONSE_FIELDS,
};

const WEBHOOK_TEMPLATE: WCProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: WC_WEBHOOK_RESPONSE_FIELDS,
};

const WOOCOMMERCE_PROFILES_MATRIX: Record<string, Record<string, WCProfileTemplate>> = {
  customer: {
    create: RECIPROCAL_TEMPLATE,
    update: UPDATE_TEMPLATE,
    get:    GET_TEMPLATE,
    getAll: GET_ALL_TEMPLATE,
  },
  product: {
    create: RECIPROCAL_TEMPLATE,
    update: UPDATE_TEMPLATE,
    get:    GET_TEMPLATE,
    getAll: GET_ALL_TEMPLATE,
  },
  order: {
    create: RECIPROCAL_TEMPLATE,
    update: UPDATE_TEMPLATE,
    get:    GET_TEMPLATE,
    getAll: GET_ALL_TEMPLATE,
  },
  trigger: { webhook: WEBHOOK_TEMPLATE },
};

export const WOOCOMMERCE_RESOURCES: ReadonlyArray<string> = [
  'customer', 'product', 'order', 'trigger',
];

export const WOOCOMMERCE_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  customer: ['create', 'update', 'get', 'getAll'],
  product:  ['create', 'update', 'get', 'getAll'],
  order:    ['create', 'update', 'get', 'getAll'],
  trigger:  ['webhook'],
};

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor — render rico de un WC field
// ──────────────────────────────────────────────────────────────────

interface WCFieldShape {
  name?:        unknown;
  nativeType?:  unknown;
  dataType?:    unknown;
  required?:    unknown;
  enumValues?:  unknown;
  maxLength?:   unknown;
  description?: unknown;
}

function isWCField(value: unknown): value is WCFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { nativeType?: unknown }).nativeType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

const COMPOSITE_DATA_TYPES: ReadonlySet<string> = new Set([
  'LineItem', 'Image', 'Category', 'Tag',
  'Coupon', 'ShippingLine', 'FeeLine', 'MetaData',
]);

const RUNTIME_HINT_FIELDS: ReadonlySet<string> = new Set([
  'id', 'customer_id', 'product_id', 'variation_id',
]);

const MONEY_DATA_TYPES: ReadonlySet<string> = new Set(['Price', 'Tax']);

export function WooCommerceFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isWCField(field)) return null;

  const name        = String(field.name);
  const dataType    = typeof field.dataType === 'string' ? field.dataType : '';
  const required    = field.required === true;
  const maxLen      = typeof field.maxLength === 'number' ? field.maxLength : null;
  const enumCount   = Array.isArray(field.enumValues) ? field.enumValues.length : 0;
  const isComposite = COMPOSITE_DATA_TYPES.has(dataType);
  const isRuntime   = RUNTIME_HINT_FIELDS.has(name);
  const isMoney     = MONEY_DATA_TYPES.has(dataType);
  const description = typeof field.description === 'string' ? field.description : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{
          fontSize: 10, opacity: 0.7,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        }}>
          {dataType}
          {maxLen !== null && (
            dataType === 'Text' || dataType === 'String' || dataType === 'Sku' ||
            dataType === 'Slug' || dataType === 'Username'
          ) && ` (${maxLen})`}
        </span>

        {required && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {isComposite && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            composite
          </span>
        )}
        {enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
          </span>
        )}
        {isMoney && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 130, 30, 0.10)', color: '#7a5a1f' }}>
            decimal-string
          </span>
        )}
        {isRuntime && (
          <span style={{ ...CHIP_BASE, background: 'rgba(60, 100, 160, 0.10)', color: '#3a5985' }}>
            runtime
          </span>
        )}
      </div>

      {description && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {description}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — editors for 35 WC native types
// ──────────────────────────────────────────────────────────────────

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

const MONO_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

// Email RFC validation regex (mirrors schema.isValidEmail)
const EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;
// Decimal-as-string regex (Money fields per WC convention)
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;
// SKU regex (mirrors schema.isValidSku)
const SKU_RE = /^[A-Za-z0-9._\-]{1,100}$/;
// Slug regex (lowercase + hyphen)
const SLUG_RE = /^[a-z0-9\-]+$/;

// ISO 4217 currencies (most common — full list in WC settings)
const COMMON_CURRENCIES: ReadonlyArray<string> = [
  'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'INR', 'MXN', 'BRL', 'ZAR',
];

export function WooCommerceNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — TRUE/FALSE dropdown
  if (nativeType === 'woocommerce:Bool') {
    const v = value === true ? 'true' : value === false ? 'false' : '';
    return (
      <select
        value={v}
        onChange={(e) => {
          const next = e.target.value;
          if (next === 'true') onChange(true);
          else if (next === 'false') onChange(false);
          else onChange(null);
        }}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        <option value="true">TRUE</option>
        <option value="false">FALSE</option>
      </select>
    );
  }

  // Email — text input with RFC validation badge
  if (nativeType === 'woocommerce:Email') {
    const strValue = typeof value === 'string' ? value : '';
    const isValid  = strValue !== '' && EMAIL_RE.test(strValue.trim());
    const isEmpty  = strValue === '';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="email"
          value={strValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder="jane@example.com"
          maxLength={320}
          style={MONO_STYLE}
        />
        {!isEmpty && (
          <span style={{
            ...CHIP_BASE,
            background: isValid ? 'rgba(40, 140, 80, 0.10)' : 'rgba(180, 30, 30, 0.10)',
            color:      isValid ? '#1f6a3a' : '#8a1f1f',
            whiteSpace: 'nowrap',
          }}>
            {isValid ? 'email ok' : 'email invalid'}
          </span>
        )}
      </div>
    );
  }

  // Sku — alphanumeric + dash + dot + underscore validation badge
  if (nativeType === 'woocommerce:Sku') {
    const strValue = typeof value === 'string' ? value : '';
    const isValid  = strValue !== '' && SKU_RE.test(strValue.trim());
    const isEmpty  = strValue === '';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="text"
          value={strValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder="WIDGET-001 (alphanumeric + dash + dot + underscore, ≤100)"
          maxLength={100}
          style={MONO_STYLE}
        />
        {!isEmpty && (
          <span style={{
            ...CHIP_BASE,
            background: isValid ? 'rgba(40, 140, 80, 0.10)' : 'rgba(180, 30, 30, 0.10)',
            color:      isValid ? '#1f6a3a' : '#8a1f1f',
          }}>
            {isValid ? 'sku ok' : 'sku invalid'}
          </span>
        )}
      </div>
    );
  }

  // Slug — lowercase + hyphen
  if (nativeType === 'woocommerce:Slug') {
    const strValue = typeof value === 'string' ? value : '';
    const isValid  = strValue === '' || SLUG_RE.test(strValue.trim());
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="text"
          value={strValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder="my-product-slug (lowercase + hyphen)"
          style={MONO_STYLE}
        />
        {strValue !== '' && !isValid && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            slug invalid
          </span>
        )}
      </div>
    );
  }

  // Price / Tax — decimal-as-string per WC convention
  if (nativeType === 'woocommerce:Price' || nativeType === 'woocommerce:Tax') {
    const strValue = typeof value === 'string' ? value : (typeof value === 'number' ? String(value) : '');
    const isValid  = strValue === '' || DECIMAL_RE.test(strValue.trim());
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="text"
          inputMode="decimal"
          value={strValue}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          placeholder='"19.99" (decimal as string per WC convention)'
          style={MONO_STYLE}
        />
        {strValue !== '' && !isValid && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            decimal invalid
          </span>
        )}
      </div>
    );
  }

  // Currency — ISO 4217 dropdown
  if (nativeType === 'woocommerce:Currency') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— store default —</option>
        {COMMON_CURRENCIES.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    );
  }

  // CustomerRole / ProductStatus / OrderStatus — enum dropdowns per kind
  if (nativeType === 'woocommerce:CustomerRole') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— customer (default) —</option>
        {CUSTOMER_ROLES.map((r) => (
          <option key={r} value={r}>{r}</option>
        ))}
      </select>
    );
  }
  if (nativeType === 'woocommerce:ProductStatus') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— publish (default) —</option>
        {PRODUCT_STATUSES.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
    );
  }
  if (nativeType === 'woocommerce:OrderStatus') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pending (default) —</option>
        {ORDER_STATUSES.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
    );
  }

  // Identifier types — numeric inputs (CustomerId, ProductId, OrderId, VariationId, MetaId, WCEntityId)
  if (
    nativeType === 'woocommerce:CustomerId' ||
    nativeType === 'woocommerce:ProductId' ||
    nativeType === 'woocommerce:OrderId' ||
    nativeType === 'woocommerce:VariationId' ||
    nativeType === 'woocommerce:MetaId' ||
    nativeType === 'woocommerce:WCEntityId'
  ) {
    return (
      <input
        type="number"
        step="1"
        min="1"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="100 (wp_post_id positive integer)"
        style={INPUT_STYLE}
      />
    );
  }

  // Limit — non-negative integer
  if (nativeType === 'woocommerce:Limit') {
    return (
      <input
        type="number"
        step="1"
        min="1"
        max="100"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="page size (1-100, default 50)"
        style={INPUT_STYLE}
      />
    );
  }

  // Phone — text mono with E.164 hint
  if (nativeType === 'woocommerce:Phone') {
    return (
      <input
        type="tel"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="+15555550100 (E.164 recommended)"
        style={MONO_STYLE}
      />
    );
  }

  // Username — WordPress username, ≤60 chars
  if (nativeType === 'woocommerce:Username') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="wp_username (≤60, generated from email if omitted)"
        maxLength={60}
        style={MONO_STYLE}
      />
    );
  }

  // Address fields — Street/City/State/Postcode/Country (text)
  if (nativeType === 'woocommerce:Country') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="US (ISO 3166-1 alpha-2)"
        maxLength={2}
        style={MONO_STYLE}
      />
    );
  }
  if (
    nativeType === 'woocommerce:Street' ||
    nativeType === 'woocommerce:City' ||
    nativeType === 'woocommerce:State' ||
    nativeType === 'woocommerce:Postcode'
  ) {
    const placeholders: Record<string, string> = {
      'woocommerce:Street':   '123 Main St',
      'woocommerce:City':     'San Francisco',
      'woocommerce:State':    'CA (state/province code)',
      'woocommerce:Postcode': '94103',
    };
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholders[nativeType]}
        style={INPUT_STYLE}
      />
    );
  }

  // StoreUrl — URL validation
  if (nativeType === 'woocommerce:StoreUrl') {
    return (
      <input
        type="url"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://shop.example.com"
        style={MONO_STYLE}
      />
    );
  }

  // Text — textarea
  if (nativeType === 'woocommerce:Text') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Text content (HTML allowed in description fields)"
        style={INPUT_STYLE}
      />
    );
  }

  // Composite types (LineItem/Image/Category/Tag/Coupon/ShippingLine/FeeLine/MetaData) — JSON textarea
  if (
    nativeType === 'woocommerce:LineItem' ||
    nativeType === 'woocommerce:Image' ||
    nativeType === 'woocommerce:Category' ||
    nativeType === 'woocommerce:Tag' ||
    nativeType === 'woocommerce:Coupon' ||
    nativeType === 'woocommerce:ShippingLine' ||
    nativeType === 'woocommerce:FeeLine' ||
    nativeType === 'woocommerce:MetaData'
  ) {
    let placeholder: string;
    if (nativeType === 'woocommerce:LineItem') {
      placeholder = '[{"product_id":5,"quantity":2}]';
    } else if (nativeType === 'woocommerce:Image') {
      placeholder = '[{"src":"https://example.com/x.jpg","name":"Widget","alt":"Widget photo"}]';
    } else if (nativeType === 'woocommerce:Category') {
      placeholder = '[{"id":10}, {"id":11}]';
    } else if (nativeType === 'woocommerce:Tag') {
      placeholder = '[{"id":1}, {"name":"new-arrival"}]';
    } else if (nativeType === 'woocommerce:Coupon') {
      placeholder = '[{"code":"SAVE10"}]';
    } else if (nativeType === 'woocommerce:ShippingLine') {
      placeholder = '[{"method_id":"flat_rate","method_title":"Flat Rate","total":"5.00"}]';
    } else if (nativeType === 'woocommerce:FeeLine') {
      placeholder = '[{"name":"Gift wrap","total":"2.50"}]';
    } else {
      placeholder = '[{"key":"custom_field","value":"v"}]';
    }
    return (
      <textarea
        rows={4}
        value={
          typeof value === 'string' ? value :
          (value !== null && value !== undefined ? JSON.stringify(value, null, 2) : '')
        }
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // Default — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 29.3 (10 rules)
// ──────────────────────────────────────────────────────────────────

const WC_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  customer: new Set(['create', 'update', 'get', 'getAll']),
  product:  new Set(['create', 'update', 'get', 'getAll']),
  order:    new Set(['create', 'update', 'get', 'getAll']),
  trigger:  new Set(['webhook']),
};

/**
 * System-managed fields (adapter-output / pagination / meta). EXEMPT from
 * drift warning.
 */
const WC_REQUEST_PARAMS: ReadonlySet<string> = new Set([
  'resource', 'operation',
  'useExactFieldNames',
  'cursor', 'limit', 'returnAll',
  'endpoint', 'httpMethod', 'entityId',
  'body', 'queryParams',
]);

const PK_REQUIRED_OPS: ReadonlySet<string> = new Set(['update', 'get']);

const STATUS_FIELD_BY_RESOURCE: Record<string, { field: string; values: ReadonlyArray<string> }> = {
  customer: { field: 'role',   values: CUSTOMER_ROLES },
  product:  { field: 'status', values: PRODUCT_STATUSES },
  order:    { field: 'status', values: ORDER_STATUSES },
};

const CUSTOMER_REQUIRED_FIELDS = ['email'];
const PRODUCT_REQUIRED_FIELDS  = ['name'];
const ORDER_REQUIRED_FIELDS    = ['line_items'];

const EMAIL_VALIDATE_RE   = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;
const DECIMAL_VALIDATE_RE = /^-?\d+(\.\d+)?$/;
const SKU_VALIDATE_RE     = /^[A-Za-z0-9._\-]{1,100}$/;

export function validateWooCommerceBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = WC_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as WooCommerceSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, WooCommerceFieldDescriptor>(
    fields.map((f) => [f.name, f]),
  );
  const outbound = draft.outbound ?? [];

  // ──────────────────────────────────────────────────────────────
  // Rule 1: update + get require externalId identity
  // ──────────────────────────────────────────────────────────────
  if (PK_REQUIRED_OPS.has(draft.operation) && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity (the wp_post_id from a prior create or list). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: Drift detection — outbound binding to unknown field
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (WC_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't exist in snapshot ` +
            `of operation '${draft.resource}:${draft.operation}'. WooCommerce REST API uses snake_case ` +
            `(first_name, regular_price, line_items) — check exact spelling or re-discover the schema.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Status enum validation per kind
  // ──────────────────────────────────────────────────────────────
  const statusConfig = STATUS_FIELD_BY_RESOURCE[draft.resource];
  if (statusConfig) {
    for (const b of outbound) {
      if (b.serviceField !== statusConfig.field) continue;
      if (b.source.kind !== 'static') continue;
      if (typeof b.source.value !== 'string') continue;
      const v = b.source.value.trim().toLowerCase();
      if (!statusConfig.values.includes(v)) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${statusConfig.field}`,
          code:     'invalid_binding_source',
          message:
            `${statusConfig.field} value '${b.source.value}' is invalid for ${draft.resource}. ` +
            `Allowed: ${statusConfig.values.join(', ')}.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Money decimal-as-string format
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f) continue;
    if (f.dataType !== 'Price' && f.dataType !== 'Tax') continue;
    if (b.source.kind !== 'static') continue;
    const val = b.source.value;
    if (val === undefined || val === null || val === '') continue;
    const str = typeof val === 'string' ? val : String(val);
    if (!DECIMAL_VALIDATE_RE.test(str.trim())) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Money field '${b.serviceField}' value '${val}' is not a valid decimal-as-string (per WC convention). ` +
          `Required format: "19.99" (string), not 19.99 (number) — WC stores prices as strings to preserve precision.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Email RFC validation
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f) continue;
    if (f.dataType !== 'String') continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;
    const v = b.source.value.trim();
    if (v !== '' && !EMAIL_VALIDATE_RE.test(v)) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Email field '${b.serviceField}' value '${b.source.value}' is not a valid RFC 5321 email format.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Required fields per entity (create only)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create') {
    const requiredByResource: Record<string, string[]> = {
      customer: CUSTOMER_REQUIRED_FIELDS,
      product:  PRODUCT_REQUIRED_FIELDS,
      order:    ORDER_REQUIRED_FIELDS,
    };
    const required = requiredByResource[draft.resource] ?? [];
    const boundFields = new Set(outbound.map((b) => b.serviceField));
    for (const req of required) {
      if (!boundFields.has(req)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound',
          code:     'missing_required_outbound',
          message:
            `Required field '${req}' is not bound for ${draft.resource}:create. ` +
            `WC API will reject the request.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: Image URL HTTPS warning
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f || f.dataType !== 'Image') continue;
    if (b.source.kind !== 'static') continue;
    const arr = parseStaticArray(b.source.value);
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const img = arr[i];
      if (!img || typeof img !== 'object') continue;
      const src = (img as Record<string, unknown>).src;
      if (typeof src !== 'string') continue;
      if (src.startsWith('http://')) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}[${i}].src`,
          code:     'invalid_binding_source',
          message:
            `Image src uses HTTP — recommended HTTPS for security (mixed-content warnings + browser blocks). ` +
            `Current: ${src}`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: line_items shape validation (order:create)
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'order' && (draft.operation === 'create' || draft.operation === 'update')) {
    const liBinding = outbound.find((b) => b.serviceField === 'line_items');
    if (liBinding && liBinding.source.kind === 'static') {
      const arr = parseStaticArray(liBinding.source.value);
      if (Array.isArray(arr)) {
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          if (!item || typeof item !== 'object') {
            issues.push({
              severity: 'error',
              path:     `$.outbound.line_items[${i}]`,
              code:     'invalid_binding_source',
              message:  `line_items[${i}] must be an object — got ${typeof item}.`,
            });
            continue;
          }
          const obj = item as Record<string, unknown>;
          if (!('product_id' in obj)) {
            issues.push({
              severity: 'error',
              path:     `$.outbound.line_items[${i}].product_id`,
              code:     'invalid_binding_source',
              message:  `line_items[${i}] requires product_id (numeric WC product ID).`,
            });
          }
          if (!('quantity' in obj)) {
            issues.push({
              severity: 'error',
              path:     `$.outbound.line_items[${i}].quantity`,
              code:     'invalid_binding_source',
              message:  `line_items[${i}] requires quantity (positive integer).`,
            });
          }
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 9: SKU format validation (product create/update)
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'product') {
    const skuBinding = outbound.find((b) => b.serviceField === 'sku');
    if (skuBinding && skuBinding.source.kind === 'static') {
      if (typeof skuBinding.source.value === 'string') {
        const v = skuBinding.source.value.trim();
        if (v !== '' && !SKU_VALIDATE_RE.test(v)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.sku',
            code:     'invalid_binding_source',
            message:
              `SKU '${skuBinding.source.value}' is invalid. Allowed: alphanumeric + dot/dash/underscore, 1-100 chars.`,
          });
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 10: Cursor service-tag validation (getAll)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'getAll') {
    const cursorBinding = outbound.find((b) => b.serviceField === 'cursor');
    if (cursorBinding && cursorBinding.source.kind === 'static') {
      const raw = cursorBinding.source.value;
      if (typeof raw === 'string' && raw.trim()) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && parsed.s !== undefined && parsed.s !== 'woocommerce') {
            issues.push({
              severity: 'error',
              path:     '$.outbound.cursor',
              code:     'invalid_binding_source',
              message:
                `Cursor service-tag mismatch — expected 's: "woocommerce"', got 's: "${parsed.s}"'. ` +
                `Cross-service cursor reuse is rejected at adapter execution time (Fase 25 hardening).`,
            });
          }
        } catch {
          issues.push({
            severity: 'error',
            path:     '$.outbound.cursor',
            code:     'invalid_binding_source',
            message:
              `Cursor static value is not valid JSON. Expected shape: {"p": <page>, "l": <limit>, "s": "woocommerce"}.`,
          });
        }
      }
    }
  }

  return issues;
}

function parseStaticArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const woocommerceUIAdapter: HandshakeUIAdapter = {
  service:     'woocommerce',
  displayName: 'WooCommerce',

  actionProfile(resource, operation) {
    const tpl = WOOCOMMERCE_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'woocommerce', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(WOOCOMMERCE_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...WOOCOMMERCE_RESOURCES];
  },

  // Locator chain: 1-level entity selector — store URL viene del credential
  // (single-tenant per WP install, paridad QB realmId-from-OAuth pattern)
  FieldDescriptor:  WooCommerceFieldDescriptor,
  NativeTypeConfig: WooCommerceNativeTypeConfig,
  validateBody:     validateWooCommerceBody,
};

registerUIAdapter(woocommerceUIAdapter);
