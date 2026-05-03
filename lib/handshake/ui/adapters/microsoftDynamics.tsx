// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/microsoftDynamics.tsx — Fase 13.5
//
// Séptimo HandshakeUIAdapter — Microsoft Dynamics 365 / Dataverse.
// Scope baseline: 4 ops handshake-driven sobre 1 resource (account).
// Mismo paradigma que Salesforce/HubSpot pero adaptado a las quirks
// de Dataverse: option sets numéricos, multi-target lookups (Owner,
// Customer), money/decimal duality, address composite flat fields.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `DYNAMICS_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/microsoftDynamics.ts:ACTION_PROFILES`. Tests
// validan parity automáticamente.
//
// Decisiones Fase 13.0-13.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 1: `entityLogicalName` (root, list de entities
//      del org). Sin segundo locator — Dynamics no tiene record types
//      como SF; los attributes vienen del snapshot post-discoverSchema.
//   2. FieldDescriptor render rico: chips para custom (publisher
//      prefix), formula (isLogical), read-only, required (requiredLevel),
//      polymorphic (multi-target lookups), option set preview.
//   3. NativeTypeConfig: enum dropdown numeric desde snapshot.attributes
//      [].options. JSON textarea para `:json`. Lookup text input + hint
//      con target sObjects.
//   4. validateBody: 9 rules cubriendo Dynamics-specific invariants.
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
  DynamicsAttributeDescriptor,
  DynamicsOptionValueDescriptor,
  DynamicsSchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops via generator)
// ──────────────────────────────────────────────────────────────────

type DynamicsProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// System fields siempre presentes en respuestas de Dataverse standard.
// `<entity>id` se añade por resource específico al construir el profile.
const DYNAMICS_BASE_RESPONSE_FIELDS = [
  'createdon', 'modifiedon', 'createdby', 'modifiedby',
  'ownerid', 'statecode', 'statuscode', 'versionnumber',
];

function makeAccountProfilesUI(): Record<string, DynamicsProfileTemplate> {
  const responseFields = ['accountid', ...DYNAMICS_BASE_RESPONSE_FIELDS];
  return {
    create: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: responseFields,
    },
    update: {
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: responseFields,
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: responseFields,
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: responseFields,
    },
  };
}

const DYNAMICS_PROFILES_MATRIX: Record<string, Record<string, DynamicsProfileTemplate>> = {
  account: makeAccountProfilesUI(),
};

export const DYNAMICS_RESOURCES: ReadonlyArray<string> = ['account'];

export const DYNAMICS_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  account: ['create', 'update', 'get', 'getAll'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — entityLogicalName (root)
// ──────────────────────────────────────────────────────────────────

interface DynamicsEntityRow {
  logicalName:    string;
  entitySetName:  string;
  displayName:    string;
  isCustomEntity: boolean;
  isActivity:     boolean;
}

function parseDynamicsEnvelope<T>(
  json: unknown,
  listKey: 'entities' | 'attributes' | 'optionSetValues',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Dynamics ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Dynamics ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const dynamicsLocators: LocatorDescriptor[] = [
  {
    id: 'entityLogicalName',
    label: 'Entity',
    placeholder: '— select Dataverse entity —',
    hint: 'Logical name of the entity (table). Standard (Account, Contact…) and custom (with publisher prefix) appear together.',
    buildFetchUrl: ({ credentialId }) =>
      // Default advancedFindOnly=1 → skipea audit/system tables.
      `/api/services/microsoftDynamics/entities?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseDynamicsEnvelope<DynamicsEntityRow>(json, 'entities');
      return items.map((e) => ({
        value: e.logicalName,
        // "Account (account)" o "Project (new_project) · custom"
        label: e.isCustomEntity
          ? `${e.displayName} (${e.logicalName}) · custom`
          : `${e.displayName} (${e.logicalName})`,
      }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un Dynamics attribute
// ──────────────────────────────────────────────────────────────────

interface DvFieldShape {
  logicalName?:       unknown;
  displayName?:       unknown;
  attributeType?:     unknown;
  attributeTypeName?: unknown;
  nativeType?:        unknown;
  isCustom?:          unknown;
  isLogical?:         unknown;
  isValidForCreate?:  unknown;
  isValidForUpdate?:  unknown;
  isValidForRead?:    unknown;
  writable?:          unknown;
  requiredLevel?:     unknown;
  options?:           unknown;
  targets?:           unknown;
  description?:       unknown;
  format?:            unknown;
  maxLength?:         unknown;
}

function isDynamicsAttribute(value: unknown): value is DvFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { logicalName?: unknown }).logicalName === 'string' &&
    typeof (value as { attributeType?: unknown }).attributeType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

export function DynamicsFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isDynamicsAttribute(field)) return null;

  const logicalName    = String(field.logicalName);
  const displayName    = String(field.displayName ?? logicalName);
  const nativeRaw      = String(field.nativeType ?? '');
  const description    = typeof field.description === 'string' ? field.description : '';
  const isCustom       = Boolean(field.isCustom);
  const isLogical      = Boolean(field.isLogical);
  const isWritable     = Boolean(field.writable);
  const requiredLevel  = typeof field.requiredLevel === 'string' ? field.requiredLevel : 'None';
  const isRequired     = requiredLevel === 'ApplicationRequired' || requiredLevel === 'SystemRequired';
  const optionsRaw     = Array.isArray(field.options) ? field.options : [];
  const targets        = Array.isArray(field.targets) ? (field.targets as string[]) : [];
  const isPolymorphic  = targets.length > 1;
  const format         = typeof field.format === 'string' ? field.format : '';
  const maxLength      = typeof field.maxLength === 'number' ? field.maxLength : undefined;

  const nativeChip = nativeRaw.startsWith('dynamics:')
    ? nativeRaw.slice('dynamics:'.length)
    : nativeRaw;

  const visibleOptions = optionsRaw.slice(0, 5);
  const restCount = optionsRaw.length - visibleOptions.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{displayName}</span>
        <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {logicalName}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>
        {format && format !== 'Text' && (
          <span style={{ fontSize: 10, opacity: 0.6 }}>· {format.toLowerCase()}</span>
        )}

        {isCustom && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 80, 200, 0.15)', color: '#5530a0' }}>
            custom
          </span>
        )}
        {isLogical && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            computed
          </span>
        )}
        {!isLogical && !isWritable && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            read-only
          </span>
        )}
        {isRequired && (
          <span style={{ ...CHIP_BASE, background: 'rgba(200, 40, 40, 0.18)', color: '#a02020' }}>
            required
          </span>
        )}
        {isPolymorphic && (
          <span style={{ ...CHIP_BASE, background: 'rgba(20, 130, 110, 0.15)', color: '#1a5f50' }}>
            polymorphic
          </span>
        )}
        {maxLength !== undefined && maxLength > 0 && (
          <span style={{ fontSize: 9, opacity: 0.5 }}>max {maxLength}</span>
        )}
      </div>

      {description && (
        <div style={{ fontSize: 10, opacity: 0.7, fontStyle: 'italic' }}>
          {description}
        </div>
      )}

      {targets.length > 0 && (
        <div style={{ fontSize: 10, opacity: 0.7 }}>
          → references:&nbsp;
          {targets.map((t, i) => (
            <span key={t} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
              {t}{i < targets.length - 1 ? ', ' : ''}
            </span>
          ))}
        </div>
      )}

      {optionsRaw.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 10 }}>
          {visibleOptions.map((o) => {
            const opt = o as DynamicsOptionValueDescriptor;
            return (
              <span key={String(opt.value)} style={{
                padding: '1px 5px',
                borderRadius: 3,
                background: 'rgba(0,0,0,0.04)',
                border: '1px solid rgba(0,0,0,0.08)',
              }}>
                {opt.label}
                <span style={{ opacity: 0.5, marginLeft: 4 }}>({opt.value})</span>
              </span>
            );
          })}
          {restCount > 0 && (
            <span style={{ padding: '1px 5px', borderRadius: 3, opacity: 0.6 }}>
              +{restCount} more
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — option set dropdown + JSON + lookup hint
// ──────────────────────────────────────────────────────────────────

const ENUM_NATIVE_TYPES = new Set(['dynamics:enumeration', 'dynamics:multipleEnums']);
const STRUCTURED_NATIVE_TYPES = new Set(['dynamics:json']);
const LOOKUP_NATIVE_TYPES = new Set(['dynamics:lookup']);
const MONEY_NATIVE_TYPES = new Set(['dynamics:money']);

interface DvFieldWithOptions {
  options?: DynamicsOptionValueDescriptor[];
  targets?: string[];
}

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function DynamicsNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Option set — dropdown numeric desde snapshot.attributes[].options
  if (ENUM_NATIVE_TYPES.has(nativeType)) {
    const fld = (serviceField as DvFieldWithOptions | undefined);
    const opts = fld?.options ?? [];
    const isMulti = nativeType === 'dynamics:multipleEnums';

    if (opts.length === 0) {
      // Fallback: numeric input cuando snapshot no incluye options
      return (
        <input
          type="number"
          value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
          onChange={(e) => {
            const v = e.target.value;
            onChange(v === '' ? null : Number(v));
          }}
          placeholder="option set value (numeric)"
          style={INPUT_STYLE}
        />
      );
    }

    if (isMulti) {
      const selected = Array.isArray(value)
        ? value.map((v) => String(v))
        : [];
      return (
        <select
          multiple
          value={selected}
          onChange={(e) => {
            const picks = Array.from(e.target.selectedOptions).map((o) => Number(o.value));
            onChange(picks);
          }}
          style={{ ...INPUT_STYLE, minHeight: 60 }}
        >
          {opts.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label} ({o.value})
            </option>
          ))}
        </select>
      );
    }

    return (
      <select
        value={value !== null && value !== undefined ? String(value) : ''}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        {opts.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label} ({o.value})
          </option>
        ))}
      </select>
    );
  }

  // JSON textarea para complex types (PartyList, CalendarRules, custom JSON)
  if (STRUCTURED_NATIVE_TYPES.has(nativeType)) {
    const initial = (() => {
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return value;
      try { return JSON.stringify(value, null, 2); }
      catch { return ''; }
    })();
    return (
      <textarea
        value={initial}
        onChange={(e) => {
          const text = e.target.value;
          if (text.trim() === '') { onChange(null); return; }
          try { onChange(JSON.parse(text)); }
          catch { onChange(text); }
        }}
        placeholder='{ "key": "value" }'
        rows={3}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Lookup — text input + hint sobre target entities
  if (LOOKUP_NATIVE_TYPES.has(nativeType)) {
    const fld = (serviceField as DvFieldWithOptions | undefined);
    const targets = fld?.targets ?? [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="record GUID (e.g. aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee)"
          style={INPUT_STYLE}
        />
        {targets.length > 0 && (
          <span style={{ fontSize: 9, opacity: 0.6 }}>
            references: {targets.join(' | ')}{targets.length > 1 ? ' · polymorphic' : ''}
          </span>
        )}
      </div>
    );
  }

  // Money — number input + hint sobre currency picker en Fase 14+
  if (MONEY_NATIVE_TYPES.has(nativeType)) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <input
          type="number"
          step="0.01"
          value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
          onChange={(e) => {
            const v = e.target.value;
            onChange(v === '' ? null : Number(v));
          }}
          placeholder="amount (uses default org currency)"
          style={INPUT_STYLE}
        />
        <span style={{ fontSize: 9, opacity: 0.5 }}>
          Currency picker — Fase 14+. Uses org default currency for now.
        </span>
      </div>
    );
  }

  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 13.5 (9 rules)
// ──────────────────────────────────────────────────────────────────

const DYNAMICS_HANDSHAKE_OPS = new Set(['create', 'update', 'get', 'getAll']);

/**
 * Fase 13.6 — separación clean entre:
 *
 *   · `DYNAMICS_REQUEST_PARAMS` — system fields del handshake adapter +
 *     paging/identity helpers. Estos NO son attributes del entity y
 *     deben EXEMPT del drift warning Rule 4.
 *
 *   · Legacy body wrappers (`addresses`, `additionalFields`, `updateFields`,
 *     `options`, `filters`) — shapes del legacy n8n executor. En el
 *     handshake path el user binde individual logical names (address1_line1,
 *     emailaddress1, etc.). Si bindea un legacy wrapper en handshake path,
 *     drift Rule 4 advierte (no son attributes reales y fallarían en
 *     runtime cuando el executor los pasa as-is via useExactFieldNames).
 *
 * `name` se quita del exempt set: es un attribute REAL en account
 * (passes drift naturalmente via snapshot.attributes lookup). No needs
 * special exemption.
 */
const DYNAMICS_REQUEST_PARAMS = new Set([
  // Handshake adapter system fields (mirror del backend)
  'entitySetName', 'recordId', 'body', 'useExactFieldNames', 'returnRepresentation',
  'limit', 'returnAll', 'select', 'filter', 'orderBy',
  'singlePage', 'nextLink',
  // Legacy resource-id keys preserved (executor backward-compat at runtime,
  // pero no son attributes del entity — exempt de drift de todas formas).
  'accountId', 'id',
]);

/** OData $filter injection patterns — defensive client-side check. */
const ODATA_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
  /;/,            // Statement terminator (OData no permite, pero defensivo)
  /\/\*/,         // Block comment
  /--/,           // Line comment (no soportado en OData pero defensivo)
];

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Required-field detection: Dataverse marca attributes con
 * `requiredLevel: 'ApplicationRequired' | 'SystemRequired'`.
 * `defaultedOnCreate` no aplica (Dynamics no expone este flag uniformemente).
 */
function getRequiredCreateFields(
  attributes: ReadonlyArray<DynamicsAttributeDescriptor>,
): DynamicsAttributeDescriptor[] {
  return attributes.filter((a) =>
    (a.requiredLevel === 'ApplicationRequired' || a.requiredLevel === 'SystemRequired')
    && a.isValidForCreate
    && a.writable,
  );
}

export function validateDynamicsBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!DYNAMICS_HANDSHAKE_OPS.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as DynamicsSchemaData | undefined;
  const attributes = data?.attributes ?? [];
  const attrByName = new Map<string, DynamicsAttributeDescriptor>(
    attributes.map((a) => [a.logicalName, a]),
  );
  const outbound = draft.outbound ?? [];
  const outboundFieldNames = new Set(outbound.map((b) => b.serviceField));
  const entityLogicalName = data?.entityLogicalName ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: Required fields (requiredLevel) for create
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' && attributes.length > 0) {
    const required = getRequiredCreateFields(attributes);
    for (const reqField of required) {
      // Skip primary key (system-assigned at create — ej. accountid)
      if (data?.primaryIdAttribute === reqField.logicalName) continue;
      if (!outboundFieldNames.has(reqField.logicalName)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound',
          code:     'missing_required_outbound',
          message:
            `${draft.resource}:create requires outbound binding for '${reqField.logicalName}' ` +
            `(${reqField.displayName}). Dataverse entity '${entityLogicalName}' marks it as ` +
            `${reqField.requiredLevel}.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: Identity validation for update / get
  // ──────────────────────────────────────────────────────────────
  if ((draft.operation === 'update' || draft.operation === 'get')
      && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity ` +
        `(Dataverse record GUID). Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Read-only field rejection (formula/calculated/!writable)
  // Dataverse rejects writes to logical attributes (computed by platform)
  // y system-managed (createdon, modifiedon, etc.).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const attr = attrByName.get(b.serviceField);
    if (!attr) continue; // covered by Rule 4 (drift)
    if (attr.isLogical) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' is a computed/logical attribute (isLogical=true). ` +
          `Dataverse computes it server-side — outbound bindings will be rejected.`,
      });
      continue;
    }
    if (!attr.writable) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' is read-only (createable=${attr.isValidForCreate}, ` +
          `updateable=${attr.isValidForUpdate}). Bind via response instead.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Drift detection — outbound binding to unknown attribute
  // ──────────────────────────────────────────────────────────────
  if (attributes.length > 0) {
    for (const b of outbound) {
      if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
      // Skip @odata.bind keys — those are handshake-adapter-emitted
      if (b.serviceField.endsWith('@odata.bind')) continue;
      if (!attrByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references attribute '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of '${entityLogicalName}'. Schema may have drifted ` +
            `(custom attribute added/renamed) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Option set value membership (static value to picklist)
  // Dataverse persists numeric values; static values must match the
  // option set's `value` field (NOT label).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const attr = attrByName.get(b.serviceField);
    if (!attr || !attr.options || attr.options.length === 0) continue;
    if (b.source.kind !== 'static') continue;

    const allowedValues = new Set(attr.options.map((o) => o.value));
    const v = b.source.value;

    // MultiSelectPicklist: array of numeric values
    if (Array.isArray(v)) {
      const invalidPicks = v.filter((x) => !allowedValues.has(Number(x)));
      if (invalidPicks.length > 0) {
        const allowedPreview = [...allowedValues].slice(0, 5).join(', ');
        const more = allowedValues.size > 5 ? ', …' : '';
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'type_mismatch',
          message:
            `Field '${b.serviceField}' is an option set with values [${allowedPreview}${more}]. ` +
            `Static value contains invalid pick(s): [${invalidPicks.map(String).join(', ')}].`,
        });
      }
      continue;
    }

    // Picklist: single numeric value
    const numericValue = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(numericValue) && !allowedValues.has(numericValue)) {
      const allowedPreview = [...allowedValues].slice(0, 5).join(', ');
      const more = allowedValues.size > 5 ? ', …' : '';
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Field '${b.serviceField}' is an option set with values [${allowedPreview}${more}]. ` +
          `Static value '${v}' is not in the allowed set.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Polymorphic lookup hint (multi-target reference)
  // Owner (User|Team), Customer (Account|Contact), WhoId/WhatId-like.
  // Dataverse resolves target via @odata.bind — wrong target = error.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const attr = attrByName.get(b.serviceField);
    if (!attr || !Array.isArray(attr.targets) || attr.targets.length <= 1) continue;
    if (b.source.kind !== 'static') continue;
    issues.push({
      severity: 'warning',
      path:     `$.outbound.${b.serviceField}`,
      code:     'invalid_binding_source',
      message:
        `Field '${b.serviceField}' is a polymorphic lookup (target entities: ` +
        `${attr.targets.join(' | ')}). The static value must be a record GUID of the ` +
        `correct entity — Dataverse uses the first target by default. Wrong type ` +
        `produces "Resource not found" at runtime.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: GUID format validation for lookups (static)
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const attr = attrByName.get(b.serviceField);
    if (!attr) continue;
    const isLookupLike =
      attr.attributeType === 'Lookup'
      || attr.attributeType === 'Customer'
      || attr.attributeType === 'Owner'
      || attr.attributeType === 'Uniqueidentifier';
    if (!isLookupLike) continue;
    if (b.source.kind !== 'static') continue;
    const v = b.source.value;
    if (typeof v !== 'string' || v === '') continue;
    if (!GUID_PATTERN.test(v)) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Field '${b.serviceField}' expects a GUID (format ` +
          `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx). Got '${v}'.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: OData $filter syntax check (getAll only)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'getAll') {
    for (const b of outbound) {
      if (b.serviceField !== 'filter' && b.serviceField !== 'orderBy') continue;
      if (b.source.kind !== 'static') continue;
      const v = b.source.value;
      if (typeof v !== 'string') continue;
      for (const pat of ODATA_DANGEROUS_PATTERNS) {
        if (pat.test(v)) {
          issues.push({
            severity: 'error',
            path:     `$.outbound.${b.serviceField}`,
            code:     'invalid_binding_source',
            message:
              `${b.serviceField} clause contains a forbidden pattern (matched ${pat.source}). ` +
              `Dataverse OData supports only filter/sort expressions — ` +
              `use \`name eq 'Contoso'\` or \`createdon desc\`.`,
          });
          break;
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 9: Money type currency hint (Fase 14+ scope)
  // Warning informativo cuando user binde un Money attribute static —
  // sin currency picker, Dataverse aplica la default currency del org.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (DYNAMICS_REQUEST_PARAMS.has(b.serviceField)) continue;
    const attr = attrByName.get(b.serviceField);
    if (!attr || attr.attributeType !== 'Money') continue;
    if (b.source.kind !== 'static') continue;
    issues.push({
      severity: 'warning',
      path:     `$.outbound.${b.serviceField}`,
      code:     'invalid_binding_source',
      message:
        `Field '${b.serviceField}' is a Money attribute. Static value uses the org's ` +
        `default transaction currency — explicit currency selection ships in Fase 14+. ` +
        `For multi-currency workspaces, bind via property/computed source instead.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const microsoftDynamicsUIAdapter: HandshakeUIAdapter = {
  service:     'microsoftdynamicscrm',
  displayName: 'Microsoft Dynamics 365',

  actionProfile(resource, operation) {
    const tpl = DYNAMICS_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'microsoftdynamicscrm', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(DYNAMICS_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...DYNAMICS_RESOURCES];
  },

  locators:         dynamicsLocators,
  FieldDescriptor:  DynamicsFieldDescriptor,
  NativeTypeConfig: DynamicsNativeTypeConfig,
  validateBody:     validateDynamicsBody,
};

registerUIAdapter(microsoftDynamicsUIAdapter);
