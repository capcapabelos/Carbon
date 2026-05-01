// lib/handshake/adapters/microsoftDynamics.ts
// ═══════════════════════════════════════════════════════════════════
// MicrosoftDynamicsHandshakeAdapter — Fase 13.3
// ═══════════════════════════════════════════════════════════════════
//
// Séptimo servicio del paradigma handshake. Scope baseline cerrado:
// 4 ops handshake-driven sobre 1 resource (account). Pivote canónico:
// el segundo CRM enterprise + integración con Office 365 / Power
// Platform. Multi-org/multi-tenant via Azure AD.
//
// Decisiones críticas (Fase 13.0)
// ──────────────────────────────────
//   1. Scope = solo `account` × 4 ops (create/update/get/getAll). Otros
//      resources (contact/lead/opportunity/customEntity) → Fase 14+.
//   2. Money type = `:money` con currency dual (no degrada a :decimal).
//   3. Composite address = flat (cada subfield = binding independiente).
//      Mismo modelo que Salesforce — UI agrupa visualmente sin tocar
//      el data model.
//   4. Upsert via alternate keys → Fase 14+ (executor legacy no lo
//      soportaba; introducirlo bien require alternate-key discovery).
//   5. FetchXML → Fase 14+ (OData filter alcanza para el 95%).
//
// Pagination cursor
// ──────────────────
// Composite `{n?: string, v: 'odata'}` JSON-encoded:
//   · OData paged query → `n` (`@odata.nextLink` absoluto).
//
// Identity capture
// ──────────────────
// Dataverse CRUD response shapes:
//   · POST /accounts                 → 201/200 con body completo
//     `{accountid: 'guid', name, ..., @odata.etag}` cuando header
//     `Prefer: return=representation` está set (executor lo hace por
//     default).
//   · PATCH /accounts({guid})        → 204 No Content (Path C fallback).
//   · GET /accounts({guid})          → `{accountid, name, attributes...}`.
//   · GET /accounts (collection)     → `{value: [...records], '@odata.nextLink'?}`.
//
// parseResponse normaliza:
//   · POST/GET: extrae `accountid` (o `<entity>id`) → identity.externalId.
//     Strippea `@odata.context`, `@odata.etag`, `@odata.editLink`.
//     Promueve `_<lookup>_value` keys a `<lookup>` (matchea read shape
//     con la binding key del wizard).
//   · PATCH: 204 wrap → identity null (Path C — pipeline preserva
//     identity del request).
//
// Lookup writes (@odata.bind syntax)
// ──────────────────────────────────
// Dataverse exige sintaxis especial para escribir lookups:
//   POST/PATCH body: { 'primarycontactid@odata.bind': '/contacts(guid)' }
// NO `primarycontactid: guid` (eso falla con error de tipo).
//
// `assembleRequest` detecta attributes con `attributeType=Lookup|Customer|
// Owner` y emite el `@odata.bind` con el target plural (derivado por
// pluralizer simple — works para 99% de casos standard + custom).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  describeEntity,
  type DataverseAttributeInfo,
  type DataverseOptionValue,
  DATAVERSE_API_VERSION,
} from '@/lib/services/microsoftDynamics/schema';
import type {
  CanonicalDataType,
  DynamicsAttributeDescriptor,
  DynamicsOptionValueDescriptor,
  DynamicsSchemaData,
  Identity,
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

const DV = 'dynamics:';

// ──────────────────────────────────────────────────────────────────
// Resource → entity logical name (Fase 13 baseline: solo account)
// ──────────────────────────────────────────────────────────────────

const RESOURCE_TO_ENTITY: Record<string, string> = {
  account: 'account',
};

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//   · Data-cell (systemField=false) — los 14 types observables en
//     Dataverse attributes con `:guid`/`:binary` marcados read-only
//     (system-managed o file blobs).

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  { nativeType: `${DV}entitySetName`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${DV}select`,        canonical: 'Array',   writable: true, systemField: true },
  { nativeType: `${DV}filter`,        canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${DV}orderBy`,       canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${DV}limit`,         canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${DV}returnAll`,     canonical: 'Boolean', writable: true, systemField: true },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${DV}string`,        canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${DV}textLong`,      canonical: 'Text',      writable: true,  systemField: false },
  { nativeType: `${DV}email`,         canonical: 'Email',     writable: true,  systemField: false },
  { nativeType: `${DV}url`,           canonical: 'URL',       writable: true,  systemField: false },
  { nativeType: `${DV}phone`,         canonical: 'Phone',     writable: true,  systemField: false },
  { nativeType: `${DV}integer`,       canonical: 'Integer',   writable: true,  systemField: false },
  { nativeType: `${DV}decimal`,       canonical: 'Decimal',   writable: true,  systemField: false },
  { nativeType: `${DV}double`,        canonical: 'Double',    writable: true,  systemField: false },
  { nativeType: `${DV}money`,         canonical: 'Decimal',   writable: true,  systemField: false },
  { nativeType: `${DV}boolean`,       canonical: 'Boolean',   writable: true,  systemField: false },
  { nativeType: `${DV}date`,          canonical: 'Date',      writable: true,  systemField: false },
  { nativeType: `${DV}datetime`,      canonical: 'Timestamp', writable: true,  systemField: false },
  { nativeType: `${DV}enumeration`,   canonical: 'Enum',      writable: true,  systemField: false },
  { nativeType: `${DV}multipleEnums`, canonical: 'Array',     writable: true,  systemField: false },
  { nativeType: `${DV}lookup`,        canonical: 'String',    writable: true,  systemField: false },
  // GUID = system-assigned IDs. Read-only en outbound (user no asigna IDs en Dynamics).
  { nativeType: `${DV}guid`,          canonical: 'UUID',      writable: false, systemField: false },
  // Binary = files/images. Read-only en este Fase (upload requeriría multipart).
  { nativeType: `${DV}binary`,        canonical: 'Binary',    writable: false, systemField: false },
  { nativeType: `${DV}json`,          canonical: 'Object',    writable: true,  systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Dynamics native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${DV}string`,
  Text:      `${DV}textLong`,
  Email:     `${DV}email`,
  URL:       `${DV}url`,
  Phone:     `${DV}phone`,
  UUID:      `${DV}guid`,
  Boolean:   `${DV}boolean`,
  Short:     `${DV}integer`,
  Integer:   `${DV}integer`,
  Long:      `${DV}integer`,
  Float:     `${DV}double`,
  Double:    `${DV}double`,
  Decimal:   `${DV}money`,        // user override a :decimal si non-monetary
  Date:      `${DV}date`,
  Timestamp: `${DV}datetime`,
  Enum:      `${DV}enumeration`,
  Array:     `${DV}multipleEnums`,
  Object:    `${DV}json`,
  Binary:    `${DV}binary`,
  // Sin equivalente: Time, GeoPoint, Geohash, Geometry, Vector, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops via generator)
// ──────────────────────────────────────────────────────────────────

function makeAccountProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'account:create': {
      resource: 'account', operation: 'create', contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    'account:update': {
      resource: 'account', operation: 'update', contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    'account:get': {
      resource: 'account', operation: 'get', contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    },
    'account:getAll': {
      resource: 'account', operation: 'getAll', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    },
  };
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeAccountProfiles(),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface DynamicsDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — Fase 13 baseline: 'account'. */
  resource:           string;
  /**
   * Logical name del entity. Para standard resources puede omitirse
   * (mapped from RESOURCE_TO_ENTITY). Override permitido para custom
   * subtypes — ej. resource='account' + entityLogicalName='new_account_subtype'.
   */
  entityLogicalName?: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${DV}string`,
  `${DV}textLong`,
  `${DV}email`,
  `${DV}url`,
  `${DV}phone`,
  `${DV}lookup`,  // GUIDs son strings
  `${DV}guid`,
]);

function validateOutboundBindingForDynamics(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('microsoftdynamicscrm', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'microsoftdynamicscrm', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

function attributeInfoToDescriptor(a: DataverseAttributeInfo): DynamicsAttributeDescriptor {
  const options: DynamicsOptionValueDescriptor[] | undefined =
    a.options?.map((o: DataverseOptionValue) => ({
      value: o.value,
      label: o.label,
      ...(o.color ? { color: o.color } : {}),
    }));

  return {
    logicalName:        a.logicalName,
    displayName:        a.displayName,
    attributeType:      a.attributeType,
    attributeTypeName:  a.attributeTypeName,
    nativeType:         a.nativeType,
    isCustom:           a.isCustom,
    isLogical:          a.isLogical,
    isValidForCreate:   a.isValidForCreate,
    isValidForUpdate:   a.isValidForUpdate,
    isValidForRead:     a.isValidForRead,
    writable:           a.writable,
    requiredLevel:      a.requiredLevel,
    format:             a.format,
    dateTimeBehavior:   a.dateTimeBehavior,
    maxLength:          a.maxLength,
    precision:          a.precision,
    ...(options && options.length > 0 ? { options } : {}),
    ...(a.targets && a.targets.length > 0 ? { targets: a.targets } : {}),
    description:        a.description,
  };
}

function resolveEntityLogicalName(
  resource:           string,
  entityLogicalName?: string,
): string {
  return entityLogicalName ?? RESOURCE_TO_ENTITY[resource] ?? resource;
}

/**
 * Pluralizer simple para resolver targets de lookups → entitySetName.
 * Cubre 99% de casos standard (account→accounts, contact→contacts,
 * opportunity→opportunities) + custom (new_project→new_projects).
 *
 * Edge cases que NO cubre (~1%):
 *   · entities con plural irregular (rare en Dataverse — la mayoría
 *     usan ES/IES/S simple).
 *
 * Para edge cases, Fase 14+ podría introducir un map override en
 * el snapshot.
 */
function pluralize(logicalName: string): string {
  if (!logicalName) return logicalName;
  if (logicalName.endsWith('y') && logicalName.length > 1
      && !'aeiou'.includes(logicalName[logicalName.length - 2]!)) {
    return logicalName.slice(0, -1) + 'ies';
  }
  if (logicalName.endsWith('s') || logicalName.endsWith('x')
      || logicalName.endsWith('ch') || logicalName.endsWith('sh')) {
    return logicalName + 'es';
  }
  return logicalName + 's';
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {n?, v} para OData paging
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** OData `@odata.nextLink` (URL absoluto). */
  n?: string;
  v: 'odata';
  /** Service discriminator — Fase 25 fix lección 15.6 M.4 (cross-service cursor reuse defense). */
  s: 'dynamics';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'dynamics' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 'odata') return null;
    if (parsed.s !== 'dynamics') return null;  // reject cross-service cursor reuse
    return {
      v: 'odata',
      s: 'dynamics',
      n: typeof parsed.n === 'string' ? parsed.n : undefined,
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const microsoftDynamicsHandshakeAdapter: HandshakeServiceAdapter<DynamicsSchemaData> = {
  service:     'microsoftdynamicscrm',
  displayName: 'Microsoft Dynamics 365',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<DynamicsSchemaData>> {
    const p = params as DynamicsDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('microsoftdynamicscrm', 'missing resource');
    }

    const entityLogicalName = resolveEntityLogicalName(p.resource, p.entityLogicalName);

    let desc;
    try {
      desc = await describeEntity(credentials, entityLogicalName);
    } catch (err) {
      throw new SchemaDiscoveryError('microsoftdynamicscrm', (err as Error).message, err);
    }

    const serviceData: DynamicsSchemaData = {
      resource:             p.resource,
      entityLogicalName:    desc.entity.logicalName,
      entitySetName:        desc.entity.entitySetName,
      entityLabel:          desc.entity.displayName,
      isCustomEntity:       desc.entity.isCustomEntity,
      primaryIdAttribute:   desc.entity.primaryIdAttribute,
      primaryNameAttribute: desc.entity.primaryNameAttribute,
      attributes:           desc.attributes.map(attributeInfoToDescriptor),
    };

    return {
      service: 'microsoftdynamicscrm',
      version: DATAVERSE_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('microsoftdynamicscrm', resource, operation);
    }
    return { service: 'microsoftdynamicscrm', ...profile };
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
        validateOutboundBindingForDynamics(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as DynamicsSchemaData | undefined;
    const entitySetName = data?.entitySetName ?? pluralize(
      resolveEntityLogicalName(profile.resource, undefined),
    );
    const attrsByName = new Map<string, DynamicsAttributeDescriptor>(
      (data?.attributes ?? []).map((a) => [a.logicalName, a]),
    );

    switch (profile.operation) {
      case 'create': return assembleCreate(resolvedOutbound, entitySetName, attrsByName);
      case 'update': return assembleUpdate(identity, resolvedOutbound, entitySetName, attrsByName);
      case 'get':    return assembleGet(identity, resolvedOutbound, entitySetName);
      case 'getAll': return assembleGetAll(resolvedOutbound, entitySetName, continuationToken);
      default:
        throw new UnsupportedOperationError('microsoftdynamicscrm', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    // Envelope detection: requiere AMBOS `success` Y `data` keys (mismo
    // guard que Salesforce — Dataverse bodies pueden tener flags propios).
    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    const data = (profile as any)?._snapshotData as DynamicsSchemaData | undefined;
    const primaryId = data?.primaryIdAttribute;

    if (profile.batchInbound) {
      const items = Array.isArray(inner)
        ? inner
        : Array.isArray((inner as { value?: unknown[] })?.value)
          ? (inner as { value: unknown[] }).value
          : [];
      return items.map((rec) => parseDataverseRecord(rec, primaryId));
    }

    switch (profile.operation) {
      case 'create':
      case 'get':
        return [parseDataverseRecord(inner, primaryId)];
      case 'update':
        return [parseUpdateResponse(inner)];
      default:
        return [];
    }
  },

  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    const isEnvelope = 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    const nextLink = inner?.['@odata.nextLink'];
    if (typeof nextLink === 'string' && nextLink.length > 0) {
      return encodeCursor({ n: nextLink, v: 'odata' });
    }
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'entitySetName', 'limit', 'returnAll', 'select', 'filter', 'orderBy',
]);

/**
 * Separa systemFields (params del request) del body real (atributos
 * del entity). Para el body, detecta lookup attributes y emite
 * `@odata.bind` en lugar del field directo.
 */
function partitionAndEncodeBody(
  resolvedOutbound: Record<string, unknown>,
  attrsByName:      Map<string, DynamicsAttributeDescriptor>,
): { body: Record<string, unknown>; system: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  const system: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) {
      system[key] = value;
      continue;
    }

    // Lookup detection: si el attribute es Lookup/Customer/Owner y el
    // value es un GUID string, emitimos @odata.bind syntax.
    const attr = attrsByName.get(key);
    const isLookup = attr && (
      attr.attributeType === 'Lookup'
      || attr.attributeType === 'Customer'
      || attr.attributeType === 'Owner'
    );

    if (isLookup && typeof value === 'string' && value.length > 0) {
      const targets = attr.targets ?? [];
      // Para polymorphic (multi-target), usamos el primero como default.
      // El UI Fase 13.5 advierte sobre el riesgo (warning).
      const target = targets[0];
      if (target) {
        const targetSet = pluralize(target);
        body[`${key}@odata.bind`] = `/${targetSet}(${value})`;
        continue;
      }
    }

    body[key] = value;
  }

  return { body, system };
}

/**
 * `create` — POST /<entitySetName>.
 *
 * Shape:
 *   { entitySetName, useExactFieldNames: true, body: {...attributes}, returnRepresentation: true }
 *
 * `returnRepresentation: true` señala al executor que set `Prefer:
 * return=representation` header — sin esto, POST devuelve solo
 * `OData-EntityId` en headers, no el body completo.
 */
function assembleCreate(
  resolvedOutbound: Record<string, unknown>,
  entitySetName:    string,
  attrsByName:      Map<string, DynamicsAttributeDescriptor>,
): Record<string, unknown> {
  const { body } = partitionAndEncodeBody(resolvedOutbound, attrsByName);

  const params: Record<string, unknown> = {
    entitySetName,
    useExactFieldNames:   true,
    returnRepresentation: true,
  };

  if (Object.keys(body).length > 0) {
    params.body = body;
  }
  return params;
}

/**
 * `update` — PATCH /<entitySetName>(guid).
 *
 * Identity required (externalId = the GUID).
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  entitySetName:    string,
  attrsByName:      Map<string, DynamicsAttributeDescriptor>,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `microsoftdynamicscrm update requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`microsoftdynamicscrm update: identity.value is empty`);
  }

  const { body } = partitionAndEncodeBody(resolvedOutbound, attrsByName);

  const params: Record<string, unknown> = {
    entitySetName,
    recordId,
    useExactFieldNames: true,
  };

  if (Object.keys(body).length > 0) {
    params.body = body;
  }
  return params;
}

/**
 * `get` — GET /<entitySetName>(guid)?$select=...
 */
function assembleGet(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  entitySetName:    string,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `microsoftdynamicscrm get requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`microsoftdynamicscrm get: identity.value is empty`);
  }

  const params: Record<string, unknown> = {
    entitySetName,
    recordId,
  };

  // Optional projection — `select` viene como Array (canonical) o string
  // (legacy). Aceptamos ambos.
  const select = resolvedOutbound.select;
  if (Array.isArray(select) && select.length > 0) {
    params.select = select.map(String);
  } else if (typeof select === 'string' && select.trim()) {
    params.select = select.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return params;
}

/**
 * `getAll` — GET /<entitySetName>?$select=...&$filter=...&$orderby=...&$top=N
 *
 * `singlePage:true` señaliza al executor que el pipeline maneja
 * pagination externamente vía continuationToken.
 *
 * Continuation: si hay token, usamos `nextLink` directo (skipea SOQL/
 * URL build — Dataverse devuelve URL absoluto listo para GET).
 */
function assembleGetAll(
  resolvedOutbound:  Record<string, unknown>,
  entitySetName:     string,
  continuationToken: string | undefined,
): Record<string, unknown> {
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'odata' && cursor.n) {
      return {
        entitySetName,
        nextLink:    cursor.n,
        singlePage:  true,
      };
    }
  }

  const params: Record<string, unknown> = {
    entitySetName,
    singlePage: true,
  };

  const limit = typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 100;
  params.limit = limit;

  const select = resolvedOutbound.select;
  if (Array.isArray(select) && select.length > 0) {
    params.select = select.map(String);
  } else if (typeof select === 'string' && select.trim()) {
    params.select = select.split(',').map((s) => s.trim()).filter(Boolean);
  }

  const filter = resolvedOutbound.filter;
  if (typeof filter === 'string' && filter.trim()) {
    params.filter = filter.trim();
  }

  const orderBy = resolvedOutbound.orderBy;
  if (typeof orderBy === 'string' && orderBy.trim()) {
    params.orderBy = orderBy.trim();
  }

  return params;
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

const ODATA_ANNOTATION_PREFIX = '@odata.';
const ODATA_FORMATTED_SUFFIX  = '@OData.Community.Display.V1.FormattedValue';

/**
 * Parser para responses single-record (POST/GET) y record items en arrays.
 *
 * Normalización:
 *   1. Strip `@odata.context`, `@odata.etag`, `@odata.editLink` keys.
 *   2. Para keys `_<lookup>_value`, promover a `<lookup>` (matchea la
 *      binding key del wizard — user binde a logicalName, no a
 *      `_logicalName_value`).
 *   3. Preservar `<field>@OData.Community.Display.V1.FormattedValue`
 *      keys — útiles para inbound (display labels para enums/lookups).
 *
 * Identity capture: extrae `<entity>id` (ej. `accountid`) → externalId.
 * Fallback: cualquier key terminada en `id` que sea un GUID (defensive).
 */
function parseDataverseRecord(
  rec:       unknown,
  primaryId: string | undefined,
): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;

  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(r)) {
    // Drop top-level OData annotations
    if (key.startsWith(ODATA_ANNOTATION_PREFIX)) continue;

    // Promote _lookup_value → lookup (matches binding key)
    const lookupMatch = key.match(/^_(.+)_value$/);
    if (lookupMatch) {
      const promotedKey = lookupMatch[1]!;
      // Don't overwrite if user-bound key already exists.
      if (!(promotedKey in fields)) {
        fields[promotedKey] = value;
      }
      continue;
    }

    // Preserve formatted-value annotations (display labels) but rename
    // suffix to a cleaner `_formatted` for downstream consumers.
    if (key.endsWith(ODATA_FORMATTED_SUFFIX)) {
      const baseKey = key.slice(0, -ODATA_FORMATTED_SUFFIX.length);
      fields[`${baseKey}_formatted`] = value;
      continue;
    }

    fields[key] = value;
  }

  // Identity capture: prefer primaryId from snapshot, fallback to
  // common patterns (accountid, contactid, etc.).
  const idValue = primaryId && fields[primaryId] != null
    ? String(fields[primaryId])
    : extractIdFallback(fields);

  return {
    fields,
    identity: idValue ? { externalId: idValue } : null,
    raw: rec,
  };
}

/**
 * Fallback: busca cualquier key que termine en 'id' Y sea un GUID
 * (formato `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). Cubre casos donde
 * primaryId no viene del snapshot (tests con snapshot stub).
 */
function extractIdFallback(fields: Record<string, unknown>): string | null {
  const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const [key, value] of Object.entries(fields)) {
    if (!key.endsWith('id')) continue;
    if (typeof value !== 'string') continue;
    if (guidPattern.test(value)) return value;
  }
  return null;
}

/**
 * Parser para PATCH responses. Dataverse PATCH /<entitySet>(guid)
 * devuelve 204 No Content (el executor wrappea en `{deleted: true}`
 * por convention, pero el adapter no debe capturar identity desde ahí
 * — Path C: pipeline preserva identity del request).
 */
function parseUpdateResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(r)) {
    if (key.startsWith(ODATA_ANNOTATION_PREFIX)) continue;
    fields[key] = value;
  }
  return {
    fields,
    identity: null,
    raw: rec,
  };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function dynamicsIdentityKindFor(
  resource: string,
  operation: string,
): Identity['kind'] {
  return microsoftDynamicsHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor, pluralize };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(microsoftDynamicsHandshakeAdapter);
