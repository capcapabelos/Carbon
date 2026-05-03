// lib/handshake/adapters/googleBigQuery.ts
// ═══════════════════════════════════════════════════════════════════
// GoogleBigQueryHandshakeAdapter — Fase 9.3
// ═══════════════════════════════════════════════════════════════════
//
// Tercer servicio del paradigma handshake. BigQuery es analytics
// warehouse columnar: el caso pivote canónico es `record:getAll`
// (query enriquece OT — Airbnb/Spotify/cualquier stack data-driven
// en GCP). El otro paradigma BQ — `record:create` — vive bajo el
// contract `governed` y NO pasa por handshake (ETL pipelines tipo
// Dataflow/Airflow/Pub/Sub→BQ dominan ese caso).
//
// Diferencias estructurales con Airtable + DynamoDB
// ──────────────────────────────────────────────────
//   1. Sin Meta/DescribeTable de "items": BQ tiene schema FIJO
//      (fields[]) por table — no necesitamos sample-scan. Los types
//      vienen exactos del REST API.
//   2. SQL es la primary outbound: el user bindea `sqlQuery` como
//      system field. Sin sqlQuery no hay query — Fase 9.5 valida.
//   3. Pagination: `pageToken` (no offset). Fase 9.4 expone
//      `meta.pageToken` desde el executor; el adapter lee y devuelve
//      desde `extractContinuationToken`.
//   4. Sin escritura por handshake: solo `getAll` está aquí. Si en
//      el futuro aparece pivote para `insert` reciprocal, se añade
//      sin tocar el contract.
//   5. STRUCT/RECORD se colapsan a `googlebigquery:struct` (Object
//      canonical) — la nesting cruda queda preservada en
//      `serviceData.fields[].fields[]` para futuro dot-path.
//   6. NUMERIC/BIGNUMERIC mapean a `Decimal` — string passthrough
//      (BIGNUMERIC es 76-digit, parseFloat lo destruye).
//   7. GEOGRAPHY → `String` (raw WKT). Sin parser por ahora; se
//      promueve a GeoPoint cuando un cliente real lo pida.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  bigQueryTypeToNativeKey,
  getTableSchema,
  type BigQueryFieldInfo,
} from '@/lib/services/googleBigQuery/schema';
import type {
  CanonicalDataType,
  GoogleBigQueryFieldDescriptor,
  GoogleBigQuerySchemaData,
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

const BQ = 'googlebigquery:';
const BQ_API_VERSION = 'v2'; // BigQuery REST API version pin

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases de entries:
//   · Endpoint-level (systemField=true) — params del request, no fields
//     de datos. El user los bindea como outbound con `static` o
//     `contextual`. `sqlQuery` es el ÚNICO required (Fase 9.5 valida).
//   · Data-cell (systemField=false) — los 14 types de BigQuery + array.
//
// Todos data-cell types son writable. BigQuery no tiene "read-only"
// computed columns como Airtable formulas (las views/MVs son tablas
// distintas, no columnas dentro de una tabla normal).

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  // sqlQuery es THE main outbound — required en Fase 9.5 validateBody
  { nativeType: `${BQ}sqlQuery`,           canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${BQ}projectId`,          canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${BQ}location`,           canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${BQ}defaultDataset`,     canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${BQ}useLegacySql`,       canonical: 'Boolean', writable: true,  systemField: true  },
  // BQ acepta maxBytesBilled como int o string-int (puede exceder JS Number).
  { nativeType: `${BQ}maximumBytesBilled`, canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${BQ}timeoutMs`,          canonical: 'Integer', writable: true,  systemField: true  },
  { nativeType: `${BQ}returnAll`,          canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${BQ}limit`,              canonical: 'Integer', writable: true,  systemField: true  },
  { nativeType: `${BQ}dryRun`,             canonical: 'Boolean', writable: true,  systemField: true  },
  { nativeType: `${BQ}includeSchema`,      canonical: 'Boolean', writable: true,  systemField: true  },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${BQ}string`,     canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${BQ}bytes`,      canonical: 'Binary',    writable: true, systemField: false },
  { nativeType: `${BQ}int64`,      canonical: 'Long',      writable: true, systemField: false },
  { nativeType: `${BQ}float64`,    canonical: 'Double',    writable: true, systemField: false },
  // Decimal — string passthrough preserva precisión arbitraria.
  // BIGNUMERIC es 76-digit; parseFloat la destruye → corruption silenciosa.
  { nativeType: `${BQ}numeric`,    canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${BQ}bignumeric`, canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${BQ}bool`,       canonical: 'Boolean',   writable: true, systemField: false },
  { nativeType: `${BQ}date`,       canonical: 'Date',      writable: true, systemField: false },
  // DATETIME es timestamp sin TZ — mapea a Timestamp canonical (la convención
  // del OT es ISO string, el caller decide cómo leerlo).
  { nativeType: `${BQ}datetime`,   canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${BQ}time`,       canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${BQ}timestamp`,  canonical: 'Timestamp', writable: true, systemField: false },
  // GEOGRAPHY → String (WKT raw). Pragmático; sin parser.
  { nativeType: `${BQ}geography`,  canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${BQ}json`,       canonical: 'Object',    writable: true, systemField: false },
  // STRUCT/RECORD colapsados — Object canonical. La nesting queda
  // disponible en el snapshot; futuro Fase 10+ puede exponer dot-path.
  { nativeType: `${BQ}struct`,     canonical: 'Object',    writable: true, systemField: false },
  { nativeType: `${BQ}array`,      canonical: 'Array',     writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred BigQuery native (default cuando el user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${BQ}string`,
  Text:      `${BQ}string`,
  Enum:      `${BQ}string`,
  Email:     `${BQ}string`,
  URL:       `${BQ}string`,
  Phone:     `${BQ}string`,
  UUID:      `${BQ}string`,
  Boolean:   `${BQ}bool`,
  Short:     `${BQ}int64`,
  Integer:   `${BQ}int64`,
  Long:      `${BQ}int64`,
  Float:     `${BQ}float64`,
  Double:    `${BQ}float64`,
  // Decimal default a NUMERIC; user puede pickear BIGNUMERIC vía NativeTypePicker.
  Decimal:   `${BQ}numeric`,
  Date:      `${BQ}date`,
  Time:      `${BQ}time`,
  Timestamp: `${BQ}timestamp`,
  Object:    `${BQ}json`,    // user puede preferir struct si la query devuelve RECORD
  Array:     `${BQ}array`,
  Binary:    `${BQ}bytes`,
  // Sin equivalente nativo: Vector, GeoPoint, Geohash, Geometry, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='record')
// ──────────────────────────────────────────────────────────────────
//
// Solo `getAll` es handshake-driven en BQ. `create` queda governed
// (audit-only) — los ETL pipelines GCP nativos son la ruta canónica
// para inserts. La matriz declara solo lo que esta adapter implementa.
//
// `getAll`:
//   contract='inbound'      — query → enriquece OT
//   needsIdentity=false     — batch, sin matching per-row
//   identityKind='insertOnly'
//   hasOutbound=true        — sqlQuery + endpoint params son outbound bindings
//   hasInbound=true         — columns del response → properties del OT
//   batchInbound=true       — pipeline itera la response array
//
// El paradigma `insertOnly` + identity=null per row encaja naturalmente
// con el request-side fallback de la Fase 8.2: BQ no asigna IDs a rows
// (son query results, no records persistidos), igual que DynamoDB.

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'record:getAll': {
    resource: 'record', operation: 'getAll', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: true, hasInbound: true, batchInbound: true,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface GoogleBigQueryDiscoveryParams extends AdapterDiscoveryParams {
  projectId: string;
  datasetId: string;
  tableId:   string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${BQ}string`,
  `${BQ}geography`, // WKT raw es string
]);

/**
 * Type-safety pass para outbound bindings. Misma policy que airtable +
 * dynamodb:
 *   · nativeType desconocido → UnknownNativeTypeError
 *   · objeto/array a text-class → UnsafeSerializationError
 *   · system fields skipean check (viven endpoint-level)
 *   · null/undefined bypass
 */
function validateOutboundBindingForBigQuery(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('googlebigquery', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'googlebigquery', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

/**
 * Convierte un BigQueryFieldInfo del schema service helper al
 * GoogleBigQueryFieldDescriptor del snapshot. Recursivo para STRUCT.
 */
function fieldInfoToDescriptor(f: BigQueryFieldInfo): GoogleBigQueryFieldDescriptor {
  const nested = Array.isArray(f.fields)
    ? f.fields.map(fieldInfoToDescriptor)
    : undefined;
  return {
    name:        f.name,
    type:        f.type,
    mode:        f.mode,
    nativeType:  f.nativeType,
    description: f.description,
    ...(nested ? { fields: nested } : {}),
  };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const googleBigQueryHandshakeAdapter:
  HandshakeServiceAdapter<GoogleBigQuerySchemaData> = {
  service:     'googlebigquery',
  displayName: 'Google BigQuery',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<GoogleBigQuerySchemaData>> {
    const p = params as GoogleBigQueryDiscoveryParams;
    if (!p.projectId) throw new SchemaDiscoveryError('googlebigquery', 'missing projectId');
    if (!p.datasetId) throw new SchemaDiscoveryError('googlebigquery', 'missing datasetId');
    if (!p.tableId)   throw new SchemaDiscoveryError('googlebigquery', 'missing tableId');

    let raw;
    try {
      raw = await getTableSchema(credentials, p.projectId, p.datasetId, p.tableId);
    } catch (err) {
      throw new SchemaDiscoveryError('googlebigquery', (err as Error).message, err);
    }

    return {
      service: 'googlebigquery',
      version: BQ_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData: {
        project: { id: p.projectId },
        dataset: { id: p.datasetId },
        table:   {
          id:          p.tableId,
          type:        raw.type,
          description: raw.description,
          numRows:     raw.numRows,
        },
        location: raw.location,
        fields:   (raw.fields ?? []).map(fieldInfoToDescriptor),
      },
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('googlebigquery', resource, operation);
    return { service: 'googlebigquery', ...profile };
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
  // Produce la shape compatible con el legacy executor
  // (lib/executors/services/googleBigQuery.executor.ts queryRecords):
  //
  //   {
  //     projectId,           // required (default: snapshot.project.id)
  //     sqlQuery,            // required (outbound binding)
  //     returnAll?, limit?,
  //     options?: {
  //       location?, defaultDataset?, useLegacySql?,
  //       maximumBytesBilled?, timeoutMs?, dryRun?, includeSchema?,
  //       pageToken?,        // Fase 9.4 — el pipeline pasa continuation
  //     },
  //     singlePage: true,    // Fase 9.4 signal — pipeline drives pagination
  //   }
  //
  // El executor del 9.4 honra `singlePage`; el legacy lo ignora y
  // sigue su pagination interna (cap 100). Mientras 9.4 no llega,
  // la pipeline solo verá una página completa por round y `extract
  // ContinuationToken` devolverá null → el loop externo termina
  // tras el primer round (= comportamiento legacy preservado).

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    if (profile.operation !== 'getAll') {
      throw new UnsupportedOperationError(
        'googlebigquery', profile.resource, profile.operation,
      );
    }

    const data = serviceSchemaSnapshot as unknown as GoogleBigQuerySchemaData | undefined;
    const snapshotProjectId = data?.project?.id;
    if (!snapshotProjectId) {
      throw new Error(
        `googleBigQueryAdapter.assembleRequest: schema snapshot missing project.id`,
      );
    }

    // Type-safety pass (Fase 6.1 contract — opt-in via outboundBindings).
    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForBigQuery(b.serviceField, b.serviceNativeType, value);
      }
    }

    // Insertonly identity → no per-row matching. Defensive sanity.
    if (identity.kind !== 'insertOnly' && identity.kind !== 'none') {
      throw new Error(
        `googlebigquery getAll requires identity.kind=insertOnly|none, got ${identity.kind}`,
      );
    }

    // Particionar resolvedOutbound: endpoint params reconocidos vs el resto.
    // El resto se ignora — getAll no escribe data cells (es inbound).
    let sqlQuery:           string  | undefined;
    let projectIdOverride:  string  | undefined;
    let location:           string  | undefined;
    let defaultDataset:     string  | undefined;
    let useLegacySql:       boolean | undefined;
    let maximumBytesBilled: string  | undefined;
    let timeoutMs:          number  | undefined;
    let returnAll:          boolean | undefined;
    let limit:              number  | undefined;
    let dryRun:             boolean | undefined;
    let includeSchema:      boolean | undefined;

    for (const [key, value] of Object.entries(resolvedOutbound)) {
      switch (key) {
        case 'sqlQuery':           sqlQuery           = value as string;  continue;
        case 'projectId':          projectIdOverride  = value as string;  continue;
        case 'location':           location           = value as string;  continue;
        case 'defaultDataset':     defaultDataset     = value as string;  continue;
        case 'useLegacySql':       useLegacySql       = value as boolean; continue;
        case 'maximumBytesBilled':
          maximumBytesBilled = typeof value === 'number' ? String(value) : (value as string);
          continue;
        case 'timeoutMs':          timeoutMs          = value as number;  continue;
        case 'returnAll':          returnAll          = value as boolean; continue;
        case 'limit':              limit              = value as number;  continue;
        case 'dryRun':             dryRun             = value as boolean; continue;
        case 'includeSchema':      includeSchema      = value as boolean; continue;
      }
    }

    const finalProjectId =
      typeof projectIdOverride === 'string' && projectIdOverride.length > 0
        ? projectIdOverride
        : snapshotProjectId;

    const params: Record<string, unknown> = {
      projectId: finalProjectId,
      // Fase 9.4 signal — pipeline maneja pagination externa vía
      // continuationToken. El executor legacy ignora este flag.
      singlePage: true,
    };
    if (sqlQuery !== undefined) params.sqlQuery = sqlQuery;
    if (returnAll !== undefined) params.returnAll = returnAll;
    if (limit !== undefined)     params.limit     = limit;

    const opts: Record<string, unknown> = {};
    if (location)                          opts.location           = location;
    if (defaultDataset)                    opts.defaultDataset     = defaultDataset;
    if (useLegacySql !== undefined)        opts.useLegacySql       = useLegacySql;
    if (maximumBytesBilled !== undefined)  opts.maximumBytesBilled = maximumBytesBilled;
    if (timeoutMs !== undefined)           opts.timeoutMs          = timeoutMs;
    if (dryRun !== undefined)              opts.dryRun             = dryRun;
    if (includeSchema !== undefined)       opts.includeSchema      = includeSchema;

    // Pagination: continuationToken viene del round previo. El
    // executor 9.4 lo lee de `options.pageToken` y lo aplica al
    // GET /queries/{jobId}?pageToken=... interno.
    if (continuationToken) opts.pageToken = continuationToken;

    if (Object.keys(opts).length > 0) params.options = opts;

    return params;
  },

  // El response del legacy executor wraps en { success, data, error, meta }.
  // Para getAll, `data` es directamente el array de rows planas (parseRows
  // ya hizo el work). Cada row → ParsedResponseItem con identity=null
  // (BQ rows no tienen ID server-side — son query results, no records).
  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const inner: any =
      typeof rawResponse === 'object' && rawResponse !== null && 'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;

    if (inner == null) return [];

    if (profile.operation !== 'getAll') return [];

    // Dry-run path: el executor devuelve `{ totalBytesProcessed, cacheHit }`
    // como objeto, no array. Sin rows que iterar — pipeline trata como 0 items.
    if (!Array.isArray(inner)) return [];

    return inner.map((row) => parseBigQueryRow(row));
  },

  // Pagination contract — Fase 9.4.
  //
  // El executor surfaces `meta.pageToken` (string) cuando hay más páginas.
  // Si está ausente / null → última página, loop termina.
  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    const meta = (rawResponse as { meta?: { pageToken?: unknown } }).meta;
    const tok  = meta?.pageToken;
    return typeof tok === 'string' && tok.length > 0 ? tok : null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Internal helpers
// ──────────────────────────────────────────────────────────────────

/** Normaliza una row del BQ result → ParsedResponseItem. */
function parseBigQueryRow(row: unknown): ParsedResponseItem {
  if (typeof row !== 'object' || row === null) {
    return { fields: {}, identity: null, raw: row };
  }
  // El executor (parseRows) ya simplificó {f: [{v: ...}]} a object plano.
  return {
    fields:   row as Record<string, unknown>,
    // BQ no asigna IDs a rows. Same paradigm-fix de la Fase 8.2 —
    // contracts insertOnly no requieren identity per-row.
    identity: null,
    raw:      row,
  };
}

/** Helper de identityKind explícito (paralelo a airtable/dynamodb). */
export function googleBigQueryIdentityKindFor(operation: string): Identity['kind'] {
  return googleBigQueryHandshakeAdapter.actionProfile('record', operation).identityKind;
}

// Re-export type translation helper para tests / debug.
export { bigQueryTypeToNativeKey };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(googleBigQueryHandshakeAdapter);
