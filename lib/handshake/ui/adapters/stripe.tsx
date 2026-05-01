// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/stripe.tsx — Fase 21.3
//
// Decimoquinto HandshakeUIAdapter — Stripe. Segundo SaaS REST API
// post-SQL (después de QuickBooks Fase 20.3). 3 ops handshake-driven
// (create/update/list) sobre 5 entities, con gating per supports*.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `STRIPE_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/stripe.ts`. Tests validan parity automáticamente.
//
// Decisiones Fase 21.0-21.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 1 nivel: `resource` (entity selector). Sin
//      realm picker — secretKey infiere environment + account de manera
//      implícita. Stripe-Account (Connect) es opt-in a nivel credencial.
//   2. FieldDescriptor con chips: `required`, `computed`/`system`,
//      `→ <RefTarget>` para StripeIdRef, `array`, idPrefix hint.
//   3. NativeTypeConfig: 13 editor types — Money con cents hint,
//      Timestamp ISO 8601 (auto-converts Unix at adapter), Address
//      sub-form (JSON), BillingDetails sub-form, MetadataDict K-V table,
//      ShippingDetails JSON, StripeIdRef con prefix hint, Boolean
//      TRUE/FALSE, Email, URL, Enum dropdown, CouponDuration dropdown
//      (forever/once/repeating), StringList/IDList textarea.
//   4. validateBody con 8 rules: update requires externalId identity,
//      create requires required fields, drift detection (case-sensitive
//      snake_case), Money currency ISO 4217 validation, Metadata caps
//      (50 keys × 500c values × 40c keys), ENUM value validation,
//      computed/system field rejection (insert), Token mutual exclusion
//      (card ⊕ bank_account).
//
// Lecciones materializadas desde día 1
// ────────────────────────────────────
// Stripe NO tiene query language → sin injection guard equivalente
// (vs SQL/QBQL). validateBody no tiene rule QBQL-style.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  LocatorDescriptor,
  NativeTypeConfigProps,
  UIActionProfile,
} from './types';
import type {
  HandshakeDraft,
  HandshakeValidationIssue,
  StripeFieldDescriptor,
  StripeSchemaData,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix — 3 ops × 5 entities, gated per supports*
// ──────────────────────────────────────────────────────────────────

type StripeProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Mutation responses surface entity Id (Path A) + computed fields per entity
const STRIPE_MUTATION_RESPONSE_FIELDS = ['_externalId', 'id', 'object', 'created'];

// List response: Stripe `{object: list, data: [...], has_more, url}` — no static fields
const STRIPE_LIST_RESPONSE_FIELDS: string[] = [];

const CREATE_TEMPLATE: StripeProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: STRIPE_MUTATION_RESPONSE_FIELDS,
};

// MeterEvent special: write-only stream, no identity capture
const CREATE_OUTBOUND_TEMPLATE: StripeProfileTemplate = {
  contract: 'outbound',
  needsIdentity: false, identityKind: 'none',
  hasOutbound: true, hasInbound: false, batchInbound: false,
  staticResponseFields: [],
};

const UPDATE_TEMPLATE: StripeProfileTemplate = {
  contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: false, batchInbound: false,
  staticResponseFields: STRIPE_MUTATION_RESPONSE_FIELDS,
};

const LIST_TEMPLATE: StripeProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: STRIPE_LIST_RESPONSE_FIELDS,
};

interface EntitySupport {
  create: boolean;
  update: boolean;
  list:   boolean;
  /** True si create es outbound stream (MeterEvent) en lugar de reciprocal. */
  createOutbound?: boolean;
}

const ENTITY_SUPPORT: Record<string, EntitySupport> = {
  Customer:   { create: true,  update: true,  list: true  },
  Charge:     { create: true,  update: true,  list: true  },
  Coupon:     { create: true,  update: true,  list: true  },
  MeterEvent: { create: true,  update: false, list: false, createOutbound: true },
  Token:      { create: true,  update: false, list: false },
};

export const STRIPE_RESOURCES: ReadonlyArray<string> = Object.keys(ENTITY_SUPPORT);

export const STRIPE_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> =
  Object.fromEntries(
    Object.entries(ENTITY_SUPPORT).map(([entity, supp]) => {
      const ops: string[] = [];
      if (supp.create) ops.push('create');
      if (supp.update) ops.push('update');
      if (supp.list)   ops.push('list');
      return [entity, ops];
    }),
  );

function profileFor(resource: string, operation: string): StripeProfileTemplate | null {
  const supp = ENTITY_SUPPORT[resource];
  if (!supp) return null;
  if (operation === 'create' && supp.create) {
    return supp.createOutbound ? CREATE_OUTBOUND_TEMPLATE : CREATE_TEMPLATE;
  }
  if (operation === 'update' && supp.update) return UPDATE_TEMPLATE;
  if (operation === 'list'   && supp.list)   return LIST_TEMPLATE;
  return null;
}

// ──────────────────────────────────────────────────────────────────
// Locators — 1 level: entity selector
// ──────────────────────────────────────────────────────────────────

interface StripeEntityRow {
  name:           string;
  pathSegment:    string;
  idPrefix:       string;
  label:          string;
  description?:   string;
  supportsCreate: boolean;
  supportsUpdate: boolean;
  supportsList:   boolean;
}

function parseStripeEnvelope<T>(
  json:    unknown,
  listKey: 'entities' | 'resources',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Stripe ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Stripe ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const stripeLocators: LocatorDescriptor[] = [
  {
    id: 'resource',
    label: 'Entity',
    placeholder: '— select entity —',
    hint: 'Stripe resource to read or write. 5 supported (Customer, Charge, Coupon, MeterEvent, Token). MeterEvent and Token are write-only; Token is single-use (PCI tokenization).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/stripe/entities?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseStripeEnvelope<StripeEntityRow>(json, 'entities');
      return items.map((e) => {
        const ops: string[] = [];
        if (e.supportsCreate) ops.push('create');
        if (e.supportsUpdate) ops.push('update');
        if (e.supportsList)   ops.push('list');
        const suffix = ops.length > 0 ? ` · ${ops.join('+')}` : ' · read-only';
        return { value: e.name, label: `${e.label}${suffix}` };
      });
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un field Stripe
// ──────────────────────────────────────────────────────────────────

interface StripeFieldShape {
  name?:            unknown;
  label?:           unknown;
  nativeType?:      unknown;
  type?:            unknown;
  required?:        unknown;
  systemManaged?:   unknown;
  computed?:        unknown;
  maxLength?:       unknown;
  enumValues?:      unknown;
  referenceTarget?: unknown;
  array?:           unknown;
  description?:     unknown;
}

function isStripeField(value: unknown): value is StripeFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

function formatReferenceTarget(target: unknown): string {
  if (typeof target === 'string') return target;
  if (Array.isArray(target)) {
    const list = target.filter((t): t is string => typeof t === 'string');
    if (list.length === 0) return '';
    if (list.length === 1) return list[0];
    if (list.length <= 3)  return list.join('|');
    return `${list.slice(0, 2).join('|')}|+${list.length - 2}`;
  }
  return '';
}

export function StripeFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isStripeField(field)) return null;

  const name          = String(field.name);
  const label         = typeof field.label === 'string' ? field.label : name;
  const type          = String(field.type);
  const required      = field.required === true;
  const systemManaged = field.systemManaged === true;
  const computed      = field.computed === true;
  const maxLength     = typeof field.maxLength === 'number' ? field.maxLength : null;
  const enumCount     = Array.isArray(field.enumValues) ? field.enumValues.length : 0;
  const refTarget     = formatReferenceTarget(field.referenceTarget);
  const isArray       = field.array === true;
  const description   = typeof field.description === 'string' ? field.description : '';

  const typeFmt = maxLength !== null ? `${type}(${maxLength})` : type;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        {label !== name && (
          <span style={{ fontSize: 10, opacity: 0.55 }}>{label}</span>
        )}
        <span style={{ fontSize: 10, opacity: 0.7, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {typeFmt}{isArray ? '[]' : ''}
        </span>

        {required && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {systemManaged && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            system
          </span>
        )}
        {computed && !systemManaged && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            computed
          </span>
        )}
        {refTarget && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 100, 200, 0.10)', color: '#1a5599' }}>
            → {refTarget}
          </span>
        )}
        {(type === 'Enum' || type === 'CouponDuration') && enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
          </span>
        )}
        {type === 'Money' && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 130, 100, 0.10)', color: '#0a7a5e' }}>
            cents
          </span>
        )}
        {isArray && (
          <span style={{ ...CHIP_BASE, background: 'rgba(80, 80, 80, 0.08)', color: '#666' }}>
            array
          </span>
        )}
      </div>

      {systemManaged && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Server-managed — id/object/created/livemode populated by Stripe automatically (Path A capture from response.id post-create).
        </div>
      )}
      {computed && !systemManaged && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Computed by Stripe server-side — read-only in outbound bindings.
        </div>
      )}
      {type === 'Money' && !systemManaged && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Amount in smallest currency unit (cents for USD, pence for GBP, etc.). Pair with a `currency` field (ISO 4217 lowercase).
        </div>
      )}
      {type === 'MetadataDict' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Key-value dict — Stripe enforces max 50 keys × 40-char key length × 500-char value length.
        </div>
      )}
      {description && !systemManaged && !computed && type !== 'Money' && type !== 'MetadataDict' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {description}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — 13 editor types
// ──────────────────────────────────────────────────────────────────

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

const MONO_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

export function StripeNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — TRUE/FALSE dropdown
  if (nativeType === 'stripe:Boolean') {
    const v = value === true ? 'true' : value === false ? 'false' : '';
    return (
      <select
        value={v}
        onChange={(e) => {
          const next = e.target.value;
          if (next === 'true')  onChange(true);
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

  // Money — number input cents (positive integer)
  if (nativeType === 'stripe:Money') {
    return (
      <input
        type="number"
        step="1"
        min="0"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Math.round(Number(v)));
        }}
        placeholder="amount in cents (1.00 USD = 100)"
        style={INPUT_STYLE}
      />
    );
  }

  // Numeric / PositiveNumeric — number input
  if (nativeType === 'stripe:Numeric' || nativeType === 'stripe:PositiveNumeric') {
    const placeholder = nativeType === 'stripe:PositiveNumeric'
      ? '> 0'
      : '0';
    return (
      <input
        type="number"
        step="any"
        {...(nativeType === 'stripe:PositiveNumeric' ? { min: '0' } : {})}
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Timestamp — ISO 8601 input (assembler converts to Unix epoch)
  if (nativeType === 'stripe:Timestamp') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : (typeof value === 'number' ? String(value) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder="2026-04-15T10:30:00Z (ISO 8601, or Unix epoch seconds)"
        style={INPUT_STYLE}
      />
    );
  }

  // Email — email input with hint
  if (nativeType === 'stripe:Email') {
    return (
      <input
        type="email"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="user@example.com"
        style={INPUT_STYLE}
      />
    );
  }

  // URL — URL hint
  if (nativeType === 'stripe:URL') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://example.com"
        style={INPUT_STYLE}
      />
    );
  }

  // Address — JSON sub-form (line1, line2, city, state, postal_code, country)
  if (nativeType === 'stripe:Address') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"line1":"123 Main St","city":"NYC","state":"NY","postal_code":"10001","country":"US"}'
        style={MONO_STYLE}
      />
    );
  }

  // BillingDetails — JSON sub-form (name, email, phone, address)
  if (nativeType === 'stripe:BillingDetails') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"name":"John Doe","email":"john@x.com","phone":"+1-555-1234","address":{...}}'
        style={MONO_STYLE}
      />
    );
  }

  // ShippingDetails — JSON sub-form (name, address, phone, carrier, tracking_number)
  if (nativeType === 'stripe:ShippingDetails') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"name":"Recipient","address":{"line1":"...","city":"...","country":"US"}}'
        style={MONO_STYLE}
      />
    );
  }

  // MetadataDict — JSON K-V (max 50 keys × 40-char key × 500-char value)
  if (nativeType === 'stripe:MetadataDict') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"order_id":"abc123","tier":"premium"} (max 50 keys × 40c keys × 500c values)'
        style={MONO_STYLE}
      />
    );
  }

  // StripeIdRef — input with prefix hint per reference target
  if (nativeType === 'stripe:StripeIdRef') {
    const refTarget = isStripeField(serviceField)
      ? formatReferenceTarget(serviceField.referenceTarget)
      : '';
    let prefix = '';
    if (refTarget === 'Customer') prefix = 'cus_';
    else if (refTarget === 'Charge') prefix = 'ch_';
    else if (refTarget === 'PaymentMethod') prefix = 'pm_';
    else if (refTarget === 'Account') prefix = 'acct_';
    else if (refTarget === 'Source') prefix = 'src_';
    const placeholder = prefix
      ? `${prefix}xxxxx (${refTarget} ID)`
      : refTarget
        ? `ID of ${refTarget}`
        : 'Stripe ID (cus_*, ch_*, etc.)';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // Source — alias of StripeIdRef but accepts tokens (tok_*) or sources (src_*)
  if (nativeType === 'stripe:Source') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="tok_visa, src_xxxxx, or pm_xxxxx (token / source / payment method)"
        style={MONO_STYLE}
      />
    );
  }

  // PaymentMethod — alias of StripeIdRef pm_*
  if (nativeType === 'stripe:PaymentMethod') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="pm_xxxxx (PaymentMethod ID)"
        style={MONO_STYLE}
      />
    );
  }

  // Enum / CouponDuration — dropdown si enumValues populated, fallback a text
  if (nativeType === 'stripe:Enum' || nativeType === 'stripe:CouponDuration') {
    const choices = isStripeField(serviceField) && Array.isArray(serviceField.enumValues)
      ? serviceField.enumValues.filter((c): c is string => typeof c === 'string')
      : [];

    if (choices.length > 0) {
      return (
        <select
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          style={INPUT_STYLE}
        >
          <option value="">— pick value —</option>
          {choices.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      );
    }
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="enter enum value"
        style={INPUT_STYLE}
      />
    );
  }

  // StringList / IDList — JSON array textarea
  if (nativeType === 'stripe:StringList' || nativeType === 'stripe:IDList') {
    const placeholder = nativeType === 'stripe:IDList'
      ? '["prod_xxx", "prod_yyy"] (Stripe IDs)'
      : '["en", "es", "fr"]';
    return (
      <textarea
        rows={2}
        value={typeof value === 'string' ? value : (Array.isArray(value) ? JSON.stringify(value) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // MaxLengthString — textarea cuando maxLength > 200, input para resto
  if (nativeType === 'stripe:MaxLengthString') {
    const max = isStripeField(serviceField) && typeof serviceField.maxLength === 'number'
      ? serviceField.maxLength
      : null;
    const placeholder = max ? `text (max ${max} chars)` : 'text';
    if (max && max > 200) {
      return (
        <textarea
          rows={3}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          style={INPUT_STYLE}
        />
      );
    }
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Default (String, ID, Object, Created, Livemode) → fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 21.3 (8 rules)
// ──────────────────────────────────────────────────────────────────

const STRIPE_HANDSHAKE_OPS: ReadonlySet<string> = new Set(['create', 'update', 'list']);

const STRIPE_REQUEST_PARAMS = new Set([
  'method', 'path', 'qs', 'body', 'encoding',
  'cursor', 'limit', 'starting_after', 'ending_before', 'returnAll',
  'startingAfter', 'requiresIdempotency', 'apiVersion',
  'useExactFieldNames',
]);

/**
 * ISO 4217 currency codes — sample set incluye los más comunes. Stripe
 * acepta el set completo (~135). Para validation comprehensive en
 * production, expandir o consultar tabla externa. UI valida lowercase
 * 3-char alpha; deja a Stripe el rejection de codes inválidos no en
 * lista corta.
 */
const ISO_4217_PATTERN = /^[a-z]{3}$/;

/** Stripe metadata caps (per docs). */
const METADATA_MAX_KEYS = 50;
const METADATA_MAX_KEY_LENGTH = 40;
const METADATA_MAX_VALUE_LENGTH = 500;

export function validateStripeBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!STRIPE_HANDSHAKE_OPS.has(draft.operation)) return [];
  const supp = ENTITY_SUPPORT[draft.resource];
  if (!supp) return [];
  if (draft.operation === 'create' && !supp.create) return [];
  if (draft.operation === 'update' && !supp.update) return [];
  if (draft.operation === 'list'   && !supp.list)   return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as StripeSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, StripeFieldDescriptor>(
    fields.map((f) => [f.name, f]),
  );
  const outbound = draft.outbound ?? [];
  const requiredFields = data?.requiredFields ?? [];
  const entityName = data?.entity?.name ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: update requires externalId identity (id locator)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${entityName}:update requires externalId identity (the entity id). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: create requires required fields populated
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' && requiredFields.length > 0) {
    const boundFields = new Set(outbound.map((b) => b.serviceField));
    const missing = requiredFields.filter((rf) => !boundFields.has(rf));
    if (missing.length > 0) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `${entityName}:create missing required field bindings: [${missing.join(', ')}]. ` +
          `Stripe will reject the POST with 'parameter_required' error.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Drift detection — outbound binding to unknown field
  // Stripe field names are case-sensitive snake_case (display_name, etc.)
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (STRIPE_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of entity '${entityName}'. Schema may have drifted ` +
            `(Stripe API version updated) — consider re-discovering. ` +
            `Note: Stripe field names are case-sensitive snake_case.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Money currency validation (ISO 4217 lowercase 3-char)
  // Aplica cuando hay un binding `currency` con static String value
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (b.serviceField !== 'currency') continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;

    const cur = b.source.value;
    if (!ISO_4217_PATTERN.test(cur)) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.currency',
        code:     'invalid_binding_source',
        message:
          `Currency value '${cur}' is invalid — Stripe expects ISO 4217 lowercase ` +
          `3-letter code (e.g. 'usd', 'eur', 'gbp'). Got '${cur}'.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Metadata cap validation (50 keys × 40-char keys × 500-char values)
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f || f.type !== 'MetadataDict') continue;
    if (b.source.kind !== 'static') continue;
    if (!b.source.value || typeof b.source.value !== 'object') continue;

    const dict = b.source.value as Record<string, unknown>;
    const keys = Object.keys(dict);

    if (keys.length > METADATA_MAX_KEYS) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Metadata field '${b.serviceField}' has ${keys.length} keys — Stripe enforces ` +
          `max ${METADATA_MAX_KEYS}. Reduce keys or split across multiple records.`,
      });
    }

    for (const key of keys) {
      if (key.length > METADATA_MAX_KEY_LENGTH) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Metadata key '${key}' exceeds ${METADATA_MAX_KEY_LENGTH} chars (got ${key.length}).`,
        });
      }
      const v = dict[key];
      if (typeof v === 'string' && v.length > METADATA_MAX_VALUE_LENGTH) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Metadata value for key '${key}' exceeds ${METADATA_MAX_VALUE_LENGTH} chars ` +
            `(got ${v.length}). Truncate or move to a separate field.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: ENUM value validation (Enum + CouponDuration)
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (STRIPE_REQUEST_PARAMS.has(b.serviceField)) continue;
    const f = fieldByName.get(b.serviceField);
    if (!f) continue;
    if (f.type !== 'Enum' && f.type !== 'CouponDuration') continue;
    if (!f.enumValues || f.enumValues.length === 0) continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;

    if (!f.enumValues.includes(b.source.value)) {
      const preview = f.enumValues.slice(0, 5).join(', ');
      const more = f.enumValues.length > 5 ? ', …' : '';
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Enum field '${b.serviceField}': value '${b.source.value}' is not in allowed ` +
          `values [${preview}${more}]. Stripe will reject with 'invalid_request_error'.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: Computed/system field rejection in create + update
  // Stripe ignores these silently — warn instead of error.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' || draft.operation === 'update') {
    for (const b of outbound) {
      if (STRIPE_REQUEST_PARAMS.has(b.serviceField)) continue;
      const f = fieldByName.get(b.serviceField);
      if (!f) continue;
      if (b.serviceField === 'id') continue;  // skip — never bind id directly
      if (f.systemManaged) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' is system-managed by Stripe — the binding will be ` +
            `silently stripped from the request body. Remove the binding (id is auto-` +
            `assigned, captured via response.id Path A).`,
        });
      } else if (f.computed) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' is computed by Stripe server-side. ` +
            `The binding will be silently stripped from the request body.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: Token mutual exclusion (card ⊕ bank_account)
  // Stripe Token API requires exactly ONE of card or bank_account.
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'Token' && draft.operation === 'create') {
    const boundFields = new Set(outbound.map((b) => b.serviceField));
    const hasCard = boundFields.has('card');
    const hasBank = boundFields.has('bank_account');

    if (hasCard && hasBank) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'invalid_binding_source',
        message:
          `Token:create accepts either 'card' OR 'bank_account', not both. ` +
          `Remove one binding — Stripe will reject the request otherwise.`,
      });
    } else if (!hasCard && !hasBank) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `Token:create requires either 'card' or 'bank_account' binding. ` +
          `Currently neither is bound — request will fail.`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const stripeUIAdapter: HandshakeUIAdapter = {
  service:     'stripe',
  displayName: 'Stripe',

  actionProfile(resource, operation) {
    const tpl = profileFor(resource, operation);
    if (!tpl) return null;
    return { service: 'stripe', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(STRIPE_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...STRIPE_RESOURCES];
  },

  locators:         stripeLocators,
  FieldDescriptor:  StripeFieldDescriptor,
  NativeTypeConfig: StripeNativeTypeConfig,
  validateBody:     validateStripeBody,
};

registerUIAdapter(stripeUIAdapter);
