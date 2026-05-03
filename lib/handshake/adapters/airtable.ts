// lib/handshake/adapters/airtable.ts
// ═══════════════════════════════════════════════════════════════════
// AirtableHandshakeAdapter — primer servicio del paradigma handshake.
// ═══════════════════════════════════════════════════════════════════
//
// Reutiliza `lib/services/airtable/schema.ts` (que ya habla con la Meta
// API real: /v0/meta/bases/{baseId}/tables) y añade las dos capas que
// faltaban para handshake-time:
//
//   1. native ↔ canonical mapping (los 27 tipos OT)
//   2. action profile matrix (operation → contract/identity/...)
//
// Lo que NO está aquí: ejecución de la operación contra Airtable. Eso
// vive en `lib/executors/services/airtable.executor.ts` (sin cambios
// hasta Fase 4 — handshake-driven executor).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  listTables,
  type AirtableFieldInfo,
} from '@/lib/services/airtable/schema';
import type {
  AirtableSchemaData,
  CanonicalDataType,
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

const AT = 'airtable:';
const AIRTABLE_API_VERSION = 'v0';

// ──────────────────────────────────────────────────────────────────
// Native type catalog — la verdad sobre cada nativeType de Airtable.
//
// Se sostiene en sync con lib/services/airtable/nativeTypes.ts (UI) y
// con lib/services/airtable/schema.ts:AIRTABLE_TYPE_MAP. Si Airtable
// añade un nuevo type, actualizar aquí + en los otros dos.
//
// Precedencia para canonical:
//   · text fields → String / Text / Email / URL / Phone según semántica
//   · numeric     → Integer / Double / Decimal según precisión
//   · arrays      → Array (el item type queda implícito en config)
// ──────────────────────────────────────────────────────────────────
const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del HTTP, no fields de datos) ──────
  { nativeType: `${AT}baseLocator`,     canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${AT}tableLocator`,    canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${AT}recordId`,        canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${AT}typecast`,        canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${AT}viewName`,        canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${AT}filterByFormula`, canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${AT}fieldsToMergeOn`, canonical: 'Array',   writable: true,  systemField: true  },
  { nativeType: `${AT}limit`,           canonical: 'Integer', writable: true,  systemField: true  },
  { nativeType: `${AT}recordArray`,     canonical: 'Array',   writable: false, systemField: true  },

  // ── Data-cell types (writable) ────────────────────────────────
  { nativeType: `${AT}singleLineText`,        canonical: 'String',     writable: true, systemField: false },
  { nativeType: `${AT}multilineText`,         canonical: 'Text',       writable: true, systemField: false },
  { nativeType: `${AT}richText`,              canonical: 'Text',       writable: true, systemField: false },
  { nativeType: `${AT}email`,                 canonical: 'Email',      writable: true, systemField: false },
  { nativeType: `${AT}url`,                   canonical: 'URL',        writable: true, systemField: false },
  { nativeType: `${AT}phoneNumber`,           canonical: 'Phone',      writable: true, systemField: false },
  { nativeType: `${AT}singleSelect`,          canonical: 'Enum',       writable: true, systemField: false },
  { nativeType: `${AT}multipleSelects`,       canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${AT}checkbox`,              canonical: 'Boolean',    writable: true, systemField: false },
  { nativeType: `${AT}number`,                canonical: 'Double',     writable: true, systemField: false },
  { nativeType: `${AT}percent`,               canonical: 'Double',     writable: true, systemField: false },
  { nativeType: `${AT}currency`,              canonical: 'Decimal',    writable: true, systemField: false },
  { nativeType: `${AT}date`,                  canonical: 'Date',       writable: true, systemField: false },
  { nativeType: `${AT}dateTime`,              canonical: 'Timestamp',  writable: true, systemField: false },
  { nativeType: `${AT}duration`,              canonical: 'Integer',    writable: true, systemField: false },
  { nativeType: `${AT}rating`,                canonical: 'Integer',    writable: true, systemField: false },
  { nativeType: `${AT}singleCollaborator`,    canonical: 'String',     writable: true, systemField: false },
  { nativeType: `${AT}multipleCollaborators`, canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${AT}attachment`,            canonical: 'Attachment', writable: true, systemField: false },
  { nativeType: `${AT}multipleRecordLinks`,   canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${AT}barcode`,               canonical: 'Object',     writable: true, systemField: false },

  // ── Data-cell types (read-only — solo inbound) ────────────────
  { nativeType: `${AT}formula`,          canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${AT}rollup`,           canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${AT}count`,            canonical: 'Integer',   writable: false, systemField: false },
  { nativeType: `${AT}lookup`,           canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${AT}autoNumber`,       canonical: 'Integer',   writable: false, systemField: false },
  { nativeType: `${AT}createdTime`,      canonical: 'Timestamp', writable: false, systemField: false },
  { nativeType: `${AT}lastModifiedTime`, canonical: 'Timestamp', writable: false, systemField: false },
  { nativeType: `${AT}createdBy`,        canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${AT}lastModifiedBy`,   canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${AT}button`,           canonical: 'Object',    writable: false, systemField: false },
];

// Lookups O(1)
const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Airtable native type.
// Solo cubre lo que Airtable expresa nativamente. Las gaps (Vector,
// Geometry, TimeSeries, Binary) devuelven null — el caller decide si
// rechaza el binding o aplica normalization (ej. JSON-stringify a Text).
// ──────────────────────────────────────────────────────────────────
const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:     `${AT}singleLineText`,
  Text:       `${AT}multilineText`,
  Enum:       `${AT}singleSelect`,
  Email:      `${AT}email`,
  URL:        `${AT}url`,
  Phone:      `${AT}phoneNumber`,
  UUID:       `${AT}singleLineText`,
  Boolean:    `${AT}checkbox`,
  Short:      `${AT}number`,
  Integer:    `${AT}number`,
  Long:       `${AT}number`,
  Float:      `${AT}number`,
  Double:     `${AT}number`,
  Decimal:    `${AT}currency`,
  Date:       `${AT}date`,
  Timestamp:  `${AT}dateTime`,
  Object:     `${AT}multilineText`,   // requiere normalization json_stringify
  Array:      `${AT}multipleSelects`, // o multipleRecordLinks según contexto
  Attachment: `${AT}attachment`,
  Media:      `${AT}attachment`,
  // Sin equivalente nativo: Time, GeoPoint, Geohash, Geometry, Vector, Binary, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='record').
// Determina qué primitivos del handshake aplican por operation.
// ──────────────────────────────────────────────────────────────────
const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'record:create': {
    resource: 'record', operation: 'create', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'none',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'record:update': {
    resource: 'record', operation: 'update', contract: 'reciprocal',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'record:upsert': {
    resource: 'record', operation: 'upsert', contract: 'reciprocal',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'record:delete': {
    resource: 'record', operation: 'delete', contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: false, batchInbound: false,
  },
  'record:get': {
    resource: 'record', operation: 'get', contract: 'inbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: true, batchInbound: false,
  },
  'record:getMany': {
    resource: 'record', operation: 'getMany', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  },
  'record:search': {
    resource: 'record', operation: 'search', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  },
};

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

function airtableTypeToNativeKey(airtableType: string): string {
  // Whitelist exhaustivo basado en raw types que Airtable Meta API expone.
  // Tipos desconocidos → fallback singleLineText (coerciona a texto).
  const map: Record<string, string> = {
    singleLineText: `${AT}singleLineText`,
    multilineText:  `${AT}multilineText`,
    richText:       `${AT}richText`,
    email:          `${AT}email`,
    url:            `${AT}url`,
    phoneNumber:    `${AT}phoneNumber`,
    singleSelect:   `${AT}singleSelect`,
    multipleSelects: `${AT}multipleSelects`,
    number:         `${AT}number`,
    percent:        `${AT}percent`,
    currency:       `${AT}currency`,
    rating:         `${AT}rating`,
    duration:       `${AT}duration`,
    checkbox:       `${AT}checkbox`,
    date:           `${AT}date`,
    dateTime:       `${AT}dateTime`,
    singleCollaborator:     `${AT}singleCollaborator`,
    multipleCollaborators:  `${AT}multipleCollaborators`,
    multipleAttachments:    `${AT}attachment`,
    multipleRecordLinks:    `${AT}multipleRecordLinks`,
    barcode:        `${AT}barcode`,
    formula:        `${AT}formula`,
    rollup:         `${AT}rollup`,
    count:          `${AT}count`,
    multipleLookupValues: `${AT}lookup`,
    autoNumber:     `${AT}autoNumber`,
    createdTime:    `${AT}createdTime`,
    lastModifiedTime: `${AT}lastModifiedTime`,
    createdBy:      `${AT}createdBy`,
    lastModifiedBy: `${AT}lastModifiedBy`,
    button:         `${AT}button`,
    externalSyncSource: `${AT}singleLineText`,
  };
  return map[airtableType] ?? `${AT}singleLineText`;
}

interface AirtableDiscoveryParams extends AdapterDiscoveryParams {
  baseId:    string;
  tableId:   string;
  /** Nombre legible. Si no se da, se intenta resolver vía listTables. */
  baseName?:  string;
  tableName?: string;
}

// ──────────────────────────────────────────────────────────────────
// Type-safety classification — usado por validateOutboundBindings
// ──────────────────────────────────────────────────────────────────
//
// Text-class native types: el servicio espera un value primitive (no
// objeto/array). Cualquier cosa más complejo requiere `json_stringify`
// en el binding source o el value será rechazado por Airtable.

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${AT}singleLineText`,
  `${AT}multilineText`,
  `${AT}richText`,
  `${AT}email`,
  `${AT}url`,
  `${AT}phoneNumber`,
  `${AT}singleCollaborator`,
  `${AT}barcode`,
]);

/**
 * Valida un outbound binding contra el catalog. Lanza si:
 *   · `serviceNativeType` no existe en el catalog (drift / canonical sin map)
 *   · target es text-class y el resolved value es object/array (silent JSON loss)
 *
 * System fields (recordId, typecast, baseLocator…) skip el primitive
 * check porque viven a nivel endpoint, no como data cells.
 */
function validateOutboundBindingForAirtable(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('airtable', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'airtable', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────
export const airtableHandshakeAdapter: HandshakeServiceAdapter<AirtableSchemaData> = {
  service:     'airtable',
  displayName: 'Airtable',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<AirtableSchemaData>> {
    const p = params as AirtableDiscoveryParams;
    if (!p.baseId)  throw new SchemaDiscoveryError('airtable', 'missing baseId');
    if (!p.tableId) throw new SchemaDiscoveryError('airtable', 'missing tableId');

    // Resolve display names (best-effort). Si el usuario los pasó explícitos,
    // los usamos; si no, listTables() para obtenerlos.
    let baseName  = p.baseName  ?? p.baseId;
    let tableName = p.tableName ?? p.tableId;
    if (!p.baseName || !p.tableName) {
      try {
        const tables = await listTables(credentials, p.baseId);
        const found  = tables.find((t) => t.id === p.tableId);
        if (found) tableName = found.name;
        // listBases() no es estrictamente necesario para nombrar la base;
        // dejamos baseId como fallback display si no llegó baseName.
      } catch (err) {
        // Non-fatal — seguimos con ids como display.
        if (process.env.NODE_ENV !== 'production') {
          // eslint-disable-next-line no-console
          console.warn('[airtableAdapter.discoverSchema] listTables failed', err);
        }
      }
    }

    let rawFields: AirtableFieldInfo[];
    try {
      rawFields = await getTableSchema(credentials, p.baseId, p.tableId);
    } catch (err) {
      throw new SchemaDiscoveryError('airtable', (err as Error).message, err);
    }

    return {
      service: 'airtable',
      version: AIRTABLE_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData: {
        base:   { id: p.baseId,  name: baseName  },
        table:  { id: p.tableId, name: tableName },
        fields: rawFields.map((f) => ({
          id:         f.id,
          name:       f.name,
          type:       f.type,
          nativeType: airtableTypeToNativeKey(f.type),
          options:    f.options,
        })),
      },
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('airtable', resource, operation);
    return { service: 'airtable', ...profile };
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
    // Defensive copy — caller no muta el catalog interno.
    return NATIVE_TYPE_CATALOG.map((m) => ({ ...m }));
  },

  // ── Execution-time ─────────────────────────────────────────────
  //
  // Airtable HTTP API shape (compatible con airtableExecutor existente):
  //
  //   create:  { base, table, fields: {...}, typecast? }
  //   update:  { base, table, recordId, fields: {...}, typecast? }
  //   upsert:  { base, table, fields: {...}, fieldsToMergeOn: [...], typecast? }
  //   delete:  { base, table, recordId }
  //   get:     { base, table, recordId }
  //   getMany: { base, table, options: { limit?, view?, filterByFormula? } }
  //   search:  { base, table, options: { filterByFormula?, limit?, view? } }
  //
  // El schema snapshot aporta base+table; el resto sale de
  // resolvedOutbound / identity / profile.
  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    const base  = (serviceSchemaSnapshot as { base?: { id?: string } })?.base?.id;
    const table = (serviceSchemaSnapshot as { table?: { id?: string } })?.table?.id;
    if (!base || !table) {
      throw new Error(
        `airtableAdapter.assembleRequest: schema snapshot missing base.id or table.id`,
      );
    }

    // Type-safety pass — solo se ejecuta si el caller pasó outboundBindings
    // (pipeline canonical lo hace; los tests legacy puede que no). Cuando
    // se ejecuta, lanza UnknownNativeTypeError o UnsafeSerializationError
    // antes de armar el request — fail-loud > corrupt remote data.
    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForAirtable(b.serviceField, b.serviceNativeType, value);
      }
    }

    // resolvedOutbound contiene en sus keys serviceFields. Los que apuntan
    // a campos de DATA (fields.<Name>) van bajo `fields:`. Los que son
    // params del endpoint (typecast, view, filterByFormula, limit) se
    // promueven a `options:{...}` para alinear con airtableExecutor.
    const fields:  Record<string, unknown> = {};
    const options: Record<string, unknown> = {};
    let   typecast: boolean | undefined;
    let   filterByFormula: string | undefined;
    let   view:  string | undefined;
    let   limit: number | undefined;

    for (const [key, value] of Object.entries(resolvedOutbound)) {
      if (key === 'typecast' && typeof value === 'boolean') {
        typecast = value; continue;
      }
      if (key === 'filterByFormula' && typeof value === 'string') {
        filterByFormula = value; continue;
      }
      if (key === 'view' && typeof value === 'string') {
        view = value; continue;
      }
      if (key === 'limit' && typeof value === 'number') {
        limit = value; continue;
      }
      // Convención: data-cell fields se referencian como `fields.<Name>`
      // o simplemente como `<Name>`. Aceptamos ambos prefijos.
      const fieldName = key.startsWith('fields.') ? key.slice('fields.'.length) : key;
      fields[fieldName] = value;
    }

    // Build per operation
    //
    // typecast nesting note:
    //   El airtableExecutor lee `parameters.options?.typecast` (no top-level).
    //   Por eso lo promovemos a `options: { typecast }` en create/update/upsert.
    //   Top-level no lo lee nadie y daba bug silencioso (Fase 6.1).
    switch (profile.operation) {
      case 'create': {
        const params: Record<string, unknown> = { base, table, fields };
        if (typecast !== undefined) params.options = { typecast };
        return params;
      }

      case 'update': {
        if (identity.kind !== 'externalId') {
          throw new Error(`airtable update requires identity.kind=externalId, got ${identity.kind}`);
        }
        const params: Record<string, unknown> = {
          base, table,
          recordId: String(identity.value),
          fields,
        };
        if (typecast !== undefined) params.options = { typecast };
        return params;
      }

      case 'upsert': {
        if (identity.kind !== 'fieldMatch') {
          throw new Error(`airtable upsert requires identity.kind=fieldMatch, got ${identity.kind}`);
        }
        const mergeFieldNames = Object.keys(identity.mergeFields);
        const params: Record<string, unknown> = {
          base, table,
          fields,
          fieldsToMergeOn: mergeFieldNames,
        };
        if (typecast !== undefined) params.options = { typecast };
        return params;
      }

      case 'delete': {
        if (identity.kind !== 'externalId') {
          throw new Error(`airtable delete requires identity.kind=externalId, got ${identity.kind}`);
        }
        return { base, table, recordId: String(identity.value) };
      }

      case 'get': {
        if (identity.kind !== 'externalId') {
          throw new Error(`airtable get requires identity.kind=externalId, got ${identity.kind}`);
        }
        return { base, table, recordId: String(identity.value) };
      }

      case 'getMany':
      case 'search': {
        if (filterByFormula !== undefined) options.filterByFormula = filterByFormula;
        if (view  !== undefined)            options.view  = view;
        if (limit !== undefined)            options.limit = limit;
        // Fase 6.2 — paginación: el pipeline pasa el offset de la página
        // anterior y aquí lo materializamos en `options.offset` para que
        // el airtableExecutor lo traduzca a query string.
        if (continuationToken)              options.offset = continuationToken;
        return { base, table, options };
      }

      default:
        throw new UnsupportedOperationError('airtable', profile.resource, profile.operation);
    }
  },

  // El response de Airtable tiene dos shapes:
  //   single: { id, fields, createdTime }
  //   many:   { records: [{ id, fields, createdTime }, ...] } | { records: [...], offset? }
  //
  // Normalizamos a `ParsedResponseItem[]`. Para identity capturamos
  // `id` como externalId (Airtable's recordId).
  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    // The legacy ServiceExecutor wraps responses as { success, data, error }.
    // Strip that envelope if present; the adapter works with `data`.
    const inner: any =
      typeof rawResponse === 'object' && rawResponse !== null && 'success' in rawResponse
        ? (rawResponse as { data?: unknown; success?: boolean }).data
        : rawResponse;

    if (inner == null) return [];

    if (profile.batchInbound) {
      // Expected shape: { records: [...] } o array directo
      const records = Array.isArray(inner) ? inner : (inner as { records?: unknown[] })?.records;
      if (!Array.isArray(records)) return [];
      return records.map((r) => parseAirtableRecord(r));
    }

    // Single-item op (create/update/upsert/get).
    // Algunos shapes legacy devuelven { records: [single] }; soportamos.
    if (typeof inner === 'object' && Array.isArray((inner as { records?: unknown[] }).records)) {
      const recs = (inner as { records: unknown[] }).records;
      if (recs.length === 0) return [];
      return [parseAirtableRecord(recs[0])];
    }
    return [parseAirtableRecord(inner)];
  },

  // Fase 6.2 — paginación: Airtable responde con `offset: <token>` cuando
  // hay más páginas de la operación batch (getMany/search). El pipeline
  // llama esto tras cada página para decidir si loopear.
  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    // Strip envelope { success, data } si presente.
    const inner: any =
      'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;
    if (inner == null || typeof inner !== 'object') return null;

    const offset = (inner as { offset?: unknown }).offset;
    return typeof offset === 'string' && offset.length > 0 ? offset : null;
  },
};

/** Normaliza un record Airtable single → ParsedResponseItem. */
function parseAirtableRecord(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { id?: string; fields?: Record<string, unknown>; createdTime?: string };
  const cellFields = r.fields ?? {};
  // Promote system fields al mismo bag que data-cells, para que inbound
  // bindings puedan referenciarlos por su serviceField name (ej. 'id',
  // 'createdTime') sin distinguir capas.
  const fields: Record<string, unknown> = {
    ...cellFields,
    ...(r.id          !== undefined ? { id:          r.id }          : {}),
    ...(r.createdTime !== undefined ? { createdTime: r.createdTime } : {}),
  };
  return {
    fields,
    identity: r.id ? { externalId: r.id } : null,
    raw: rec,
  };
}

// Helper de identityKind explícito por si el caller quiere disparar
// validaciones específicas sin invocar el profile completo.
export function airtableIdentityKindFor(operation: string): Identity['kind'] {
  return airtableHandshakeAdapter.actionProfile('record', operation).identityKind;
}

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
// Cualquiera que importe este módulo deja Airtable listo en el registry.
// El executor handshake-driven no necesita conocer a Airtable: solo
// asegurarse de que este módulo se importe en algún punto del bundle.
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(airtableHandshakeAdapter);
