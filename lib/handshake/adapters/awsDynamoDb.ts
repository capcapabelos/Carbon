// lib/handshake/adapters/awsDynamoDb.ts
// ═══════════════════════════════════════════════════════════════════
// AwsDynamoDbHandshakeAdapter — Fase 7.2
// ═══════════════════════════════════════════════════════════════════
//
// Segundo servicio del paradigma handshake. Sigue el mismo patrón que
// `airtable.ts`: los handlers del executor legacy (lib/executors/services/
// awsDynamoDb.executor.ts) NO se tocan; el adapter produce la shape
// que ellos esperan (`tableName`, `keysUi`, `fieldsUi`, `eavUi`, etc.).
//
// Diferencias estructurales con Airtable
// ──────────────────────────────────────
//   1. Sin Meta API: DescribeTable solo da keys; los attributes son
//      dinámicos por-item. El sample-scan (Fase 7.1) los descubre.
//   2. Composite keys: HASH-only (1 key) o HASH+RANGE (2 keys). El
//      identityKind unificado es `fieldMatch` para cubrir ambos.
//   3. Pagination: `LastEvaluatedKey` es objeto, no string opaco. Lo
//      serializamos a JSON para encajar en el `continuationToken: string`
//      del contract. El executor legacy lo internaliza hoy — extra-
//      pipeline pagination quedará disponible cuando el executor
//      surface `lastEvaluatedKey` en su response meta (Fase 7.4).
//   4. typecast / Meta-API rate limits: no aplican (AWS SDK gestiona
//      retry adaptive built-in).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  describeTable,
  sampleAttributes,
  type AwsDynamoDbFieldInfo,
  type AwsDynamoDbTableSchema,
} from '@/lib/services/awsDynamoDb/schema';
import type {
  AwsDynamoDbSchemaData,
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

const DDB = 'awsdynamodb:';
const DDB_API_VERSION = '2012-08-10'; // DynamoDB API version pin

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases de entries:
//   · Endpoint-level (systemField=true) — viven a nivel del request,
//     no son attributes de un item. El user los configura como
//     outbound bindings con sources kind='static' o 'contextual'.
//   · Data-cell (systemField=false) — los 10 attribute types de DynamoDB.
//
// Todos los types data-cell son writable. DynamoDB no tiene read-only
// computed columns como Airtable formulas — los rollups/computeds
// viven a nivel app, no del servicio.

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  { nativeType: `${DDB}tableName`,                canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}region`,                   canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}returnAll`,                canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${DDB}limit`,                    canonical: 'Integer', writable: true,  systemField: true  },
  { nativeType: `${DDB}filterExpression`,         canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}keyConditionExpression`,   canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}projectionExpression`,     canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}indexName`,                canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${DDB}scan`,                     canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${DDB}simple`,                   canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${DDB}select`,                   canonical: 'String',  writable: true,  systemField: true  },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${DDB}string`,    canonical: 'String',     writable: true, systemField: false },
  { nativeType: `${DDB}number`,    canonical: 'Double',     writable: true, systemField: false },
  { nativeType: `${DDB}binary`,    canonical: 'Binary',     writable: true, systemField: false },
  { nativeType: `${DDB}boolean`,   canonical: 'Boolean',    writable: true, systemField: false },
  { nativeType: `${DDB}null`,      canonical: 'Object',     writable: true, systemField: false },
  { nativeType: `${DDB}list`,      canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${DDB}map`,       canonical: 'Object',     writable: true, systemField: false },
  { nativeType: `${DDB}stringSet`, canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${DDB}numberSet`, canonical: 'Array',      writable: true, systemField: false },
  { nativeType: `${DDB}binarySet`, canonical: 'Array',      writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred DynamoDB native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────
//
// Defaults conservadores. El UI NativeTypePicker (Fase 6.6) muestra
// disambiguator cuando el canonical tiene 2+ candidates writable
// (Array → list/stringSet/numberSet/binarySet).

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:     `${DDB}string`,
  Text:       `${DDB}string`,
  Enum:       `${DDB}string`,
  Email:      `${DDB}string`,
  URL:        `${DDB}string`,
  Phone:      `${DDB}string`,
  UUID:       `${DDB}string`,
  Boolean:    `${DDB}boolean`,
  Short:      `${DDB}number`,
  Integer:    `${DDB}number`,
  Long:       `${DDB}number`,
  Float:      `${DDB}number`,
  Double:     `${DDB}number`,
  Decimal:    `${DDB}number`,
  Date:       `${DDB}string`,    // ISO string convention
  Timestamp:  `${DDB}string`,    // ISO string convention
  Object:     `${DDB}map`,
  Array:      `${DDB}list`,      // user can pick stringSet/numberSet via NativeTypePicker
  Binary:     `${DDB}binary`,
  // Sin native: Vector, GeoPoint, Geohash, Geometry, Time, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='item')
// ──────────────────────────────────────────────────────────────────
//
// 4 ops del executor legacy: upsert / get / getAll / delete.
//
//   upsert  → reciprocal: write attrs + capture echo / IDs back to OT
//   get     → inbound: hidrata OT desde un item existente
//   getAll  → inbound batch: sync de muchos items
//   delete  → outbound: remove from service, no body/response
//
// IdentityKind unificado en `fieldMatch` (cubre HASH-only y HASH+RANGE
// — el wizard valida count contra schema.keySchema en sign-time).
// `getAll` usa `insertOnly` (batch sin matching).

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'item:upsert': {
    resource: 'item', operation: 'upsert', contract: 'reciprocal',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'item:get': {
    resource: 'item', operation: 'get', contract: 'inbound',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: false, hasInbound: true, batchInbound: false,
  },
  'item:getAll': {
    resource: 'item', operation: 'getAll', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  },
  'item:delete': {
    resource: 'item', operation: 'delete', contract: 'outbound',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: false, hasInbound: false, batchInbound: false,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface AwsDynamoDbDiscoveryParams extends AdapterDiscoveryParams {
  tableName:    string;
  region?:      string;
  /** Tamaño del sample-scan; default 50. */
  sampleSize?:  number;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${DDB}string`,
]);

/**
 * Type-safety pass para outbound bindings. Misma policy que airtable:
 *   · nativeType desconocido → UnknownNativeTypeError
 *   · objeto/array a text-class → UnsafeSerializationError
 *   · system fields skipean check (viven endpoint-level)
 *   · null/undefined bypass (bindings opcionales sin valor)
 */
function validateOutboundBindingForDynamo(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('awsdynamodb', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'awsdynamodb', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

/**
 * Lee el AttributeType (S/N/B) del key declarado en el snapshot. Si
 * no se encuentra (drift / snapshot vacío), default a 'S' — es el
 * tipo por defecto que asume DynamoDB para PKs.
 */
function lookupKeyType(
  snapshot: AwsDynamoDbSchemaData | undefined | Record<string, unknown> | null,
  keyName: string,
): 'S' | 'N' | 'B' {
  const data = snapshot as AwsDynamoDbSchemaData | undefined;
  if (!data?.keySchema) return 'S';
  if (data.keySchema.hashKey === keyName)  return data.keySchema.hashType ?? 'S';
  if (data.keySchema.rangeKey === keyName) return data.keySchema.rangeType ?? 'S';
  return 'S';
}

/**
 * Convierte a string apto para la shape `keysUi.keyValues[]`. El
 * executor legacy espera value como string (`String(kv.value)` en línea
 * 176) y construye el `{ [type]: String(value) }` literal.
 */
function stringifyKeyValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const awsDynamoDbHandshakeAdapter: HandshakeServiceAdapter<AwsDynamoDbSchemaData> = {
  service:     'awsdynamodb',
  displayName: 'AWS DynamoDB',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<AwsDynamoDbSchemaData>> {
    const p = params as AwsDynamoDbDiscoveryParams;
    if (!p.tableName) {
      throw new SchemaDiscoveryError('awsdynamodb', 'missing tableName');
    }

    const region = p.region ?? credentials.region ?? 'us-east-1';

    let tableSchema: AwsDynamoDbTableSchema;
    try {
      tableSchema = await describeTable(credentials, p.tableName, region);
    } catch (err) {
      throw new SchemaDiscoveryError('awsdynamodb', (err as Error).message, err);
    }

    let fields: AwsDynamoDbFieldInfo[] = [];
    try {
      fields = await sampleAttributes(
        credentials, p.tableName, region, p.sampleSize ?? 50,
      );
    } catch (err) {
      // Best-effort: si el sample-scan falla (permisos, throttle), seguimos
      // con solo los key fields del describeTable. El UI handlea la lista vacía.
      // eslint-disable-next-line no-console
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[awsDynamoDbAdapter.discoverSchema] sampleAttributes failed', err);
      }
    }

    // Si el sample no devolvió nada (tabla vacía), aún emitimos las keys
    // como fields visibles — sin esto el wizard no puede mappear ni el PK.
    if (fields.length === 0) {
      fields.push({
        name:        tableSchema.keySchema.hashKey,
        type:        tableSchema.keySchema.hashType,
        nativeType:  `${DDB}${dynamoTypeToNativeName(tableSchema.keySchema.hashType)}`,
        isKey:       true,
        occurrences: 0,
      });
      if (tableSchema.keySchema.rangeKey) {
        fields.push({
          name:        tableSchema.keySchema.rangeKey,
          type:        tableSchema.keySchema.rangeType ?? 'S',
          nativeType:  `${DDB}${dynamoTypeToNativeName(tableSchema.keySchema.rangeType ?? 'S')}`,
          isKey:       true,
          occurrences: 0,
        });
      }
    }

    return {
      service: 'awsdynamodb',
      version: DDB_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData: {
        region,
        table: {
          name: tableSchema.name,
          arn:  tableSchema.arn,
          itemCount: tableSchema.itemCount,
          status:    tableSchema.status,
        },
        keySchema: tableSchema.keySchema,
        fields,
        indexes: tableSchema.indexes,
      },
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('awsdynamodb', resource, operation);
    return { service: 'awsdynamodb', ...profile };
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
  //
  // Produce la shape legacy del executor (lib/executors/services/
  // awsDynamoDb.executor.ts):
  //
  //   item:upsert  → { tableName, dataToSend:'defineBelow',
  //                    fieldsUi: { fieldValues: [{fieldId, fieldValue}] },
  //                    additionalFields, simple }
  //   item:get     → { tableName, keysUi: { keyValues: [{key,value,type}] },
  //                    additionalFields, simple }
  //   item:delete  → idem item:get + ReturnValues
  //   item:getAll  → { tableName, scan, eavUi, filterExpression,
  //                    keyConditionExpression, options, returnAll, limit, simple }
  //
  // Las keys vienen del `identity.mergeFields` (fieldMatch). Para
  // upsert se merge con resolvedOutbound — DynamoDB pone TODO el
  // item en el body, las PKs y las attrs comparten namespace.

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    const data = serviceSchemaSnapshot as unknown as AwsDynamoDbSchemaData | undefined;
    const tableName = data?.table?.name;
    if (!tableName) {
      throw new Error(
        `awsDynamoDbAdapter.assembleRequest: schema snapshot missing table.name`,
      );
    }

    // Type-safety pass (Fase 6.1 contract — opt-in via outboundBindings).
    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForDynamo(b.serviceField, b.serviceNativeType, value);
      }
    }

    // Particionar resolvedOutbound: data-cell attrs vs endpoint params.
    const dataAttrs:    Record<string, unknown> = {};
    const endpointOpts: Record<string, unknown> = {};

    let returnAll: boolean | undefined;
    let limit:     number  | undefined;
    let filterExpression:       string | undefined;
    let keyConditionExpression: string | undefined;
    let projectionExpression:   string | undefined;
    let indexName:              string | undefined;
    let scan:                   boolean | undefined;
    let simple:                 boolean | undefined;
    let select:                 string | undefined;

    for (const [key, value] of Object.entries(resolvedOutbound)) {
      switch (key) {
        case 'returnAll':              returnAll              = value as boolean; continue;
        case 'limit':                  limit                  = value as number;  continue;
        case 'filterExpression':       filterExpression       = value as string;  continue;
        case 'keyConditionExpression': keyConditionExpression = value as string;  continue;
        case 'projectionExpression':   projectionExpression   = value as string;  continue;
        case 'indexName':              indexName              = value as string;  continue;
        case 'scan':                   scan                   = value as boolean; continue;
        case 'simple':                 simple                 = value as boolean; continue;
        case 'select':                 select                 = value as string;  continue;
      }
      dataAttrs[key] = value;
    }

    if (projectionExpression) endpointOpts.projectionExpression = projectionExpression;
    if (indexName)            endpointOpts.indexName            = indexName;

    switch (profile.operation) {
      case 'upsert': {
        if (identity.kind !== 'fieldMatch') {
          throw new Error(
            `awsdynamodb upsert requires identity.kind=fieldMatch, got ${identity.kind}`,
          );
        }
        // Merge keys + attrs → fieldsUi para el executor legacy.
        // Las keys ganan si colisionan con un outbound binding (que
        // sería un usage error del wizard, pero defendemos).
        const merged = { ...dataAttrs, ...identity.mergeFields };
        const fieldValues = Object.entries(merged).map(([fieldId, fieldValue]) => ({
          fieldId, fieldValue,
        }));
        const params: Record<string, unknown> = {
          tableName,
          dataToSend: 'defineBelow',
          fieldsUi:   { fieldValues },
        };

        // Fase 8.3 — emit fieldsNativeTypes map para que el executor's
        // `marshalItem` honre la elección del usuario en NativeTypePicker
        // (Array canonical → list | stringSet | numberSet | binarySet).
        // Sin esto, todos los arrays se marshalan como L (Bug 3 audit).
        // Solo data-cell bindings (no system fields ni keys) — los keys
        // se marshalan via heurística (S/N/B según JS type, suficiente).
        if (outboundBindings && outboundBindings.length > 0) {
          const fieldsNativeTypes: Record<string, string> = {};
          for (const b of outboundBindings) {
            const mapping = NATIVE_BY_KEY.get(b.serviceNativeType);
            if (!mapping || mapping.systemField) continue;
            fieldsNativeTypes[b.serviceField] = b.serviceNativeType;
          }
          if (Object.keys(fieldsNativeTypes).length > 0) {
            params.fieldsNativeTypes = fieldsNativeTypes;
          }
        }

        if (simple !== undefined) params.simple = simple;
        return params;
      }

      case 'get': {
        if (identity.kind !== 'fieldMatch') {
          throw new Error(
            `awsdynamodb get requires identity.kind=fieldMatch, got ${identity.kind}`,
          );
        }
        const keyValues = Object.entries(identity.mergeFields).map(([k, v]) => ({
          key:   k,
          value: stringifyKeyValue(v),
          type:  lookupKeyType(data, k),
        }));
        const params: Record<string, unknown> = {
          tableName,
          keysUi: { keyValues },
        };
        if (simple !== undefined)             params.simple             = simple;
        if (select)                           params.select             = select;
        if (Object.keys(endpointOpts).length) params.additionalFields   = endpointOpts;
        return params;
      }

      case 'delete': {
        if (identity.kind !== 'fieldMatch') {
          throw new Error(
            `awsdynamodb delete requires identity.kind=fieldMatch, got ${identity.kind}`,
          );
        }
        const keyValues = Object.entries(identity.mergeFields).map(([k, v]) => ({
          key:   k,
          value: stringifyKeyValue(v),
          type:  lookupKeyType(data, k),
        }));
        return {
          tableName,
          keysUi: { keyValues },
          returnValues: 'NONE',
        };
      }

      case 'getAll': {
        const params: Record<string, unknown> = {
          tableName,
          scan: scan !== undefined ? scan : true,
          // Fase 8.4 — el pipeline handshake maneja la pagination.
          // singlePage=true le dice al executor: "una vuelta del do-while
          // y devolveme el lastEvaluatedKey en meta". El pipeline loopea
          // externamente vía continuationToken hasta agotar (cap MAX_PAGES).
          // El comportamiento legacy (internal pagination cap 100) sigue
          // disponible cuando el caller llama el executor sin singlePage.
          singlePage: true,
        };
        if (filterExpression)        params.filterExpression       = filterExpression;
        if (keyConditionExpression)  params.keyConditionExpression = keyConditionExpression;
        if (select)                  params.select                 = select;
        if (returnAll !== undefined) params.returnAll              = returnAll;
        if (limit !== undefined)     params.limit                  = limit;
        if (simple !== undefined)    params.simple                 = simple;
        if (Object.keys(endpointOpts).length) params.options = endpointOpts;

        // Pagination: si el pipeline pasa un continuationToken (del
        // round previo), lo deserializamos a exclusiveStartKey.
        if (continuationToken) {
          try {
            const lastKey = JSON.parse(continuationToken);
            (params.options as Record<string, unknown> | undefined ?? (params.options = {} as Record<string, unknown>));
            (params.options as Record<string, unknown>).exclusiveStartKey = lastKey;
          } catch {
            // Token corrupt — ignoramos para evitar abortar el run.
          }
        }
        return params;
      }

      default:
        throw new UnsupportedOperationError(
          'awsdynamodb', profile.resource, profile.operation,
        );
    }
  },

  // El response del legacy executor wraps en { success, data, error }.
  // `parseResponse` se invoca con el response completo (incluyendo
  // success). Strip el envelope y normaliza por op.
  //
  //   item:upsert  → { item: {...} }                      → [{ fields: item }]
  //   item:get     → simplifiedItem                       → [{ fields: item }]
  //   item:getAll  → [...items]                           → items.map(...)
  //   item:delete  → { deleted: true, oldItem? }          → []
  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const inner: any =
      typeof rawResponse === 'object' && rawResponse !== null && 'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;

    if (inner == null) return [];

    switch (profile.operation) {
      case 'getAll': {
        const items = Array.isArray(inner) ? inner : (inner as { items?: unknown[] }).items;
        if (!Array.isArray(items)) return [];
        return items.map((rec) => parseDynamoItem(rec));
      }

      case 'upsert': {
        // Legacy returns { item: {...} } where item es el input echoed.
        // Para reciprocal: lo tratamos como response — el OT sync
        // populates inbound bindings desde estos fields.
        const item = (inner as { item?: unknown }).item ?? inner;
        return [parseDynamoItem(item)];
      }

      case 'get': {
        // Legacy returns the simplified item directly under data.
        return [parseDynamoItem(inner)];
      }

      case 'delete': {
        // hasInbound=false → applyInbound es no-op de todos modos.
        return [];
      }
    }

    return [];
  },

  // Pagination contract — Fase 6.2.
  //
  // El executor legacy hoy NO surface `lastEvaluatedKey` en su response
  // meta. Devolvemos null por default; cuando Fase 7.4 expose el cursor,
  // este helper lo lee de `data.meta.lastEvaluatedKey` automáticamente.
  //
  // Mientras tanto, tablas grandes funcionan vía el internal pagination
  // del executor (cap 100 páginas × 100 items = 10K items) cuando
  // `returnAll=true`.
  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    const inner: any =
      'success' in rawResponse
        ? (rawResponse as { data?: unknown; meta?: unknown }).data ?? rawResponse
        : rawResponse;
    if (!inner) return null;

    // Si el executor surface el cursor (Fase 7.4 future), lo leemos de
    // varios shapes posibles.
    const meta = (rawResponse as { meta?: { lastEvaluatedKey?: unknown } }).meta;
    const lastKey = (inner as { lastEvaluatedKey?: unknown }).lastEvaluatedKey
                  ?? meta?.lastEvaluatedKey;
    if (!lastKey || typeof lastKey !== 'object') return null;
    try {
      return JSON.stringify(lastKey);
    } catch {
      return null;
    }
  },
};

// ──────────────────────────────────────────────────────────────────
// Internal helpers
// ──────────────────────────────────────────────────────────────────

/**
 * `dynamoTypeToNativeKey` del schema.ts es para los 10 attribute types
 * completos. Para keys solo soporta S/N/B; reusamos el switch acá para
 * mapping inline sin importar el helper completo (evita dep cycle).
 */
function dynamoTypeToNativeName(t: 'S' | 'N' | 'B'): string {
  switch (t) {
    case 'S': return 'string';
    case 'N': return 'number';
    case 'B': return 'binary';
  }
}

/** Normaliza un item DynamoDB simplified → ParsedResponseItem. */
function parseDynamoItem(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  // El executor legacy ya hace simplifyItem (strips type discriminators).
  // Aquí solo aceptamos el plain object.
  const fields = rec as Record<string, unknown>;
  return {
    fields,
    // Identity capture: DynamoDB no asigna IDs server-side (a diferencia
    // de Airtable's recordId). El user provee las keys siempre. Por eso
    // dejamos identity=null y el sync layer usa los inbound bindings
    // para resolver las primary key fields del OT.
    identity: null,
    raw: rec,
  };
}

/** Helper de identityKind explícito (paralelo a airtableIdentityKindFor). */
export function awsDynamoDbIdentityKindFor(operation: string): Identity['kind'] {
  return awsDynamoDbHandshakeAdapter.actionProfile('item', operation).identityKind;
}

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(awsDynamoDbHandshakeAdapter);
