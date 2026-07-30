// lib/compute/junction.ts
// ============================================================================
// 🪨 Paso 2 — `loadItemForConsumption`: la implementación de LA PUERTA.
// ============================================================================
//
// COMPOSER PURO sobre las superficies que YA existen — cero motor nuevo:
//   · resolveDatasetRowSource (read-router)  → modo + frescura + fallback PG
//   · resolveDatasetRowSink   (write-router) → sink + capability clamp + fail-loud
//   · read-client             → lectura Iceberg (page / stream / aggregate)
//   · iceberg-native-write    → escritura nativa (snapshot / from-parquet) + control plane
//   · freshness / icebergIdentityReady       → veredicto de consistencia
//   · datasets.schema + project_files.metadata → descriptor + gobernanza
//
// Un puerto llama `loadItemForConsumption(ref, intent, principal, opts)` y recibe un
// `DatasetHandle` auto-descrito con métodos ya enlazados. No re-orquesta nada; no ve
// paths ni llaves; no lleva lógica de datos propia.
//
// ALCANCE de este paso (Fase 2, "amplitud completa" del composer):
//   ✅ Lectura completa (read / stream / aggregate / schemaOnly): Iceberg vía
//      read-client, con fallback PG genérico (dataset_rows) — proyección, keyset,
//      límite y filtros (pushdown en Iceberg; en el fallback los substrings por
//      columna `contains`/`starts_with` se empujan a PG como `data->>col ILIKE` —
//      para lectores interactivos filtrados sin escanear el cap; el resto en JS).
//   ✅ Escritura NATIVA (rows → snapshot, parquet → from-parquet) + PROPAGACIÓN de
//      gobernanza desde `sourceRefs` al metadata del ledger.
//   ✅ Hidratación de gobernanza (read-side) desde project_files.metadata + service.
//   ✅ Slot de credencial 'proxied' (inerte; target cara abierta = remote-signing, NO vended).
//   ✅ v1.1 — BRANCHES (Lazy-COW): `ItemRef.branchId` resuelve el overlay de una
//      branch (dataset_branch_rows, plano PG; las branches no viven en Iceberg) con
//      herencia transparente de la base; + PAGINACIÓN POSICIONAL (`PageQuery.offset`,
//      nativa en PG vía `.range`, emulada en Iceberg); + descriptor auto-descrito con
//      rowCount / currentTransactionId / branchId. Enriquece el contrato sin islas.
//   ✅ Escritura vía PG-sink: el brazo `postgres` DELEGA en `writeDatasetRowsPg`
//      (el mismo camino que usa el sync) — la puerta no reimplementa Postgres,
//      llama al que ya sabe. Antes lanzaba, y eso ataba la migración de un
//      escritor a que sus datasets estuvieran flipeados: un empate, porque
//      flipear exigía que el escritor ya tuviera brazo nativo escrito a mano.
//      Con los dos brazos vivos, migrar un escritor (código) y flipear un
//      dataset (flag) vuelven a ser cambios independientes.
//      Ver docs/architecture/junction-write-spectrum.md.
//
// NB: puertos ya cableados: datasets.browse, graph.explorer.*, export.stream,
// dataspace.preview, sdk.rows (= notebooks). La migración puerto-a-puerto (validada
// por canary) continúa.
// ============================================================================

import supabaseAdmin from '@/lib/db/client';
import { tierOrNull } from '@/lib/datasets/tier';
import { resolveDatasetRowSource } from '../lakehouse/read-router';
import { resolveDatasetRowSink } from '../lakehouse/write-router';
import { icebergIdentityReady } from '../lakehouse/freshness';
import {
  readDatasetPage,
  readDatasetFromIcebergStream,
  aggregateDistinctValues,
  type IcebergFilter,
} from '../lakehouse/read-client';
import {
  writeIcebergNativeSnapshot,
  writeIcebergNativeFromParquet,
  ControlPlaneUnrecordedError,
  type NativeWriteColumns,
} from '../lakehouse/iceberg-native-write';
// ── Lo que `runQuery` (F4a) compone — todo YA existía; cero pieza nueva ──────────
import { buildWarehouseCatalog, resolveCatalogRef } from '@/lib/warehouse/query/catalog';
import { buildDuckReadPlan, duckExplainPrefix } from '@/lib/warehouse/query/duck-plan';
import {
  extractCteNames,
  rewriteDottedFromRefs,
  extractExplainPrefix,
} from '@/lib/warehouse/query/sql-parse';
import { datasetFqn, defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';
import { getTableStatus } from '@/lib/lakehouse/table-status-client';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID } from '@/lib/types/iceberg-types';
import { getSqlEngine } from './engines';
import { writeDatasetRowsPg, type WriteMode as PgMode } from '@/lib/workers/polling/dataset-writer';
import type {
  ItemRef,
  Intent,
  Principal,
  LoadOpts,
  DatasetHandle,
  DatasetDescriptor,
  DatasetTier,
  GovernanceBlock,
  ProvenanceBlock,
  FreshnessVerdict,
  ItemSchemaColumn,
  Row,
  Page,
  PageQuery,
  StreamQuery,
  AggQuery,
  AggResult,
  WriteRequest,
  CommitResult,
  ContractVersion,
  RunQuery,
  QueryRequest,
  QueryRejection,
  CatalogBindingEntry,
  GovernanceContext,
  ResolvedTable,
} from './contract';

/** Cap de seguridad del fallback PG cuando queda un post-filtro/aggregate en JS (los
 *  substrings por columna se empujan a PG; el resto se filtra/cuenta en JS acotado a
 *  este cap). Evita un fetch ilimitado de dataset_rows. */
const PG_FALLBACK_CAP = 100_000;
/** Tamaño de página del stream PG (keyset por row_index → memory-bounded). */
const PG_STREAM_PAGE = 1_000;

const DEFAULT_NAMESPACE = defaultIcebergNamespace();

/** Versión del contrato de la puerta (Junction). Espeja el tipo `ContractVersion`;
 *  todo cambio de FORMA de la puerta la sube. `v1.2` = + la 2ª entrada `runQuery`. */
export const DOOR_CONTRACT_VERSION: ContractVersion = 'v1.2';

// ── Resolución de identidad LÓGICA → dataset + descriptor base ──────────────────
interface ResolvedItem {
  datasetId: string;
  workspaceId: string | null;
  name: string | null;
  kind: string | null;         // project_files.type
  service: string | null;      // datasets.service
  tier: DatasetTier | null;    // datasets.tier (medallion; null = normal)
  schema: ItemSchemaColumn[];   // datasets.schema (SSOT)
  metadata: Record<string, unknown>; // el carrier de gobernanza (ver resolveCarrier)
  namespace: string;
  rowCount: number | null;             // datasets.row_count
  currentTransactionId: string | null; // datasets.current_transaction_id
}

/**
 * I·3 · EL CARRIER DE GOBERNANZA VIVE EN DOS COLUMNAS, y hasta ahora sólo se leía una.
 *
 * `project_files.metadata` es el carrier histórico (el satélite de Files).
 * `datasets.metadata` existe desde `20261239` y es el carrier de los objetos que
 * NACEN en el Warehouse, sin satélite — permitido desde que `file_id` es NULLABLE
 * (`20260631`). Este resolvedor sólo miraba el satélite `if (ds.file_id)`, así que un
 * objeto sin él **perdía toda su gobernanza en silencio**: ni procedencia, ni tags, ni
 * clasificación. No es hipotético — el censo (`scripts/dataspaces/i3-carrier-census.ts`)
 * cuenta 5 hoy, uno de ellos una VIEW nacida del DDL del SQL Editor.
 *
 * **Canónico gana.** Es la precedencia que el contrato D1 declara y la que deja que
 * los productores se muevan a `datasets.metadata` de uno en uno sin tocar el lector
 * otra vez — el mismo orden de trabajo que I·1 (arreglar el lector primero). Hoy no
 * hay ni un dataset con las dos pobladas, así que el cambio es inerte para los 101
 * satelitados y sólo abre la puerta a los 5 que no la tenían.
 *
 * NB: la regla espeja la que ya usa `fileBackedDatasetUpload.ts:548-557` para la
 * config de los file-backed; aquí se generaliza en vez de bifurcar por `file_id`.
 */
export function resolveCarrier(
  canonical: Record<string, unknown> | null | undefined,
  satellite: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  return { ...(satellite ?? {}), ...(canonical ?? {}) };
}

async function resolveIdentity(ref: ItemRef, opts?: LoadOpts): Promise<ResolvedItem> {
  // datasetId directo, o lookup por (workspace, nameOrId).
  let datasetId: string;
  if ('datasetId' in ref) {
    datasetId = ref.datasetId;
  } else {
    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('workspace_id', ref.workspaceId)
      .or(`id.eq.${ref.nameOrId},name.eq.${ref.nameOrId}`)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`[item-consumption] lookup "${ref.nameOrId}": ${error.message}`);
    if (!data) throw new Error(`[item-consumption] item "${ref.nameOrId}" no encontrado en workspace ${ref.workspaceId}`);
    datasetId = data.id as string;
  }

  // datasets (schema/service/workspace/name/file_id + stat/puntero + carrier) + project_files.
  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, name, service, tier, schema, file_id, metadata, row_count, current_transaction_id, iceberg_namespace')
    .eq('id', datasetId)
    .maybeSingle();
  if (dsErr) throw new Error(`[item-consumption] dataset ${datasetId}: ${dsErr.message}`);
  if (!ds) throw new Error(`[item-consumption] dataset ${datasetId} no encontrado`);

  let satellite: Record<string, unknown> = {};
  let kind: string | null = null;
  if (ds.file_id) {
    const { data: pf } = await supabaseAdmin
      .from('project_files')
      .select('metadata, type')
      .eq('id', ds.file_id)
      .maybeSingle();
    if (pf) {
      satellite = (pf.metadata as Record<string, unknown>) ?? {};
      kind = (pf.type as string) ?? null;
    }
  }
  const metadata = resolveCarrier(ds.metadata as Record<string, unknown> | null, satellite);

  return {
    datasetId,
    workspaceId: (ds.workspace_id as string) ?? null,
    name: (ds.name as string) ?? null,
    kind,
    service: (ds.service as string) ?? null,
    tier: tierOrNull((ds as any).tier),
    schema: (Array.isArray(ds.schema) ? ds.schema : []) as ItemSchemaColumn[],
    metadata,
    // W1.5-b: el namespace FÍSICO es per-dataset (`datasets.iceberg_namespace`, seteado al
    // nacer/mover la tabla; NULL = legacy 'datasets'). Resolver PURO — NO derivar de
    // schema_id aquí (rompería tablas existentes); la derivación es born-in-place (write).
    namespace: ref.namespace ?? opts?.namespace ?? ((ds.iceberg_namespace as string | null) ?? DEFAULT_NAMESPACE),
    rowCount: typeof ds.row_count === 'number' ? (ds.row_count as number) : null,
    currentTransactionId: (ds.current_transaction_id as string) ?? null,
  };
}

// ── Branches (v1.1): resolución del overlay Lazy-COW ────────────────────────────
// Una branch no-default puede tener un OVERRIDE committed para un dataset: sus filas
// viven en `dataset_branch_rows` (plano PG, NO en Iceberg). El router lo resuelve —
// ningún puerto conoce `dataset_branch_rows` ni el modelo de branches.

/** Lanzada cuando se direcciona una branch que no se puede leer (archivada/inactiva).
 *  El puerto de transporte (p.ej. la ruta SDK) la mapea a su error de dominio. */
export class BranchNotReadableError extends Error {
  readonly code = 'BRANCH_NOT_READABLE';
  constructor(public readonly branchId: string, public readonly state: string) {
    super(`[item-consumption] branch ${branchId} está '${state}' — no se puede leer de una branch inactiva`);
    this.name = 'BranchNotReadableError';
  }
}

interface BranchOverlay {
  /** Overlay activo → leer `dataset_branch_rows` (PG). false = heredar la base. */
  active: boolean;
  branchId: string;
  /** Última txn committed del overlay (para el descriptor). */
  currentTransactionId: string | null;
  /** Conteo de filas del overlay (para el descriptor). */
  rowCount: number | null;
}

/**
 * Resuelve el overlay de una branch para un dataset. Valida que la branch sea legible
 * (activa) — lanza `BranchNotReadableError` si no. Devuelve `active:false` para la
 * branch por defecto o cuando no hay override committed (herencia transparente de la
 * base). Espeja la lógica que la ruta SDK tenía inline, ahora en el router.
 */
async function resolveBranchOverlay(datasetId: string, branchId: string): Promise<BranchOverlay> {
  const inactive: BranchOverlay = { active: false, branchId, currentTransactionId: null, rowCount: null };

  const { data: branchRow } = await supabaseAdmin
    .from('workspace_branches')
    .select('is_default, state')
    .eq('id', branchId)
    .maybeSingle();

  // Branch desconocida → tratar como base (no bloquear; el puerto ya validó identidad).
  if (!branchRow) return inactive;
  if (branchRow.state !== 'active') throw new BranchNotReadableError(branchId, String(branchRow.state));
  if (branchRow.is_default !== false) return inactive; // branch por defecto = base

  // ¿Override committed para este dataset en esta branch? Un overlay vacío (0 filas)
  // committed también es un override válido (p.ej. el usuario vació el dataset aquí),
  // por eso miramos la txn committed, no el conteo de filas.
  const { data: latestTxns } = await supabaseAdmin
    .from('sdk_dataset_transactions')
    .select('id')
    .eq('branch_id', branchId)
    .eq('dataset_id', datasetId)
    .eq('status', 'committed')
    .order('committed_at', { ascending: false })
    .limit(1);
  if (!latestTxns || latestTxns.length === 0) return inactive;

  const { count } = await supabaseAdmin
    .from('dataset_branch_rows')
    .select('*', { count: 'exact', head: true })
    .eq('branch_id', branchId)
    .eq('dataset_id', datasetId);

  return {
    active: true,
    branchId,
    currentTransactionId: (latestTxns[0].id as string) ?? null,
    rowCount: count ?? 0,
  };
}

// ── Gobernanza: hidratación (read) + propagación (derivación) ───────────────────

/**
 * El carrier (`project_files.metadata`) tiene DOS formas vivas en producción, y las
 * dos llevan procedencia real:
 *  · PLANA — el aterrizaje EDC (`lib/dataspaces/lakehouse-landing.ts`) escribe los
 *    campos en la raíz del metadata.
 *  · ANIDADA bajo `provenance` — los tres chokepoints de derivación
 *    (`dataset-output-materialiser.ts`, y las dos ramas de `transformPaths.ts`),
 *    que es también la forma que produce `mergeUpstreamProvenance`.
 *
 * Leer sólo la plana dejaba el linaje de derivación **escrito y no leído**: desde el
 * PRIMER salto, `governance.provenance.sourceDatasetIds` era undefined porque el dato
 * estaba un nivel más abajo. Se aceptan las dos; lo anidado gana, por ser lo que
 * escribió el productor de la derivación.
 */
function provenanceCarrier(metadata: Record<string, unknown>): Record<string, unknown> {
  const nested = metadata.provenance;
  const isBlock = nested != null && typeof nested === 'object' && !Array.isArray(nested);
  const merged = { ...metadata, ...(isBlock ? (nested as Record<string, unknown>) : {}) };
  delete merged.provenance; // el bloque nunca se contiene a sí mismo
  return merged;
}

/**
 * Los productores escriben snake_case (la convención de la columna JSONB); el contrato
 * (`ProvenanceBlock`) declara camelCase. Sin esta traducción `edcTransferId` y
 * `agreementId` NO llegaban nunca — `counterparty` sólo funcionaba porque el nombre
 * coincide en las dos convenciones. La raíz sigue disponible por el index signature;
 * esto sólo puebla los slots DECLARADOS del contrato.
 */
const PROVENANCE_ALIASES: Record<string, string> = {
  edc_transfer_id: 'edcTransferId',
  edc_agreement_id: 'agreementId',
  agreement_id: 'agreementId',
  source_dataset_ids: 'sourceDatasetIds',
};

/** Construye el bloque de gobernanza del descriptor desde el carrier del item.
 *  Exportada para poder probar la forma del carrier sin tocar la base de datos. */
export function hydrateGovernance(service: string | null, metadata: Record<string, unknown>): GovernanceBlock {
  const carrier = provenanceCarrier(metadata);
  const provenance: ProvenanceBlock = { ...(carrier as ProvenanceBlock) };
  for (const [snake, camel] of Object.entries(PROVENANCE_ALIASES)) {
    if (provenance[camel] == null && carrier[snake] != null) provenance[camel] = carrier[snake];
  }
  if (service && provenance.origin == null) provenance.origin = service;
  return {
    service: service ?? undefined,
    tags: Array.isArray(metadata.tags) ? (metadata.tags as string[]) : undefined,
    classification: typeof metadata.classification === 'string' ? metadata.classification : undefined,
    provenance,
    schemaVersionId: typeof metadata.schema_version_id === 'string' ? metadata.schema_version_id : undefined,
  };
}

/**
 * Mergea la procedencia de los items fuente de una derivación (la UNIÓN de sus
 * project_files.metadata) para que el output HEREDE la gobernanza aguas arriba en
 * vez de guardar solo el id del padre inmediato. Helper reusable — la facade lo usa
 * en write(); los chokepoints de creación (Fase D) lo reusarán en createDatasetArtifact.
 */
export async function mergeUpstreamProvenance(sourceRefs: ItemRef[] | undefined): Promise<ProvenanceBlock | null> {
  if (!sourceRefs || sourceRefs.length === 0) return null;
  const sourceDatasetIds: string[] = [];
  const merged: ProvenanceBlock = { origin: 'derived', sourceDatasetIds };
  for (const ref of sourceRefs) {
    let item: ResolvedItem;
    try {
      item = await resolveIdentity(ref);
    } catch {
      continue; // una fuente irresoluble no bloquea la escritura
    }
    sourceDatasetIds.push(item.datasetId);
    const up = hydrateGovernance(item.service, item.metadata).provenance;
    if (!up) continue;
    // Propaga los campos de frontera (dataspace) si alguna fuente los lleva.
    for (const k of ['counterparty', 'edcTransferId', 'agreementId'] as const) {
      if (merged[k] == null && up[k] != null) merged[k] = up[k];
    }
    // Encadena el linaje: qué orígenes aguas arriba contribuyeron.
    if (up.origin && up.origin !== 'derived') {
      const acc = (merged.upstreamOrigins as string[] | undefined) ?? [];
      if (!acc.includes(up.origin)) acc.push(up.origin);
      merged.upstreamOrigins = acc;
    }
  }
  return merged;
}

// ── Frescura (veredicto explícito) ──────────────────────────────────────────────
function freshnessVerdict(
  src: Awaited<ReturnType<typeof resolveDatasetRowSource>>,
  identityReady: boolean,
): FreshnessVerdict {
  return {
    source: src.source,
    policy: src.freshness,
    caughtUp: src.caughtUp,
    hasSnapshot: src.hasSnapshot,
    identityReady,
    snapshotId: src.icebergSnapshotId,
    reason: src.reason,
  };
}

// ── Fallback PG genérico (dataset_rows) ─────────────────────────────────────────
const IDENTITY_ROW_INDEX = '__row_index';
const IDENTITY_ROW_ID = '__row_id';
const IDENTITY_CREATED_AT = '__created_at';

/** Da forma a una fila PG (data + identidad) según proyección / includeIdentity. */
// ── El brazo PG de write() ────────────────────────────────────────────────────

/** Los modos del contrato ↔ los del escritor PG. Una tabla, no un `if`. */
const PG_WRITE_MODE: Record<'replace' | 'upsert' | 'append', PgMode> = {
  replace: 'REPLACE',
  upsert: 'UPSERT',
  append: 'APPEND',
};

/** Cuántas filas por INSERT del escritor PG. La puerta recibe un stream de filas
 *  y el escritor quiere lotes; agruparlas aquí mantiene la RAM acotada por lote. */
const PG_WRITE_BATCH = 500;

async function* batchRows(rows: AsyncIterable<Row>): AsyncIterable<Record<string, any>[]> {
  let batch: Record<string, any>[] = [];
  for await (const row of rows) {
    batch.push(row as Record<string, any>);
    if (batch.length >= PG_WRITE_BATCH) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) yield batch;
}

/**
 * Stats del dataset tras una escritura PG por la puerta.
 *
 * Deliberadamente NO toca `schema` ni `column_count`, y ahí se separa del brazo
 * nativo: las `columns` de un `WriteRequest` describen la PROYECCIÓN que escribe
 * el llamante, no necesariamente el esquema autoritativo del dataset. En el
 * camino del sync eso coincide porque el adaptador acaba de introspeccionar la
 * fuente; por la puerta no tiene por qué. Persistirlas borraría la PK que el
 * dataset ya estableció — el mismo fallo que el brazo nativo evita con
 * `carryOverPrimaryKey`. Aquí se evita no escribiendo.
 */
async function stampPgWriteStats(
  datasetId: string,
  rowCount: number,
  sizeBytes: number,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('datasets')
    .update({
      row_count: rowCount,
      size_bytes: sizeBytes,
      last_sync_at: new Date().toISOString(),
      status: 'active',
      sync_error: null,
    })
    .eq('id', datasetId);
  // Unas stats desfasadas mienten a la UI y a todo consumidor de row_count, pero
  // el dato YA está escrito: no se puede deshacer, así que se reporta y sigue.
  if (error) {
    console.error(`[junction] pg write stats no persistidas para ${datasetId}: ${error.message}`);
  }
}

// ── F4b · el control-plane del DML de motor (DuckDB como 4º data-plane) ───────
//
// `withNativeControlPlane` NO se reutiliza aquí, y el motivo es semántico, no de
// acoplamiento: un ingest REEMPLAZA el contenido (sus `rows` son el total de la
// tabla) mientras que un DML lo MUTA (sus `rows` son un delta). Pasar un delta
// donde se espera un total escribiría un `row_count` falso en `datasets` — una
// corrupción silenciosa de stats. Por eso el total se vuelve a PREGUNTAR al
// motor después de escribir, en vez de deducirlo.
//
// ⚠️ LÍMITE REAL, declarado y no disimulado: un write de DuckDB **no puede
// llevar la marca de operación**. El `carbon.operation-id` viaja en
// `snapshot_properties`, que estampa pyiceberg; el commit Iceberg de DuckDB no
// tiene ese gancho. Así que la txn se declara `attributable: false` y `ratify`
// la tratará como `unverifiable` — nunca como `aborted`. Es exactamente el mismo
// trato que ya recibe el `upsert` de pyiceberg, y por la misma razón.

/**
 * Cualifica la tabla DESTINO de un DML a su FQN física.
 *
 * El planificador de lectura solo cualifica lo que va tras `FROM`/`JOIN` — su
 * trabajo son las lecturas. Así que un `INSERT INTO ventas …` llegaría al motor
 * con `ventas`, que en DuckDB no existe (allí las tablas son
 * `lake."<ns>"."ds_<id>"`).
 *
 * Es una corrección de CORRECCIÓN, no de seguridad: si esto se equivocara de
 * tabla, duck-server rechaza (403) porque el `write_target` autorizado va aparte.
 * Por eso puede ser un reemplazo acotado y no un parser.
 *
 * `DELETE FROM x` ya lo cualifica el planificador (matchea `FROM`), así que un
 * token ya físico se deja intacto.
 */
function qualifyWriteTarget(sql: string, token: string, fqn: string): string {
  const ident = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const verbo = /^(\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|CREATE\s+(?:OR\s+REPLACE\s+)?TABLE)\s+)/i;
  const m = sql.match(verbo);
  if (!m) return sql;

  const head = m[1];
  const rest = sql.slice(head.length);
  if (rest.startsWith('lake.') || rest.startsWith('"lake"')) return sql; // ya físico

  const target = new RegExp(`^(?:"${ident}"|${ident})\\b`, 'i');
  if (!target.test(rest)) return sql; // el destino declarado no es el que abre el DML
  return head + rest.replace(target, fqn);
}

interface DmlControlPlaneOutcome {
  rowsAffected: number;
  totalRows: number | null;
  /** Snapshot vigente OBSERVADO en el catálogo justo después del commit.
   *  `null` = no se pudo observar (y entonces se registra null, no se inventa). */
  snapshotId: number | null;
  /** ¿Lleva la tabla las columnas de identidad, COMPROBADO contra el esquema del
   *  catálogo? `null` = el catálogo no contestó y no se sabe. */
  identityPresent: boolean | null;
  /** Cuánta confianza merece `snapshotId` como «el snapshot de ESTA operación».
   *  Ver `SnapshotAttribution`. */
  snapshotAttribution: SnapshotAttribution;
}

/**
 * MEDIDO (2026-07-30): la extensión Iceberg de DuckDB **no puede estampar
 * propiedades en el summary de un snapshot**. Sus funciones de propiedades son
 * `set_iceberg_table_properties` / `set_iceberg_schema_properties` — nivel TABLA y
 * SCHEMA— y su set de escritura documentado es *«partitioning, UPDATE, DELETE,
 * MERGE INTO, ALTER TABLE, and table properties»*. No hay equivalente al
 * `snapshot_properties` de pyiceberg, que es donde vive `carbon.operation-id`.
 *
 * Es decir: **la marca dentro del commit no es alcanzable con este motor.** Lo que
 * sí es alcanzable es que la observación deje de ser una conjetura y pase a ser una
 * afirmación COMPROBABLE: se lee el estado del catálogo ANTES y DESPUÉS del
 * commit, y se declara cuánta confianza merece.
 *
 *  · `exclusive` — apareció EXACTAMENTE un snapshot entre las dos lecturas. Es
 *    nuestro, salvo que alguien escribiera y nosotros no (imposible: apareció uno).
 *  · `ambiguous` — aparecieron varios: alguien se interleavó y el `currentSnapshot`
 *    puede ser suyo. Se registra igual, pero DICIENDO que no es concluyente.
 *  · `unknown` — no se pudo leer alguno de los dos extremos.
 *
 * La diferencia con la marca de pyiceberg no es cosmética y no se disimula: aquélla
 * es una PRUEBA que viaja dentro del commit; esto es una INFERENCIA sobre dos
 * lecturas. Por eso la txn sigue `attributable:false`. Lo que se gana es que el
 * fallo pasa de silencioso a DETECTABLE.
 */
export type SnapshotAttribution = 'exclusive' | 'ambiguous' | 'unknown';

/**
 * D·2 · Los verbos que la PUERTA admite sobre una tabla nativa, y por qué son
 * exactamente estos dos.
 *
 * Medido el 2026-07-29 (`scripts/duckdb/verb-conformance.ts`): sobre una tabla
 * nativa DuckDB **sólo puede `DELETE` y `MERGE`** — `INSERT` y `UPDATE` los rehúsa
 * la extensión Iceberg porque toda tabla nativa declara SortOrder sobre
 * `__row_index`. Y el harness cross-engine midió que un `DELETE` **preserva** el
 * `__row_index` de las filas restantes: son los dos verbos que conservan identidad.
 *
 * ⚠️ Se rechazan aquí **aunque hoy fallen solos**, y ese es el punto entero: la
 * protección la pone una limitación de la extensión, declarada como *«not supported
 * **yet**»*. El día que la implementen, `INSERT`/`UPDATE` pasan a ser alcanzables
 * **sin que nadie toque una línea de Carbon** — y aterrizarían filas sin las tres
 * columnas de identidad, invalidando en silencio el SortOrder del que depende el
 * pruning. Rechazarlos en la puerta convierte un error de motor ilegible en un
 * rechazo con motivo, y **sobrevive a ese día**.
 *
 * `CREATE [OR REPLACE] TABLE` es el caso distinto y el único vector VIVO: crea una
 * tabla nueva, así que ningún SortOrder previo lo bloquea, y la tabla resultante
 * nace sin identidad, sin las 7 propiedades de layout y sin SortOrder — fuera del
 * chokepoint de creación. A partir de ahí el browse paginado de ese dataset deja de
 * funcionar aunque el dato esté.
 */
const DML_VERBS_PERMITIDOS = new Set(['DELETE', 'MERGE']);

/** El verbo efectivo de un DML ya clasificado como escritura. */
function dmlVerb(sql: string): string {
  return (sql.trimStart().match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase();
}

/** El tipo de ledger que corresponde al verbo. La BD ya admite los cuatro. */
function ledgerTypeForSql(sql: string): 'SNAPSHOT' | 'APPEND' | 'UPDATE' | 'DELETE' {
  const head = sql.trimStart().slice(0, 24).toUpperCase();
  if (head.startsWith('INSERT')) return 'APPEND';
  if (head.startsWith('UPDATE') || head.startsWith('MERGE')) return 'UPDATE';
  if (head.startsWith('DELETE') || head.startsWith('TRUNCATE')) return 'DELETE';
  return 'SNAPSHOT'; // CREATE TABLE AS / REPLACE
}

async function withDmlControlPlane(
  target: { datasetId: string; workspaceId: string | null; fqn: string; sql: string },
  execute: () => Promise<DmlControlPlaneOutcome>,
): Promise<{ transactionId: string; rowsAffected: number }> {
  // Se construye UNA vez y se reusa en el commit: el veredicto de atribución sólo
  // se conoce DESPUÉS de ejecutar, y fusionarlo sin re-suministrar el resto
  // perdería los campos que el poller del espejo y `ratify` leen (`sink`, …).
  const ledgerMetadata: Record<string, unknown> = {
    sink: 'iceberg_native',
    engine: 'duckdb',
    writer: 'sql-editor.dml',
    write_target: target.fqn,
    // Ver `SnapshotAttribution`: el motor NO puede marcar el snapshot — medido,
    // no supuesto. Sigue siendo false aunque la observación sea `exclusive`.
    attributable: false,
  };

  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: target.datasetId,
      type: ledgerTypeForSql(target.sql),
      status: 'open',
      metadata: ledgerMetadata,
    })
    .select('id')
    .single();
  if (txnErr || !txn) {
    throw new Error(`[junction] dml: no se pudo abrir la txn de ledger: ${txnErr?.message ?? 'sin fila'}`);
  }
  const txnId = txn.id as string;

  const outcome = await execute();

  // ══════════════════════════════════════════════════════════════════════════
  // ⚠️ FRONTERA IRREVERSIBLE — el motor YA commiteó en el catálogo. A partir de
  // aquí nada puede marcar esta txn como 'aborted': lo único que puede fallar es
  // REGISTRAR un hecho que ya ocurrió. Si el registro falla, la txn se queda
  // 'open' (= "no lo sé"), que es su estado real. Invariante de B1/B2.
  // ══════════════════════════════════════════════════════════════════════════
  const now = new Date().toISOString();
  const filas = outcome.totalRows ?? outcome.rowsAffected;

  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Omitir esa comprobación es
  // exactamente el bug B1 —devolver éxito sobre un registro que no ocurrió— y
  // esta función lo reintrodujo. Aquí duele MÁS que en el path nativo: `ratify`
  // no puede rescatar una txn de DuckDB, porque la declara `attributable:false`
  // y sale con `unverifiable` sin escribir estado (ratify.ts).
  const { error: commitErr } = await supabaseAdmin
    .from('dataset_transactions')
    .update({
      status: 'committed',
      row_count: filas,
      committed_at: now,
      // El veredicto de atribución se conoce ahora, no al abrir. `exclusive` no
      // asciende la txn a atribuible — dice que la observación es concluyente.
      metadata: { ...ledgerMetadata, snapshot_attribution: outcome.snapshotAttribution },
    })
    .eq('id', txnId);
  if (commitErr) {
    console.error(`[junction] 🛑 INCIDENTE control-plane · txn=${txnId} · paso=commit-ledger · ${commitErr.message}`);
    throw new ControlPlaneUnrecordedError(txnId, 'commit-ledger', commitErr.message);
  }

  // Sin esta fila el oráculo `iceberg_freshness` NUNCA reporta caught_up para
  // esta txn, y los lectores STRICT quedarían clavados en un PG que para un
  // dataset nativo está VACÍO.
  //
  // `iceberg_snapshot_id` ya NO va `null` por definición: se registra el snapshot
  // que el catálogo servía justo después del commit. ⚠️ Es una OBSERVACIÓN, no una
  // marca: DuckDB no puede estampar `carbon.operation-id` dentro de su commit, así
  // que si otra escritura se interleava sobre la misma tabla lo observado podría
  // ser la suya. Por eso la txn sigue declarándose `attributable:false` — esto
  // mejora la OBSERVABILIDAD, no cambia la garantía. `null` cuando no se pudo
  // observar: no se inventa.
  //
  // `has_identity` deja de ser un literal: se COMPRUEBA contra el esquema que
  // sirve el catálogo. Sólo cae al `true` de antes si el catálogo no contestó —
  // y ahí `false` no sería lo seguro, porque para un dataset nativo mandar los
  // lectores a PG es mandarlos al vacío (es el problema de W·2).
  const { error: logErr } = await supabaseAdmin.from('iceberg_sync_log').insert({
    dataset_id: target.datasetId,
    pg_transaction_id: txnId,
    workspace_id: target.workspaceId,
    status: 'succeeded',
    iceberg_table: target.fqn,
    iceberg_snapshot_id: outcome.snapshotId,
    rows: filas,
    has_identity: outcome.identityPresent ?? true,
    started_at: now,
    finished_at: now,
  });
  if (logErr) {
    console.error(`[junction] 🛑 INCIDENTE control-plane · txn=${txnId} · paso=sync-log · ${logErr.message}`);
    throw new ControlPlaneUnrecordedError(txnId, 'sync-log', logErr.message);
  }

  // El total REAL, preguntado al motor — no el delta. Si no se pudo obtener se
  // deja como estaba: unas stats viejas mienten menos que unas inventadas.
  // Best-effort DE VERDAD (no afecta al oráculo), pero se COMPRUEBA y se registra
  // en vez de desaparecer: unas stats desfasadas mienten a la UI.
  if (outcome.totalRows !== null) {
    const { error: statsErr } = await supabaseAdmin
      .from('datasets')
      .update({ row_count: outcome.totalRows, last_sync_at: now, status: 'active', sync_error: null })
      .eq('id', target.datasetId);
    if (statsErr) {
      console.error(`[junction] 🛑 INCIDENTE control-plane · txn=${txnId} · paso=dataset-stats · ${statsErr.message}`);
    }
  }

  return { transactionId: txnId, rowsAffected: outcome.rowsAffected };
}

function shapePgRow(
  raw: { id: string; row_index: number; data: Record<string, unknown>; created_at?: unknown },
  columns: string[] | undefined,
  includeIdentity: boolean | undefined,
): Row {
  let row: Row = { ...(raw.data ?? {}) };
  if (columns && columns.length) {
    const projected: Row = {};
    for (const c of columns) projected[c] = row[c];
    row = projected;
  }
  if (includeIdentity) {
    row[IDENTITY_ROW_INDEX] = raw.row_index;
    row[IDENTITY_ROW_ID] = String(raw.id);
    // __created_at se acarrea junto a la identidad para que los lectores
    // interactivos (datasets.browse) surfaceen el created_at por fila también
    // desde el fallback PG, en paridad con la ruta Iceberg (RESERVED_CREATED_AT).
    // Solo se añade bajo includeIdentity → nunca contamina una fila de negocio.
    row[IDENTITY_CREATED_AT] = raw.created_at ?? null;
  }
  return row;
}

function matchFilter(data: Record<string, unknown>, f: IcebergFilter): boolean {
  const v = data[f.column];
  switch (f.op) {
    case 'eq': return v === f.value;
    case 'ne': return v !== f.value;
    case 'gt': return (v as any) > (f.value as any);
    case 'gte': return (v as any) >= (f.value as any);
    case 'lt': return (v as any) < (f.value as any);
    case 'lte': return (v as any) <= (f.value as any);
    case 'in': return Array.isArray(f.value) && (f.value as unknown[]).includes(v);
    case 'is_null': return v === null || v === undefined;
    case 'not_null': return v !== null && v !== undefined;
    case 'starts_with': return typeof v === 'string' && v.startsWith(String(f.value));
    case 'contains': return v != null && String(v).toLowerCase().includes(String(f.value).toLowerCase());
    default: return true;
  }
}

/** Escapa los comodines de ilike (%/_) para que un substring `contains`/`starts_with`
 *  empujado a PG matchee LITERAL — misma semántica que matchFilter (.includes). */
function escapeIlike(v: unknown): string {
  return String(v).replace(/[%_]/g, '\\$&');
}

/** ¿Es un predicado de substring por columna empujable a PG como `data->>col ILIKE`?
 *  Solo estos ops se empujan (semántica de texto limpia); el resto filtra en JS. */
function isSubstringPushdown(f: IcebergFilter): boolean {
  return f.op === 'contains' || f.op === 'starts_with';
}

// Fuente PG resuelta: la tabla base, o el overlay de una branch (`dataset_branch_rows`
// filtrado por branch_id). Ningún puerto la ve — la construye el router.
interface PgSource { table: 'dataset_rows' | 'dataset_branch_rows'; branchId?: string }
const BASE_PG: PgSource = { table: 'dataset_rows' };

/** Query builder base sobre la fuente PG resuelta (tabla + filtro de dataset [+ branch]). */
function pgFrom(src: PgSource, datasetId: string, columns: string) {
  let q = supabaseAdmin.from(src.table).select(columns).eq('dataset_id', datasetId);
  if (src.branchId) q = q.eq('branch_id', src.branchId);
  return q;
}

async function pgReadPage(datasetId: string, q: PageQuery, src: PgSource = BASE_PG): Promise<Page> {
  const filters = q.filters ?? [];
  // Los substrings por columna (contains/starts_with) SÍ se empujan a PG como
  // `data->>col ILIKE` — así un lector interactivo (graph.explorer.search) escanea
  // solo las filas que matchean en vez del cap entero. El resto de ops filtra en JS
  // (memory-bounded por el cap). Con solo predicados empujados el límite es exacto.
  const pushable = filters.filter(isSubstringPushdown);
  const jsFilters = filters.filter((f) => !isSubstringPushdown(f));
  const usingOffset = q.offset != null;
  const canPushLimit = jsFilters.length === 0;

  let query = pgFrom(src, datasetId, 'id, row_index, data, created_at')
    .order('row_index', { ascending: true });
  // Paginación posicional (offset) o keyset (afterRowIndex) — el offset tiene precedencia.
  if (!usingOffset && q.afterRowIndex != null) query = query.gt('row_index', q.afterRowIndex);
  for (const f of pushable) {
    const esc = escapeIlike(f.value);
    query = query.ilike(`data->>${f.column}`, f.op === 'starts_with' ? `${esc}%` : `%${esc}%`);
  }
  if (usingOffset) {
    // `.range` = offset+limit posicional (nativo en PG). El `limit` es exacto.
    const from = Math.max(0, q.offset!);
    query = query.range(from, from + (q.limit ?? PG_FALLBACK_CAP) - 1);
  } else {
    // Con un post-filtro en JS no se puede empujar el límite (under-return) → cap + slice.
    query = query.limit(canPushLimit ? (q.limit ?? PG_FALLBACK_CAP) : PG_FALLBACK_CAP);
  }

  const { data, error } = await query;
  if (error) throw new Error(`[item-consumption] pg read ${datasetId}: ${error.message}`);
  let raw = (data ?? []) as unknown as Array<{ id: string; row_index: number; data: Record<string, unknown>; created_at?: unknown }>;
  if (jsFilters.length) {
    raw = raw.filter((r) => jsFilters.every((f) => matchFilter(r.data ?? {}, f)));
    if (!usingOffset && q.limit) raw = raw.slice(0, q.limit);
  }
  const rows = raw.map((r) => shapePgRow(r, q.columns, q.includeIdentity));
  const nextCursor = raw.length ? Number(raw[raw.length - 1].row_index) : null;
  return { rows, nextCursor };
}

async function* pgReadStream(datasetId: string, q: StreamQuery, src: PgSource = BASE_PG): AsyncGenerator<Row> {
  let cursor: number | undefined;
  for (;;) {
    const page = await pgReadPage(datasetId, {
      columns: q.columns,
      filters: q.filters,
      includeIdentity: q.includeIdentity,
      afterRowIndex: cursor,
      limit: PG_STREAM_PAGE,
      orderByRowIndex: true,
    }, src);
    for (const row of page.rows) yield row;
    if (page.nextCursor == null || page.rows.length < PG_STREAM_PAGE) break;
    cursor = page.nextCursor;
  }
}

async function pgAggregate(datasetId: string, a: AggQuery, src: PgSource = BASE_PG): Promise<AggResult> {
  let query = pgFrom(src, datasetId, 'data');
  // El narrowing tecleado (`contains`) se empuja a PG como `data->>col ILIKE` para
  // que un typeahead (graph.explorer.values) escanee solo filas que matchean, no el
  // cap entero. El guard JS de abajo queda redundante pero inocuo (misma semántica).
  if (a.contains) query = query.ilike(`data->>${a.column}`, `%${escapeIlike(a.contains)}%`);
  const { data, error } = await query.limit(PG_FALLBACK_CAP);
  if (error) throw new Error(`[item-consumption] pg aggregate ${datasetId}: ${error.message}`);
  const counts = new Map<string, number>();
  for (const r of (data ?? []) as unknown as Array<{ data: Record<string, unknown> }>) {
    const v = r.data?.[a.column];
    if (v == null) continue;
    const s = String(v);
    if (a.contains && !s.toLowerCase().includes(a.contains.toLowerCase())) continue;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let out = Array.from(counts, ([value, count]) => ({ value, count }));
  out.sort((x, y) => (y.count - x.count) || (x.value < y.value ? -1 : x.value > y.value ? 1 : 0));
  if (a.limit) out = out.slice(0, a.limit);
  return out;
}

// ── El handle: descriptor + métodos enlazados ───────────────────────────────────
async function buildHandle(
  item: ResolvedItem,
  opts: LoadOpts | undefined,
  principal: Principal,
  intent: Intent,
  overlay: BranchOverlay | null,
  branchId: string | undefined,
): Promise<DatasetHandle> {
  const { datasetId, namespace, schema } = item;
  const workspaceId = opts?.workspaceId ?? item.workspaceId;
  const readerId = principal.readerId ?? principal.portId;
  const writerId = principal.writerId ?? principal.portId;

  // Branch con OVERRIDE committed → el acceso resuelve al overlay PG (dataset_branch_
  // rows); las branches NO viven en Iceberg. Sin override (o branch por defecto) →
  // resolución normal de la base (Iceberg/PG por frescura) = herencia transparente.
  const branchSrc: PgSource | null = overlay?.active
    ? { table: 'dataset_branch_rows', branchId: overlay.branchId }
    : null;

  // Resuelve la fuente de LECTURA (y el veredicto de frescura). El overlay de branch
  // es siempre PG (short-circuita el seam). Para la base, resuelve el seam solo en
  // intenciones de lectura — los ids de reader/writer son namespaces disjuntos.
  const wantRead = intent === 'read' || intent === 'stream';
  let src: Awaited<ReturnType<typeof resolveDatasetRowSource>> | null = null;
  let identityReady = false; // ¿la tabla Iceberg lleva __row_id/__row_index? (gate para includeIdentity)
  let freshness: FreshnessVerdict;
  if (branchSrc) {
    freshness = {
      source: 'pg', policy: opts?.freshness ??'STRICT',
      caughtUp: false, hasSnapshot: false, identityReady: false, snapshotId: null,
      reason: `branch overlay ${overlay!.branchId} (dataset_branch_rows)`,
    };
  } else if (wantRead) {
    if (!readerId) throw new Error(`[item-consumption] intent '${intent}' requiere principal.readerId o portId`);
    src = await resolveDatasetRowSource(readerId, datasetId, { workspaceId, freshness: opts?.freshness });
    identityReady = src.source === 'iceberg' ? await icebergIdentityReady(datasetId) : false;
    freshness = freshnessVerdict(src, identityReady);
  } else {
    freshness = {
      source: 'pg', policy: opts?.freshness ??'EVENTUAL',
      caughtUp: false, hasSnapshot: false, identityReady: false, snapshotId: null,
      reason: `intent=${intent} (fuente de lectura no resuelta)`,
    };
  }

  const descriptor: DatasetDescriptor = {
    datasetId,
    workspaceId,
    name: item.name ?? undefined,
    kind: item.kind ?? undefined,
    tier: item.tier ?? undefined,
    namespace,
    schema,
    // Stat/puntero para ESTE acceso: del overlay si hay branch, si no de la base.
    rowCount: (branchSrc ? overlay!.rowCount : item.rowCount) ?? undefined,
    currentTransactionId: branchSrc ? overlay!.currentTransactionId : item.currentTransactionId,
    branchId: branchId ?? null,
    freshness,
    governance: hydrateGovernance(item.service, item.metadata),
    credential: { kind: 'proxied' }, // inerte; target de la cara abierta = remote-signing (NO vended, roto en R2). Ver docs/INFRA.md
  };

  const readSource = () => {
    if (!src) throw new Error(`[item-consumption] handle cargado con intent='${intent}'; recárgalo con intent 'read' para leer`);
    return src;
  };

  const handle: DatasetHandle = {
    ...descriptor,

    read(q: PageQuery = {}): Promise<Page> {
      if (branchSrc) return pgReadPage(datasetId, q, branchSrc);
      const s = readSource();
      // includeIdentity sobre un Iceberg SIN identidad backfilled → PG (que sí lleva
      // id/row_index). Así `includeIdentity` es honesto y el gate de identidad vive
      // en el ROUTER, no en cada puerto (antes lo hacía objects.sync a mano).
      if (s.source === 'iceberg' && q.includeIdentity && !identityReady) return pgReadPage(datasetId, q);
      return s.run<Page>({
        postgres: () => pgReadPage(datasetId, q),
        iceberg: async () => {
          const filters = q.filters as IcebergFilter[] | undefined;
          if (q.offset != null) {
            // Iceberg no tiene offset nativo (ml-runner es keyset) → se emula: leer
            // offset+limit desde el inicio y descartar el prefijo. Correcto en cualquier
            // distribución, O(offset) → para lecturas profundas usar stream() (keyset).
            const want = q.limit != null ? q.offset + q.limit : undefined;
            const full = await readDatasetPage(datasetId, {
              schema, namespace, columns: q.columns, filters,
              afterRowIndex: -1, orderByRowIndex: true, limit: want,
              includeIdentity: q.includeIdentity, signal: q.signal,
            });
            return { rows: full.rows.slice(q.offset), nextCursor: full.nextCursor };
          }
          return readDatasetPage(datasetId, {
            schema, namespace, columns: q.columns, filters,
            afterRowIndex: q.afterRowIndex, orderByRowIndex: q.orderByRowIndex,
            limit: q.limit, includeIdentity: q.includeIdentity, signal: q.signal,
          });
        },
      });
    },

    stream(q: StreamQuery = {}): AsyncIterable<Row> {
      if (branchSrc) return pgReadStream(datasetId, q, branchSrc);
      // El stream elige la fuente resuelta sin pasar por run() (que es Promise-based).
      // Mismo gate de identidad que read(): includeIdentity sin identidad → PG.
      const s = readSource();
      const identityGap = q.includeIdentity && !identityReady;
      if (s.source === 'iceberg' && !identityGap) {
        return readDatasetFromIcebergStream(datasetId, {
          schema,
          namespace,
          columns: q.columns,
          filters: q.filters as IcebergFilter[] | undefined,
          includeIdentity: q.includeIdentity,
          signal: q.signal,
        });
      }
      return pgReadStream(datasetId, q);
    },

    aggregate(a: AggQuery): Promise<AggResult> {
      if (branchSrc) return pgAggregate(datasetId, a, branchSrc);
      return readSource().run<AggResult>({
        postgres: () => pgAggregate(datasetId, a),
        iceberg: () =>
          aggregateDistinctValues(datasetId, {
            column: a.column,
            contains: a.contains,
            limit: a.limit,
            namespace,
            signal: a.signal,
          }),
      });
    },

    async write(w: WriteRequest): Promise<CommitResult> {
      if (!writerId) throw new Error(`[item-consumption] write() requiere principal.writerId o portId`);
      const sink = await resolveDatasetRowSink(writerId, datasetId, { workspaceId });

      // Propaga la gobernanza aguas arriba (derivación) al metadata del ledger.
      const upstream = await mergeUpstreamProvenance(w.sourceRefs);
      const metadata: Record<string, unknown> = {
        ...(w.metadata ?? {}),
        ...(upstream ? { provenance: upstream } : {}),
      };

      return sink.run<CommitResult>({
        // El brazo PG DELEGA en `writeDatasetRowsPg` — el mismo camino que usa el
        // sync. La puerta no reimplementa Postgres: llama al que ya sabe.
        //
        // Antes esto LANZABA, y esa era la brecha que bloqueaba la migración de
        // los escritores: pasar uno por la puerta exigía flipear antes sus
        // datasets a nativo, pero flipear un dataset exigía que su escritor ya
        // tuviera brazo nativo escrito a mano. Un empate. Con el brazo PG vivo,
        // migrar un escritor y flipear un dataset vuelven a ser dos cambios
        // independientes: el primero es código, el segundo es un flag.
        // Ver docs/architecture/junction-write-spectrum.md.
        postgres: async () => {
          if (w.kind === 'parquet') {
            // Un Parquet en R2 no tiene camino a `dataset_rows` sin materializarlo
            // fila a fila, y eso sería una primitiva nueva, no una delegación.
            throw new Error(
              `[junction] write({kind:'parquet'}) sobre sink PG no tiene equivalente: ` +
                `flipea el dataset a iceberg_native o usa kind:'rows'.`,
            );
          }
          const r = await writeDatasetRowsPg({
            datasetId,
            batches: batchRows(w.rows),
            mode: PG_WRITE_MODE[w.writeMode ?? opts?.writeMode ?? 'replace'],
            label: descriptor.name ?? datasetId,
            metadata: { ...metadata, sink: 'pg', writer: writerId },
          });
          await stampPgWriteStats(datasetId, r.finalRowCount, r.sizeBytes);
          return {
            sink: 'pg',
            rows: r.rowsWritten,
            transactionId: r.transactionId,
            snapshotId: null,
            sizeBytes: r.sizeBytes,
          };
        },
        iceberg: async () => {
          if (w.kind === 'parquet') {
            const r = await writeIcebergNativeFromParquet({
              datasetId,
              workspaceId,
              columns: w.columns as NativeWriteColumns[],
              writeMode: w.writeMode ?? 'replace',
              namespace,
              sourcePath: w.sourcePath,
              metadata,
            });
            return { sink: 'iceberg', rows: r.rows, transactionId: r.transactionId, snapshotId: r.snapshotId, sizeBytes: r.sizeBytes, identifier: r.identifier };
          }
          const r = await writeIcebergNativeSnapshot({
            datasetId,
            workspaceId,
            columns: w.columns as NativeWriteColumns[],
            writeMode: w.writeMode ?? opts?.writeMode ?? 'replace',
            namespace,
            rows: w.rows,
            foreignKeys: w.foreignKeys,
            metadata,
          });
          return { sink: 'iceberg', rows: r.rows, transactionId: r.transactionId, snapshotId: r.snapshotId, sizeBytes: r.sizeBytes, identifier: r.identifier };
        },
      });
    },

    schemaOnly(): DatasetDescriptor {
      return descriptor;
    },
  };

  return handle;
}

/**
 * LA PUERTA. Resuelve identidad + puntero + modo + frescura + gobernanza desde el
 * tridente (R2 + Lakekeeper + PG) y devuelve un handle listo para consumir.
 * `intent` documenta el propósito (y escalará el scoping de remote-signing en la cara abierta);
 * hoy la resolución de lectura es eager (para el veredicto de frescura) y la de
 * escritura es lazy (dentro de write()).
 */
export async function loadItemForConsumption(
  ref: ItemRef,
  intent: Intent,
  principal: Principal,
  opts?: LoadOpts,
): Promise<DatasetHandle> {
  const item = await resolveIdentity(ref, opts);
  // Overlay de branch solo para lecturas (las escrituras de branch son otra frontera).
  const overlay =
    ref.branchId && (intent === 'read' || intent === 'stream')
      ? await resolveBranchOverlay(item.datasetId, ref.branchId)
      : null;
  return buildHandle(item, opts, principal, intent, overlay, ref.branchId);
}

// ── LA 2ª ENTRADA · runQuery (live-SQL) — peer de loadItemForConsumption ─────────
// Junction gana una segunda cara para el SQL de usuario (sql-editor, dashboards,
// jupyter). Ver docs/architecture/junction.md §2 + junction-execution-map.md.

/** Se lanza cuando una superficie de Junction aún no está cableada a un motor. */
export class JunctionNotWiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JunctionNotWiredError';
  }
}

/** Rechazo de la puerta ANTES del motor: un fallo de GOBERNANZA o de RESOLUCIÓN,
 *  no de ejecución. Se distingue del error del motor porque la acción del usuario
 *  es distinta (corregir el nombre / no cruzar workspaces vs corregir el SQL). */
export class QueryRejectedError extends Error {
  readonly code = 'QUERY_REJECTED';
  constructor(
    readonly reason: QueryRejection,
    message: string,
    /** Datos para que la superficie construya un mensaje útil (nombres, etc.). */
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'QueryRejectedError';
  }
}

/** Verbos que ABREN una sentencia de lectura. Cualquier otra cosa se trata como
 *  escritura (deny-by-default), igual que el clasificador del servidor. */
const READ_VERBS = /^(SELECT|WITH|EXPLAIN|DESCRIBE|SHOW|VALUES|TABLE|PRAGMA)\b/i;
const WRITE_VERB =
  /^(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|ATTACH|DETACH|INSTALL|LOAD|SET|CALL|EXPORT)\b/i;

/**
 * Clasificador de ENRUTADO (no de autorización).
 *
 * ⚠️ Deliberadamente NO es el punto de control. El clasificador AUTORITATIVO vive en
 * duck-server (`classify_statement`, deny-by-default, red-team 63 bypasses → 0) y
 * **sigue aplicándose siempre** al otro lado del cable. Este solo decide qué camino
 * toma la query en Node; portar aquí un parser completo sería mantener dos
 * clasificadores en dos lenguajes divergiendo en silencio — exactamente el problema
 * que F3 encontró con la fórmula FQN.
 *
 * Es CONSERVADOR: ante la duda, `write` (y hoy `write` = rechazo, F4b).
 *
 * Busca el verbo de escritura a PROFUNDIDAD DE PARÉNTESIS 0, no solo tras `;`. Esa
 * fue una lección del harness de F4a: `WITH t AS (SELECT 1) INSERT INTO …` tiene el
 * INSERT ni al principio ni tras un `;`, así que una regla de frontera lo clasificaba
 * como *read* — el servidor lo habría rechazado igual (defensa en profundidad), pero
 * el usuario habría visto un error equivocado. También se retiran comentarios y
 * literales de string, para no confundir `'INSERT'` (un dato) con un INSERT.
 */
export function classifyForRouting(sql: string): 'read' | 'write' {
  const clean = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .trim();

  // Recorre el texto contando paréntesis y mira el verbo en cada frontera de token
  // a profundidad 0 (inicio, tras `;`, o tras `)`), que es donde puede empezar la
  // sentencia efectiva de un `WITH … <verbo>`.
  let depth = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth !== 0) continue;
    // Frontera de palabra: inicio del texto, o un carácter no-identificador antes.
    if (i > 0 && /[\w$]/.test(clean[i - 1])) continue;
    if (WRITE_VERB.test(clean.slice(i))) return 'write';
  }

  return READ_VERBS.test(clean) ? 'read' : 'write';
}

/**
 * `runQuery` — LA 2ª ENTRADA de Junction, peer de `loadItemForConsumption`, para
 * live-SQL (sql-editor, dashboards, jupyter).
 *
 * Compone, sin reimplementar nada: catálogo (`buildWarehouseCatalog`) → binding
 * físico (`buildDuckReadPlan`, que ya pre-cualifica FQN y expande vistas a CTEs) →
 * **validación de tenencia POR TABLA** → `GovernanceContext` → selección de motor
 * (`getSqlEngine`) → despacho por `SqlEngineAdapter`.
 *
 * F4a (2026-07-28) cableó la LECTURA. **F4b (2026-07-29) cablea la ESCRITURA**:
 * DuckDB entra como 4º data-plane y el control-plane lo cierra LA PUERTA
 * (`withDmlControlPlane`), que era el hueco que lo bloqueaba — un DML directo al
 * adaptador commitea en el catálogo sin registrar `dataset_transactions` ni
 * `iceberg_sync_log`, y el oráculo de frescura no se entera nunca.
 *
 * Tres cerrojos, y ninguno es una promesa:
 *   · el destino se **DECLARA** (`opts.writeTarget`), no se parsea del SQL — y
 *     duck-server lo impone server-side (403 si el DML toca otra tabla);
 *   · el destino se resuelve por el MISMO catálogo del principal y ha de vivir en
 *     el mismo workspace que las tablas leídas;
 *   · el interruptor es el sink del puerto `sql-editor.dml`: mientras resuelva a
 *     `pg`, la escritura de motor está apagada. Es el mismo canary por dataset
 *     que gobierna al resto de escritores, no un flag nuevo.
 */
export const runQuery: RunQuery = async (rawSql, principal, opts) => {
  const op = classifyForRouting(rawSql);
  if (op === 'write' && !opts?.writeTarget) {
    // El destino NO se parsea del SQL: se DECLARA. Esa es la diferencia entre
    // autorizar lo que el usuario dijo que escribe y autorizar lo que su texto
    // resulte que escriba. Y duck-server lo impone server-side (403 si el DML
    // toca otra tabla), así que la declaración no es una promesa: es un cerrojo.
    throw new QueryRejectedError(
      'write-not-enabled',
      'Un DML por la puerta requiere declarar `writeTarget` (el destino autorizado). ' +
        'Sin él la escritura no se manda al motor.',
    );
  }

  const userId = principal.userId;
  if (!userId) {
    throw new QueryRejectedError('no-workspace', 'runQuery requiere principal.userId para resolver el catálogo');
  }

  // EXPLAIN es una MODALIDAD de la query, y normalizar su prefijo al que entiende
  // cada motor es asunto del motor — no de la superficie. Se separa aquí para
  // planificar el cuerpo y se re-antepone ya normalizado.
  const explain = extractExplainPrefix(rawSql);
  const sql = explain ? explain.rest : rawSql;

  // 1 · CATÁLOGO — identidad lógica. La puerta resuelve los nombres; la superficie
  //     ya no es dueña del resolutor (si no, gobernaríamos coordenadas ajenas).
  const catalog = await buildWarehouseCatalog(userId);
  if (catalog.size === 0) {
    throw new QueryRejectedError('no-tables', 'No hay datasets accesibles para este principal.');
  }

  // 2 · PLAN FÍSICO — `buildDuckReadPlan` cualifica cada base a su FQN y expande las
  //     vistas a CTEs (orden topológico, guard de ciclos). Ya existía: se REUSA.
  const planResult = buildDuckReadPlan(sql, catalog);
  if (!planResult.ok) {
    // "Ese nombre no existe" es un fallo distinto de "esa vista es cíclica": la
    // acción del usuario no es la misma, así que no se colapsan en un motivo.
    throw planResult.missingToken
      ? new QueryRejectedError(
          'unresolved-table',
          `La tabla o vista "${planResult.missingToken}" no existe en tu Warehouse.`,
          { token: planResult.missingToken },
        )
      : new QueryRejectedError('plan-failed', planResult.error);
  }
  const { plan } = planResult;

  // 3 · BINDING + TENENCIA POR TABLA. Aquí está la diferencia con el bypass que F4a
  //     cierra: antes se firmaba el JWT con el workspace de la PRIMERA tabla y se
  //     leían todas.
  //
  //     ⚠️ El binding se deriva de `plan.baseTables` —la MISMA traversal que produjo
  //     el SQL— y NO de un escaneo de tokens propio. La diferencia no es estilística:
  //     un escaneo paralelo no ve las bases que viven DENTRO del cuerpo de una vista,
  //     así que la gobernanza validaría un conjunto de tablas distinto del que el
  //     motor va a leer. Un `SELECT * FROM mi_vista` autorizaría, de hecho, tablas
  //     que nadie miró.
  const entries: CatalogBindingEntry[] = [];
  const bindings: ResolvedTable[] = [];
  const workspaces = new Set<string>();

  for (const base of plan.baseTables) {
    entries.push({
      token: base.token,
      fqn: base.fqn,
      datasetId: base.datasetId,
      schema: base.schema as ItemSchemaColumn[] | undefined,
    });
    const entry = resolveCatalogRef(catalog, base.token);
    bindings.push({ token: base.token, datasetId: base.datasetId, datasetName: entry?.display_name });
    if (base.workspaceId) workspaces.add(base.workspaceId);
  }

  // 3·bis · EL DESTINO DE ESCRITURA (F4b) es UNA TABLA REFERENCIADA MÁS.
  //     No es un adorno del binding: `INSERT INTO ventas VALUES (…)` y
  //     `UPDATE ventas SET …` no tienen `FROM`, así que el plan de lectura no ve
  //     NINGUNA tabla y la query se rechazaría con `no-tables`. Y sobre todo:
  //     metiéndolo en `entries` queda cubierto por la MISMA validación de tenencia
  //     por tabla que las de lectura — un destino de otro workspace dispara el
  //     rechazo cross-workspace sin necesidad de una regla aparte.
  let writeTarget: { datasetId: string; fqn: string; token: string } | null = null;
  if (op === 'write') {
    const token = opts!.writeTarget!;
    const entry = resolveCatalogRef(catalog, token);
    if (!entry) {
      throw new QueryRejectedError(
        'unresolved-table',
        `El destino de escritura "${token}" no existe en tu Warehouse.`,
        { token },
      );
    }
    // Mismo alias de catálogo que el plan de lectura ('lake'): el motor ve UN
    // solo espacio de nombres físico, lea o escriba.
    const fqn = datasetFqn('lake', entry.iceberg_namespace ?? null, entry.id);
    writeTarget = { datasetId: entry.id, token, fqn };
    if (!entries.some((e) => e.datasetId === entry.id)) {
      entries.push({ token, fqn, datasetId: entry.id, schema: undefined });
      bindings.push({ token, datasetId: entry.id, datasetName: entry.display_name });
    }
    if (entry.workspace_id) workspaces.add(entry.workspace_id);
  }

  if (entries.length === 0) {
    throw new QueryRejectedError(
      'no-tables',
      'No se identificó ninguna tabla del Warehouse en la query.',
    );
  }

  // El motor se autentica con UN token de workspace. Con tablas de varios, ese token
  // solo puede representar a uno → se estaría leyendo un workspace con la credencial
  // de otro. La puerta lo RECHAZA en vez de elegir por el usuario (decisión del
  // owner, 2026-07-28). Cuando aterrice remote-signing (credencial por tabla), esto
  // se podrá relajar sin tocar ningún call-site.
  if (workspaces.size > 1) {
    throw new QueryRejectedError(
      'cross-workspace',
      `La query referencia tablas de ${workspaces.size} workspaces distintos. ` +
        'Una query solo puede leer un workspace a la vez.',
      { workspaces: Array.from(workspaces) },
    );
  }

  const workspaceId = opts?.workspaceId ?? plan.workspaceId ?? Array.from(workspaces)[0] ?? null;
  if (!workspaceId) {
    throw new QueryRejectedError('no-workspace', 'No se pudo resolver el workspace de las tablas referenciadas.');
  }

  // 3·ter · EL INTERRUPTOR de la escritura de motor: el sink del puerto
  //     `sql-editor.dml`. Mientras resuelva a `pg`, está apagada. Es el mismo
  //     canary por dataset que gobierna al resto de escritores — no un flag nuevo.
  if (writeTarget) {
    // D·2 · el verbo se restringe ANTES del canary: la lista de verbos es una
    // propiedad del contrato del Warehouse, no del estado de un dataset.
    const verbo = dmlVerb(rawSql);
    if (!DML_VERBS_PERMITIDOS.has(verbo)) {
      throw new QueryRejectedError(
        'verb-not-allowed',
        `El SQL Editor no admite "${verbo}" sobre una tabla del Warehouse. ` +
          `Sólo ${Array.from(DML_VERBS_PERMITIDOS).join(' y ')}, que son los verbos que preservan la identidad de fila ` +
          '(__row_index/__row_id), de la que dependen la paginación y el pruning.',
        { verb: verbo, allowed: Array.from(DML_VERBS_PERMITIDOS) },
      );
    }
    const sink = await resolveDatasetRowSink('sql-editor.dml', writeTarget.datasetId, { workspaceId });
    if (sink.sink !== 'iceberg') {
      throw new QueryRejectedError(
        'write-not-enabled',
        `El DML de motor no está habilitado para "${writeTarget.token}" (sink=${sink.mode}). ` +
          'DuckDB escribe Iceberg; flipea el dataset a iceberg_native para activarlo.',
      );
    }
  }


  // 4 · GOBERNANZA — el objeto único que cruza la puerta y llega CERRADO al motor,
  //     que queda ciego (no resuelve nombres, no decide política, no ve credenciales).
  const session: GovernanceContext = {
    principal: { ...principal, workspaceId },
    credential: { kind: 'proxied' },
    ...(writeTarget ? { writeTarget: writeTarget.fqn } : {}),
  };

  const planSql = writeTarget
    ? qualifyWriteTarget(plan.sql, writeTarget.token, writeTarget.fqn)
    : plan.sql;

  const request: QueryRequest = {
    // Un EXPLAIN devuelve el PLAN, no filas de negocio → el prefijo se normaliza al
    // dialecto del motor (DuckDB no entiende las opciones de PG) y el binding no
    // aporta overlay de decodificación.
    sql: explain ? `${duckExplainPrefix(explain.prefix)} ${planSql}` : planSql,
    catalog: {
      entries: explain ? entries.map((e) => ({ ...e, schema: undefined })) : entries,
      substrate: 'iceberg',
    },
    session,
    op,
    maxRows: opts?.maxRows,
  };

  // 5 · MOTOR — la selección es POLÍTICA de la puerta. Hoy live-SQL sobre el
  //     substrato iceberg = DuckDB (el único motor SQL cableado; F2 lo dejó
  //     consultable). La capa-3 (selección por coste/capacidad) es trabajo futuro.
  const engine = getSqlEngine('duckdb');

  // 5·bis · F4b — DuckDB como 4º DATA-PLANE. El motor ejecuta; el control-plane
  //     es de la PUERTA. Esa separación es la que faltaba: un DML directo al
  //     adaptador commitea en el catálogo sin dejar `dataset_transactions` ni
  //     `iceberg_sync_log`, y el oráculo de frescura no se entera nunca.
  if (writeTarget) {
    const target = writeTarget;
    const { transactionId, rowsAffected } = await withDmlControlPlane(
      { datasetId: target.datasetId, workspaceId, fqn: target.fqn, sql: planSql },
      async () => {
        // ANTES del commit: el estado del catálogo, para poder afirmar después
        // CUÁNTOS snapshots aparecieron. Es una lectura de metadata, no un escaneo.
        const antes = await getTableStatus(target.datasetId).catch(() => null);

        const r = await engine.runQuery(request, { signal: opts?.signal });
        const afectadas = r.commit?.rows ?? 0;
        // El total REAL se PREGUNTA — un DML devuelve el delta, y escribir un
        // delta en `datasets.row_count` sería corromper las stats en silencio.
        //
        // N·2c-bis · se pregunta primero al CATÁLOGO (lectura de metadata) y sólo
        // se cae al `count(*)` cuando hace falta. El `count(*)` es un ESCANEO
        // COMPLETO de la tabla después de cada DML; el summary del snapshot da el
        // mismo número leyendo metadata.
        //
        // ⚠️ El fallback NO es defensivo, es de CORRECCIÓN: bajo merge-on-read
        // `total-records` deja de ser el conteo visible, y el DML de DuckDB
        // (DELETE/MERGE) produce delete files exactamente. Por eso `getTableStatus`
        // devuelve `hasDeleteFiles`: para que aquí se pueda DECIDIR en vez de
        // adivinar. Sin delete files el escaneo sobra; con ellos, manda el escaneo.
        //
        // La MISMA lectura sirve tres hechos que hasta hoy el control-plane
        // afirmaba sin comprobar: el total, el SNAPSHOT vigente (que se registraba
        // `null` con la nota «el motor no lo devuelve») y si la tabla LLEVA la
        // identidad (que se registraba `true` LITERAL). Una llamada, tres mentiras
        // menos — y ninguna llamada extra respecto de N·2c-bis.
        let totalRows: number | null = null;
        let snapshotId: number | null = null;
        let identityPresent: boolean | null = null;
        let snapshotAttribution: SnapshotAttribution = 'unknown';
        try {
          const st = await getTableStatus(target.datasetId);
          if (st.tableExists) {
            snapshotId = st.currentSnapshotId;
            identityPresent =
              st.columns.includes(RESERVED_ROW_INDEX) && st.columns.includes(RESERVED_ROW_ID);
            if (!st.hasDeleteFiles && st.totalRecords !== null) totalRows = st.totalRecords;
            // ¿Cuántos snapshots aparecieron entre las dos lecturas? Uno ⇒ es el
            // nuestro. Varios ⇒ alguien se interleavó y no es concluyente.
            if (antes?.tableExists) {
              const aparecidos = st.snapshotCount - antes.snapshotCount;
              snapshotAttribution = aparecidos === 1 ? 'exclusive' : 'ambiguous';
            }
          }
        } catch {
          // El catálogo no contestó. No se inventa NADA: el total se intenta por
          // escaneo, y snapshot/identidad se quedan en `null` = «no se sabe».
          totalRows = null;
        }
        if (totalRows === null) {
          try {
            const c = await engine.runQuery(
              {
                sql: `SELECT count(*) AS n FROM ${target.fqn}`,
                catalog: { entries: [], substrate: 'iceberg' },
                session: { principal: session.principal, credential: { kind: 'proxied' } },
                op: 'read',
              },
              { signal: opts?.signal },
            );
            const n = (c.rows?.[0] as Record<string, unknown> | undefined)?.n;
            totalRows = typeof n === 'number' ? n : Number(n ?? NaN);
            if (!Number.isFinite(totalRows)) totalRows = null;
          } catch {
            // El dato YA está escrito: no saber el total no invalida la escritura.
            // Se deja `row_count` como estaba — viejo miente menos que inventado.
            totalRows = null;
          }
        }
        return { rowsAffected: afectadas, totalRows, snapshotId, identityPresent, snapshotAttribution };
      },
    );

    return {
      columns: [],
      rows: [],
      totalRows: rowsAffected,
      engine: 'duckdb',
      bindings,
      commit: { sink: 'iceberg', rows: rowsAffected, transactionId, identifier: target.fqn },
    };
  }

  const result = await engine.runQuery(request, { signal: opts?.signal });

  // 6 · FRONTERA DE SALIDA — la identidad reservada (__row_index/__row_id/
  //     __created_at) es del CONTRATO, no del usuario: retirarla aquí y no en cada
  //     superficie es lo que hace que `SELECT *` sea igual por todas las puertas.
  const cols = result.columns.filter((c) => !c.name.startsWith('__'));
  const rows = result.rows.map((r) => {
    const o: Row = {};
    for (const c of cols) o[c.name] = (r as Record<string, unknown>)[c.name];
    return o;
  });

  return { ...result, columns: cols, rows, totalRows: rows.length, bindings, explain: !!explain };
};
