// lib/handshake/adapters/hubspot.ts
// ═══════════════════════════════════════════════════════════════════
// HubSpotHandshakeAdapter — Fase 11.3
// ═══════════════════════════════════════════════════════════════════
//
// Quinto servicio del paradigma handshake. Mayor superficie hasta ahora:
// 23 ops handshake-driven sobre 6 resources (contact, company, deal,
// ticket, engagement, form). Pivote canónico: SaaS multi-tenant CRM en
// portales HubSpot — Storely sincroniza ontology + workflow output con
// el modelo CRM del cliente.
//
// Diseño multi-resource consolidado
// ──────────────────────────────────
// Single adapter file con switch por `resource:operation`. Razón:
// HubSpot CRM v3 unifica el shape de contact/company/deal/ticket sobre
// `/crm/v3/objects/{plural}` — solo el plural cambia. Sharding por
// resource sería over-engineering. Engagement (v1 legacy) y form
// (Forms API) son los dos outliers — branched explícitamente.
//
// Decisiones críticas (Fase 11.0)
// ──────────────────────────────────
//   1. Engagement v3 migration en Fase 11.4 (executor) — el adapter
//      ya emite `engagementType` field para forward-compat.
//   2. Custom objects → Fase 12 (95% del use case con los 6 standard).
//   3. Search modes: simple `query` only en 11; `filterGroups` opt-in
//      Fase 11.5 vía nativeType `:filterGroups`.
//   4. Dual-token: OAuth2 + AppToken — mismo path Bearer header.
//
// Pagination cursor
// ──────────────────
// Composite `{a?: string, o?: number, v: 'v3'|'v1'}` JSON-encoded:
//   · v3 list/search → `a` (after string del paging.next.after)
//   · v1 engagement  → `o` (offset numérico, legacy)
// El pipeline solo ve un string opaco; el adapter encoda/decoda.
//
// Identity capture
// ──────────────────
// Response HubSpot v3 incluye `id` server-assigned. parseResponse
// extrae → identity={externalId: id}. Path A (response-side externalId)
// del ot-sync.resolvePrimaryKey resuelve la primary key del OT sin
// fallback. Para engagement v1, la response incluye `engagement.id`.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getProperties,
  getPipelines,
  type HubSpotPipelineInfo,
  type HubSpotPropertyInfo,
} from '@/lib/services/hubspot/schema';
import type {
  CanonicalDataType,
  HubSpotPipelineDescriptor,
  HubSpotPropertyDescriptor,
  HubSpotSchemaData,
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

const HS = 'hubspot:';
const HUBSPOT_API_VERSION = 'v3';

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//     Bindeable como outbound con static/contextual sources.
//   · Data-cell (systemField=false) — los 12 types observables en HubSpot
//     properties + 2 read-only (calculated computed by HubSpot server-side).

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  { nativeType: `${HS}objectType`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}limit`,         canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${HS}query`,         canonical: 'String',  writable: true, systemField: true },
  // filterGroups — Fase 11.5 add (advanced search). Declarado aquí para
  // catalog stability; UI activa cuando habilita el opt-in.
  { nativeType: `${HS}filterGroups`,  canonical: 'Object',  writable: true, systemField: true },
  { nativeType: `${HS}formId`,        canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}engagementType`, canonical: 'String', writable: true, systemField: true },
  { nativeType: `${HS}associations`,  canonical: 'Array',   writable: true, systemField: true },
  { nativeType: `${HS}archived`,      canonical: 'Boolean', writable: true, systemField: true },
  { nativeType: `${HS}returnAll`,     canonical: 'Boolean', writable: true, systemField: true },
  // Required-field aliases — el legacy executor lee estos top-level (no
  // bajo additionalFields). Ver `crmCreate` línea 209-221 del executor.
  { nativeType: `${HS}email`,         canonical: 'Email',   writable: true, systemField: true },
  { nativeType: `${HS}name`,          canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}dealName`,      canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}stage`,         canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}ticketName`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}pipelineId`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${HS}stageId`,       canonical: 'String',  writable: true, systemField: true },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${HS}string`,            canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${HS}phone`,             canonical: 'Phone',     writable: true, systemField: false },
  { nativeType: `${HS}html`,              canonical: 'Text',      writable: true, systemField: false },
  { nativeType: `${HS}number`,            canonical: 'Double',    writable: true, systemField: false },
  { nativeType: `${HS}currency`,          canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${HS}date`,              canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${HS}datetime`,          canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${HS}bool`,              canonical: 'Boolean',   writable: true, systemField: false },
  { nativeType: `${HS}enumeration`,       canonical: 'Enum',      writable: true, systemField: false },
  { nativeType: `${HS}multipleEnums`,     canonical: 'Array',     writable: true, systemField: false },
  { nativeType: `${HS}json`,              canonical: 'Object',    writable: true, systemField: false },
  { nativeType: `${HS}objectCoordinates`, canonical: 'Object',    writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred HubSpot native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${HS}string`,
  Text:      `${HS}html`,        // multiline → html (rich); user override a :string si plain
  Enum:      `${HS}enumeration`,
  Email:     `${HS}string`,      // HubSpot no tiene type=email; valida en property level
  URL:       `${HS}string`,      // idem
  Phone:     `${HS}phone`,
  UUID:      `${HS}string`,
  Boolean:   `${HS}bool`,
  Short:     `${HS}number`,
  Integer:   `${HS}number`,
  Long:      `${HS}number`,
  Float:     `${HS}number`,
  Double:    `${HS}number`,
  Decimal:   `${HS}currency`,    // user override a :number si non-monetary
  Date:      `${HS}date`,
  Timestamp: `${HS}datetime`,
  Object:    `${HS}json`,
  Array:     `${HS}multipleEnums`, // default; user puede pickear :json para arbitrary arrays
  // Sin equivalente: Time, GeoPoint, Geohash, Geometry, Vector, Binary, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (23 ops)
// ──────────────────────────────────────────────────────────────────
//
// Generador para CRM core (5 ops × resource), explícito para engagement
// + form. Total: 5+5+5+4+3+1 = 23 entries.

function makeCrmProfiles(
  resource: string,
  includeSearch: boolean,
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
  if (includeSearch) {
    profiles[`${resource}:search`] = {
      resource, operation: 'search', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    };
  }
  return profiles;
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  // CRM core (4 resources × 5 ops, ticket sin search) = 5+5+5+4 = 19
  ...makeCrmProfiles('contact', true),
  ...makeCrmProfiles('company', true),
  ...makeCrmProfiles('deal',    true),
  ...makeCrmProfiles('ticket',  false),

  // Engagement (3 ops, todas handshake — delete es governed)
  'engagement:create': {
    resource: 'engagement', operation: 'create', contract: 'outbound',
    needsIdentity: false, identityKind: 'none',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
  'engagement:get': {
    resource: 'engagement', operation: 'get', contract: 'inbound',
    needsIdentity: true, identityKind: 'externalId',
    // Fase 11.4 — hasOutbound:true para que el user bindee `engagementType`
    // (NOTE/CALL/EMAIL/MEETING/TASK) que el executor v3 usa para routing
    // a /crm/v3/objects/{plural}. Sin engagementType, executor cae a v1
    // legacy /engagements/v1/engagements/{id} (backward-compat preserved).
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'engagement:getAll': {
    resource: 'engagement', operation: 'getAll', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: true, hasInbound: true, batchInbound: true,
  },

  // Form (1 op handshake)
  'form:getSubmissions': {
    resource: 'form', operation: 'getSubmissions', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: true, hasInbound: true, batchInbound: true,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface HubSpotDiscoveryParams extends AdapterDiscoveryParams {
  objectType: string;
  /** Optional — solo usado para form resource (Fase 11.5+ form-fields discovery). */
  formId?:    string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${HS}string`,
  `${HS}phone`,
  `${HS}html`,
]);

function validateOutboundBindingForHubspot(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('hubspot', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'hubspot', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

function propertyInfoToDescriptor(p: HubSpotPropertyInfo): HubSpotPropertyDescriptor {
  return {
    name:           p.name,
    label:          p.label,
    type:           p.type,
    fieldType:      p.fieldType,
    nativeType:     p.nativeType,
    groupName:      p.groupName,
    description:    p.description,
    options:        p.options,
    calculated:     p.calculated,
    hubspotDefined: p.hubspotDefined,
  };
}

function pipelineInfoToDescriptor(p: HubSpotPipelineInfo): HubSpotPipelineDescriptor {
  return {
    id:    p.id,
    label: p.label,
    stages: p.stages.map((s) => ({
      id:           s.id,
      label:        s.label,
      displayOrder: s.displayOrder,
    })),
  };
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {a?, o?, v} para v3 + v1 unificada
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** v3 `after` cursor (string opaco). */
  a?: string;
  /** v1 engagement `offset` numérico. */
  o?: number;
  /** API version: 'v3' (default CRM/forms) | 'v1' (engagement legacy). */
  v: 'v3' | 'v1';
  /** Service discriminator — Fase 25 fix lección 15.6 M.4 (cross-service cursor reuse defense). */
  s: 'hubspot';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'hubspot' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    const v = parsed.v;
    if (v !== 'v3' && v !== 'v1') return null;
    if (parsed.s !== 'hubspot') return null;  // reject cross-service cursor reuse
    return {
      v,
      s: 'hubspot',
      a: typeof parsed.a === 'string' ? parsed.a : undefined,
      o: typeof parsed.o === 'number' ? parsed.o : undefined,
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const hubspotHandshakeAdapter: HandshakeServiceAdapter<HubSpotSchemaData> = {
  service:     'hubspot',
  displayName: 'HubSpot',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<HubSpotSchemaData>> {
    const p = params as HubSpotDiscoveryParams;
    if (!p.objectType) {
      throw new SchemaDiscoveryError('hubspot', 'missing objectType');
    }

    // Form: schema dinámico per-form (Fase 11.5+ — getFormFields). Para
    // Fase 11.3, devolvemos snapshot mínimo con formId; user bindea
    // inbound a field names manualmente.
    if (p.objectType === 'form') {
      if (!p.formId) {
        throw new SchemaDiscoveryError('hubspot', 'missing formId for form objectType');
      }
      return {
        service: 'hubspot',
        version: HUBSPOT_API_VERSION,
        discoveredAt: new Date().toISOString(),
        serviceData: {
          objectType: 'form',
          properties: [],
          form: { id: p.formId, name: p.formId },
        },
      };
    }

    // CRM core + engagement: discover properties.
    let rawProps: HubSpotPropertyInfo[];
    try {
      rawProps = await getProperties(credentials, p.objectType);
    } catch (err) {
      throw new SchemaDiscoveryError('hubspot', (err as Error).message, err);
    }

    // Deal/ticket: also fetch pipelines for stage validation (Fase 11.5).
    let rawPipelines: HubSpotPipelineInfo[] | undefined;
    if (p.objectType === 'deal' || p.objectType === 'ticket') {
      try {
        rawPipelines = await getPipelines(credentials, p.objectType);
      } catch (err) {
        // Best-effort — sin pipelines, validateBody simplemente no valida stages.
        if (process.env.NODE_ENV !== 'production') {
          // eslint-disable-next-line no-console
          console.warn('[hubspotAdapter.discoverSchema] getPipelines failed', err);
        }
      }
    }

    return {
      service: 'hubspot',
      version: HUBSPOT_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData: {
        objectType: p.objectType,
        properties: rawProps.map(propertyInfoToDescriptor),
        ...(rawPipelines && rawPipelines.length > 0
          ? { pipelines: rawPipelines.map(pipelineInfoToDescriptor) }
          : {}),
      },
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('hubspot', resource, operation);
    return { service: 'hubspot', ...profile };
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

    // Type-safety pass (opt-in via outboundBindings — Fase 6.1 contract).
    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForHubspot(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as HubSpotSchemaData | undefined;
    const snapshotObjectType = data?.objectType;

    switch (profile.operation) {
      case 'create':         return assembleCreate(profile, resolvedOutbound, snapshotObjectType);
      case 'update':         return assembleUpdate(profile, identity, resolvedOutbound);
      case 'get':            return assembleGet(profile, identity, resolvedOutbound);
      case 'getAll':         return assembleGetAll(profile, resolvedOutbound, continuationToken);
      case 'search':         return assembleSearch(profile, resolvedOutbound, continuationToken);
      case 'getSubmissions': return assembleGetSubmissions(resolvedOutbound, continuationToken, data);
      default:
        throw new UnsupportedOperationError('hubspot', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────
  //
  // Strip envelope { success, data } y mappear segun operation:
  //   create/update/get → single record con identity captured de id
  //   getAll/search/getSubmissions → array de records
  //   engagement v1 ops → engagement.id como externalId

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const inner: any =
      typeof rawResponse === 'object' && rawResponse !== null && 'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;

    if (inner == null) return [];

    if (profile.batchInbound) {
      // Para batch: results array directo (legacy crmGetAll/crmSearch
      // devuelven plain array después de strip envelope) o {results:[...]}.
      const items = Array.isArray(inner)
        ? inner
        : Array.isArray((inner as { results?: unknown[] })?.results)
          ? (inner as { results: unknown[] }).results
          : [];
      return items.map((rec) =>
        profile.resource === 'engagement'
          ? parseEngagementRecord(rec)
          : parseHubspotRecord(rec),
      );
    }

    // Single-item ops: create/update/get
    if (profile.resource === 'engagement') {
      return [parseEngagementRecord(inner)];
    }
    return [parseHubspotRecord(inner)];
  },

  // Pagination contract — Fase 11.4 executor surface meta.pageToken
  // con composite cursor. Aquí leemos:
  //   v3 path: paging.next.after → encode {a, v:'v3'}
  //   v1 path: meta.offset + hasMore → encode {o, v:'v1'}
  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    // Strip envelope
    const meta = (rawResponse as { meta?: any }).meta;
    const inner: any =
      'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;

    // v1 engagement: meta.offset + hasMore (Fase 11.4 surface).
    if (profile.resource === 'engagement' && meta?.hasMore && typeof meta.offset === 'number') {
      return encodeCursor({ o: meta.offset, v: 'v1' });
    }

    // v3 path: paging.next.after en data.paging or meta.pageToken (Fase 11.4).
    const after = inner?.paging?.next?.after ?? meta?.pageToken;
    if (typeof after === 'string' && after.length > 0) {
      return encodeCursor({ a: after, v: 'v3' });
    }
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

/**
 * `create` — produce shape `{ <required top-level>, additionalFields: {...rest} }`
 * que el legacy executor `crmCreate` consume (línea 209-225).
 *
 * Required fields per resource son aliases que el legacy traduce a HubSpot
 * property names:
 *   contact:  email          → properties.email
 *   company:  name           → properties.name
 *   deal:     dealName/stage → properties.dealname/dealstage
 *   ticket:   ticketName/pipelineId/stageId → subject/hs_pipeline/hs_pipeline_stage
 */
function assembleCreate(
  profile:           ActionProfile,
  resolvedOutbound:  Record<string, unknown>,
  snapshotObjectType: string | undefined,
): Record<string, unknown> {
  if (profile.resource === 'engagement') {
    return assembleEngagementCreate(resolvedOutbound);
  }

  // Defensive: snapshot debe matchear resource.
  if (snapshotObjectType && snapshotObjectType !== profile.resource) {
    throw new Error(
      `hubspot create: snapshot.objectType '${snapshotObjectType}' ` +
      `doesn't match action resource '${profile.resource}'`,
    );
  }

  // Required top-level fields per resource (legacy executor convention).
  const TOP_LEVEL_REQUIRED: Record<string, string[]> = {
    contact: ['email'],
    company: ['name'],
    deal:    ['dealName', 'stage'],
    ticket:  ['ticketName', 'pipelineId', 'stageId'],
  };
  const topLevelKeys = new Set(TOP_LEVEL_REQUIRED[profile.resource] ?? []);

  const params: Record<string, unknown> = {};
  const additionalFields: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (topLevelKeys.has(key)) {
      params[key] = value;
    } else {
      // `associations` es system field; el legacy lo lee de additionalFields
      // pero solo aplica a engagement. Para CRM lo dropeamos defensivamente
      // (si user lo bindeó, v3 associations se hacen via batch separado).
      if (key === 'associations') continue;
      additionalFields[key] = value;
    }
  }

  if (Object.keys(additionalFields).length > 0) {
    params.additionalFields = additionalFields;
  }
  return params;
}

/**
 * `engagement:create` — Fase 11.4 dispatch v3 vs v1 legacy:
 *   · `useV3: true` (always set por handshake) + `engagementType` set →
 *     executor routea a `/crm/v3/objects/{notes|calls|emails|meetings|tasks}`.
 *   · Legacy non-handshake callers (sin useV3) → v1 path preservado.
 *
 * Property names en additionalFields deben ser v3 conventions
 * (hs_note_body, hs_timestamp, hubspot_owner_id, etc.). Los names v1
 * (body, subject, ownerId, timestamp) NO se auto-mapean — el user
 * descubre nombres correctos via getProperties Fase 11.1.
 */
function assembleEngagementCreate(
  resolvedOutbound: Record<string, unknown>,
): Record<string, unknown> {
  const params: Record<string, unknown> = { useV3: true };
  const additionalFields: Record<string, unknown> = {};

  let engagementType: string | undefined;
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (key === 'engagementType') {
      engagementType = value as string;
      continue;
    }
    additionalFields[key] = value;
  }

  if (engagementType) params.engagementType = engagementType;
  if (Object.keys(additionalFields).length > 0) params.additionalFields = additionalFields;
  return params;
}

/**
 * `update` — produce `{ <resource>Id: identity.value, additionalFields: {...} }`.
 * Legacy `crmUpdate` línea 285 lee via `getObjectId()` que prioriza
 * `<resource>Id` per resource (línea 193-194).
 */
function assembleUpdate(
  profile:          ActionProfile,
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `hubspot update requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`hubspot update: identity.value is empty`);
  }

  const idFieldName = profile.resource === 'engagement'
    ? 'engagementId'
    : `${profile.resource}Id`;

  const params: Record<string, unknown> = {
    [idFieldName]: recordId,
    id:            recordId,  // forward-compat (Fase 11.4 may standardize on `id`)
  };

  const additionalFields: Record<string, unknown> = { ...resolvedOutbound };
  if (Object.keys(additionalFields).length > 0) {
    params.updateFields = additionalFields;
  }
  return params;
}

/** `get` — id locator + (engagement only) engagementType para v3 routing. */
function assembleGet(
  profile:          ActionProfile,
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound?: Record<string, unknown>,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(
      `hubspot get requires identity.kind=externalId, got ${identity.kind}`,
    );
  }
  const recordId = String(identity.value ?? '');
  if (!recordId) {
    throw new Error(`hubspot get: identity.value is empty`);
  }

  const idFieldName = profile.resource === 'engagement'
    ? 'engagementId'
    : `${profile.resource}Id`;

  const params: Record<string, unknown> = {
    [idFieldName]: recordId,
    id:            recordId,
  };

  // Engagement: pass engagementType para que executor v3 routee a
  // /crm/v3/objects/{plural}. Si missing, executor cae a v1 legacy.
  if (profile.resource === 'engagement'
      && typeof resolvedOutbound?.engagementType === 'string') {
    params.engagementType = resolvedOutbound.engagementType;
  }
  return params;
}

/**
 * `getAll` — produce shape para legacy `crmGetAll` / `getAllEngagements`.
 * `singlePage:true` señaliza al executor (Fase 11.4) que el pipeline maneja
 * pagination externa vía continuationToken.
 */
function assembleGetAll(
  profile:           ActionProfile,
  resolvedOutbound:  Record<string, unknown>,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    limit:      typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 100,
    singlePage: true,
  };

  if (typeof resolvedOutbound.archived === 'boolean') {
    params.archived = resolvedOutbound.archived;
  }
  if (profile.resource === 'engagement' && typeof resolvedOutbound.engagementType === 'string') {
    params.engagementType = resolvedOutbound.engagementType;
  }

  // Continuation: decode cursor → after (v3) or offset (v1).
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor) {
      if (cursor.v === 'v3' && cursor.a) params.after  = cursor.a;
      if (cursor.v === 'v1' && cursor.o !== undefined) params.offset = cursor.o;
    }
  }

  return params;
}

/** `search` — POST /crm/v3/objects/{type}/search con `query` simple. */
function assembleSearch(
  _profile:          ActionProfile,
  resolvedOutbound:  Record<string, unknown>,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    limit:      typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 100,
    // Legacy executor `crmSearch` lee `searchTerm` (no `query` directamente).
    searchTerm: typeof resolvedOutbound.query === 'string' ? resolvedOutbound.query : '',
    singlePage: true,
  };

  // filterGroups (Fase 11.5 opt-in) — pass-through si está en outbound.
  if (resolvedOutbound.filterGroups !== undefined) {
    params.filterGroups = resolvedOutbound.filterGroups;
  }

  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'v3' && cursor.a) params.after = cursor.a;
  }

  return params;
}

/** `form:getSubmissions` — legacy `getFormSubmissions` (línea 310-319). */
function assembleGetSubmissions(
  resolvedOutbound:   Record<string, unknown>,
  continuationToken:  string | undefined,
  data:               HubSpotSchemaData | undefined,
): Record<string, unknown> {
  // formId puede venir del outbound binding o del snapshot.form.id.
  const formId = (resolvedOutbound.formId as string | undefined) ?? data?.form?.id;
  if (!formId) {
    throw new Error(
      `hubspot form:getSubmissions: formId required (bind via outbound or via snapshot.form.id)`,
    );
  }
  const params: Record<string, unknown> = {
    formId,
    limit:      typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 50,
    singlePage: true,
  };

  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'v3' && cursor.a) params.after = cursor.a;
  }
  return params;
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * HubSpot CRM v3 record: `{id, properties: {name: value, ...}, createdAt,
 * updatedAt, archived}`. Aplastamos properties al fields bag para que
 * inbound bindings los referencien por name. Capturamos id como
 * externalId (Path A — response-side resolución de primary key).
 */
function parseHubspotRecord(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as {
    id?:         string | number;
    properties?: Record<string, unknown>;
    createdAt?:  string;
    updatedAt?:  string;
    archived?:   boolean;
  };
  const propBag = r.properties ?? {};
  const fields: Record<string, unknown> = {
    ...propBag,
    ...(r.id !== undefined         ? { id: String(r.id) }     : {}),
    ...(r.createdAt !== undefined  ? { createdAt: r.createdAt } : {}),
    ...(r.updatedAt !== undefined  ? { updatedAt: r.updatedAt } : {}),
    ...(r.archived !== undefined   ? { archived: r.archived }   : {}),
  };
  return {
    fields,
    identity: r.id ? { externalId: String(r.id) } : null,
    raw: rec,
  };
}

/**
 * Engagement record parser — dual-shape (Fase 11.6 audit fix).
 *
 *   · v3 shape (post-Fase 11.4 migration): `{id, properties, createdAt,
 *     updatedAt, archived}` — idéntico a contact/company/deal/ticket.
 *     Detected por `properties` key + ausencia de `engagement` wrapper.
 *
 *   · v1 legacy shape (fallback non-handshake callers): `{engagement: {id,
 *     type, timestamp, ...}, metadata: {body, subject, ...}, associations:
 *     {contactIds, companyIds, dealIds}}`. Aplastamos a un único bag.
 *
 * Sin la detection de shape, v3 responses perdían `properties` (los
 * inbound bindings a hs_note_body etc. no resolvían). Bug detectado por
 * audit Fase 11.6.
 */
function parseEngagementRecord(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;

  // v3 shape detection: `properties` key present AND `engagement` wrapper
  // absent. Post-Fase 11.4, todas las engagement ops handshake-driven
  // devuelven v3.
  const isV3Shape = 'properties' in r && !('engagement' in r);
  if (isV3Shape) {
    return parseHubspotRecord(rec);
  }

  // v1 legacy path
  const v1 = rec as {
    engagement?:    { id?: string | number; [key: string]: unknown };
    metadata?:      Record<string, unknown>;
    associations?:  Record<string, unknown>;
    id?:            string | number;
  };
  const engagementId = v1.engagement?.id ?? v1.id;
  const engagementBag = v1.engagement ?? {};
  const metaBag = v1.metadata ?? {};
  const assocBag = v1.associations ?? {};

  const fields: Record<string, unknown> = {
    ...engagementBag,
    ...metaBag,
    ...(Object.keys(assocBag).length > 0 ? { associations: assocBag } : {}),
    ...(engagementId !== undefined ? { id: String(engagementId) } : {}),
  };
  return {
    fields,
    identity: engagementId ? { externalId: String(engagementId) } : null,
    raw: rec,
  };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function hubspotIdentityKindFor(resource: string, operation: string): Identity['kind'] {
  return hubspotHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

// Re-export cursor helpers para tests + debug.
export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(hubspotHandshakeAdapter);
