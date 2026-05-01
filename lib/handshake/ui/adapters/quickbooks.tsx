// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/quickbooks.tsx — Fase 20.3
//
// Decimocuarto HandshakeUIAdapter — QuickBooks Online. Primer SaaS REST
// API post-SQL elevation block (después de Mssql 16, MySQL 17, Oracle 18,
// Postgres 19). 3 ops handshake-driven (create/update/list) sobre 9
// entities, con gating por supports{Create,Update} flags.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `QUICKBOOKS_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/quickbooks.ts:makeProfileFor`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 20.0-20.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 1 nivel: `entity` (sin realm picker — realmId
//      viene implícito por OAuth grant en credentials). Vs SQL 3-level
//      (db→schema→table).
//   2. FieldDescriptor con chips: `required`, `computed`/`server-managed`,
//      `system`, `array`, `enum N values`, `→ <RefTarget>` para references.
//   3. NativeTypeConfig: 13 editor types — String/MaxLengthString,
//      Numeric/PositiveNumeric, Boolean YES/NO, Date/DateTime ISO,
//      EmailAddress (object {Address}), PhoneNumber (object
//      {FreeFormNumber}), PhysicalAddress (sub-form), URI, ReferenceType
//      (id with target hint), Enum (dropdown), Line/CustomField (textarea
//      JSON), MemoRef (object {value}), TxnTaxDetail (textarea JSON).
//   4. validateBody con 8 rules: update requires externalId identity,
//      update requires SyncToken in outbound, create requires fields,
//      drift detection (case-sensitive), QBQL injection lint mirror,
//      ENUM value validation, computed/system field rejection (insert),
//      reference target ID format hint.
//
// Lecciones materializadas desde día 1
// ────────────────────────────────────
//   M.1 (16.6 + 17.5 + 18.5 + 19.5): Consumes shared
//        `lib/handshake/shared/qbqlInjectionGuard.ts` — single source
//        of truth con backend adapter Fase 20.2.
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
  QuickBooksFieldDescriptor,
  QuickBooksSchemaData,
} from '@/lib/handshake/types';
import {
  QBQL_COMMENT_PATTERNS,
  QBQL_DANGEROUS_PATTERNS,
  stripStringLiterals,
} from '@/lib/handshake/shared/qbqlInjectionGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix — 3 ops × 9 entities, gated por supports* flags
// ──────────────────────────────────────────────────────────────────

type QuickBooksProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Mutation responses surface entity Id (Path A) + SyncToken (for chained updates)
const QUICKBOOKS_MUTATION_RESPONSE_FIELDS = ['_externalId', 'Id', 'SyncToken'];

// List response: dynamic shape (entity-specific). No static fields.
const QUICKBOOKS_LIST_RESPONSE_FIELDS: string[] = [];

const CREATE_TEMPLATE: QuickBooksProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: QUICKBOOKS_MUTATION_RESPONSE_FIELDS,
};
const UPDATE_TEMPLATE: QuickBooksProfileTemplate = {
  contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: false, batchInbound: false,
  staticResponseFields: QUICKBOOKS_MUTATION_RESPONSE_FIELDS,
};
const LIST_TEMPLATE: QuickBooksProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: QUICKBOOKS_LIST_RESPONSE_FIELDS,
};

interface EntitySupport {
  create: boolean;
  update: boolean;
  list:   boolean;
}

const ENTITY_SUPPORT: Record<string, EntitySupport> = {
  Bill:     { create: true,  update: true,  list: true },
  Customer: { create: true,  update: true,  list: true },
  Employee: { create: true,  update: true,  list: true },
  Estimate: { create: true,  update: true,  list: true },
  Invoice:  { create: true,  update: true,  list: true },
  Item:     { create: false, update: false, list: true },
  Payment:  { create: true,  update: true,  list: true },
  Purchase: { create: false, update: false, list: true },
  Vendor:   { create: true,  update: true,  list: true },
};

export const QUICKBOOKS_RESOURCES: ReadonlyArray<string> = Object.keys(ENTITY_SUPPORT);

export const QUICKBOOKS_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> =
  Object.fromEntries(
    Object.entries(ENTITY_SUPPORT).map(([entity, supp]) => {
      const ops: string[] = [];
      if (supp.create) ops.push('create');
      if (supp.update) ops.push('update');
      if (supp.list)   ops.push('list');
      return [entity, ops];
    }),
  );

function profileFor(resource: string, operation: string): QuickBooksProfileTemplate | null {
  const supp = ENTITY_SUPPORT[resource];
  if (!supp) return null;
  if (operation === 'create' && supp.create) return CREATE_TEMPLATE;
  if (operation === 'update' && supp.update) return UPDATE_TEMPLATE;
  if (operation === 'list'   && supp.list)   return LIST_TEMPLATE;
  return null;
}

// ──────────────────────────────────────────────────────────────────
// Locators — 1 level: entity selector
// ──────────────────────────────────────────────────────────────────

interface QuickBooksEntityRow {
  name:           string;
  pathSegment:    string;
  label:          string;
  description?:   string;
  supportsCreate: boolean;
  supportsUpdate: boolean;
}

function parseQuickBooksEnvelope<T>(
  json:    unknown,
  listKey: 'entities',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from QuickBooks ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `QuickBooks ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const quickbooksLocators: LocatorDescriptor[] = [
  {
    id: 'resource',
    label: 'Entity',
    placeholder: '— select entity —',
    hint: 'QBO entity to read or write. 9 supported (Bill, Customer, Employee, Estimate, Invoice, Item, Payment, Purchase, Vendor). Item and Purchase are read-only in this scope.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/quickbooks/entities?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseQuickBooksEnvelope<QuickBooksEntityRow>(json, 'entities');
      return items.map((e) => {
        const writeFlags = [
          e.supportsCreate ? 'create' : null,
          e.supportsUpdate ? 'update' : null,
        ].filter(Boolean);
        const suffix = writeFlags.length > 0
          ? ` · ${writeFlags.join('+')}+list`
          : ' · read-only';
        return { value: e.name, label: `${e.label}${suffix}` };
      });
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un field QBO
// ──────────────────────────────────────────────────────────────────

interface QuickBooksFieldShape {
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

function isQuickBooksField(value: unknown): value is QuickBooksFieldShape {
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

export function QuickBooksFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isQuickBooksField(field)) return null;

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
        {type === 'Enum' && enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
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
          Server-managed — Id/SyncToken are populated by QBO automatically (Path A capture from response.&lt;Entity&gt;.Id post-create).
        </div>
      )}
      {computed && !systemManaged && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Computed by QBO server-side (totals, balances, computed levels) — read-only in outbound bindings.
        </div>
      )}
      {description && !systemManaged && !computed && (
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

const QB_NUMERIC_TYPES = new Set<string>([
  'quickbooks:Numeric', 'quickbooks:PositiveNumeric',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

const MONO_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

export function QuickBooksNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — TRUE/FALSE dropdown
  if (nativeType === 'quickbooks:Boolean') {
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

  // Numeric — number input. PositiveNumeric → min=0 hint en placeholder.
  if (QB_NUMERIC_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'quickbooks:PositiveNumeric'
      ? '> 0 (positive only — Payment.TotalAmt, etc.)'
      : '0';
    return (
      <input
        type="number"
        step="any"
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

  // Date — ISO date
  if (nativeType === 'quickbooks:Date') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="2026-04-15 (YYYY-MM-DD)"
        style={INPUT_STYLE}
      />
    );
  }

  // DateTime — ISO 8601 with TZ
  if (nativeType === 'quickbooks:DateTime') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="2026-04-15T10:30:00-08:00 (ISO 8601)"
        style={INPUT_STYLE}
      />
    );
  }

  // URI — URL hint
  if (nativeType === 'quickbooks:URI') {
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

  // EmailAddress — sub-form: { Address: '...' }
  if (nativeType === 'quickbooks:EmailAddress') {
    const obj = value && typeof value === 'object' ? value as { Address?: string } : {};
    const address = typeof obj.Address === 'string' ? obj.Address : '';
    return (
      <input
        type="text"
        value={address}
        onChange={(e) => onChange(e.target.value === '' ? null : { Address: e.target.value })}
        placeholder='user@example.com (wraps as {"Address": "..."})'
        style={INPUT_STYLE}
      />
    );
  }

  // PhoneNumber — sub-form: { FreeFormNumber: '...' }
  if (nativeType === 'quickbooks:PhoneNumber') {
    const obj = value && typeof value === 'object' ? value as { FreeFormNumber?: string } : {};
    const number = typeof obj.FreeFormNumber === 'string' ? obj.FreeFormNumber : '';
    return (
      <input
        type="text"
        value={number}
        onChange={(e) => onChange(e.target.value === '' ? null : { FreeFormNumber: e.target.value })}
        placeholder='+1-555-1234 (wraps as {"FreeFormNumber": "..."})'
        style={INPUT_STYLE}
      />
    );
  }

  // PhysicalAddress — JSON sub-form (Line1, City, CountrySubDivisionCode, PostalCode, Country)
  if (nativeType === 'quickbooks:PhysicalAddress') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"Line1":"123 Main St","City":"NYC","CountrySubDivisionCode":"NY","PostalCode":"10001","Country":"US"}'
        style={MONO_STYLE}
      />
    );
  }

  // ReferenceType — id input with target hint
  if (nativeType === 'quickbooks:ReferenceType') {
    const refTarget = isQuickBooksField(serviceField)
      ? formatReferenceTarget(serviceField.referenceTarget)
      : '';
    const obj = value && typeof value === 'object' ? value as { value?: string; name?: string } : {};
    const idValue = typeof obj.value === 'string'
      ? obj.value
      : (typeof value === 'string' ? value : '');
    const placeholder = refTarget
      ? `ID of ${refTarget} (wraps as {"value":"<id>"})`
      : `ID (wraps as {"value":"<id>"})`;
    return (
      <input
        type="text"
        value={idValue}
        onChange={(e) => onChange(e.target.value === '' ? null : { value: e.target.value })}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // Enum — dropdown si enumValues populated, fallback a text
  if (nativeType === 'quickbooks:Enum') {
    const choices = isQuickBooksField(serviceField) && Array.isArray(serviceField.enumValues)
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

  // MemoRef — sub-form: { value: '...' }
  if (nativeType === 'quickbooks:MemoRef') {
    const obj = value && typeof value === 'object' ? value as { value?: string } : {};
    const memoValue = typeof obj.value === 'string' ? obj.value : '';
    return (
      <textarea
        rows={2}
        value={memoValue}
        onChange={(e) => onChange(e.target.value === '' ? null : { value: e.target.value })}
        placeholder='Customer-facing memo (wraps as {"value":"..."})'
        style={INPUT_STYLE}
      />
    );
  }

  // Line / LinkedTxn / TxnTaxDetail / CustomField / *LineDetail —
  // textarea JSON (composite shapes)
  if (
    nativeType === 'quickbooks:Line' ||
    nativeType === 'quickbooks:LinkedTxn' ||
    nativeType === 'quickbooks:TxnTaxDetail' ||
    nativeType === 'quickbooks:CustomField' ||
    nativeType === 'quickbooks:AccountBasedExpenseLineDetail' ||
    nativeType === 'quickbooks:ItemBasedExpenseLineDetail' ||
    nativeType === 'quickbooks:SalesItemLineDetail'
  ) {
    const placeholder = nativeType === 'quickbooks:Line'
      ? '[{"Amount":100,"DetailType":"SalesItemLineDetail","SalesItemLineDetail":{"ItemRef":{"value":"1"}}}]'
      : nativeType === 'quickbooks:LinkedTxn'
      ? '[{"TxnId":"123","TxnType":"Invoice"}]'
      : nativeType === 'quickbooks:TxnTaxDetail'
      ? '{"TotalTax":10,"TaxLine":[...]}'
      : nativeType === 'quickbooks:CustomField'
      ? '[{"DefinitionId":"1","Type":"StringType","StringValue":"x"}]'
      : '{"...detail-specific fields...}';
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // String / MaxLengthString — text input. MaxLengthString uses textarea
  // for long fields (>200 chars allowed).
  if (nativeType === 'quickbooks:MaxLengthString') {
    const max = isQuickBooksField(serviceField) && typeof serviceField.maxLength === 'number'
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

  // Default (String, IDType, Domain, etc.) → fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 20.3 (8 rules)
// ──────────────────────────────────────────────────────────────────

const QUICKBOOKS_HANDSHAKE_OPS: ReadonlySet<string> = new Set(['create', 'update', 'list']);

/**
 * System fields request-side. EXEMPT del drift warning.
 *   · Locator system fields (resource is the entity itself, not a body field)
 *   · Adapter-output (method, path, qs, body, sparse, useExactFieldNames)
 *   · Pagination (cursor, limit, startPosition, maxResults, returnAll)
 */
const QUICKBOOKS_REQUEST_PARAMS = new Set([
  'method', 'path', 'qs', 'body', 'sparse',
  'cursor', 'limit', 'startPosition', 'maxResults', 'returnAll',
  'qbql',
  'useExactFieldNames',
]);

export function validateQuickBooksBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!QUICKBOOKS_HANDSHAKE_OPS.has(draft.operation)) return [];
  const supp = ENTITY_SUPPORT[draft.resource];
  if (!supp) return [];
  // Filter out unsupported (resource, op) combinations early
  if (draft.operation === 'create' && !supp.create) return [];
  if (draft.operation === 'update' && !supp.update) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as QuickBooksSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, QuickBooksFieldDescriptor>(
    fields.map((f) => [f.name, f]),
  );
  const outbound = draft.outbound ?? [];
  const requiredFields = data?.requiredFields ?? [];
  const entityName = data?.entity?.name ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: update requires externalId identity (Id locator)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${entityName}:update requires externalId identity (the entity Id). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: update requires SyncToken in outbound bindings.
  // QBO stale-token rejection results en HTTP 400 — fail-loud at sign-time.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update') {
    const hasSyncToken = outbound.some((b) => b.serviceField === 'SyncToken');
    if (!hasSyncToken) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `${entityName}:update requires SyncToken in outbound bindings. ` +
          `QBO sparse update needs the current token (executor pre-fetches via ` +
          `the entity GET in Fase 20.4) — bind SyncToken to the canonical ` +
          `pre-fetched value.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: create requires required fields populated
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
          `QBO will reject the POST with 'PROPERTY_REQUIRED' fault.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Drift detection — outbound binding to unknown field
  // QBO field names are case-sensitive (DisplayName, BillAddr, etc.)
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (QUICKBOOKS_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of entity '${entityName}'. Schema may have drifted ` +
            `(QBO API version updated) — consider re-discovering. ` +
            `Note: QBO field names are case-sensitive.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Computed/system field rejection in create outbound.
  // QBO ignores system-managed fields silently (Id, MetaData, computed
  // Totals/Balance) — bindings are no-ops. Warn instead of error.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create') {
    for (const b of outbound) {
      if (QUICKBOOKS_REQUEST_PARAMS.has(b.serviceField)) continue;
      const f = fieldByName.get(b.serviceField);
      if (!f) continue;  // covered by Rule 4 (drift)
      if (f.systemManaged && b.serviceField !== 'CustomField') {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' is system-managed by QBO — the binding will be ` +
            `silently stripped from the POST body. Remove the binding (Id is ` +
            `auto-assigned, captured via response.${entityName}.Id Path A).`,
        });
      } else if (f.computed) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' is computed by QBO server-side (totals, balances). ` +
            `The binding will be silently stripped from the POST body.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Sparse update — computed/system fields silently dropped
  // (warning, not error — same shape as create rule).
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update') {
    for (const b of outbound) {
      if (QUICKBOOKS_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (b.serviceField === 'Id' || b.serviceField === 'SyncToken' || b.serviceField === 'sparse') continue;
      const f = fieldByName.get(b.serviceField);
      if (!f) continue;
      if (f.computed) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' is computed by QBO — the sparse update binding ` +
            `will be silently stripped. Bind a writable field instead.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: ENUM value validation (warning if static value not in
  // allowed enumValues). Solo aplica cuando enumValues está populated
  // Y binding source es static.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (QUICKBOOKS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const f = fieldByName.get(b.serviceField);
    if (!f || f.type !== 'Enum') continue;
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
          `values [${preview}${more}]. QBO will reject the request with 'invalid value' fault.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: QBQL injection lint (defensive — only triggers if a binding
  // labeled 'qbql' carries a static query value, which is currently
  // out-of-scope for handshake but present in the request param set).
  // Single source de truth (lección 16.6 M.1 desde día 1) — mismo módulo
  // que el backend adapter consume.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (b.serviceField !== 'qbql') continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;
    const qbql = b.source.value;

    // Strip literals first (paridad backend)
    const stripped = stripStringLiterals(qbql).trim();

    // Comments
    for (const pattern of QBQL_COMMENT_PATTERNS) {
      if (pattern.test(stripped)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.qbql',
          code:     'invalid_binding_source',
          message:
            `QBQL contains comment markers ('--', '/*', '*/'). These are ` +
            `blocked at execution-time as injection vectors.`,
        });
        break;
      }
    }

    // Multi-statement
    const lastChar = stripped.charAt(stripped.length - 1);
    const withoutTrailing = lastChar === ';' ? stripped.slice(0, -1) : stripped;
    if (withoutTrailing.includes(';')) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.qbql',
        code:     'invalid_binding_source',
        message:
          `QBQL contains statement separator ';' mid-query. ` +
          `QBO accepts a single SELECT statement only.`,
      });
    }

    // Verb keywords
    for (const { pattern, label } of QBQL_DANGEROUS_PATTERNS) {
      if (pattern.test(stripped)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.qbql',
          code:     'invalid_binding_source',
          message:
            `QBQL contains blocked ${label} keyword. ` +
            `Allowed: SELECT * FROM <Entity> [WHERE ...] [STARTPOSITION n] [MAXRESULTS n].`,
        });
        break;
      }
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const quickbooksUIAdapter: HandshakeUIAdapter = {
  service:     'quickbooks',
  displayName: 'QuickBooks Online',

  actionProfile(resource, operation) {
    const tpl = profileFor(resource, operation);
    if (!tpl) return null;
    return { service: 'quickbooks', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(QUICKBOOKS_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...QUICKBOOKS_RESOURCES];
  },

  locators:         quickbooksLocators,
  FieldDescriptor:  QuickBooksFieldDescriptor,
  NativeTypeConfig: QuickBooksNativeTypeConfig,
  validateBody:     validateQuickBooksBody,
};

registerUIAdapter(quickbooksUIAdapter);
