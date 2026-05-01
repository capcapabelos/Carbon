// ═══════════════════════════════════════════════════════════════════
// lib/services/googleBigQuery/schema.ts — Fase 9.1
//
// Schema introspection for Google BigQuery. Cuatro capabilities expuestas:
//
//   · listProjects(creds)
//       Lista todos los GCP projects accesibles vía la credential OAuth2.
//       Pagina con `pageToken` hasta agotar.
//
//   · listDatasets(creds, projectId)
//       Lista datasets dentro de un project. Algunos datasets viven en
//       una location específica (US, EU, asia-southeast1…) — esa info la
//       devolvemos por dataset para que el wizard pueda warning-loud si
//       el user intenta queryear sin location explícito.
//
//   · listTables(creds, projectId, datasetId)
//       Lista tables (TABLE), views (VIEW), materialized views, snapshots
//       y external tables. Todos son queryables vía SQL.
//
//   · getTableSchema(creds, projectId, datasetId, tableId)
//       Devuelve el schema completo: fields[] con type + mode + description
//       + nested fields (STRUCT/RECORD). Esta es LA fuente de verdad para
//       inbound bindings — el InboundEditor mappea `select` columns desde
//       acá.
//
// Plus:
//   · listLocations() — static list (BQ no expone API para esto). 12
//     regions cubren ~99% de uso real; el user puede pasar string libre
//     si tiene un dataset en un region exótico.
//
// Type translation
// ────────────────
// BigQuery tiene 14 base types + un `mode` orthogonal (NULLABLE/REQUIRED/
// REPEATED). REPEATED convierte cualquier type en ARRAY de ese type.
// Nuestro nativeType encoding:
//
//   mode=REPEATED → `googlebigquery:array` (item type queda en nativeConfig)
//   mode=NULLABLE/REQUIRED:
//     STRING/BYTES        → `googlebigquery:string` / `:bytes`
//     INT64/INTEGER       → `googlebigquery:int64`
//     FLOAT64/FLOAT       → `googlebigquery:float64`
//     NUMERIC             → `googlebigquery:numeric`        (string passthrough)
//     BIGNUMERIC          → `googlebigquery:bignumeric`     (string passthrough)
//     BOOL/BOOLEAN        → `googlebigquery:bool`
//     DATE/DATETIME/TIME  → `googlebigquery:date` / `:datetime` / `:time`
//     TIMESTAMP           → `googlebigquery:timestamp`
//     GEOGRAPHY           → `googlebigquery:geography`      (WKT string)
//     JSON                → `googlebigquery:json`
//     STRUCT/RECORD       → `googlebigquery:struct`
//
// El mapping inverso a CanonicalDataType vive en el adapter (Fase 9.3),
// no acá — schema.ts es solo introspección + namespacing.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const BQ_API = 'https://bigquery.googleapis.com/bigquery/v2';
const BQ = 'googlebigquery:';

// ────────────────────────────────────────────────────────────────────
// Shapes returned by BigQuery's REST API (subset que usamos)
// ────────────────────────────────────────────────────────────────────

export interface BigQueryProjectInfo {
  /** Project id — el que se pasa como path param en URLs. */
  id: string;
  /** Friendly name (puede coincidir con id). */
  friendlyName?: string;
  /** Numérico, no usable como path param — solo info. */
  numericId?: string;
}

export interface BigQueryDatasetInfo {
  /** Dataset id (sin project prefix). */
  id: string;
  /** Project que lo contiene — útil cuando se cruza datasets de varios projects. */
  projectId: string;
  friendlyName?: string;
  /** Region/multi-region donde vive el dataset (US, EU, us-central1, …). */
  location?: string;
}

export type BigQueryTableType =
  | 'TABLE'
  | 'VIEW'
  | 'MATERIALIZED_VIEW'
  | 'SNAPSHOT'
  | 'EXTERNAL'
  | 'CLONE'
  | 'UNKNOWN';

export interface BigQueryTableInfo {
  /** Table id (sin project ni dataset prefix). */
  id: string;
  projectId: string;
  datasetId: string;
  type: BigQueryTableType;
  friendlyName?: string;
  description?: string;
}

/**
 * Field descriptor recursivo — STRUCT/RECORD anidan más fields. El
 * adapter (Fase 9.3) decide si exponer la nesting o colapsar a `:struct`.
 */
export interface BigQueryFieldInfo {
  name: string;
  /** Raw BigQuery type (STRING, INT64, NUMERIC, …). */
  type: string;
  /** NULLABLE (default) | REQUIRED | REPEATED. */
  mode: 'NULLABLE' | 'REQUIRED' | 'REPEATED';
  /** Namespaced — ej. `googlebigquery:int64` o `googlebigquery:array`. */
  nativeType: string;
  description?: string;
  /** Solo poblado para STRUCT/RECORD. */
  fields?: BigQueryFieldInfo[];
}

export interface BigQueryTableSchema {
  projectId: string;
  datasetId: string;
  tableId:   string;
  type:      BigQueryTableType;
  /** Region/multi-region (US, EU, us-central1, …). */
  location?: string;
  description?: string;
  /** Aprox; BigQuery actualiza streaming buffer a ratos. */
  numRows?:  string;  // BQ devuelve string — números pueden exceder JS Number.
  fields:    BigQueryFieldInfo[];
}

// ────────────────────────────────────────────────────────────────────
// Type translation — BigQuery → namespaced native key
// ────────────────────────────────────────────────────────────────────
//
// BigQuery usa aliases: INTEGER==INT64, FLOAT==FLOAT64, BOOLEAN==BOOL,
// RECORD==STRUCT. Normalizamos al canonical name del adapter catalog.

const TYPE_MAP: Record<string, string> = {
  STRING:     `${BQ}string`,
  BYTES:      `${BQ}bytes`,
  INTEGER:    `${BQ}int64`,
  INT64:      `${BQ}int64`,
  FLOAT:      `${BQ}float64`,
  FLOAT64:    `${BQ}float64`,
  NUMERIC:    `${BQ}numeric`,
  BIGNUMERIC: `${BQ}bignumeric`,
  BOOLEAN:    `${BQ}bool`,
  BOOL:       `${BQ}bool`,
  DATE:       `${BQ}date`,
  DATETIME:   `${BQ}datetime`,
  TIME:       `${BQ}time`,
  TIMESTAMP:  `${BQ}timestamp`,
  GEOGRAPHY:  `${BQ}geography`,
  JSON:       `${BQ}json`,
  RECORD:     `${BQ}struct`,
  STRUCT:     `${BQ}struct`,
};

/**
 * Devuelve el namespaced nativeType para un (rawType, mode) de BigQuery.
 * REPEATED gana sobre el inner type — ARRAY siempre se materializa como
 * `googlebigquery:array` y el inner type queda en el field info para el UI.
 *
 * Tipos desconocidos → `:string` defensivo (BQ rara vez añade types nuevos
 * pero pasa: BIGNUMERIC fue 2021, JSON fue 2022).
 */
export function bigQueryTypeToNativeKey(
  rawType: string,
  mode:    'NULLABLE' | 'REQUIRED' | 'REPEATED' = 'NULLABLE',
): string {
  if (mode === 'REPEATED') return `${BQ}array`;
  return TYPE_MAP[rawType?.toUpperCase()] ?? `${BQ}string`;
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — el patrón de airtable/schema.ts
// ────────────────────────────────────────────────────────────────────

function getToken(creds: ServiceCredentials): string {
  return creds.accessToken || creds.token || '';
}

async function bqFetch(path: string, creds: ServiceCredentials): Promise<any> {
  const res = await retryFetch(`${BQ_API}${path}`, {
    headers: {
      'Authorization': `Bearer ${getToken(creds)}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.status || `HTTP ${res.status}`;
    throw new Error(`BigQuery API: ${msg}`);
  }
  return body;
}

/**
 * Helper for paginated GETs — BigQuery devuelve `nextPageToken` y
 * acepta `pageToken` query param. Cap defensivo a 200 páginas.
 */
async function bqPaginate<T>(
  basePath: string,
  creds:    ServiceCredentials,
  extract:  (body: any) => T[],
): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  const MAX_PAGES = 200;
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const qs  = pageToken ? `${sep}pageToken=${encodeURIComponent(pageToken)}` : '';
    const body = await bqFetch(`${basePath}${qs}`, creds);
    const items = extract(body) ?? [];
    out.push(...items);
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────
// Public helpers — Projects / Datasets / Tables / Schema
// ────────────────────────────────────────────────────────────────────

/**
 * Lista todos los GCP projects que la credential OAuth2 puede ver.
 * Endpoint: GET /projects
 */
export async function listProjects(
  creds: ServiceCredentials,
): Promise<BigQueryProjectInfo[]> {
  return bqPaginate<BigQueryProjectInfo>('/projects', creds, (body) =>
    (body.projects ?? []).map((p: any) => ({
      id:           p.id,
      friendlyName: p.friendlyName,
      numericId:    p.numericId,
    })),
  );
}

/**
 * Lista los datasets de un project. Llama con `all=true` para incluir
 * los hidden (los que empiezan con `_`) — útil para el wizard, así el
 * user ve TODO sin necesidad de re-discovery.
 */
export async function listDatasets(
  creds:     ServiceCredentials,
  projectId: string,
): Promise<BigQueryDatasetInfo[]> {
  if (!projectId) return [];
  return bqPaginate<BigQueryDatasetInfo>(
    `/projects/${encodeURIComponent(projectId)}/datasets?all=true`,
    creds,
    (body) =>
      (body.datasets ?? []).map((d: any) => ({
        id:           d.datasetReference?.datasetId ?? '',
        projectId:    d.datasetReference?.projectId ?? projectId,
        friendlyName: d.friendlyName,
        location:     d.location,
      })),
  );
}

/**
 * Lista las tables (incluye views, materialized views, etc.) de un
 * dataset. El UI puede filtrar por `type` si quiere ocultar SNAPSHOT/CLONE.
 */
export async function listTables(
  creds:     ServiceCredentials,
  projectId: string,
  datasetId: string,
): Promise<BigQueryTableInfo[]> {
  if (!projectId || !datasetId) return [];
  return bqPaginate<BigQueryTableInfo>(
    `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}/tables`,
    creds,
    (body) =>
      (body.tables ?? []).map((t: any) => ({
        id:           t.tableReference?.tableId ?? '',
        projectId:    t.tableReference?.projectId ?? projectId,
        datasetId:    t.tableReference?.datasetId ?? datasetId,
        type:         normalizeTableType(t.type),
        friendlyName: t.friendlyName,
        description:  t.description,
      })),
  );
}

/**
 * Devuelve el schema completo de una tabla — fields[] con type + mode +
 * description + nested STRUCT fields. Esta es la base del snapshot
 * que persiste el handshake.
 */
export async function getTableSchema(
  creds:     ServiceCredentials,
  projectId: string,
  datasetId: string,
  tableId:   string,
): Promise<BigQueryTableSchema> {
  if (!projectId || !datasetId || !tableId) {
    throw new Error('getTableSchema: projectId, datasetId, tableId required');
  }
  const body = await bqFetch(
    `/projects/${encodeURIComponent(projectId)}` +
    `/datasets/${encodeURIComponent(datasetId)}` +
    `/tables/${encodeURIComponent(tableId)}`,
    creds,
  );
  const rawFields = body.schema?.fields ?? [];
  return {
    projectId,
    datasetId,
    tableId,
    type:        normalizeTableType(body.type),
    location:    body.location,
    description: body.description,
    numRows:     body.numRows,
    fields:      rawFields.map(parseField),
  };
}

function parseField(raw: any): BigQueryFieldInfo {
  const type: string = raw?.type ?? 'STRING';
  const mode: BigQueryFieldInfo['mode'] =
    raw?.mode === 'REQUIRED' || raw?.mode === 'REPEATED' ? raw.mode : 'NULLABLE';
  const nested = Array.isArray(raw?.fields) ? raw.fields.map(parseField) : undefined;
  return {
    name:        String(raw?.name ?? ''),
    type,
    mode,
    nativeType:  bigQueryTypeToNativeKey(type, mode),
    description: raw?.description,
    ...(nested ? { fields: nested } : {}),
  };
}

function normalizeTableType(raw: unknown): BigQueryTableType {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const upper = raw.toUpperCase();
  switch (upper) {
    case 'TABLE':
    case 'VIEW':
    case 'MATERIALIZED_VIEW':
    case 'SNAPSHOT':
    case 'EXTERNAL':
    case 'CLONE':
      return upper;
    default:
      return 'UNKNOWN';
  }
}

// ────────────────────────────────────────────────────────────────────
// Locations — static (BigQuery no expone una API "list locations")
// ────────────────────────────────────────────────────────────────────
//
// Multi-regions + ~30 regions populares. Si un user tiene un dataset en
// uno exótico (africa-south1, me-west1…), puede tipear el id directo —
// el wizard's locator descriptor permite override.
//
// Sourced from
//   https://cloud.google.com/bigquery/docs/locations (Apr 2026)

interface BigQueryLocationInfo {
  id:    string;
  label: string;
}

export function listLocations(): BigQueryLocationInfo[] {
  return [
    { id: 'US', label: 'US (multi-region)' },
    { id: 'EU', label: 'EU (multi-region)' },
    { id: 'us-central1',          label: 'Iowa (us-central1)' },
    { id: 'us-east1',             label: 'South Carolina (us-east1)' },
    { id: 'us-east4',             label: 'Northern Virginia (us-east4)' },
    { id: 'us-east5',             label: 'Columbus (us-east5)' },
    { id: 'us-south1',            label: 'Dallas (us-south1)' },
    { id: 'us-west1',             label: 'Oregon (us-west1)' },
    { id: 'us-west2',             label: 'Los Angeles (us-west2)' },
    { id: 'us-west3',             label: 'Salt Lake City (us-west3)' },
    { id: 'us-west4',             label: 'Las Vegas (us-west4)' },
    { id: 'northamerica-northeast1', label: 'Montréal (northamerica-northeast1)' },
    { id: 'northamerica-northeast2', label: 'Toronto (northamerica-northeast2)' },
    { id: 'southamerica-east1',   label: 'São Paulo (southamerica-east1)' },
    { id: 'southamerica-west1',   label: 'Santiago (southamerica-west1)' },
    { id: 'europe-central2',      label: 'Warsaw (europe-central2)' },
    { id: 'europe-north1',        label: 'Finland (europe-north1)' },
    { id: 'europe-southwest1',    label: 'Madrid (europe-southwest1)' },
    { id: 'europe-west1',         label: 'Belgium (europe-west1)' },
    { id: 'europe-west2',         label: 'London (europe-west2)' },
    { id: 'europe-west3',         label: 'Frankfurt (europe-west3)' },
    { id: 'europe-west4',         label: 'Netherlands (europe-west4)' },
    { id: 'europe-west6',         label: 'Zurich (europe-west6)' },
    { id: 'europe-west8',         label: 'Milan (europe-west8)' },
    { id: 'europe-west9',         label: 'Paris (europe-west9)' },
    { id: 'europe-west12',        label: 'Turin (europe-west12)' },
    { id: 'asia-east1',           label: 'Taiwan (asia-east1)' },
    { id: 'asia-east2',           label: 'Hong Kong (asia-east2)' },
    { id: 'asia-northeast1',      label: 'Tokyo (asia-northeast1)' },
    { id: 'asia-northeast2',      label: 'Osaka (asia-northeast2)' },
    { id: 'asia-northeast3',      label: 'Seoul (asia-northeast3)' },
    { id: 'asia-south1',          label: 'Mumbai (asia-south1)' },
    { id: 'asia-south2',          label: 'Delhi (asia-south2)' },
    { id: 'asia-southeast1',      label: 'Singapore (asia-southeast1)' },
    { id: 'asia-southeast2',      label: 'Jakarta (asia-southeast2)' },
    { id: 'australia-southeast1', label: 'Sydney (australia-southeast1)' },
    { id: 'australia-southeast2', label: 'Melbourne (australia-southeast2)' },
    { id: 'me-central1',          label: 'Doha (me-central1)' },
    { id: 'me-central2',          label: 'Dammam (me-central2)' },
    { id: 'me-west1',             label: 'Tel Aviv (me-west1)' },
    { id: 'africa-south1',        label: 'Johannesburg (africa-south1)' },
  ];
}
