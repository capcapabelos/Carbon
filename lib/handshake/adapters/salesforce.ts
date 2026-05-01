// lib/handshake/adapters/salesforce.ts
// ═══════════════════════════════════════════════════════════════════
// SalesforceHandshakeAdapter — Fase 12.3
// ═══════════════════════════════════════════════════════════════════
//
// Sexto servicio del paradigma handshake. Mayor superficie hasta ahora:
// 40 ops handshake-driven sobre 8 resources (lead, contact, account,
// opportunity, case, task, user, customObject). Pivote canónico: el
// CRM enterprise por excelencia, multi-org/multi-tenant, donde el
// schema es altamente dinámico (custom fields/objects/picklists/RT).
//
// Diseño multi-resource consolidado
// ──────────────────────────────────
// Single adapter file con switch por `resource:operation`. Razón:
// Salesforce REST API v59.0 unifica el shape de todos los sObjects
// sobre `/services/data/v59.0/sobjects/{Name}` — solo el name cambia.
// CustomObject es el único caller que pasa el sObject name dinámico
// (resto: hardcoded resource → sObject map).
//
// Decisiones críticas (Fase 12.0)
// ──────────────────────────────────
//   1. Custom objects from day 1 — share el shape de standard sObjects.
//   2. SOQL arbitrary query → governed (anti-injection), no aquí.
//   3. Bulk API 2.0 → post-MVP (Composite Batch alcanza para ≤25 ops).
//   4. Trigger polling → outside handshake (lib/triggers/adapters/).
//
// Generators de action profiles
// ──────────────────────────────
// `makeSObjectProfiles(resource, opts)` genera 4-6 ops base + addNote
// /addComment opt-in. Cubre 38 de las 40 ops; user (read-only directory)
// se declara aparte vía `makeReadOnlyProfiles`.
//
// Pagination cursor
// ──────────────────
// Composite `{n?: string, v: 'soql'}` JSON-encoded:
//   · SOQL list → `n` (nextRecordsUrl absoluto, ej. `/services/data/
//     v59.0/query/01g300000099VuOAAU-2000`)
// El pipeline solo ve un string opaco; el adapter encoda/decoda.
//
// Identity capture
// ──────────────────
// Salesforce CRUD response shapes:
//   · POST /sobjects/{N}      → `{id: '003xxx', success: true, errors: []}`
//   · PATCH /sobjects/{N}/{id} → 204 No Content
//   · GET  /sobjects/{N}/{id}  → `{Id: '003xxx', Name: 'Foo', attributes: {...}, ...fields}`
//   · GET  SOQL query          → `{records: [{Id: '...', attributes: {...}, ...}], totalSize: N, done: bool, nextRecordsUrl?: '...'}`
//
// parseResponse extrae:
//   · POST  → id → identity={externalId: id}
//   · PATCH → 204 vacío → identity null (Path C fallback request-side)
//   · GET   → Id → identity={externalId: Id}, fields = todo excepto attributes
//   · SOQL  → cada record igual al GET, attributes stripped
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  describeSObject,
  type SalesforceFieldInfo,
  type SalesforcePicklistValue,
  type SalesforceRecordTypeInfo,
  SALESFORCE_API_VERSION,
} from '@/lib/services/salesforce/schema';
import type {
  CanonicalDataType,
  Identity,
  SalesforceFieldDescriptor,
  SalesforcePicklistValueDescriptor,
  SalesforceRecordTypeDescriptor,
  SalesforceSchemaData,
  ServiceSchemaSnapshot,
} from '../types';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AdapterDiscoveryParams,
  type AssembleRequestInput,
  type HandshakeServiceAdapter,
  type NativeTypeMapping,
  type ParsedResponseItem,
} from './types';

const SF = 'salesforce:';

// ──────────────────────────────────────────────────────────────────
// Resource → sObject API name mapping (standard sObjects)
// ──────────────────────────────────────────────────────────────────

const RESOURCE_TO_SOBJECT: Record<string, string> = {
  lead:        'Lead',
  contact:     'Contact',
  account:     'Account',
  opportunity: 'Opportunity',
  case:        'Case',
  task:        'Task',
  user:        'User',
  // customObject: dynamic — caller provides sObjectName via discoverSchema params
};

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//     Bindeable como outbound con static/contextual sources.
//   · Data-cell (systemField=false) — los 17 types observables en SF
//     fields, con `:address`/`:geolocation` marcados read-only (compound
//     parents — sus subfields son writable separadamente).

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  { nativeType: `${SF}sObjectName`,      canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}recordTypeId`,     canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}externalIdField`,  canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}externalIdValue`,  canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}limit`,            canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${SF}returnAll`,        canonical: 'Boolean', writable: true, systemField: true },
  { nativeType: `${SF}where`,            canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}orderBy`,          canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}title`,            canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SF}body`,             canonical: 'Text',    writable: true, systemField: true },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${SF}string`,        canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${SF}textLong`,      canonical: 'Text',      writable: true,  systemField: false },
  { nativeType: `${SF}email`,         canonical: 'Email',     writable: true,  systemField: false },
  { nativeType: `${SF}url`,           canonical: 'URL',       writable: true,  systemField: false },
  { nativeType: `${SF}phone`,         canonical: 'Phone',     writable: true,  systemField: false },
  { nativeType: `${SF}bool`,          canonical: 'Boolean',   writable: true,  systemField: false },
  { nativeType: `${SF}number`,        canonical: 'Double',    writable: true,  systemField: false },
  { nativeType: `${SF}currency`,      canonical: 'Decimal',   writable: true,  systemField: false },
  { nativeType: `${SF}percent`,       canonical: 'Decimal',   writable: true,  systemField: false },
  { nativeType: `${SF}date`,          canonical: 'Date',      writable: true,  systemField: false },
  { nativeType: `${SF}datetime`,      canonical: 'Timestamp', writable: true,  systemField: false },
  { nativeType: `${SF}time`,          canonical: 'Time',      writable: true,  systemField: false },
  { nativeType: `${SF}enumeration`,   canonical: 'Enum',      writable: true,  systemField: false },
  { nativeType: `${SF}multipleEnums`, canonical: 'Array',     writable: true,  systemField: false },
  { nativeType: `${SF}reference`,     canonical: 'String',    writable: true,  systemField: false },
  // Compound parents — read-only at the parent level. Subfields como
  // BillingStreet/BillingCity (address) o Location__Latitude__s/Longitude__s
  // (geolocation) son writable separadamente como :string/:number.
  { nativeType: `${SF}address`,       canonical: 'Object',    writable: false, systemField: false },
  { nativeType: `${SF}geolocation`,   canonical: 'GeoPoint',  writable: false, systemField: false },
  { nativeType: `${SF}base64`,        canonical: 'Binary',    writable: true,  systemField: false },
  { nativeType: `${SF}json`,          canonical: 'Object',    writable: true,  systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Salesforce native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${SF}string`,
  Text:      `${SF}textLong`,
  Enum:      `${SF}enumeration`,
  Email:     `${SF}email`,
  URL:       `${SF}url`,
  Phone:     `${SF}phone`,
  UUID:      `${SF}string`,
  Boolean:   `${SF}bool`,
  Short:     `${SF}number`,
  Integer:   `${SF}number`,
  Long:      `${SF}number`,
  Float:     `${SF}number`,
  Double:    `${SF}number`,
  Decimal:   `${SF}currency`,    // user override a :number si non-monetary
  Date:      `${SF}date`,
  Time:      `${SF}time`,
  Timestamp: `${SF}datetime`,
  Object:    `${SF}json`,
  Array:     `${SF}multipleEnums`, // user puede pickear :json para arbitrary arrays
  GeoPoint:  `${SF}geolocation`,
  Binary:    `${SF}base64`,
  // Sin equivalente: Geohash, Geometry, Vector, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (40 ops via generators)
// ──────────────────────────────────────────────────────────────────

interface SObjectProfileOpts {
  hasUpsert:  boolean;
  hasNote:    boolean;
  hasComment: boolean;
}

function makeSObjectProfiles(
  resource: string,
  opts:     SObjectProfileOpts,
): Record<string, Omit<ActionProfile, 'service'>> {
  const profiles: Record<string, Omit<ActionProfile, 'service'>> = {
    [`${resource}:create`]: {
      resource, operation: 'create', contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    [`${resource}:update`]: {
      resource, operation: 'update', contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    [`${resource}:get`]: {
      resource, operation: 'get', contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    },
    [`${resource}:getAll`]: {
      resource, operation: 'getAll', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    },
  };
  if (opts.hasUpsert) {
    profiles[`${resource}:upsert`] = {
      resource, operation: 'upsert', contract: 'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    };
  }
  if (opts.hasNote) {
    profiles[`${resource}:addNote`] = {
      resource, operation: 'addNote', contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    };
  }
  if (opts.hasComment) {
    profiles[`${resource}:addComment`] = {
      resource, operation: 'addComment', contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    };
  }
  return profiles;
}

function makeReadOnlyProfiles(
  resource: string,
): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    [`${resource}:get`]: {
      resource, operation: 'get', contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    },
    [`${resource}:getAll`]: {
      resource, operation: 'getAll', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    },
  };
}

// 6+6+6+6+5+4+5+2 = 40 ops
const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeSObjectProfiles('lead',         { hasUpsert: true,  hasNote: true,  hasComment: false }),
  ...makeSObjectProfiles('contact',      { hasUpsert: true,  hasNote: true,  hasComment: false }),
  ...makeSObjectProfiles('account',      { hasUpsert: true,  hasNote: true,  hasComment: false }),
  ...makeSObjectProfiles('opportunity',  { hasUpsert: true,  hasNote: true,  hasComment: false }),
  ...makeSObjectProfiles('case',         { hasUpsert: false, hasNote: false, hasComment: true  }),
  ...makeSObjectProfiles('task',         { hasUpsert: false, hasNote: false, hasComment: false }),
  ...makeSObjectProfiles('customObject', { hasUpsert: true,  hasNote: false, hasComment: false }),
  ...makeReadOnlyProfiles('user'),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface SalesforceDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile (lead/contact/.../customObject). */
  resource:    string;
  /**
   * API name del sObject — ej. 'Lead', 'MyThing__c'. Para standard
   * resources puede omitirse (mapped from RESOURCE_TO_SOBJECT). Para
   * `customObject`, REQUIRED — no hay default.
   */
  sObjectName?: string;
  /** Optional — record type ID si user pickeó (multi-RT objects). */
  recordTypeId?: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${SF}string`,
  `${SF}textLong`,
  `${SF}email`,
  `${SF}url`,
  `${SF}phone`,
  `${SF}reference`,  // record IDs son strings
]);

function validateOutboundBindingForSalesforce(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('salesforce', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'salesforce', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

function fieldInfoToDescriptor(f: SalesforceFieldInfo): SalesforceFieldDescriptor {
  const picklistValues: SalesforcePicklistValueDescriptor[] | undefined =
    f.picklistValues?.map((p: SalesforcePicklistValue) => ({
      value:        p.value,
      label:        p.label,
      active:       p.active,
      defaultValue: p.defaultValue,
    }));

  return {
    name:               f.name,
    label:              f.label,
    type:               f.type,
    nativeType:         f.nativeType,
    custom:             f.custom,
    calculated:         f.calculated,
    nillable:           f.nillable,
    createable:         f.createable,
    updateable:         f.updateable,
    defaultedOnCreate:  f.defaultedOnCreate,
    writable:           f.writable,
    length:             f.length,
    precision:          f.precision,
    scale:              f.scale,
    ...(picklistValues && picklistValues.length > 0 ? { picklistValues } : {}),
    ...(f.referenceTo  && f.referenceTo.length > 0 ? { referenceTo: f.referenceTo } : {}),
    relationshipName:   f.relationshipName,
    restrictedPicklist: f.restrictedPicklist,
    description:        f.description,
  };
}

function recordTypeInfoToDescriptor(
  r: SalesforceRecordTypeInfo,
): SalesforceRecordTypeDescriptor {
  return {
    recordTypeId:             r.recordTypeId,
    name:                     r.name,
    developerName:            r.developerName,
    defaultRecordTypeMapping: r.defaultRecordTypeMapping,
  };
}

/**
 * Resuelve el sObject API name a partir del resource + opt sObjectName.
 * customObject REQUIERE sObjectName explícito.
 */
function resolveSObjectName(
  resource:        string,
  sObjectName?:    string,
): string {
  if (resource === 'customObject') {
    if (!sObjectName) {
      throw new Error(`salesforce: customObject requires explicit sObjectName`);
    }
    return sObjectName;
  }
  return sObjectName ?? RESOURCE_TO_SOBJECT[resource] ?? resource;
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {n?, v} para SOQL paging
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** SOQL `nextRecordsUrl` (ruta absoluta). */
  n?: string;
  /** API mode. Solo 'soql' por ahora; reservado para Bulk API 2.0 future. */
  v: 'soql';
  /** Service discriminator — Fase 25 fix lección 15.6 M.4 (cross-service cursor reuse defense). */
  s: 'salesforce';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'salesforce' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 'soql') return null;
    if (parsed.s !== 'salesforce') return null;  // reject cross-service cursor reuse
    return {
      v: 'soql',
      s: 'salesforce',
      n: typeof parsed.n === 'string' ? parsed.n : undefined,
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const salesforceHandshakeAdapter: HandshakeServiceAdapter<SalesforceSchemaData> = {
  service:     'salesforce',
  displayName: 'Salesforce',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<SalesforceSchemaData>> {
    const p = params as SalesforceDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('salesforce', 'missing resource');
    }

    let sObjectName: string;
    try {
      sObjectName = resolveSObjectName(p.resource, p.sObjectName);
    } catch (err) {
      throw new SchemaDiscoveryError('salesforce', (err as Error).message, err);
    }

    let desc;
    try {
      desc = await describeSObject(credentials, sObjectName);
    } catch (err) {
      throw new SchemaDiscoveryError('salesforce', (err as Error).message, err);
    }

    const recordTypes = desc.recordTypeInfos
      .filter((r) => !r.master && r.available)
      .map(recordTypeInfoToDescriptor);

    const serviceData: SalesforceSchemaData = {
      resource:      p.resource,
      sObjectName:   desc.name,
      sObjectLabel:  desc.label,
      sObjectCustom: desc.custom,
      fields:        desc.fields.map(fieldInfoToDescriptor),
      ...(recordTypes.length >= 2 ? { recordTypes } : {}),
      ...(p.recordTypeId ? { selectedRecordTypeId: p.recordTypeId } : {}),
    };

    return {
      service: 'salesforce',
      version: SALESFORCE_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('salesforce', resource, operation);
    return { service: 'salesforce', ...profile };
  },

  nativeTypeToCanonical(nativeType: string): CanonicalDataType | null {
    return NATIVE_BY_KEY.get(nativeType)?.canonical ?? null;
  },

  canonicalToNativeType(canonical: CanonicalDataType): string | null {
    return CANONICAL_TO_NATIVE[canonical] ?? null;
  },

  isWritable(nativeType: string): boolean {
    return NATIVE_BY_KEY.get(nativeType)?.writable ?? false;
  },

  nativeTypes(): NativeTypeMapping[] {
    return NATIVE_TYPE_CATALOG.map((m) => ({ ...m }));
  },

  // ── Execution-time ─────────────────────────────────────────────

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForSalesforce(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as SalesforceSchemaData | undefined;
    const sObjectName = data?.sObjectName
      ?? resolveSObjectName(profile.resource, undefined);

    switch (profile.operation) {
      case 'create':     return assembleCreate(profile, resolvedOutbound, sObjectName, data);
      case 'upsert':     return assembleUpsert(profile, resolvedOutbound, sObjectName, data);
      case 'update':     return assembleUpdate(profile, identity, resolvedOutbound, sObjectName);
      case 'get':        return assembleGet(profile, identity, sObjectName);
      case 'getAll':     return assembleGetAll(profile, resolvedOutbound, sObjectName, data, continuationToken);
      case 'addNote':    return assembleAddNote(identity, resolvedOutbound);
      case 'addComment': return assembleAddComment(identity, resolvedOutbound);
      default:
        throw new UnsupportedOperationError('salesforce', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────
  //
  // Strip envelope { success, data } y dispatch por shape:
  //   create  → {id, success, errors}        → identity={externalId: id}
  //   update  → {deleted: true} (204 wrap) o body vacío → identity null (Path C)
  //   upsert  → {id, success, ...}            → identity={externalId: id}
  //   get     → {Id, Name, attributes, ...}   → fields spread, attrs stripped
  //   getAll  → {records: [...], totalSize, done, nextRecordsUrl?} → array
  //   addNote/addComment → {id, success, ...} → externalId=Note/CaseComment id

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    // Envelope detection: el executor wrappea `{success: true, data: <body>}`.
    // OJO — Salesforce CRUD bodies también tienen `success` como flag interno
    // (`{id, success, errors[]}`), así que requerimos AMBOS keys para detectar
    // el envelope (sin `data`, asumimos que ya es el body crudo).
    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    if (profile.batchInbound) {
      // SOQL response: {records: [...], totalSize, done, nextRecordsUrl?}
      const records = Array.isArray(inner)
        ? inner
        : Array.isArray((inner as { records?: unknown[] })?.records)
          ? (inner as { records: unknown[] }).records
          : [];
      return records.map((rec) => parseSoqlRecord(rec));
    }

    // Single-item dispatch by operation
    switch (profile.operation) {
      case 'create':
      case 'upsert':
      case 'addNote':
      case 'addComment':
        return [parseCreateResponse(inner)];
      case 'update':
        return [parseUpdateResponse(inner)];
      case 'get':
        return [parseSoqlRecord(inner)];
      default:
        return [];
    }
  },

  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    // Mismo guard que parseResponse — `success` solo no implica envelope.
    const isEnvelope = 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    const nextUrl = inner?.nextRecordsUrl;
    if (typeof nextUrl === 'string' && nextUrl.length > 0) {
      return encodeCursor({ n: nextUrl, v: 'soql' });
    }
    // Salesforce SOQL: si done=true y no nextRecordsUrl, fin de paging.
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'sObjectName', 'recordTypeId', 'externalIdField', 'externalIdValue',
  'limit', 'returnAll', 'where', 'orderBy', 'title', 'body',
]);

/**
 * Separa systemFields (params del request) del body real (campos del
 * sObject). El body se manda al executor como `additionalFields`
 * (o `updateFields` para update) — Fase 12.4 lo consume sin case-mangle.
 */
function partitionBody(
  resolvedOutbound: Record<string, unknown>,
): { body: Record<string, unknown>; system: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  const system: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) {
      system[key] = value;
    } else {
      body[key] = value;
    }
  }
  return { body, system };
}

/**
 * `create` — POST /sobjects/{Name}.
 *
 * Shape:
 *   {
 *     sObjectName,                 // executor uses for path
 *     additionalFields: { ...body }, // exact field names (no case mangle)
 *     recordTypeId?: string,       // del system OR snapshot.selectedRecordTypeId
 *     useExactFieldNames: true,    // signals Fase 12.4 executor to skip mangle
 *   }
 *
 * Para customObject, sObjectName proviene del snapshot (snapshot tiene
 * sObjectName: 'MyThing__c'). Mantenemos compat con el legacy field
 * `customObject` para que executor pre-12.4 no rompa.
 */
function assembleCreate(
  profile:          ActionProfile,
  resolvedOutbound: Record<string, unknown>,
  sObjectName:      string,
  data:             SalesforceSchemaData | undefined,
): Record<string, unknown> {
  const { body, system } = partitionBody(resolvedOutbound);

  const recordTypeId =
    typeof system.recordTypeId === 'string'
      ? system.recordTypeId
      : data?.selectedRecordTypeId;
  if (recordTypeId) {
    body.RecordTypeId = recordTypeId;
  }

  const params: Record<string, unknown> = {
    sObjectName,
    useExactFieldNames: true,
  };

  if (profile.resource === 'customObject') {
    params.customObject = sObjectName;  // legacy executor key
  }

  if (Object.keys(body).length > 0) {
    params.additionalFields = body;
  }
  return params;
}

/**
 * `upsert` — PATCH /sobjects/{Name}/{ExternalIdField}/{externalIdValue}.
 *
 * El executor de Fase 12.4 usa externalIdField + externalIdValue para
 * construir la URL. Body = additionalFields. Si externalIdValue es null/
 * empty Salesforce intenta create.
 *
 * El identity de upsert es fieldMatch — el pipeline resuelve mergeKeys
 * a {externalIdField, externalIdValue} antes de llamar assembleRequest.
 * Para fwd-compat, el adapter también lee externalIdField/Value desde
 * resolvedOutbound (cuando user los pasa via static binding).
 */
function assembleUpsert(
  profile:          ActionProfile,
  resolvedOutbound: Record<string, unknown>,
  sObjectName:      string,
  data:             SalesforceSchemaData | undefined,
): Record<string, unknown> {
  const { body, system } = partitionBody(resolvedOutbound);

  const externalIdField = typeof system.externalIdField === 'string'
    ? system.externalIdField
    : undefined;
  const externalIdValue = system.externalIdValue;

  if (!externalIdField) {
    throw new Error(
      `salesforce upsert: requires 'externalIdField' (the API name of the External ID custom field) ` +
      `in outbound bindings. Salesforce upsert PATCHes /sobjects/${sObjectName}/{ExtIdField}/{value}.`,
    );
  }
  if (externalIdValue === undefined || externalIdValue === null || externalIdValue === '') {
    throw new Error(
      `salesforce upsert: 'externalIdValue' is required (resolved value for '${externalIdField}').`,
    );
  }

  const recordTypeId =
    typeof system.recordTypeId === 'string'
      ? system.recordTypeId
      : data?.selectedRecordTypeId;
  if (recordTypeId) {
    body.RecordTypeId = recordTypeId;
  }

  const params: Record<string, unknown> = {
    sObjectName,
    externalIdField,
    externalIdValue,
    useExactFieldNames: true,
  };

  if (profile.resource === 'customObject') {
    params.customObject = sObjectName;
  }

  if (Object.keys(body).length > 0) {
    params.additionalFields = body;
  }
  return params;
}

/**
 * `update` — PATCH /sobjects/{Name}/{recordId}.
 *
 * Identity required (externalId). Body = updateFields (executor key
 * convention preserved from legacy).
 */
function assembleUpdate(
  profile:          ActionProfile,
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  sObjectName:      string,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `salesforce update requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`salesforce update: identity.value is empty`);
  }

  const { body, system } = partitionBody(resolvedOutbound);

  if (typeof system.recordTypeId === 'string') {
    body.RecordTypeId = system.recordTypeId;
  }

  const params: Record<string, unknown> = {
    sObjectName,
    recordId,
    useExactFieldNames: true,
  };

  if (profile.resource === 'customObject') {
    params.customObject = sObjectName;
  }

  if (Object.keys(body).length > 0) {
    params.updateFields = body;
  }
  return params;
}

/**
 * `get` — GET /sobjects/{Name}/{recordId}.
 *
 * Identity required (externalId). Sin body — solo params del path.
 */
function assembleGet(
  profile:     ActionProfile,
  identity:    AssembleRequestInput['identity'],
  sObjectName: string,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `salesforce get requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`salesforce get: identity.value is empty`);
  }

  const params: Record<string, unknown> = {
    sObjectName,
    recordId,
  };

  if (profile.resource === 'customObject') {
    params.customObject = sObjectName;
  }
  return params;
}

/**
 * `getAll` — SOQL `SELECT FIELDS(ALL) FROM {Name} [WHERE ...] [ORDER BY ...] LIMIT N`.
 *
 * El adapter genera el SOQL completo (no le pasamos solo `where` al
 * executor). Razones:
 *   1. Single source of truth — el shape del SOQL vive aquí.
 *   2. Validation oportuna — podemos rechazar identifiers inválidos.
 *   3. Continuation via nextRecordsUrl bypasses query construction
 *      (executor solo hace GET nextUrl).
 *
 * `where` y `orderBy` vienen como strings opacos del user — esperamos
 * SOQL syntax válido. Validation Fase 12.5 (UI rechazará patterns
 * peligrosos como punto-coma).
 *
 * `singlePage:true` señala al executor que el pipeline maneja paging
 * externamente vía continuationToken.
 */
function assembleGetAll(
  _profile:           ActionProfile,
  resolvedOutbound:  Record<string, unknown>,
  sObjectName:       string,
  _data:             SalesforceSchemaData | undefined,
  continuationToken: string | undefined,
): Record<string, unknown> {
  // Continuation: skip SOQL construction, executor uses nextRecordsUrl.
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'soql' && cursor.n) {
      return {
        sObjectName,
        nextRecordsUrl: cursor.n,
        singlePage:     true,
      };
    }
  }

  const limit = typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 100;
  const where = typeof resolvedOutbound.where === 'string' && resolvedOutbound.where.trim()
    ? resolvedOutbound.where.trim()
    : undefined;
  const orderBy = typeof resolvedOutbound.orderBy === 'string' && resolvedOutbound.orderBy.trim()
    ? resolvedOutbound.orderBy.trim()
    : undefined;

  let soql = `SELECT FIELDS(ALL) FROM ${sObjectName}`;
  if (where)   soql += ` WHERE ${where}`;
  if (orderBy) soql += ` ORDER BY ${orderBy}`;
  soql += ` LIMIT ${limit}`;

  return {
    sObjectName,
    soql,
    limit,
    singlePage: true,
  };
}

/** `addNote` — POST /sobjects/Note con ParentId={recordId}. */
function assembleAddNote(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `salesforce addNote requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const parentId = String(identity.value ?? '');
  if (!parentId) {
    throw new Error(`salesforce addNote: identity.value (parentId) is empty`);
  }

  const title = typeof resolvedOutbound.title === 'string' ? resolvedOutbound.title : 'Note';
  const body  = typeof resolvedOutbound.body  === 'string' ? resolvedOutbound.body  : '';

  return {
    sObjectName: 'Note',
    parentId,
    title,
    body,
  };
}

/** `addComment` — POST /sobjects/CaseComment con ParentId={caseId}. */
function assembleAddComment(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `salesforce addComment requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const parentId = String(identity.value ?? '');
  if (!parentId) {
    throw new Error(`salesforce addComment: identity.value (caseId) is empty`);
  }

  const body = typeof resolvedOutbound.body === 'string' ? resolvedOutbound.body : '';

  return {
    sObjectName: 'CaseComment',
    parentId,
    body,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parser para SOQL records y GET responses. Salesforce devuelve el ID
 * como `Id` (capital I). Los `attributes` (type + url meta) se strippean
 * — no son fields user-facing.
 */
function parseSoqlRecord(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown> & { Id?: unknown; attributes?: unknown };

  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(r)) {
    if (key === 'attributes') continue;
    fields[key] = value;
  }

  const id = r.Id;
  return {
    fields,
    identity: id != null ? { externalId: String(id) } : null,
    raw: rec,
  };
}

/**
 * Parser para CRUD POST responses: `{id, success, errors[]}` (lowercase
 * `id` en POST, distinto de SOQL `Id`).
 */
function parseCreateResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { id?: unknown; success?: boolean; errors?: unknown[] };
  const id = r.id;
  const fields: Record<string, unknown> = {};
  if (id != null) fields.id = String(id);
  if (typeof r.success === 'boolean') fields.success = r.success;
  return {
    fields,
    identity: id != null ? { externalId: String(id) } : null,
    raw: rec,
  };
}

/**
 * Parser para PATCH/DELETE responses. PATCH /sobjects/{N}/{id} devuelve
 * 204 No Content; el executor wrappea en `{deleted: true}` para DELETE
 * pero PATCH sin body queda como objeto vacío. En ambos casos no hay
 * identity nuevo a capturar — el pipeline preserva el identity del
 * request (Path C — request-side identity fallback).
 *
 * Si el response trae body (raro pero posible si SF devuelve algo),
 * preservamos los fields para audit pero NO capturamos identity desde
 * ahí — el request-side gana.
 */
function parseUpdateResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;
  const fields: Record<string, unknown> = { ...r };
  return {
    fields,
    identity: null,
    raw: rec,
  };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function salesforceIdentityKindFor(
  resource: string,
  operation: string,
): Identity['kind'] {
  return salesforceHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(salesforceHandshakeAdapter);
