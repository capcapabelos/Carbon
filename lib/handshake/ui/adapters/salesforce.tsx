// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/salesforce.tsx — Fase 12.5
//
// Sexto HandshakeUIAdapter — el más rico hasta ahora dado que Salesforce
// expone 40 ops sobre 8 resources con identity/required-field/picklist/
// recordType/polymorphic constraints distintas por resource.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `SALESFORCE_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/salesforce.ts:ACTION_PROFILES`. Tests validan
// la parity.
//
// Decisiones Fase 12.0-12.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2: `sObjectName` (root, list de sObjects del org)
//      + `recordTypeId` (parent: sObjectName, condicional — solo fetchea
//      cuando el sObject tiene >=2 record types disponibles).
//   2. FieldDescriptor render rico: chips para custom (__c), read-only
//      (formula), picklist (con preview de options), reference (con
//      target sObjects), required (Salesforce-side nillable=false).
//   3. NativeTypeConfig: enum dropdown para `:enumeration`/`:multipleEnums`
//      desde snapshot.fields[].picklistValues. JSON textarea para
//      `:json`/`:address`/`:geolocation`. Reference hint para `:reference`.
//   4. validateBody: 10 rules cubriendo SF-specific invariants.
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
  SalesforceFieldDescriptor as SalesforceFieldDescriptorType,
  SalesforcePicklistValueDescriptor,
  SalesforceRecordTypeDescriptor,
  SalesforceSchemaData,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (40 ops via generators)
// ──────────────────────────────────────────────────────────────────

type SfProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

const SF_RESPONSE_FIELDS = ['Id', 'CreatedDate', 'LastModifiedDate', 'CreatedById', 'LastModifiedById', 'SystemModstamp'];

interface SfProfileOpts {
  hasUpsert:  boolean;
  hasNote:    boolean;
  hasComment: boolean;
}

function makeSObjectProfilesUI(opts: SfProfileOpts): Record<string, SfProfileTemplate> {
  const profiles: Record<string, SfProfileTemplate> = {
    create: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
    update: {
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
  };
  if (opts.hasUpsert) {
    profiles.upsert = {
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SF_RESPONSE_FIELDS,
    };
  }
  if (opts.hasNote) {
    profiles.addNote = {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: ['Id'],
    };
  }
  if (opts.hasComment) {
    profiles.addComment = {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: ['Id'],
    };
  }
  return profiles;
}

function makeReadOnlyProfilesUI(): Record<string, SfProfileTemplate> {
  return {
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: SF_RESPONSE_FIELDS,
    },
  };
}

const SALESFORCE_PROFILES_MATRIX: Record<string, Record<string, SfProfileTemplate>> = {
  lead:         makeSObjectProfilesUI({ hasUpsert: true,  hasNote: true,  hasComment: false }),
  contact:      makeSObjectProfilesUI({ hasUpsert: true,  hasNote: true,  hasComment: false }),
  account:      makeSObjectProfilesUI({ hasUpsert: true,  hasNote: true,  hasComment: false }),
  opportunity:  makeSObjectProfilesUI({ hasUpsert: true,  hasNote: true,  hasComment: false }),
  case:         makeSObjectProfilesUI({ hasUpsert: false, hasNote: false, hasComment: true  }),
  task:         makeSObjectProfilesUI({ hasUpsert: false, hasNote: false, hasComment: false }),
  customObject: makeSObjectProfilesUI({ hasUpsert: true,  hasNote: false, hasComment: false }),
  user:         makeReadOnlyProfilesUI(),
};

export const SALESFORCE_RESOURCES: ReadonlyArray<string> = [
  'lead', 'contact', 'account', 'opportunity', 'case', 'task', 'customObject', 'user',
];

export const SALESFORCE_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  lead:         ['create', 'upsert', 'update', 'get', 'getAll', 'addNote'],
  contact:      ['create', 'upsert', 'update', 'get', 'getAll', 'addNote'],
  account:      ['create', 'upsert', 'update', 'get', 'getAll', 'addNote'],
  opportunity:  ['create', 'upsert', 'update', 'get', 'getAll', 'addNote'],
  case:         ['create', 'update', 'get', 'getAll', 'addComment'],
  task:         ['create', 'update', 'get', 'getAll'],
  customObject: ['create', 'upsert', 'update', 'get', 'getAll'],
  user:         ['get', 'getAll'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — sObjectName (root) + recordTypeId (conditional)
// ──────────────────────────────────────────────────────────────────

interface SfSObjectRow {
  name:        string;
  label:       string;
  labelPlural: string;
  custom:      boolean;
  queryable:   boolean;
  createable:  boolean;
  updateable:  boolean;
}
interface SfRecordTypeRow {
  recordTypeId:  string;
  name:          string;
  developerName: string;
  defaultRecordTypeMapping?: boolean;
}

function parseSalesforceEnvelope<T>(
  json: unknown,
  listKey: 'sObjects' | 'recordTypes' | 'fields' | 'picklistValues',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Salesforce ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Salesforce ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const salesforceLocators: LocatorDescriptor[] = [
  {
    id: 'sObjectName',
    label: 'sObject',
    placeholder: '— select Salesforce object —',
    hint: 'API name of the sObject. Standard objects (Account, Lead…) and custom (__c suffix) appear together.',
    buildFetchUrl: ({ credentialId }) =>
      // Default queryable=1 (los relevantes para mapping). Sin
      // createable/updateable filters — el wizard no sabe aún la op.
      `/api/services/salesforce/sObjects?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseSalesforceEnvelope<SfSObjectRow>(json, 'sObjects');
      return items.map((s) => ({
        value: s.name,
        // "Account" or "MyThing__c · custom" para distinguir
        label: s.custom ? `${s.label} · custom (${s.name})` : `${s.label} (${s.name})`,
      }));
    },
  },
  {
    id: 'recordTypeId',
    label: 'Record type',
    parentLocatorId: 'sObjectName',
    placeholder: '— select record type (optional) —',
    hint: 'Solo aplica a sObjects con multi-RT (Account, Opportunity, Case, Lead). Si solo hay master RT, dejar en blanco.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const sObject = parentValues.sObjectName;
      if (!sObject) return null;
      return (
        `/api/services/salesforce/recordTypes` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&sObject=${encodeURIComponent(sObject)}`
      );
    },
    parseResponse: (json) => {
      const items = parseSalesforceEnvelope<SfRecordTypeRow>(json, 'recordTypes');
      return items.map((r) => ({
        value: r.recordTypeId,
        label: r.defaultRecordTypeMapping ? `${r.name} · default` : r.name,
      }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un Salesforce field
// ──────────────────────────────────────────────────────────────────

interface SfFieldShape {
  name?:               unknown;
  label?:              unknown;
  type?:               unknown;
  nativeType?:         unknown;
  custom?:             unknown;
  calculated?:         unknown;
  nillable?:           unknown;
  createable?:         unknown;
  updateable?:         unknown;
  writable?:           unknown;
  picklistValues?:     unknown;
  referenceTo?:        unknown;
  relationshipName?:   unknown;
  restrictedPicklist?: unknown;
  description?:        unknown;
}

function isSalesforceField(value: unknown): value is SfFieldShape {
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

export function SalesforceFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isSalesforceField(field)) return null;

  const name             = String(field.name);
  const label            = String(field.label ?? name);
  const nativeRaw        = String(field.nativeType ?? '');
  const description      = typeof field.description === 'string' ? field.description : '';
  const isCustom         = Boolean(field.custom);
  const isCalculated     = Boolean(field.calculated);
  const isNillable       = field.nillable !== false;
  const isCreateable     = Boolean(field.createable);
  const isUpdateable     = Boolean(field.updateable);
  const isWritable       = Boolean(field.writable);
  const isRequired       = !isNillable && (isCreateable || isUpdateable);
  const optionsRaw       = Array.isArray(field.picklistValues) ? field.picklistValues : [];
  const referenceTo      = Array.isArray(field.referenceTo) ? field.referenceTo : [];
  const isPolymorphic    = referenceTo.length > 1;
  const restricted       = Boolean(field.restrictedPicklist);
  const nativeChip       = nativeRaw.startsWith('salesforce:')
    ? nativeRaw.slice('salesforce:'.length)
    : nativeRaw;

  const showOptions = optionsRaw.length > 0;
  const visibleOptions = optionsRaw.slice(0, 5);
  const restCount = optionsRaw.length - visibleOptions.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{label}</span>
        <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {name}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>

        {isCustom && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(120, 80, 200, 0.15)',
            color: '#5530a0',
          }}>
            custom
          </span>
        )}
        {isCalculated && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(220, 150, 0, 0.12)',
            color: '#a07020',
          }}>
            formula
          </span>
        )}
        {!isCalculated && !isWritable && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(180, 30, 30, 0.10)',
            color: '#8a1f1f',
          }}>
            read-only
          </span>
        )}
        {isRequired && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(200, 40, 40, 0.18)',
            color: '#a02020',
          }}>
            required
          </span>
        )}
        {isPolymorphic && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(20, 130, 110, 0.15)',
            color: '#1a5f50',
          }}>
            polymorphic
          </span>
        )}
        {restricted && optionsRaw.length > 0 && (
          <span style={{
            ...CHIP_BASE,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
          }}>
            restricted
          </span>
        )}
      </div>

      {description && (
        <div style={{ fontSize: 10, opacity: 0.7, fontStyle: 'italic' }}>
          {description}
        </div>
      )}

      {referenceTo.length > 0 && (
        <div style={{ fontSize: 10, opacity: 0.7 }}>
          → references:&nbsp;
          {referenceTo.map((ref, i) => (
            <span key={ref} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
              {ref}{i < referenceTo.length - 1 ? ', ' : ''}
            </span>
          ))}
        </div>
      )}

      {showOptions && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 10 }}>
          {visibleOptions.map((o) => {
            const opt = o as SalesforcePicklistValueDescriptor;
            const isInactive = opt.active === false;
            return (
              <span key={String(opt.value ?? Math.random())} style={{
                padding: '1px 5px',
                borderRadius: 3,
                background: isInactive ? 'rgba(100,100,100,0.08)' : 'rgba(0,0,0,0.04)',
                border: '1px solid rgba(0,0,0,0.08)',
                opacity: isInactive ? 0.5 : 1,
                textDecoration: isInactive ? 'line-through' : 'none',
              }}>
                {String(opt.label ?? opt.value ?? '')}
              </span>
            );
          })}
          {restCount > 0 && (
            <span style={{
              padding: '1px 5px',
              borderRadius: 3,
              opacity: 0.6,
            }}>
              +{restCount} more
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — picklist dropdown + JSON textarea + ref hint
// ──────────────────────────────────────────────────────────────────

const ENUM_NATIVE_TYPES = new Set(['salesforce:enumeration', 'salesforce:multipleEnums']);
const STRUCTURED_NATIVE_TYPES = new Set([
  'salesforce:json', 'salesforce:address', 'salesforce:geolocation',
]);
const REFERENCE_NATIVE_TYPES = new Set(['salesforce:reference']);

interface SfFieldWithOptions {
  picklistValues?: SalesforcePicklistValueDescriptor[];
  referenceTo?:    string[];
  relationshipName?: string;
}

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function SalesforceNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Picklist — dropdown desde snapshot.fields[].picklistValues
  if (ENUM_NATIVE_TYPES.has(nativeType)) {
    const fld = (serviceField as SfFieldWithOptions | undefined);
    // Filtra inactive — solo damos a elegir valores válidos hoy. Si user
    // tiene legacy bindings con valores inactive, se mantienen porque el
    // adapter no normaliza.
    const opts = (fld?.picklistValues ?? []).filter((o) => o.active !== false);
    const isMulti = nativeType === 'salesforce:multipleEnums';

    if (opts.length === 0) {
      return (
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="picklist value"
          style={INPUT_STYLE}
        />
      );
    }

    if (isMulti) {
      const selected = Array.isArray(value) ? value.map(String) : [];
      return (
        <select
          multiple
          value={selected}
          onChange={(e) => {
            const picks = Array.from(e.target.selectedOptions).map((o) => o.value);
            onChange(picks);
          }}
          style={{ ...INPUT_STYLE, minHeight: 60 }}
        >
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}{o.defaultValue ? ' · default' : ''}
            </option>
          ))}
        </select>
      );
    }

    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}{o.defaultValue ? ' · default' : ''}
          </option>
        ))}
      </select>
    );
  }

  // JSON textarea para structured types (json, address, geolocation)
  if (STRUCTURED_NATIVE_TYPES.has(nativeType)) {
    const initial = (() => {
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return value;
      try { return JSON.stringify(value, null, 2); }
      catch { return ''; }
    })();
    const placeholder =
      nativeType === 'salesforce:address'
        ? '{ "street": "...", "city": "...", "state": "...", "postalCode": "...", "country": "..." }'
        : nativeType === 'salesforce:geolocation'
        ? '{ "latitude": 37.7, "longitude": -122.4 }'
        : '{ "key": "value" }';
    return (
      <textarea
        value={initial}
        onChange={(e) => {
          const text = e.target.value;
          if (text.trim() === '') { onChange(null); return; }
          try { onChange(JSON.parse(text)); }
          catch { onChange(text); }
        }}
        placeholder={placeholder}
        rows={3}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Reference — text input + hint sobre target sObjects
  if (REFERENCE_NATIVE_TYPES.has(nativeType)) {
    const fld = (serviceField as SfFieldWithOptions | undefined);
    const targets = fld?.referenceTo ?? [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="record id (15 or 18 chars)"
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

  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 12.5 (10 rules)
// ──────────────────────────────────────────────────────────────────

const SALESFORCE_HANDSHAKE_OPS = new Set([
  'create', 'upsert', 'update', 'get', 'getAll', 'addNote', 'addComment',
]);

const SALESFORCE_SYSTEM_FIELDS = new Set([
  'sObjectName', 'recordTypeId', 'externalIdField', 'externalIdValue',
  'limit', 'returnAll', 'where', 'orderBy', 'title', 'body',
  'updateFields', 'additionalFields',
  // Continuation/paging
  'singlePage', 'nextRecordsUrl', 'soql',
  'useExactFieldNames',
  // Legacy resource-id keys (read fallback)
  'leadId', 'contactId', 'accountId', 'opportunityId', 'caseId', 'taskId',
  'attachmentId', 'userId', 'recordId', 'parentId', 'customObject', 'id',
]);

/** SOQL injection patterns — stems comunes de inyección. */
const SOQL_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
  /;/,            // Statement terminator
  /--/,           // SOQL line comment (en realidad SOQL no soporta comments — pero defensivo)
  /\/\*/,         // Block comment
  /\bDROP\b/i,
  /\bDELETE\b/i,
  /\bINSERT\b/i,
  /\bUPDATE\b/i,
  /\bUPSERT\b/i,
  /\bMERGE\b/i,
  /\bUNION\b/i,
];

/**
 * Salesforce required-field policy:
 *   `required` = nillable=false AND createable AND NOT defaultedOnCreate AND writable.
 *
 * Ojo: esto sobre-detecta cuando hay validation rules custom (los users
 * pueden marcar requerido un field via VR sin que nillable=false). Pero
 * sub-detectar siempre rompe el create (SF rechaza con REQUIRED_FIELD_MISSING).
 */
function getRequiredCreateFields(
  fields: ReadonlyArray<SalesforceFieldDescriptorType>,
): SalesforceFieldDescriptorType[] {
  return fields.filter((f) =>
    !f.nillable && f.createable && !f.defaultedOnCreate && f.writable,
  );
}

export function validateSalesforceBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!SALESFORCE_HANDSHAKE_OPS.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as SalesforceSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, SalesforceFieldDescriptorType>(
    fields.map((f) => [f.name, f]),
  );
  const recordTypes: ReadonlyArray<SalesforceRecordTypeDescriptor> = data?.recordTypes ?? [];
  const outbound = draft.outbound ?? [];
  const outboundFieldNames = new Set(outbound.map((b) => b.serviceField));
  const sObjectName = data?.sObjectName ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: Required fields (Salesforce-side nillable+createable) for create
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' && fields.length > 0) {
    const required = getRequiredCreateFields(fields);
    for (const reqField of required) {
      // Skip Id (always read-only) — defensive even though writable filter should catch
      if (reqField.name === 'Id') continue;
      if (!outboundFieldNames.has(reqField.name)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound',
          code:     'missing_required_outbound',
          message:
            `${draft.resource}:create requires outbound binding for '${reqField.name}' ` +
            `(${reqField.label}). Salesforce sObject '${sObjectName}' marks it as ` +
            `required (nillable=false, no default).`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: upsert needs externalIdField + externalIdValue bindings
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'upsert') {
    if (!outboundFieldNames.has('externalIdField')) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `${draft.resource}:upsert requires outbound binding for 'externalIdField' ` +
          `(the API name of the Salesforce External ID custom field, e.g. 'External_Id__c'). ` +
          `Salesforce upsert PATCHes /sobjects/${sObjectName}/{ExtIdField}/{value}.`,
      });
    }
    if (!outboundFieldNames.has('externalIdValue')) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `${draft.resource}:upsert requires outbound binding for 'externalIdValue' ` +
          `(the resolved value to match against externalIdField).`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Identity validation for update / get
  // ──────────────────────────────────────────────────────────────
  if ((draft.operation === 'update' || draft.operation === 'get')
      && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity ` +
        `(Salesforce record Id, 15 or 18 chars). Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Record type required when sObject has multi-RT
  // ──────────────────────────────────────────────────────────────
  if ((draft.operation === 'create' || draft.operation === 'upsert')
      && recordTypes.length >= 2) {
    const hasRtBinding = outboundFieldNames.has('recordTypeId');
    const hasRtSelected = !!data?.selectedRecordTypeId;
    if (!hasRtBinding && !hasRtSelected) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `sObject '${sObjectName}' has ${recordTypes.length} record types ` +
          `(${recordTypes.map((r) => r.developerName).join(', ')}). ` +
          `${draft.operation} without 'recordTypeId' binding will use the default RT — ` +
          `bind it explicitly via outbound or pick one in the locator chain.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Read-only field rejection (formula/calculated/!writable)
  // Salesforce returns INVALID_FIELD_FOR_INSERT_UPDATE at runtime.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SALESFORCE_SYSTEM_FIELDS.has(b.serviceField)) continue;
    const fld = fieldByName.get(b.serviceField);
    if (!fld) continue;  // drift covered by Rule 6
    if (fld.calculated) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' is a formula/roll-up (calculated=true). ` +
          `Salesforce computes it server-side — outbound bindings will be rejected ` +
          `with INVALID_FIELD_FOR_INSERT_UPDATE.`,
      });
      continue;
    }
    if (!fld.writable) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' is read-only (createable=${fld.createable}, ` +
          `updateable=${fld.updateable}). Bind via response instead, or pick a writable field.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Drift detection — outbound binding to unknown field
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (SALESFORCE_SYSTEM_FIELDS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of '${sObjectName}'. Schema may have drifted ` +
            `(custom field added/renamed) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: Picklist value membership (static value to picklist field)
  // Sólo cuando el field es restrictedPicklist=true; los no-restricted
  // aceptan custom values (limited inserts).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SALESFORCE_SYSTEM_FIELDS.has(b.serviceField)) continue;
    const fld = fieldByName.get(b.serviceField);
    if (!fld || !fld.picklistValues || fld.picklistValues.length === 0) continue;
    if (b.source.kind !== 'static') continue;
    if (!fld.restrictedPicklist) continue;  // unrestricted: SF acepta nuevos valores

    const allowed = new Set(
      fld.picklistValues.filter((o) => o.active !== false).map((o) => o.value),
    );
    const v = b.source.value;

    if (Array.isArray(v)) {
      const invalid = v.filter((x) => !allowed.has(String(x)));
      if (invalid.length > 0) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'type_mismatch',
          message:
            `Field '${b.serviceField}' is a restricted multipicklist. ` +
            `Allowed: [${[...allowed].slice(0, 5).join(', ')}` +
            `${allowed.size > 5 ? ', …' : ''}]. ` +
            `Static value contains invalid pick(s): [${invalid.map(String).join(', ')}].`,
        });
      }
      continue;
    }
    if (typeof v === 'string' && v.length > 0 && !allowed.has(v)) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Field '${b.serviceField}' is a restricted picklist. ` +
          `Allowed: [${[...allowed].slice(0, 5).join(', ')}` +
          `${allowed.size > 5 ? ', …' : ''}]. ` +
          `Static value '${v}' is not in the allowed set.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: SOQL injection check — where/orderBy with dangerous patterns
  // Salesforce SOQL no soporta semicolons / multiple statements, pero
  // protegemos contra patterns sospechosos que indican intent de abuse.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'getAll') {
    for (const b of outbound) {
      if (b.serviceField !== 'where' && b.serviceField !== 'orderBy') continue;
      if (b.source.kind !== 'static') continue;
      const v = b.source.value;
      if (typeof v !== 'string') continue;
      for (const pat of SOQL_DANGEROUS_PATTERNS) {
        if (pat.test(v)) {
          issues.push({
            severity: 'error',
            path:     `$.outbound.${b.serviceField}`,
            code:     'invalid_binding_source',
            message:
              `${b.serviceField} clause contains a forbidden SOQL pattern (matched ${pat.source}). ` +
              `Salesforce SOQL does not support multiple statements or DML keywords. ` +
              `Use only filtering/sorting expressions like \`Status = 'Open'\` or \`CreatedDate DESC\`.`,
          });
          break;
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 9: Polymorphic lookup hint (referenceTo.length > 1)
  // OwnerId (User|Group|Queue), WhoId (Lead|Contact), WhatId (any).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SALESFORCE_SYSTEM_FIELDS.has(b.serviceField)) continue;
    const fld = fieldByName.get(b.serviceField);
    if (!fld) continue;
    if (!Array.isArray(fld.referenceTo) || fld.referenceTo.length <= 1) continue;
    if (b.source.kind !== 'static') continue;
    issues.push({
      severity: 'warning',
      path:     `$.outbound.${b.serviceField}`,
      code:     'invalid_binding_source',
      message:
        `Field '${b.serviceField}' is a polymorphic lookup (target sObjects: ` +
        `${fld.referenceTo.join(' | ')}). The static value must be a record Id of ` +
        `the correct sObject — Salesforce resolves the type from the Id's key prefix. ` +
        `Mismatched types fail with INVALID_CROSS_REFERENCE_KEY.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 10: addNote/addComment require body binding
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'addNote' || draft.operation === 'addComment') {
    if (!outboundFieldNames.has('body')) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `${draft.resource}:${draft.operation} requires outbound binding for 'body' ` +
          `(the ${draft.operation === 'addNote' ? 'Note.Body' : 'CaseComment.CommentBody'} content).`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const salesforceUIAdapter: HandshakeUIAdapter = {
  service:     'salesforce',
  displayName: 'Salesforce',

  actionProfile(resource, operation) {
    const tpl = SALESFORCE_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'salesforce', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(SALESFORCE_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...SALESFORCE_RESOURCES];
  },

  locators:         salesforceLocators,
  FieldDescriptor:  SalesforceFieldDescriptor,
  NativeTypeConfig: SalesforceNativeTypeConfig,
  validateBody:     validateSalesforceBody,
};

registerUIAdapter(salesforceUIAdapter);
