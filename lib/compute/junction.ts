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
//   · freshness                               → veredicto de consistencia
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
// C2·1 · La puerta se mide a sí misma. Inerte salvo `ENABLE_ACCESS_EVENTS`.
import { recordAccessEvent, fingerprintQuery } from '@/lib/governance/access-event';
import { resolveDatasetRowSource } from '../lakehouse/read-router';
import { resolveDatasetRowSink } from '../lakehouse/write-router';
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
import { relacionesInline } from '@/lib/warehouse/catalog-sql/inline-relation';
import { buildDuckReadPlan, duckExplainPrefix } from '@/lib/warehouse/query/duck-plan';
import {
  extractCteNames,
  rewriteDottedFromRefs,
  extractExplainPrefix,
  locateDmlCommand,
  splitCtas,
} from '@/lib/warehouse/query/sql-parse';
import { datasetFqn, defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';
import type { PlanDialect } from '@/lib/warehouse/query/ident';
import { auditarPlan, modoDelAuditor, anotarVeredicto, hechosDelPlan } from './plan-auditor';
import { sesionDePlanificacion } from './planning-session';
import { reconciliarEsquemaDeDataset } from '@/lib/governance/schema-reconcile';
// ⭐⭐ F·2·0·② · la pregunta que faltaba: «¿puede esta PERSONA?». La cara Iceberg
// REST pregunta por el MOTOR; esto pregunta por el humano que está detrás.
import { autorizarUsuario, explicarRechazoDeUsuario, modoDeUsuario } from '@/lib/governance/user-authz';
import type { Verbo } from '@/lib/warehouse/query/plan-facts';
import { namespaceDeLectura } from '@/lib/warehouse/query/workspace-namespace';
import {
  modoDelGuardian, riesgoDeBorradoConNulos, explicarRiesgo,
} from '@/lib/warehouse/query/delete-null-guard';
import { getTableStatus } from '@/lib/lakehouse/table-status-client';
import { getEngineAdapter, getSqlEngine } from './engines';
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
  OrderBy,
  Engine,
} from './contract';

/** Cap de seguridad del fallback PG cuando queda un post-filtro/aggregate en JS (los
 *  substrings por columna se empujan a PG; el resto se filtra/cuenta en JS acotado a
 *  este cap). Evita un fetch ilimitado de dataset_rows. */
const PG_FALLBACK_CAP = 100_000;
/** Tamaño de página del stream PG (keyset por row_index → memory-bounded). */
const PG_STREAM_PAGE = 1_000;

const DEFAULT_NAMESPACE = defaultIcebergNamespace();

/** Versión del contrato de la puerta (Junction). Espeja el tipo `ContractVersion`;
 *  todo cambio de FORMA de la puerta la sube. `v1.3` (P·1) = la paginación es del
 *  RESULTADO (offset/orderBy/snapshot), no de la fila (`__row_index`). */
export const DOOR_CONTRACT_VERSION: ContractVersion = 'v1.3';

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
 * Resuelve el overlay de una branch para un dataset.
 *
 * D·3 · SIEMPRE INACTIVO. Las branches versionan **celdas de notebook**, no filas de
 * dataset: el overlay Lazy-COW por rama (`dataset_branch_rows`) se retiró con el plano
 * de datos —nunca llegó a llenarse— y la tabla ya no existe. Direccionar un `branchId`
 * sigue siendo válido y sigue validándose (una rama archivada no es legible), pero
 * resuelve a la base: no hay una versión distinta de las filas que servir.
 *
 * Se conserva la validación de legibilidad porque es de la FEATURE de branches, que
 * sigue viva; lo que se fue es la parte de datos.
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
  void datasetId;
  return inactive;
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
): FreshnessVerdict {
  return {
    source: src.source,
    policy: src.freshness,
    caughtUp: src.caughtUp,
    hasSnapshot: src.hasSnapshot,
    snapshotId: src.icebergSnapshotId,
    reason: src.reason,
  };
}

// ── Fallback PG genérico ────────────────────────────────────────────────────────
/** Da forma a una fila PG según la proyección pedida. D-4: sin identidad reservada. */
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
 * Cualifica la tabla DESTINO de un DML a la coordenada que entiende el motor.
 *
 * El planificador de lectura solo cualifica lo que va tras `FROM`/`JOIN` — su
 * trabajo son las lecturas. Así que un `UPDATE ventas SET …` llegaría al motor con
 * `ventas` a secas, que no resuelve en ninguno de los dos.
 *
 * Es una corrección de CORRECCIÓN, no de seguridad: el `write_target` autorizado
 * viaja aparte. Por eso puede ser un reemplazo acotado y no un parser.
 *
 * ⭐⭐ **W3·a·0 · dos cosas cambiaron aquí, y las dos eran del mismo fallo.**
 *
 * 1. **El verbo se localiza con `locateDmlCommand`**, la misma pieza que usa
 *    `extractDmlTarget`. Antes se anclaba a `^`, y eso bastó mientras el plan no
 *    antepuso nada; desde que el de Spark emite CTEs (B6), un `WITH … DELETE FROM
 *    ventas` **dejaba de matchear y esto devolvía el SQL intacto EN SILENCIO**.
 *    Reconocer el destino y cualificarlo no pueden localizar el comando en sitios
 *    distintos.
 * 2. **El `fqn` que entra depende del MOTOR** — lo elige el llamante (ver el bloque
 *    de `writeTarget`); aquí sólo se sustituye.
 *
 * ⚠️ **Un destino YA cualificado se deja intacto.** No se comprueba contra un prefijo
 * literal (`lake.`, como antes) sino contra el propio `fqn` objetivo: un prefijo
 * hard-coded volvería a dejar pasar lo que no debe en cuanto entre un tercer motor.
 */
/**
 * ⭐⭐⭐ P·3 · ¿MANDA EL PLAN DEL MOTOR en el descubrimiento de objetos?
 *
 * `off` por defecto: el comportamiento de siempre, el destino lo DECLARA el llamante.
 * Encendido, el destino se le pregunta al motor — que lo nombra y además dice qué
 * privilegio exige (`__required_write_privileges__`).
 */
export function planManda(): boolean {
  return (process.env.PLAN_MANDA ?? '').trim().toLowerCase() === 'on';
}

/**
 * ⭐⭐⭐ P·3 · EL DESTINO, PREGUNTADO AL MOTOR.
 *
 * ── Por qué esto no es «parsear el SQL en otro sitio» ─────────────────────────
 *
 * `extractDmlTarget` busca el destino con una regex sobre el texto del usuario, y su
 * lista de verbos decide qué existe: `INSERT INTO · UPDATE · DELETE FROM · MERGE INTO
 * · CREATE TABLE`. Medido en P·1/P·3, esa lista deja fuera cosas que el motor
 * planifica sin pestañear — `ALTER TABLE … ADD COLUMN` y, por no llevar la palabra
 * `INTO`, **`INSERT OVERWRITE`**. El fallo se presenta como «tu sentencia no declara un
 * destino reconocible», culpando al SQL del usuario de una laguna nuestra.
 *
 * El plan no tiene lista de verbos: tiene el árbol que el motor va a ejecutar.
 *
 * ── ⚠️⚠️ FALLA CERRADO, y aquí eso CAMBIA el contrato ────────────────────────
 *
 * El auditor no puede ser un modo de fallo —si no puede medir, la query sale igual—
 * porque medir no debe romper nada. **Esto es lo contrario**: si el destino no se
 * puede determinar, no hay nada que autorizar, y ejecutar sería escribir sin saber
 * dónde. Se lanza. Es una decisión de comportamiento tomada a propósito, no de rebote.
 *
 * ⚠️ Y cuesta un round-trip ANTES de ejecutar: **~35 ms** con la sesión caliente
 * (medido en P·3 contra el motor real; es más barato que ejecutar `SELECT 1`, porque
 * el plan *parsed* no lanza job). En frío hereda los ~5.8 s de la sesión.
 *
 * ── ⛔⛔ POR QUÉ AÚN NO ESTÁ ENCHUFADA: UNA CIRCULARIDAD DE ORDEN ────────────
 *
 * Medido al intentarlo (2026-08-12). El orden de `runQueryInner` es:
 *
 *     destino de escritura  →  entries del catálogo  →  plan  →  **session**
 *
 * y `hechosDelPlan` necesita una `session` para hablar con el motor. ⇒ pedir el
 * destino al plan **en el sitio donde hace falta** exige una sesión que todavía no
 * existe, y la sesión se construye a partir de cosas que dependen del destino.
 *
 * ⭐ **La salida está identificada y medida, no inventada:** el plan que se lee es el
 * **PARSED**, que es ANTERIOR a la resolución de nombres — por eso el corpus de P·1
 * funciona con tablas que no existen. Y P·0 midió que una sesión CRUDA sólo ve
 * `spark_catalog`. Las dos cosas juntas dicen lo mismo: **para leer el plan parsed
 * basta una sesión mínima**, sin catálogos del inquilino registrados.
 *
 * ⇒ Lo que falta es construir esa «sesión de planificación» a partir del `principal`
 * y nada más — y hacerlo en UN sitio, no fabricando un `GovernanceContext` a mano
 * junto al bueno, que sería el patrón de las dos copias que divergen.
 *
 * Hasta entonces esto queda escrito, probado y **sin llamar**: el flag existe, falla
 * cerrado, y no se enciende solo.
 */
export async function destinoDelPlan(
  motor: Parameters<typeof hechosDelPlan>[0]['engine'],
  sql: string,
  session: Parameters<typeof hechosDelPlan>[0]['session'],
  signal?: AbortSignal,
): Promise<string> {
  const h = await hechosDelPlan({ engine: motor, sqlEjecutado: sql, session, signal });
  if (!h.ok) {
    throw new QueryRejectedError(
      'plan-failed',
      `No se pudo determinar el destino de la escritura: el motor no pudo planificarla (${h.estado}). ` +
        'La sentencia NO se ejecuta.',
    );
  }
  const destino = h.hechos.destino;
  if (!destino || destino.length === 0) {
    // El plan se leyó y NO declara destino ⇒ o no es una escritura, o es una forma que
    // el lector aún no sabe atribuir. En los dos casos, ejecutar sería escribir a ciegas.
    throw new QueryRejectedError(
      'plan-failed',
      `El plan del motor no declara ningún destino de escritura para un ${h.hechos.verbo}. ` +
        'La sentencia NO se ejecuta.',
    );
  }
  return destino.join('.');
}

function qualifyWriteTarget(sql: string, token: string, fqn: string): string {
  const site = locateDmlCommand(sql);
  if (!site) return sql;
  if (site.rest.startsWith(fqn)) return sql; // ya cualificado para este motor

  // ⭐⭐ P·5 (2026-08-11) · **EL MISMO FALLO, POR UNA TERCERA RUTA.**
  //
  // Aquí sólo se probaba el token TAL COMO LO ESCRIBIÓ EL USUARIO. Pero cuando el
  // usuario cualifica (`DELETE FROM main.default.t`), **el plan de lectura ya lo ha
  // colapsado**: `rewriteDottedFromRefs` reescribe todo `FROM a.b.c` a `FROM c`, y un
  // `DELETE FROM` **lleva la palabra FROM**. ⇒ para cuando esto corre, el SQL dice `t`
  // y el token dice `main.default.t`: no casaban, y esto **devolvía el SQL intacto EN
  // SILENCIO** — que es literalmente lo que el comentario de arriba cuenta que ya pasó
  // una vez con el ancla `^`.
  //
  // ⛔⛔ Y no era cosmético: el destino se quedaba PELADO **junto a una CTE homónima**
  // que el propio plan antepone. Medido en `p6-b-diag-rodeo.ts`, esa combinación —y
  // sólo esa— hace que un `DELETE … AND col IS NOT NULL` FALLE, o sea que **hacía
  // imposible el único rodeo seguro del corruptor de C3**.
  //
  // ⇒ Se prueban las dos formas legítimas: el token entero y su ÚLTIMO SEGMENTO, que es
  // lo que el colapso deja. Es la misma regla que P·3 tuvo que aprender en su
  // comparador: comparar contra una sola forma mide el instrumento, no el sistema.
  const formas = [token];
  const ultimo = token.split('.').pop();
  if (ultimo && ultimo !== token) formas.push(ultimo);

  for (const forma of formas) {
    const ident = forma.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // ⚠️⚠️ N·5 (2026-08-12) · **EL `\b` NO CASABA DETRÁS DE UNA COMILLA.**
    //
    // El ancla iba fuera del grupo, así que también se aplicaba a las dos formas
    // CITADAS — y `\b` exige frontera palabra/no-palabra: entre el backtick de cierre
    // y el espacio siguiente hay dos NO-palabra seguidas, o sea NINGUNA frontera. Las
    // ramas citadas no podían casar jamás. No se notó porque hasta N·5 el destino
    // nunca llegaba citado: el colapso lo dejaba pelado y casaba la tercera rama.
    //
    // Desde que la coordenada se conserva, `DELETE FROM \`main.test.ventas\`` es la
    // forma normal ⇒ esto devolvía el SQL SIN cualificar (con su aviso, pero sin
    // cualificar) y el motor habría buscado una tabla llamada literalmente así.
    //
    // Cada rama lleva ahora su propio cierre: las citadas se cierran con su comilla, y
    // la pelada con un `(?![\w.])` — que además es más estricto que `\b`, porque impide
    // casar `ventas` dentro de `ventas.otra`.
    const target = new RegExp('^(?:"' + ident + '"|`' + ident + '`|' + ident + '(?![\\w.]))', 'i');
    if (target.test(site.rest)) return site.head + site.rest.replace(target, fqn);
  }

  // ⚠️ Ninguna forma casó. **No se calla**: un destino sin cualificar sale al motor
  // junto a una CTE homónima, y ahí es donde vive el daño. Se sigue devolviendo el SQL
  // —cambiar eso a un throw es una decisión de comportamiento que no toca aquí— pero
  // deja de ser invisible, que es la regla de §12·9.
  console.log(`[qualifyWriteTarget] ⚠️ el destino declarado "${token}" no aparece al abrir el DML — se envía SIN cualificar`);
  return sql;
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
 *  · ⭐ `none` — no apareció NINGUNO, y **no es lo mismo que ambiguo**. Ver abajo.
 *  · `unknown` — no se pudo leer alguno de los dos extremos.
 *
 * ⭐⭐ **W3·a · `none` existe porque su ausencia produciría una PÉRDIDA DE DATOS
 * DE VISTA.** Un DML que no casa ninguna fila —`DELETE … WHERE 1 = 0`— es una
 * escritura legítima que **no publica snapshot**, y Iceberg hace bien: un no-op no
 * debe tocar el historial. Hasta W3·a eso caía en `ambiguous`, porque la condición
 * era `aparecidos === 1 ? 'exclusive' : 'ambiguous'`.
 *
 * Colapsar los dos casos no era cosmético: en cuanto `attributable` pase a `true`
 * (W3·c), `ratify` preguntaría al catálogo por una operación que **no dejó snapshot
 * porque no tenía nada que dejar**, no la encontraría y la declararía **`aborted`** —
 * un aborto FALSO sobre una escritura correcta, que es el peor fallo del protocolo y
 * el que `ratify.ts` dice explícitamente evitar. Medido con un caso reproducible en
 * `w3-b-gate-puerta-escribe.ts` ①.
 *
 * La diferencia con la marca de pyiceberg no es cosmética y no se disimula: aquélla
 * es una PRUEBA que viaja dentro del commit; esto es una INFERENCIA sobre dos
 * lecturas. Lo que se gana es que el fallo pasa de silencioso a DETECTABLE.
 */
export type SnapshotAttribution = 'exclusive' | 'ambiguous' | 'none' | 'unknown';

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
/**
 * M6 · Los verbos que el SQL Editor admite sobre una tabla del Warehouse — **por
 * evidencia medida, y con el motivo real de cada exclusión**.
 *
 * ⭐ LO QUE ENSEÑÓ LA MEDICIÓN EN DOS PLANOS (`scripts/duckdb/m6-verb-matrix.ts` →
 * `docs/warehouse-sql/carbon-sql-verbos.md`, 2026-08-01): **el verbo no es el eje**.
 * Lo que decide es la TABLA y la FORMA de la sentencia, y por eso la lista vieja no
 * estaba mal por capricho — estaba mal explicada.
 *
 *   · `UPDATE` — el motor lo ejecuta en una tabla creada limpia, y en las NUESTRAS
 *     responde: *«Update on a sorted iceberg table is not supported yet»*. O sea que el
 *     guard del SortOrder sobre `__row_index` **sigue vivo en el corpus existente**. Se
 *     admite igualmente: bloquearlo en la puerta castigaría a las tablas nuevas por el
 *     pasado de las viejas, y el error del motor es CIERTO y accionable. ⇒ es el
 *     beneficio, hasta hoy no demostrado, que le faltaba a **M7**.
 *   · `INSERT` — **queda FUERA, y no por el verbo**: la sentencia lleva una fuente
 *     (`SELECT … FROM …`) y el write-path **no resuelve nombres**, sólo cualifica el
 *     destino. Medido: el motor recibe el nombre lógico y contesta *«Table with name
 *     animal_events does not exist!»*. Admitirlo hoy sería cambiar un rechazo limpio
 *     por un error incomprensible. Entra cuando la escritura tenga resolución.
 *   · `CREATE` / CTAS — el destino **debe existir y resolver** (medido:
 *     `unresolved-table`): nacer es un acto de Index —coordenada, tier, gobernanza—, y
 *     sobre algo que ya existe sería un **replace destructivo**, decisión abierta con
 *     su propio documento (`junction-replace-lineage.md`).
 *   · `ALTER … ADD COLUMN` — el motor lo hace, pero cambiaría el esquema físico sin
 *     pasar por el contrato de esquema de Index: deriva silenciosa entre catálogo y
 *     tabla. Es evolución de esquema, no DML.
 *   · `ALTER … RENAME` — no es del motor: renombra el OBJETO, y eso lo contesta la
 *     gramática de catálogo (M3).
 */
const DML_VERBS_PERMITIDOS = new Set(['DELETE', 'MERGE', 'UPDATE']);

/**
 * ⭐⭐⭐ P·5 · ¿Es un DDL de ESQUEMA, según el motor?
 *
 * ── Por qué esto no es «añadir ALTER a la lista» ──────────────────────────────
 *
 * `dmlVerb` devuelve **la primera palabra del texto**, así que `ALTER` cubriría por
 * igual un `ADD COLUMN` y un `ALTER TABLE … RENAME TO` — que no es del motor: renombra
 * el OBJETO y lo contesta la gramática de catálogo (M3). Meter `ALTER` en el conjunto
 * abriría los dos de una vez, y el segundo por accidente.
 *
 * El plan distingue: `AddColumns` / `DropColumns` / `RenameColumn` / `AlterColumns` son
 * `ALTER_SCHEMA`; `RenameTable` no está en esa familia. La lista de verbos deja de ser
 * léxica y pasa a ser **semántica**, que es todo el punto de P·3.
 *
 * ── ⚠️ Y POR QUÉ SE PUEDE PREGUNTAR AQUÍ, tan arriba ─────────────────────────
 *
 * Porque usa la **sesión de planificación**: no necesita catálogo del inquilino ni
 * credencial, sólo quién pregunta. Y sale gratis — `hechosDelPlan` cachea por
 * `sha256(sql)`, así que si `destinoDelPlan` ya lo pidió, no vuelve al motor.
 */
async function esAlterDeEsquema(
  motor: Parameters<typeof hechosDelPlan>[0]['engine'],
  rawSql: string,
  principal: Principal,
  signal?: AbortSignal,
): Promise<boolean> {
  return (await diagnosticarAlterDeEsquema(motor, rawSql, principal, signal)).es;
}

/**
 * ⚠️⚠️ La misma pregunta, pero **diciendo POR QUÉ NO** cuando la respuesta es no.
 *
 * `esAlterDeEsquema` devolvía un booleano, y con él el rechazo salía siempre como
 * «El SQL Editor no admite "ALTER"» — que es **falso en dos de los tres casos**:
 *
 *   · el flag está apagado            → el verbo SÍ está admitido, pero no en este deploy
 *   · el plan no se pudo leer         → no sabemos ni qué verbo es
 *   · el plan dice que no es un ALTER → entonces sí, el mensaje era correcto
 *
 * Un mensaje que da el mismo motivo para tres causas distintas manda al usuario —y a
 * quien depure— al sitio equivocado. Es exactamente lo que este repositorio acaba de
 * documentar en `errores-gobernados-approach.md`: **el texto no puede ser la
 * identidad**, y menos si es el texto de una causa que no es la real.
 */
async function diagnosticarAlterDeEsquema(
  motor: Parameters<typeof hechosDelPlan>[0]['engine'],
  rawSql: string,
  principal: Principal,
  signal?: AbortSignal,
): Promise<{ es: boolean; porque: string | null }> {
  if (!planManda()) return { es: false, porque: 'PLAN_MANDA no está activo en este despliegue' };
  const h = await hechosDelPlan({
    engine: motor, sqlEjecutado: rawSql, session: sesionDePlanificacion(principal), signal,
  });
  if (!h.ok) return { es: false, porque: `el motor no pudo planificar la sentencia (${h.estado}: ${h.motivo})` };
  if (h.hechos.verbo !== 'ALTER_SCHEMA') return { es: false, porque: null };
  return { es: true, porque: null };
}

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

/**
 * ⭐⭐⭐ W3·c · ¿Llevará el commit de este motor el id de ESTA transacción?
 *
 * No es un flag de configuración: es **la mitad de un contrato de dos partes**, y la
 * otra mitad está en `lib/governance/write-claim.ts`.
 *
 *   · aquí la puerta **DECLARA** que espera firma, escribiendo `attributable: true`
 *     en el asiento del ledger **antes de ejecutar**;
 *   · la cara **BUSCA exactamente ese campo** entre las transacciones `open`
 *     recientes del dataset, y firma el commit con el `id` de la que encuentre.
 *
 * ⭐ Declarar y buscar son **el mismo dato**, no dos convenciones que se puedan
 * desincronizar. Y es lo que hace que `ratify` pueda cerrar la transacción después:
 * lee `attributable`, y si es `true` va a preguntarle al catálogo por `txn.id`.
 *
 * ⚠️ **Por eso se declara al ABRIR y no al cerrar**, aunque sea contraintuitivo: el
 * caso que `ratify` existe para resolver es justamente aquel en el que la puerta
 * **muere entre el commit y el asiento**. Si el campo se escribiera al final, en ese
 * caso no se escribiría nunca — y la transacción quedaría irreconciliable, que es
 * exactamente el estado del que venimos.
 *
 * ⛔ **Y no vale para DuckDB**, que no pasa por la cara (cero eventos en
 * `access_events`): su commit no lo firma nadie, así que declarar aquí que sí sería
 * mentir en la dirección cara — `ratify` preguntaría, no encontraría el snapshot y
 * declararía `aborted` una escritura que sí ocurrió.
 */
function esVerificable(engine: Engine): boolean {
  return engine === 'spark';
}

async function withDmlControlPlane(
  target: { datasetId: string; workspaceId: string | null; fqn: string; sql: string; engine: Engine },
  execute: () => Promise<DmlControlPlaneOutcome>,
): Promise<{ transactionId: string; rowsAffected: number }> {
  // Se construye UNA vez y se reusa en el commit: el veredicto de atribución sólo
  // se conoce DESPUÉS de ejecutar, y fusionarlo sin re-suministrar el resto
  // perdería los campos que el poller del espejo y `ratify` leen (`sink`, …).
  const ledgerMetadata: Record<string, unknown> = {
    sink: 'iceberg_native',
    // ⭐⭐ W3·a · EL MOTOR QUE ESCRIBIÓ, no el que escribía cuando esto se redactó.
    //
    // Era el literal `'duckdb'`, cierto hasta W2 y falso desde entonces: la puerta
    // elige Spark y el ledger seguía apuntando DuckDB. No es un adorno — es la
    // columna con la que se responde «¿qué motor produjo este dato?» en una
    // auditoría, y un censo del ledger la habría leído como verdad.
    engine: target.engine,
    writer: 'sql-editor.dml',
    write_target: target.fqn,
    attributable: esVerificable(target.engine),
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
  raw: { data: Record<string, unknown> },
  columns: string[] | undefined,
): Row {
  const row: Row = { ...(raw.data ?? {}) };
  if (!columns || !columns.length) return row;
  const projected: Row = {};
  for (const c of columns) projected[c] = row[c];
  return projected;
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

// Fuente PG resuelta. D·3 · Era una unión: la tabla base o el overlay de una branch.
// El overlay se retiró con el plano, así que sólo queda la base.
interface PgSource { table: 'dataset_rows'; branchId?: string }
const BASE_PG: PgSource = { table: 'dataset_rows' };

/** Query builder base sobre la fuente PG resuelta (tabla + filtro de dataset [+ branch]). */
function pgFrom(src: PgSource, datasetId: string, columns: string) {
  let q = supabaseAdmin.from(src.table).select(columns).eq('dataset_id', datasetId);
  if (src.branchId) q = q.eq('branch_id', src.branchId);
  return q;
}

/** P·1 · El orden que la puerta declara cuando el llamante no declara ninguno: las
 *  columnas marcadas `isPrimaryKey` en `datasets.schema` (el SSOT que Index ya
 *  tiene). Vacío ⇒ orden de scan, y la `Page` lo devuelve vacío para que el
 *  consumidor sepa que su paginación es best-effort. Nunca cae en `__row_index`:
 *  ése es exactamente el acoplamiento que P·1 retira. */
function derivedOrderBy(schema: ItemSchemaColumn[]): OrderBy[] {
  return schema.filter((c) => c.isPrimaryKey).map((c) => ({ column: c.name }));
}

async function pgReadPage(datasetId: string, q: PageQuery, src: PgSource = BASE_PG): Promise<Page> {
  const filters = q.filters ?? [];
  // Los substrings por columna (contains/starts_with) SÍ se empujan a PG como
  // `data->>col ILIKE` — así un lector interactivo (graph.explorer.search) escanea
  // solo las filas que matchean en vez del cap entero. El resto de ops filtra en JS
  // (memory-bounded por el cap). Con solo predicados empujados el límite es exacto.
  const pushable = filters.filter(isSubstringPushdown);
  const jsFilters = filters.filter((f) => !isSubstringPushdown(f));
  const offset = Math.max(0, q.offset ?? 0);
  const canPushLimit = jsFilters.length === 0;

  // P·1 · La ventana es del RESULTADO. En el substrato PG el orden lo da
  // `row_index` (la columna de la tabla legacy — no la identidad estampada en la
  // fila de negocio), y `orderBy` explícito lo reordena por `data->>col`. La
  // ventana es `.range`, nativa.
  let query = pgFrom(src, datasetId, 'id, row_index, data, created_at');
  if (q.orderBy?.length) {
    for (const o of q.orderBy) query = query.order(`data->>${o.column}`, { ascending: !o.desc });
  } else {
    query = query.order('row_index', { ascending: true });
  }
  for (const f of pushable) {
    const esc = escapeIlike(f.value);
    query = query.ilike(`data->>${f.column}`, f.op === 'starts_with' ? `${esc}%` : `%${esc}%`);
  }
  if (canPushLimit) {
    // `.range` = offset+limit posicional (nativo en PG). El `limit` es exacto.
    query = query.range(offset, offset + (q.limit ?? PG_FALLBACK_CAP) - 1);
  } else {
    // Con un post-filtro en JS no se puede empujar la ventana (under-return) →
    // traer el cap y recortarla aquí.
    query = query.limit(PG_FALLBACK_CAP);
  }

  const { data, error } = await query;
  if (error) throw new Error(`[item-consumption] pg read ${datasetId}: ${error.message}`);
  let raw = (data ?? []) as unknown as Array<{ id: string; row_index: number; data: Record<string, unknown>; created_at?: unknown }>;
  if (jsFilters.length) {
    raw = raw.filter((r) => jsFilters.every((f) => matchFilter(r.data ?? {}, f)));
    raw = raw.slice(offset, q.limit != null ? offset + q.limit : undefined);
  }
  const rows = raw.map((r) => shapePgRow(r, q.columns));
  const nextOffset = q.limit != null && rows.length >= q.limit ? offset + rows.length : null;
  // PG no tiene snapshots — el ancla es sólo del substrato Iceberg.
  return { rows, nextOffset, snapshotId: null, orderBy: q.orderBy };
}

async function* pgReadStream(datasetId: string, q: StreamQuery, src: PgSource = BASE_PG): AsyncGenerator<Row> {
  let offset = 0;
  for (;;) {
    const page = await pgReadPage(datasetId, {
      columns: q.columns,
      filters: q.filters,
      offset,
      limit: PG_STREAM_PAGE,
    }, src);
    for (const row of page.rows) yield row;
    if (page.nextOffset == null) break;
    offset = page.nextOffset;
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

  // D·3 · El overlay de filas por branch se retiró con el plano: `overlay.active` es
  // siempre false, así que todo acceso —con o sin `branchId`— resuelve a la base. La
  // herencia deja de ser «transparente cuando no hay override» para ser la única forma.
  const branchSrc: PgSource | null = null;
  void overlay;

  // Resuelve la fuente de LECTURA (y el veredicto de frescura), sólo en intenciones de
  // lectura — los ids de reader/writer son namespaces disjuntos.
  const wantRead = intent === 'read' || intent === 'stream';
  let src: Awaited<ReturnType<typeof resolveDatasetRowSource>> | null = null;
  let freshness: FreshnessVerdict;
  if (branchSrc) {
    freshness = {
      source: 'pg', policy: opts?.freshness ??'STRICT',
      caughtUp: false, hasSnapshot: false, snapshotId: null,
      reason: `branch overlay ${overlay!.branchId} (dataset_branch_rows)`,
    };
  } else if (wantRead) {
    if (!readerId) throw new Error(`[item-consumption] intent '${intent}' requiere principal.readerId o portId`);
    src = await resolveDatasetRowSource(readerId, datasetId, { workspaceId, freshness: opts?.freshness });
    freshness = freshnessVerdict(src);
  } else {
    freshness = {
      source: 'pg', policy: opts?.freshness ??'EVENTUAL',
      caughtUp: false, hasSnapshot: false, snapshotId: null,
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
      // P·1 · Si el llamante no declara orden, la PUERTA lo declara por él con el
      // mejor que tiene: la PK del descriptor. Sin ORDER BY la paginación es
      // indefinida en cualquier motor, así que dejar la decisión al puerto sería
      // repartir el mismo error N veces. Sin PK queda orden de scan (best-effort)
      // — y el `orderBy` que vuelve en la `Page` lo dice sin adornos.
      const eff: PageQuery = q.orderBy?.length ? q : { ...q, orderBy: derivedOrderBy(schema) };
      if (branchSrc) return pgReadPage(datasetId, eff, branchSrc);
      const s = readSource();
      // D-4 - Aqui habia un GATE: si el llamante pedia identidad y la tabla Iceberg no
      // la llevaba, la lectura se degradaba a Postgres. Sin columnas de identidad no hay
      // nada que gatear.
      return s.run<Page>({
        postgres: () => pgReadPage(datasetId, eff),
        iceberg: () =>
          readDatasetPage(datasetId, {
            schema, namespace, columns: eff.columns,
            filters: eff.filters as IcebergFilter[] | undefined,
            offset: eff.offset, limit: eff.limit, orderBy: eff.orderBy,
            snapshotId: eff.snapshotId, signal: eff.signal,
          }),
      });
    },

    stream(q: StreamQuery = {}): AsyncIterable<Row> {
      if (branchSrc) return pgReadStream(datasetId, q, branchSrc);
      // El stream elige la fuente resuelta sin pasar por run() (que es Promise-based).
      const s = readSource();
      if (s.source === 'iceberg') {
        return readDatasetFromIcebergStream(datasetId, {
          schema,
          namespace,
          columns: q.columns,
          filters: q.filters as IcebergFilter[] | undefined,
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
  // C2·1 · La instrumentación va AQUÍ, en la puerta, y no en los N llamantes:
  // así un camino nuevo queda medido por existir, no por acordarse. Coste cuando
  // `ENABLE_ACCESS_EVENTS` está apagada: un `process.env` y un `performance.now()`.
  const t0 = performance.now();
  let datasetId: string | null = null;
  try {
    const item = await resolveIdentity(ref, opts);
    datasetId = item.datasetId;
    // Overlay de branch solo para lecturas (las escrituras de branch son otra frontera).
    const overlay =
      ref.branchId && (intent === 'read' || intent === 'stream')
        ? await resolveBranchOverlay(item.datasetId, ref.branchId)
        : null;
    const handle = buildHandle(item, opts, principal, intent, overlay, ref.branchId);
    emitDoorEvent(principal, datasetId, intent === 'read' || intent === 'stream' ? 'read' : 'resolve', 'ok', {
      durationMs: performance.now() - t0,
    });
    return handle;
  } catch (e) {
    emitDoorEvent(principal, datasetId, intent === 'read' || intent === 'stream' ? 'read' : 'resolve',
      e instanceof QueryRejectedError ? 'denied' : 'error', {
        durationMs: performance.now() - t0,
        deniedReason: e instanceof QueryRejectedError ? e.code : (e as Error)?.message?.slice(0, 200),
      });
    throw e;
  }
}

/**
 * C2·1 · El puente entre la puerta y el emisor de uso.
 *
 * Tres cosas que NO hace, y las tres a propósito:
 *  · **no lanza** — R1: emitir jamás puede romper la lectura. `recordAccessEvent`
 *    ya lo garantiza, y este envoltorio no añade nada que pueda fallar;
 *  · **no inventa el securable** — si no hay dataset resuelto cae al workspace, y
 *    si tampoco hay workspace **no emite**: la tabla exige `securable_id`, y
 *    rellenarlo con un placeholder contaminaría todos los agregados;
 *  · **no mide filas** — quién las cuenta es el motor, y tres de los cuatro no
 *    pueden. `undefined` viaja como NULL = «no se sabe», nunca 0.
 */
function emitDoorEvent(
  principal: Principal,
  datasetId: string | null,
  operation: 'resolve' | 'read' | 'query',
  outcome: 'ok' | 'denied' | 'error',
  extra: {
    durationMs?: number;
    deniedReason?: string;
    rowsReturned?: number;
    queryHash?: string;
    engine?: string | null;
    surface?: string | null;
  } = {},
): void {
  const securable = datasetId
    ? ({ kind: 'dataset', id: datasetId } as const)
    : principal.workspaceId
      ? ({ kind: 'workspace', id: principal.workspaceId } as const)
      : null;
  if (!securable || !principal.workspaceId) return;

  recordAccessEvent({
    workspaceId: principal.workspaceId,
    actorKind: principal.userId ? 'user' : 'service',
    actorId: principal.userId ?? null,
    securable,
    operation,
    surface: extra.surface ?? principal.purpose ?? null,
    engine: extra.engine ?? null,
    port: principal.readerId ?? principal.portId ?? null,
    outcome,
    deniedReason: extra.deniedReason ?? null,
    durationMs: extra.durationMs != null ? Math.round(extra.durationMs) : null,
    rowsReturned: extra.rowsReturned ?? null,
    queryHash: extra.queryHash ?? null,
  });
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
// ⚠️ `PRAGMA` FUERA (2026-07-31). Lo encontró el diferencial en frío de la sombra de
// M2a, no el canary: es una FAMILIA donde unas formas leen y otras MUTAN el estado de
// la sesión, y el primer keyword no las distingue. El parser del motor sí:
//   PRAGMA version → SELECT (lee) · PRAGMA memory_limit='1B' / threads=1 → SET (muta)
// duck-server sirve a TODOS los workspaces por UNA conexión compartida, así que un
// `memory_limit='1B'` colado por el read-path degrada a todo el mundo. Dos de las tres
// capas lo daban por lectura; sólo lo frenaba un chequeo más estrecho de una route
// concreta, que es exactamente aquello de lo que la defensa en profundidad NO debe
// depender. Ver services/duck-server/scripts/shadow_differential.py
// M2b · `PIVOT`, `UNPIVOT`, `SUMMARIZE` y la sintaxis `FROM`-primero entran aquí.
// No es relajar la seguridad: es dejar de decidir en Node lo que ahora decide el
// PARSER DEL MOTOR. Esta expresión pasa de ser un veredicto a ser una **pista de
// enrutado**; quien dice el sí o el no definitivo es duck-server, que tipa la
// sentencia con la gramática que va a ejecutarla y falla cerrado. Un `PIVOT`
// dinámico, por ejemplo, sigue rechazado —el motor lo tipa `CREATE`+`SELECT`—,
// pero ahora por el motivo correcto y no por no empezar con `SELECT`.
const READ_VERBS = /^(SELECT|WITH|EXPLAIN|DESCRIBE|SHOW|VALUES|TABLE|PIVOT|UNPIVOT|SUMMARIZE|FROM)\b/i;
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
 * ⭐⭐ B6 · QUÉ MOTOR SIRVE ESTA QUERY — la política, en un solo sitio.
 *
 * Exportada porque es **política de la puerta** y tiene que poder probarse sin
 * levantar Junction entera. Que la decisión viva en una función con nombre, y no
 * inline en `runQuery`, es lo que hace que «¿qué motor sirve el editor?» tenga una
 * respuesta que se lee en vez de deducirse.
 *
 * Reglas, y ahora son DOS:
 *
 *  1. **Un write va a DuckDB**, y no por precaución: el adaptador de Spark declara
 *     `write: false` porque el brazo de escritura del puente es B4. La política
 *     vive en el registry; aquí sólo se consulta.
 *  2. **Una lectura va a Spark. Punto.** Si el puente no está cableado, la lectura
 *     **NO SE SIRVE**: `getSqlEngine` lanza `EngineUnavailableError` diciendo qué
 *     variable falta.
 *
 * ── ⭐⭐ 2026-08-10 · POR QUÉ DESAPARECIÓ LA TERCERA REGLA ────────────────────
 *
 * Hasta hoy la regla 3 era «si Spark no está cableado, DuckDB, que es lo que
 * había». Parecía prudente. Era lo que impedía ver el sistema.
 *
 * Lo que pasó: el puente llevaba días vivo y con 8/8 contra el dominio público, y
 * el editor seguía respondiendo con DuckDB. Como respondía —con datos correctos,
 * sin un solo error— **no había nada que investigar**: el síntoma de «Spark no
 * está cableado aquí» y el de «todo va bien» son EL MISMO byte en la respuesta. Se
 * fueron tres deploys, un revert de `vercel.json` y una sesión entera a buscar el
 * fallo en el sitio equivocado. La causa real era trivial y estaba a un `env ls`:
 * `SPARK_BRIDGE_*` existía en Production y **no en Preview**, que es donde se
 * estaba probando. La degradación silenciosa no causó el problema — **impidió
 * leerlo**, que sale más caro.
 *
 * Es el principio 1 del sustrato aplicado a la ELECCIÓN, no al resultado: *un
 * veredicto no se calcula por ausencia*. «La query devolvió filas» no es «el motor
 * que quería es el que sirvió».
 *
 * ⚠️ Y el precio es real y se paga a propósito: **sin puente no hay lecturas**. Un
 * despliegue al que le falte una de las dos variables deja el editor sin leer, en
 * vez de dejarlo leyendo con otro dialecto. Preferimos el editor caído y ruidoso
 * al editor sano y mentiroso — porque el segundo ya nos costó una sesión.
 *
 * ⛔ Y sigue sin haber `try { spark } catch { duckdb }`, por la razón de siempre:
 * un fallback por excepción convierte «el puente está caído» en «la query salió
 * por otro motor **con otro dialecto**», en silencio. No es teórico —
 * `timestamp-arithmetic` da resultado DISTINTO sin lanzar (hallazgo de F7).
 * Degradar de motor es degradar de SEMÁNTICA, y eso se decide arriba.
 */
export function elegirMotorDeLectura(esWrite: boolean) {
  // ⭐⭐ W2 (2026-08-10) · la ESCRITURA también va a Spark si está cableado.
  //
  // Hasta hoy esto devolvía `duckdb` incondicionalmente, y el motivo estaba escrito
  // arriba: el adaptador de Spark declaraba `write:false` porque el brazo de
  // escritura del puente no existía. Ya existe, y con él las tres cosas que le
  // faltaban: la tabla lo admite (W1 reparó los sort orders), el principal puede
  // (W0), y **el commit va firmado** (W2·D6, la firma la pone la cara).
  //
  // ⛔⛔ Y NO hay fallback a DuckDB, por una razón más fuerte que en la lectura:
  // **DuckDB no pasa por la cara** (cero eventos en `access_events`), así que su
  // commit NO se firma — la firma la pone la cara. Degradar a DuckDB no daría «el
  // mismo dato por otro camino»: daría **dato sin procedencia**, en silencio, que es
  // exactamente el agujero que W2 existe para cerrar.
  //
  // Sin Spark cableado, el write LANZA nombrando la variable que falta.
  if (esWrite) return getSqlEngine('spark');
  // Un solo destino. `getSqlEngine` ya distingue el porqué en el mensaje —falta la
  // URL / falta el secreto—, así que aquí no se pre-comprueba `capabilities()`:
  // sería un segundo sitio donde decidir lo mismo, y el día que discrepen ganaría
  // el equivocado.
  return getSqlEngine('spark');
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
const runQueryInner: RunQuery = async (rawSql, principal, opts) => {
  const op = classifyForRouting(rawSql);

  // ⭐⭐ W4·1b · EL `CREATE TABLE` NO DECLARA DESTINO, PORQUE NO EXISTE TODAVÍA.
  //
  // Todo lo demás de la escritura se apoya en `writeTarget`: un destino DECLARADO que
  // la puerta resuelve contra el catálogo y autoriza tabla por tabla. Un `CREATE` no
  // puede hacer eso — su destino aún no está en ningún sitio, y exigirlo devolvía
  // `unresolved-table`, que es cierto y no ayuda.
  //
  // Tampoco pasa por el plan de lectura: `CREATE TABLE ventas (id INT)` no tiene
  // `FROM`, así que no descubre ninguna tabla base y saldría por `no-tables`.
  //
  // ⇒ Camino propio y corto: se comprueba la tenencia y se despacha. Quien lo
  // materializa es LA CARA (W4·2), que es la única que tiene el esquema sin parsear
  // el DDL — y quien lo autoriza contra el catálogo es ella también, con
  // `TABLE_CREATE` sobre el namespace.
  //
  // ⭐⭐⭐ F·2·0 · **ESTE GUARDIÁN LLEVABA SU CONDICIÓN DE RETIRADA ESCRITA, Y
  // CADUCÓ EL 2026-08-12.**
  //
  // Decía: *«lo que aquí se comprueba es la PERTENENCIA AL WORKSPACE, no un
  // privilegio de usuario … `principal_grants` tiene 360 filas y todas son de
  // servicios; autorizar con `decidePrivilege(usuario,'TABLE_CREATE')` denegaría a
  // todo el mundo»*. Era cierto y ya no lo es: F·2·0·① sembró los sujetos
  // **derivándolos de `workspace_members`**, así que la pregunta tiene respuesta.
  //
  // ⇒ La pertenencia sigue comprobándose (es la tenencia, y va primero), y encima
  // se pregunta por el PRIVILEGIO — bajo `USER_AUTHZ`, que nace en `shadow`.
  // Un `viewer` deja de poder crear tablas por el mero hecho de estar dentro.
  if (op === 'write' && dmlVerb(rawSql) === 'CREATE') {
    // ⛔ `CREATE OR REPLACE` NO es crear: es DESTRUIR y volver a crear, y sobre una
    // tabla con datos eso no tiene vuelta atrás. Sigue fuera, con su motivo tipado y
    // su documento propio (`junction-replace-lineage.md`).
    //
    // ⚠️ Se comprueba AQUÍ y no más abajo porque este camino sale antes que todo lo
    // demás — sin esta línea, abrir el `CREATE` habría abierto también el replace, en
    // silencio. Lo cazaron los dos tests de D·2 que ya lo fijaban: para eso estaban.
    if (/^\s*CREATE\s+OR\s+REPLACE\b/i.test(rawSql)) {
      throw new QueryRejectedError(
        'verb-not-allowed',
        'El SQL Editor no admite "CREATE OR REPLACE" sobre una tabla del Warehouse: no crea, ' +
          'REEMPLAZA — y sobre una tabla con datos eso es destructivo y sin vuelta atrás. ' +
          'Es una decisión aparte, con su propio documento.',
        { verb: 'CREATE OR REPLACE' },
      );
    }
    const wsCreate = principal.workspaceId;
    if (!wsCreate) {
      throw new QueryRejectedError(
        'no-workspace',
        'crear una tabla requiere `principal.workspaceId`: la tenencia del catálogo es el workspace.',
      );
    }
    const motorCreate = elegirMotorDeLectura(true);

    // F·2·0·② · el privilegio, ahora que hay a quién preguntárselo. Va aquí y no
    // más abajo porque este camino sale antes que todo lo demás — la misma razón
    // por la que el `CREATE OR REPLACE` se ataja arriba.
    const modoCrear = modoDeUsuario();
    if (modoCrear !== 'off' && principal.userId) {
      const v = await autorizarUsuario(principal.userId, wsCreate, { crea: true });
      if (!v.allowed) {
        console.log(`[user-authz:${modoCrear}] DENEGARÍA CREATE user=${principal.userId} ws=${wsCreate} falta=${v.missing}`);
        if (modoCrear === 'enforce') {
          throw new QueryRejectedError('not-authorized', explicarRechazoDeUsuario(v), { privilege: v.missing });
        }
      }
    }

    // ⭐⭐ W4·4 · UN CTAS TIENE FUENTE, Y LA FUENTE HAY QUE RESOLVERLA.
    //
    // Sin esto, `CREATE TABLE ventas AS SELECT * FROM diets` llega al motor con el
    // nombre pelado y muere con `TABLE_OR_VIEW_NOT_FOUND` — medido. Con la fuente
    // cualificada (`… FROM main.default.diets`) ya funcionaba, así que lo único que
    // falta es darle la coordenada, que es justo lo que hace el plan de lectura.
    //
    // ⚠️ **Se planifica SÓLO EL CUERPO, y se recompone.** El plan antepone su prólogo
    // (`WITH tabla AS (…)`), y delante de un CTAS eso **no parsea** en Spark; dentro,
    // después del `AS`, sí. Está medido:
    //     WITH … CREATE TABLE x AS SELECT …  →  ParseException
    //     CREATE TABLE x AS WITH … SELECT …  →  SUCCEEDED
    //
    // ⭐ Y partirlo trae una propiedad de regalo: **el destino no pasa por el plan**,
    // así que no hay forma de que se lo cualifique por accidente — que es exactamente
    // el fallo que costó W3·a·0 en el otro camino.
    let sqlCreate = rawSql;
    const ctas = splitCtas(rawSql);
    if (ctas) {
      const catalogCreate = await buildWarehouseCatalog({ userId: principal.userId!, workspaceId: wsCreate });
      const planCtas = buildDuckReadPlan(ctas.body, catalogCreate, {
        dialect: motorCreate.engine === 'spark' ? 'spark' : 'duckdb',
      });
      if (!planCtas.ok) {
        // Un nombre que no resuelve en la FUENTE es un error del usuario, y se dice
        // con el mismo vocabulario que en una lectura: no se manda al motor para que
        // conteste otra cosa.
        throw new QueryRejectedError(
          'unresolved-table',
          `La fuente del CREATE … AS SELECT no se pudo resolver: ${planCtas.error}`,
          { token: planCtas.missingToken ?? planCtas.unreadableToken },
        );
      }
      // ⚠️ Las tablas FUENTE se validan por tenencia igual que en cualquier lectura.
      // Sin esto, un CTAS sería el único camino de la puerta que lee sin comprobar de
      // quién es lo que lee — y leer para copiar no es menos leer.
      const { plan: planFuente } = planCtas;
      const ajena = planFuente.baseTables.find((b) => b.workspaceId && b.workspaceId !== wsCreate);
      if (ajena) {
        throw new QueryRejectedError(
          'cross-workspace',
          `La fuente "${ajena.token}" es de otro workspace: un CREATE … AS SELECT no puede copiar datos ajenos.`,
          { workspaces: [wsCreate, ajena.workspaceId!] },
        );
      }
      sqlCreate = ctas.head + planFuente.sql;
    }

    const r = await motorCreate.runQuery(
      {
        sql: sqlCreate,
        catalog: { entries: [], substrate: 'iceberg' },
        session: { principal: { ...principal, workspaceId: wsCreate }, credential: { kind: 'proxied' } },
        op: 'write',
      },
      { signal: opts?.signal },
    );
    // Sin `commit`: no hay transacción de ledger que abrir porque **no hay dataset
    // todavía** — nace en la cara, durante este mismo commit. Inventar aquí un asiento
    // sobre un `dataset_id` que aún no existe sería el fantasma que W4·3 evita.
    return { columns: [], rows: [], totalRows: 0, engine: r.engine ?? motorCreate.engine, bindings: [] };
  }

  if (op === 'write' && !opts?.writeTarget && !planManda()) {
    // El destino NO se parsea del SQL: se DECLARA. Esa es la diferencia entre
    // autorizar lo que el usuario dijo que escribe y autorizar lo que su texto
    // resulte que escriba. Y duck-server lo impone server-side (403 si el DML
    // toca otra tabla), así que la declaración no es una promesa: es un cerrojo.
    //
    // ⭐ P·3 · Y con `PLAN_MANDA` encendido hay una TERCERA opción que no es
    // «parsear el texto»: **preguntárselo al motor**. El plan declara el destino y
    // el privilegio que exige, así que no se adivina ni se confía en el llamante.
    // El rechazo se aplaza a `destinoDelPlan()`, que falla cerrado si no puede ver.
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
  // ⭐ M5 · N2 · el catálogo se resuelve por WORKSPACE, así que el workspace es
  // obligatorio y se falla RUIDOSAMENTE si falta. Antes bastaba el `userId` porque el
  // catálogo filtraba por `created_by` — y ese `userId` venía del cuerpo de la
  // petición. Degradar aquí (p.ej. resolver el workspace a partir del usuario) sería
  // reconstruir el agujero por dentro: si la superficie no sabe en qué workspace
  // está, no está autorizada a preguntar.
  const principalWorkspaceId = principal.workspaceId;
  if (!principalWorkspaceId) {
    throw new QueryRejectedError(
      'no-workspace',
      'runQuery requiere principal.workspaceId: la tenencia del catálogo es el workspace, no el usuario.',
    );
  }

  // EXPLAIN es una MODALIDAD de la query, y normalizar su prefijo al que entiende
  // cada motor es asunto del motor — no de la superficie. Se separa aquí para
  // planificar el cuerpo y se re-antepone ya normalizado.
  const explain = extractExplainPrefix(rawSql);
  const sql = explain ? explain.rest : rawSql;

  // 0 · ⭐⭐ EL MOTOR, LO PRIMERO — porque **la FORMA del SQL depende de él**.
  //
  // Estaba más abajo, justo antes de planificar, y C1 (2026-08-11) lo subió hasta
  // aquí: no sólo el plan depende del dialecto, también el CUERPO de las relaciones
  // inline (`information_schema`), que se materializa ANTES. Con el motor elegido
  // después, esas relaciones se emitían siempre con el citador de DuckDB y morían en
  // Spark con ParseException — la mitad de D1.
  //
  // Adelantarlo no cambia la decisión (`elegirMotorDeLectura` sólo mira el registro de
  // motores y el entorno, nunca la query) y refuerza lo que ya buscaba: si el motor no
  // está disponible, se falla ANTES de tocar el catálogo.
  // ⚠️ El criterio es `op === 'write'`, EXACTAMENTE el mismo del que se deriva
  // `writeTarget` más abajo. Usar `opts.writeTarget` aquí sería otro criterio: un
  // destino declarado sobre una query de lectura elegiría un motor arriba y otro
  // abajo, y el plan saldría con el dialecto del que no ejecuta.
  const motor = elegirMotorDeLectura(op === 'write');
  const dialecto: PlanDialect = motor.engine === 'spark' ? 'spark' : 'duckdb';

  // ⭐ P·5·b·2·b · El namespace de RESOLUCIÓN del inquilino se resuelve AQUÍ porque lo
  // necesitan DOS cosas: el plan (para saber qué tablas no necesitan prólogo) y la
  // gobernanza (para que la sesión del motor lo adopte). Resolverlo dos veces sería
  // dos sitios donde divergir sobre la misma pregunta.
  // ⚠️ `principalWorkspaceId`, no el `workspaceId` que se deriva más abajo de las
  // tablas del plan: el namespace es del INQUILINO QUE PREGUNTA. Derivarlo de las
  // tablas sería circular —hace falta para resolverlas— y además `runQuery` ya exige
  // que las tablas sean del workspace del principal, así que no hay dos respuestas.
  const nsLectura = await namespaceDeLectura(principalWorkspaceId);

  // 1 · CATÁLOGO — identidad lógica. La puerta resuelve los nombres; la superficie
  //     ya no es dueña del resolutor (si no, gobernaríamos coordenadas ajenas).
  const catalog = await buildWarehouseCatalog({ userId, workspaceId: principalWorkspaceId });

  // M5 · N5 — `information_schema` CRUZABLE. Las relaciones de metadata que el SQL
  // mencione entran en el catálogo como entradas con cuerpo LITERAL: para el plan son
  // una vista más. Las filas salen de Index ya filtradas por el principal, así que el
  // motor recibe dato autorizado y sigue ciego. Cuesta cero si no se mencionan.
  const inlines = await relacionesInline(sql, { userId, workspaceId: principalWorkspaceId }, dialecto);
  const relacionesInlineUsadas = inlines.length;
  for (const rel of inlines) {
    catalog.set(rel.token.toLowerCase(), {
      id: `inline:${rel.token}`,
      name: rel.token,
      display_name: rel.token,
      schema: [],
      inlineSql: rel.inlineSql,
    } as any);
  }
  if (catalog.size === 0) {
    throw new QueryRejectedError('no-tables', 'No hay datasets accesibles para este principal.');
  }

  // 2 · PLAN FÍSICO — `buildDuckReadPlan` cualifica cada base y expande las vistas a
  //     CTEs (orden topológico, guard de ciclos). Ya existía: se REUSA.
  //
  // ⭐⭐ 2026-08-10 · EL MOTOR SE ELIGE **ANTES** DE PLANIFICAR, y no es un detalle
  // de orden: la cualificación DEPENDE del motor. DuckDB resuelve el nombre pelado
  // con su propio AST (M2c); Spark no, y recibía `FROM diets` → `UnresolvedRelation`.
  // Planificar primero y elegir después obligaba a que un plan sirviera para dos
  // dialectos distintos — que es justo lo que no se puede.
  // ⇒ C1 lo subió aún más arriba (paso 0): ver allí el porqué.
  const planResult = buildDuckReadPlan(sql, catalog, {
    dialect: dialecto,
    sessionNamespace: nsLectura,
  });
  if (!planResult.ok) {
    // ⭐ M5 · N3 — «lo ves y no puedes leerlo» es un tercer motivo, y colapsarlo en
    // `unresolved-table` mentiría: el objeto SÍ existe en tu Warehouse. La acción del
    // usuario tampoco es la misma (no es «te equivocaste de nombre», es «ese objeto
    // no tiene datos detrás»).
    if (planResult.unreadableToken) {
      throw new QueryRejectedError(
        'not-readable',
        planResult.error,
        { token: planResult.unreadableToken },
      );
    }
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
    // ⭐⭐⭐ P·3 · el destino DECLARADO manda; si no lo hay, se le PREGUNTA AL MOTOR.
    //
    // El orden importa y es deliberado: un `writeTarget` declarado por el llamante
    // sigue ganando siempre. Esto no sustituye la declaración — la hace **opcional**,
    // que es lo que permite que entren los verbos cuya lista de regex nunca los supo
    // leer (`ALTER TABLE … ADD COLUMN`, `INSERT OVERWRITE`).
    //
    // La circularidad de orden —la sesión se construye más abajo— la rompe
    // `sesionDePlanificacion`: para leer el plan *parsed* basta con quién pregunta.
    const token = opts?.writeTarget
      ?? await destinoDelPlan(motor, rawSql, sesionDePlanificacion(principal), opts?.signal);
    const entry = resolveCatalogRef(catalog, token);
    if (!entry) {
      throw new QueryRejectedError(
        'unresolved-table',
        `El destino de escritura "${token}" no existe en tu Warehouse.`,
        { token },
      );
    }
    // ⭐⭐ W3·a·0 (2026-08-10) · LA COORDENADA DEL DESTINO ES DEL MOTOR QUE ESCRIBE.
    //
    // Esto decía `datasetFqn('lake', …)` con el alias fijo, y el comentario lo
    // justificaba: «mismo alias de catálogo que el plan de lectura». **Eso caducó con
    // B6**, que hizo el plan sensible al dialecto (`buildDuckReadPlan({ dialect })`)
    // y dejó esta línea atrás. Desde W2 la escritura la sirve Spark, y `lake` es el
    // catálogo adjunto de duck-server ⇒ `UPDATE`/`MERGE` morían con
    // `PARSE_SYNTAX_ERROR` y sólo `DELETE` se salvaba, por el accidente de que su
    // destino va tras `FROM` y lo cualificaba el plan de lectura.
    //
    // ⭐ Y para Spark NO se cualifica al nombre FÍSICO, que era el arreglo obvio: se
    // cualifica al **nombre lógico con su coordenada**, porque desde el 08-10 quien
    // traduce es LA CARA (`lib/governance/catalog-names.ts`), que es donde el estándar
    // lo pone —*«clients reference tables by their logical names through the REST
    // catalog»*—. Meter aquí el físico reintroduciría la SEGUNDA traducción que esa
    // decisión vino a quitar. Es la misma forma que ya usa el CTE de lectura.
    //
    // ⭐⭐ Y de regalo cierra el fallo silencioso: el plan de Spark antepone un CTE
    // homónimo por cada base leída, y en SQL **un CTE está en el ámbito de
    // visibilidad de nombres** (MySQL registró como bug lo contrario). Un destino sin
    // cualificar lo captura el CTE y el DML opera sobre una copia efímera. Una
    // coordenada NO la puede capturar: los CTE no admiten namespace.
    const nsDestino = entry.iceberg_namespace?.trim() || defaultIcebergNamespace();
    // ⚠️⚠️ EL TOKEN PUEDE VENIR YA CUALIFICADO, y anteponerle el namespace otra vez lo
    // DUPLICA. Medido en vivo con la primera escritura real de un usuario:
    //
    //   UPDATE main.default.diets SET …
    //     → UnresolvedRelation [main, default, main.default.diets]      ⛔
    //
    // `extractDmlTarget` devuelve el destino TAL COMO LO ESCRIBIÓ EL USUARIO —y hay un
    // test suyo desde F4b que lo fija: `INSERT INTO main.test.ventas` → `main.test.ventas`—,
    // así que el token trae el namespace siempre que el usuario lo escriba. Los gates no
    // lo cazaron porque todos pasaban el nombre PELADO (`ds.name`): medían una forma que
    // ningún usuario escribe (§12·2).
    //
    // ⇒ Se le quita el prefijo si lo lleva, probando también los sufijos del namespace
    // (`main.default.` y `default.`), que es como la gente cualifica a medias. Lo que no
    // case se deja intacto: hay nombres lógicos CON PUNTO (6 de 89 medidos), y recortar
    // por el último punto se los comería.
    // ⭐⭐⭐ N·3·b · EL NOMBRE LÓGICO SE PREGUNTA, NO SE RECORTA.
    //
    // Aquí había cirugía de cadenas: quitarle al token el prefijo del namespace
    // probando sus sufijos. Funcionaba mientras el namespace físico ESPEJABA la
    // taxonomía —token y namespace compartían prefijo— y **dejó de funcionar en el
    // instante en que N·3·b rompió el espejo**: el token trae la coordenada LÓGICA
    // (`test.test1.item`) y `nsDestino` es la FÍSICA (`prod.w_<hex>`), así que ningún
    // sufijo casa, el bucle cae en `return token` y el nombre lógico se queda entero:
    //
    //   TABLE_OR_VIEW_NOT_FOUND: `prod`.`w_7b50…`.`test.test1.n3_item_…`   ⛔ medido
    //
    // ⚠️ Es la CUARTA aparición de la misma familia que P·5·a documentó con tres:
    // una des-cualificación que no casa y **se calla**. La lección de entonces fue
    // «que el caso mudo se registre»; la de ahora es más fuerte: **no recortar**.
    //
    // ⭐ `entry.name` es el nombre lógico que Index ya resolvió — y es exactamente el
    // que la cara va a buscar (`physicalFromLogical` casa contra `datasets.name`).
    // Preguntar al catálogo en vez de trocear el texto mata la familia entera.
    const nombreLogico = ((): string => {
      const deIndex = typeof (entry as { name?: unknown }).name === 'string'
        ? String((entry as { name?: unknown }).name).trim() : '';
      if (deIndex) return deIndex;
      // Sin nombre en el catálogo se recorta como antes — pero **se dice**: un
      // camino silencioso es lo que hizo falta medir tres veces para encontrar.
      const partes = nsDestino.split('.').filter(Boolean);
      for (let i = 0; i < partes.length; i++) {
        const prefijo = `${partes.slice(i).join('.')}.`;
        if (token.toLowerCase().startsWith(prefijo.toLowerCase())) return token.slice(prefijo.length);
      }
      console.log(`[write-target] sin nombre en Index y ningún prefijo casó · token=${token} ns=${nsDestino}`);
      return token;
    })();
    const fqn =
      motor.engine === 'spark'
        ? `${nsDestino}.\`${nombreLogico.replace(/`/g, '``')}\``
        : datasetFqn('lake', entry.iceberg_namespace ?? null, entry.id);
    writeTarget = { datasetId: entry.id, token, fqn };
    if (!entries.some((e) => e.datasetId === entry.id)) {
      entries.push({ token, fqn, datasetId: entry.id, schema: undefined });
      bindings.push({ token, datasetId: entry.id, datasetName: entry.display_name });
    }
    if (entry.workspace_id) workspaces.add(entry.workspace_id);
  }

  // M5 · N5 — una consulta que sólo toca `information_schema` NO tiene tablas base, y
  // eso es correcto: sus filas viajan como CTE literal. Rechazarla con `no-tables`
  // era el punto que el approach de M3 anotó como pendiente («hay que admitir una
  // lectura sin tablas base pero con relación inline»). El workspace sigue siendo el
  // del principal, así que el token del motor no queda indeterminado.
  const soloMetadata = entries.length === 0 && relacionesInlineUsadas > 0;
  if (entries.length === 0 && !soloMetadata) {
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

  // Sin tablas base (sólo metadata) el workspace es el del PRINCIPAL: no hay ninguna
  // tabla de la que derivarlo, y adivinarlo sería justo lo que N2 cerró.
  const workspaceId =
    opts?.workspaceId ?? plan.workspaceId ?? Array.from(workspaces)[0] ?? principalWorkspaceId ?? null;
  if (!workspaceId) {
    throw new QueryRejectedError('no-workspace', 'No se pudo resolver el workspace de las tablas referenciadas.');
  }

  // ⭐ M5 · N2 — y AQUÍ se comprueba que los dos caminos coinciden. Tras N2 el catálogo
  // sólo contiene objetos del workspace del principal, así que el workspace derivado de
  // las TABLAS tiene que ser el suyo... por construcción. Pero «por construcción» es
  // precisamente lo que este pilar ha aprendido a no dar por bueno: si un día alguien
  // mete una entrada en el catálogo por otra vía (una relación inline, un binding
  // heredado), el motor recibiría un JWT del workspace equivocado y nadie lo sabría.
  // Comprobarlo cuesta una comparación y convierte un invariante implícito en un fallo.
  if (workspaceId !== principalWorkspaceId) {
    throw new QueryRejectedError(
      'cross-workspace',
      `Las tablas resueltas pertenecen al workspace ${workspaceId}, y el principal está en ${principalWorkspaceId}.`,
      { workspaces: [workspaceId, principalWorkspaceId] },
    );
  }

  // ⭐⭐⭐ F·2·0·② · ¿PUEDE ESTA PERSONA? — el punto de aplicación para humanos.
  //
  // Hasta aquí la puerta ha comprobado **de quién son** las tablas (tenencia). Lo
  // que nunca comprobó es **qué puede hacer este usuario con ellas**, y no por
  // descuido: `principal_grants` no tenía ni un sujeto humano, así que preguntar
  // habría denegado a todo el mundo. Sembrados los sujetos por derivación de la
  // membresía (F·2·0·①), la pregunta ya tiene respuesta.
  //
  // Va DESPUÉS de la coherencia de workspace a propósito: preguntar por permisos
  // antes de saber que el workspace es el suyo mezclaría dos rechazos distintos
  // —«no es tuyo» y «no puedes»— y el mensaje diría el equivocado.
  const modoUsuario = modoDeUsuario();
  if (modoUsuario !== 'off' && principal.userId) {
    const veredicto = await autorizarUsuario(principal.userId, workspaceId, {
      lee: entries.map((e) => e.datasetId).filter(Boolean) as string[],
      escribe: writeTarget?.datasetId ?? null,
    });
    if (!veredicto.allowed) {
      console.log(
        `[user-authz:${modoUsuario}] DENEGARÍA user=${principal.userId} ws=${workspaceId} ` +
          `falta=${veredicto.missing} dataset=${veredicto.datasetId ?? '—'} ` +
          `(${veredicto.comprobaciones} comprobaciones)`,
      );
      if (modoUsuario === 'enforce') {
        throw new QueryRejectedError(
          'not-authorized',
          explicarRechazoDeUsuario(veredicto),
          { privilege: veredicto.missing, datasetId: veredicto.datasetId ?? undefined },
        );
      }
    }
  }

  // 3·ter · EL INTERRUPTOR de la escritura de motor: el sink del puerto
  //     `sql-editor.dml`. Mientras resuelva a `pg`, está apagada. Es el mismo
  //     canary por dataset que gobierna al resto de escritores — no un flag nuevo.
  if (writeTarget) {
    // D·2 · el verbo se restringe ANTES del canary: la lista de verbos es una
    // propiedad del contrato del Warehouse, no del estado de un dataset.
    const verbo = dmlVerb(rawSql);
    // ⭐⭐⭐ P·5 · EL GUARDIÁN LLEVABA SU CONDICIÓN DE RETIRADA ESCRITA EN EL MENSAJE.
    //
    // Decía: *«cambiar el esquema exige pasar por el contrato de esquema de Index, o
    // el catálogo y la tabla derivan en silencio»*. Ese contrato **ya existe**
    // (`reconciliarEsquemaDeDataset`), así que la condición se cumple y el bloqueo se
    // levanta — sólo para la familia que el PLAN identifica como `ALTER_SCHEMA`, no
    // para todo lo que empiece por la palabra `ALTER`.
    //
    // Es la regla §12·43: un guardián con condición de retirada escrita hay que
    // releerla cuando el mundo cambia, en vez de dejarlo bloqueando para siempre.
    const diagAlter = await diagnosticarAlterDeEsquema(motor, rawSql, principal, opts?.signal);
    if (!DML_VERBS_PERMITIDOS.has(verbo) && !diagAlter.es) {
      throw new QueryRejectedError(
        'verb-not-allowed',
        // ⚠️⚠️ EL PREFIJO TAMBIÉN MENTÍA, y arreglar sólo la cola no bastó.
        //
        // Cuando `diagAlter.porque` tiene valor, el verbo **SÍ está admitido** y lo que
        // falló fue otra cosa (el flag, o que el plan no se pudo leer). Dejar el
        // «no admite ALTER» delante hacía que quien leyera el mensaje se parara en la
        // primera frase y buscara en el sitio equivocado — le pasó al owner. Un
        // mensaje sólo es honesto si **su primera línea** ya es la verdad.
        (diagAlter.porque
          ? `El DDL de esquema está admitido, pero no se pudo aplicar en este despliegue. `
          : `El SQL Editor no admite "${verbo}" sobre una tabla del Warehouse. ` +
            `Admitidos: ${Array.from(DML_VERBS_PERMITIDOS).join(' · ')}. `) +
          (verbo === 'CREATE'
            ? // ⭐ W4·1b · un `CREATE` NUEVO ya no llega hasta aquí: sale por su propio
              // camino, arriba, sin `writeTarget`. Si ha llegado es porque se declaró
              // un destino que YA EXISTE, y eso no es crear: es un replace destructivo,
              // que es una decisión aparte (`junction-replace-lineage.md`).
              'Se declaró un destino que ya existe, así que esto no crearía una tabla: la ' +
              'reemplazaría. El replace destructivo es una decisión aparte. Para crear una ' +
              'tabla nueva, no declares `writeTarget`.'
            : verbo === 'INSERT'
              ? 'Su fuente (`SELECT … FROM …`) no se resuelve: el camino de escritura cualifica el ' +
                'destino pero no los nombres que lee, así que el motor recibiría un nombre lógico.'
              : verbo.startsWith('ALTER')
                // ⭐ P·5 · el DDL de esquema YA está admitido — con su reconciliación de
                // Index, que era la condición escrita en este mismo mensaje. Si aun así
                // se rechaza, el motivo NO es el verbo, y decirlo mal manda a depurar al
                // sitio equivocado.
                ? (diagAlter.porque
                  ? `El DDL de esquema está admitido, pero no se pudo aplicar aquí: ${diagAlter.porque}.`
                  : 'Ese `ALTER` no es un cambio de esquema (p. ej. `RENAME TO` renombra el OBJETO: '
                    + 'lo contesta la gramática de catálogo, no el motor).')
                : 'La matriz está MEDIDA en docs/warehouse-sql/carbon-sql-verbos.md.'),
        { verb: verbo, allowed: Array.from(DML_VERBS_PERMITIDOS), alterDiag: diagAlter.porque },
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
  // ⭐ El namespace de RESOLUCIÓN lo resuelve LA PUERTA, que es quien conoce Index —
  // no el adaptador de motor, que sigue ciego. Es el mismo reparto que `writeTarget`.
  const session: GovernanceContext = {
    principal: { ...principal, workspaceId },
    credential: { kind: 'proxied' },
    defaultNamespace: nsLectura,
    ...(writeTarget ? { writeTarget: writeTarget.fqn } : {}),
  };

  const planSql = writeTarget
    ? qualifyWriteTarget(plan.sql, writeTarget.token, writeTarget.fqn)
    : plan.sql;

  // ── 4·bis · ⭐⭐ P·4 · EL AUDITOR DEL PLAN ─────────────────────────────────
  //
  // Le pregunta al MOTOR qué va a leer, y comprueba que la puerta lo haya mirado.
  //
  // **Por qué sobre `planSql` y no sobre el SQL del usuario**: porque es el que se
  // ejecuta, con las vistas ya expandidas. Medido en P·4·0 — sobre el del usuario,
  // `SELECT * FROM una_vista` sólo enseña la vista y **las tablas de dentro quedarían
  // sin gobernar**, que es exactamente lo que el comentario de §3 ya advertía. Es
  // además dónde autoriza la industria: PostgreSQL comprueba privilegios TRAS la
  // reescritura, y Trino durante el análisis con los nombres ya resueltos.
  //
  // **Por qué audita y no decide (todavía)**: es la etapa de sombra que Envoy, Istio y
  // OPA hacen antes de aplicar un control de autorización. ⛔ Y NO es el destino: el
  // criterio de salida está escrito en `CRITERIO_DE_SALIDA`, y después P·4·bis retira
  // el segundo parser — porque dos parsers decidiendo sobre la misma entrada es un
  // **parser differential**, que es una vulnerabilidad con nombre, no una deuda de
  // estilo.
  // ── 4·ter · ⭐⭐⭐ P·6 · EL GUARDIÁN DEL `DELETE` ──────────────────────────
  //
  // La razón de todo el approach del parser. C3 midió que
  // **`DELETE … WHERE col <> valor` borra también las filas donde `col` es NULL** — sin
  // error, commiteando, y destruyendo filas que nadie pidió borrar. El estándar dice
  // que un DELETE sólo elimina lo que es TRUE.
  //
  // ⭐ Sólo se puede detectar aquí porque **el motor normaliza las tres formas
  // peligrosas en una** (`<>`, `!=`, `NOT (=)` → `NOT ('col = val)`). Buscarlo en el
  // SQL del usuario habría sido la séptima repetición del fallo de la semana.
  //
  // ⚠️ Esto **SÍ espera**: es una decisión, no una medición, y llega antes de ejecutar.
  // El coste (~500 ms la primera vez, cacheado después) lo paga sólo la escritura, que
  // es donde está lo irreversible.
  const modoGuardian = modoDelGuardian();
  if (process.env.P6_DEBUG_SQL === '1' && op === 'write') {
    console.log(`[p6-debug] planSql ⇒\n${planSql}\n`);
  }
  if (modoGuardian !== 'off' && op === 'write') {
    const h = await hechosDelPlan({ engine: motor, sqlEjecutado: planSql, session, signal: opts?.signal });
    if (h.ok) {
      const riesgo = riesgoDeBorradoConNulos(h.hechos);
      if (riesgo) {
        console.log(`[delete-guard:${modoGuardian}] riesgo columnas=[${riesgo.columnas}] pred=${riesgo.predicado}`);
        if (modoGuardian === 'reject') {
          throw new QueryRejectedError('plan-failed', explicarRiesgo(riesgo));
        }
      }
    } else {
      // ⚠️ No se pudo mirar. **No se degrada a «adelante»**: se dice. Un guardián que
      // se abre solo cuando no puede ver es peor que no tenerlo, porque da confianza.
      console.log(`[delete-guard:${modoGuardian}] NO SE PUDO COMPROBAR · ${h.estado}: ${h.motivo}`);
    }
  }

  const modoAuditor = modoDelAuditor();
  if (modoAuditor !== 'off') {
    const vioLaPuerta = [
      ...plan.baseTables.map((b) => b.token),
      ...(writeTarget ? [writeTarget.token] : []),
    ];
    // `motor`, no `engine`: `engine` es su alias y se declara más abajo. Usar el alias
    // aquí compilaba en la cabeza y no en `tsc` — que es para lo que está `tsc`.
    const entradaAuditor = { engine: motor, sqlEjecutado: planSql, vioLaPuerta, session, signal: opts?.signal, workspaceId: principalWorkspaceId };

    if (modoAuditor === 'enforce') {
      // El destino: se decide ANTES de ejecutar, y se rechaza el agujero.
      const v = await auditarPlan(entradaAuditor);
      anotarVeredicto(v, modoAuditor, principalWorkspaceId, planSql);
      if (v.estado === 'no-vista') {
        throw new QueryRejectedError(
          'plan-failed',
          `La consulta leería objetos que la puerta no autorizó: ${v.faltan.join(', ')}.`,
        );
      }
    } else {
      // ⭐ En SOMBRA no se espera: medir no puede costarle latencia al usuario, y un
      // fallo del auditor no puede ser un fallo de la query — sería convertir un
      // instrumento de medida en un modo de fallo.
      void auditarPlan(entradaAuditor)
        .then((v) => anotarVeredicto(v, modoAuditor, principalWorkspaceId, planSql))
        .catch((e) => console.log(`[auditor:${modoAuditor}] no-medido · ${e?.message ?? e}`));
    }
  }

  // ⭐ P·5 · el VERBO según el motor, para decidir qué hay que reconciliar después.
  //
  // Se pregunta una sola vez y sale gratis: `hechosDelPlan` cachea por `sha256(sql)`,
  // así que si el guardián del DELETE ya lo pidió, esto no vuelve al motor.
  //
  // ⚠️ Si el plan no se puede leer, queda `null` y NO se reconcilia nada. Es el
  // defecto correcto: reconciliar a ciegas escribiría en Index un esquema que nadie
  // ha visto.
  let verboDelPlan: Verbo | null = null;
  if (op === 'write') {
    const hv = await hechosDelPlan({ engine: motor, sqlEjecutado: planSql, session, signal: opts?.signal });
    if (hv.ok) verboDelPlan = hv.hechos.verbo;
  }

  const request: QueryRequest = {
    // Un EXPLAIN devuelve el PLAN, no filas de negocio → el prefijo se normaliza al
    // dialecto del motor (DuckDB no entiende las opciones de PG) y el binding no
    // aporta overlay de decodificación.
    sql: explain ? `${duckExplainPrefix(explain.prefix)} ${planSql}` : planSql,
    // M2c · el SQL con los nombres LÓGICOS, para que la sombra de resolución compare
    // lo que debe. Sin esto medía un no-op: `sql` va ya cualificado, así que el AST
    // resolvía algo ya físico y salía idéntico siempre.
    logicalSql: explain ? `${duckExplainPrefix(explain.prefix)} ${explain.rest}` : rawSql,
    catalog: {
      entries: explain ? entries.map((e) => ({ ...e, schema: undefined })) : entries,
      substrate: 'iceberg',
    },
    session,
    op,
    maxRows: opts?.maxRows,
  };

  // 5 · MOTOR — la selección es POLÍTICA de la puerta.
  //
  // ── ⭐⭐ B6 · LA COSTURA (2026-08-09) ───────────────────────────────────────
  //
  // Aquí es donde un motor deja de ser infraestructura y pasa a ser producto.
  // Trino llegó a F7 —TLS, JWT, OPA, FTE, exposición— y **esta línea siguió
  // diciendo `duckdb` todo el tiempo**; luego se demolió sin haber servido una
  // sola query de usuario. La lección está escrita en `sustrato-02` §5·bis
  // (*«un operador instalado no es un motor absorbido»*) y esta línea es
  // exactamente donde se comprueba.
  //
  // ── LA REGLA DE SELECCIÓN, Y POR QUÉ NO ES UN FLAG SUELTO ──────────────────
  //
  // El write se queda en DuckDB **por contrato, no por precaución**: el adaptador
  // de Spark declara `write: false` porque el brazo de escritura del puente es la
  // fase B4. Preguntar por `writeTarget` aquí sería duplicar esa política en dos
  // sitios; se pregunta al REGISTRY, que es quien la tiene.
  //
  // Y para la lectura no se hace `try { spark } catch { duckdb }`: un fallback por
  // excepción convierte «el puente está caído» en «la query salió por otro motor
  // con otro dialecto», en silencio y con `timestamp-arithmetic` esperando. Se
  // consulta `available`, que es un eje declarado y medible, y si Spark está
  // cableado se usa Spark.
  // ⭐ Se REUSA la elección del paso 2, no se repite. Decidir dos veces el mismo
  // hecho es cómo el plan y el ejecutor acaban con dialectos distintos — y el
  // síntoma sería una query correcta ejecutada por el motor equivocado, que es
  // exactamente el fallo silencioso que esta sesión vino a cerrar.
  const engine = motor;

  // ⭐ OBSERVABILIDAD DE LA DECISIÓN — no es depuración temporal, se queda.
  //
  // «¿Qué motor sirvió esta query?» era una pregunta sin respuesta desde fuera: hubo
  // que deducirla de que no llegaran peticiones al puente y de que la UI mostrara
  // tipos. Deducir por ausencia es exactamente lo que este repo dejó de hacer.
  //
  // Se registra la elección **y sus insumos**, porque el «por qué» es la mitad útil:
  // un `spark:false` sin saber si falta la URL o el secreto obliga a adivinar otra
  // vez. ⚠️ Presencia, NUNCA valores — `SPARK_BRIDGE_JWT_SECRET` acuña tokens para
  // cualquier inquilino.
  {
    const caps = getEngineAdapter('spark').capabilities();
    console.log(
      `[junction] motor=${engine.engine} op=${writeTarget ? 'write' : 'read'} · ` +
        `spark.available=${caps.available} url=${Boolean((process.env.SPARK_BRIDGE_URL ?? '').trim())} ` +
        // ⭐ El modo del auditor, en la línea que ya se emite: «¿está midiendo?» era una
        // pregunta sin respuesta desde fuera, y contestarla costó contar peticiones al
        // puente a mano. Un dato que hace falta para depurar se emite, no se deduce.
        `auditor=${modoDelAuditor()} ` +
        `secret=${Boolean((process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim())}` +
        (caps.unavailableReason ? ` · ${caps.unavailableReason}` : ''),
    );
  }

  // 5·bis · F4b — DuckDB como 4º DATA-PLANE. El motor ejecuta; el control-plane
  //     es de la PUERTA. Esa separación es la que faltaba: un DML directo al
  //     adaptador commitea en el catálogo sin dejar `dataset_transactions` ni
  //     `iceberg_sync_log`, y el oráculo de frescura no se entera nunca.
  if (writeTarget) {
    const target = writeTarget;
    const { transactionId, rowsAffected } = await withDmlControlPlane(
      { datasetId: target.datasetId, workspaceId, fqn: target.fqn, sql: planSql, engine: engine.engine },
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
            // D-4 - Ya no existen columnas de identidad que comprobar.
            identityPresent = false;
            if (!st.hasDeleteFiles && st.totalRecords !== null) totalRows = st.totalRecords;
            // ¿Cuántos snapshots aparecieron entre las dos lecturas? Uno ⇒ es el
            // nuestro. Varios ⇒ alguien se interleavó y no es concluyente.
            if (antes?.tableExists) {
              const aparecidos = st.snapshotCount - antes.snapshotCount;
              // ⭐ W3·a · CERO no es «ambiguo»: es «no había nada que commitear».
              // Ver `SnapshotAttribution` — colapsarlos convertía un no-op legítimo
              // en un `aborted` falso en cuanto `ratify` empezara a verificar.
              snapshotAttribution =
                aparecidos === 1 ? 'exclusive' : aparecidos === 0 ? 'none' : 'ambiguous';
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

    // ── ⭐⭐⭐ P·5 · RECONCILIAR INDEX TRAS UN DDL DE ESQUEMA ───────────────
    //
    // Index guarda su propia copia del esquema y **sólo la escribe al nacer la tabla o
    // desde la ingesta** — nunca desde el editor (medido el 2026-08-12). Sin esto, un
    // `ALTER TABLE … ADD COLUMN` dejaría Iceberg con 8 columnas e Index diciendo 7, y
    // toda la UI —pickers, linaje, ontología— enseñaría un esquema rancio **sin que
    // nada falle**. Un verbo sin su reconciliación no es un verbo nuevo: es una
    // mentira nueva.
    //
    // ⚠️⚠️ Va DESPUÉS del commit y **no puede tumbar la petición**. El dato ya está
    // escrito en Iceberg; fallar aquí le diría al usuario que su `ALTER` no funcionó
    // cuando sí funcionó. Se registra y se sigue — que es información, no silencio.
    // Es la misma regla que ya sigue el conteo de filas veinte líneas más arriba.
    if (verboDelPlan === 'ALTER_SCHEMA') {
      try {
        const d = await engine.runQuery(
          { ...request, sql: `DESCRIBE TABLE ${target.fqn}`, op: 'read' } as never,
          { signal: opts?.signal },
        );
        // `DESCRIBE` devuelve col_name/data_type y luego una sección de metadatos
        // separada por una fila vacía o por un `# …`. Se corta ahí.
        const delMotor: { name: string; type: string }[] = [];
        for (const f of (d.rows ?? []) as Record<string, unknown>[]) {
          const vals = Object.values(f);
          const name = String(vals[0] ?? '').trim();
          if (!name || name.startsWith('#')) break;
          delMotor.push({ name, type: String(vals[1] ?? '').trim() });
        }
        await reconciliarEsquemaDeDataset(target.datasetId, delMotor);
      } catch (e) {
        console.log(`[schema-reconcile] no se pudo releer el esquema de ${target.token}: ${(e as Error)?.message}`);
      }
    }

    return {
      columns: [],
      rows: [],
      totalRows: rowsAffected,
      // ⭐ W3·a · el motor REAL. Era el literal `'duckdb'`, y desde W2 la escritura la
      // sirve Spark: el editor mostraba un motor y el log de la puerta otro. Es la
      // misma clase de mentira que §12·9 —«el fallback silencioso no causa el fallo:
      // impide leerlo»— sólo que aquí ni siquiera había fallback que la explicara.
      engine: engine.engine,
      bindings,
      commit: { sink: 'iceberg', rows: rowsAffected, transactionId, identifier: target.fqn },
      // ⭐ P·4 · el destino RESUELTO viaja de vuelta. Desde P·3 puede no venir del
      // llamante —lo da el plan—, y sin esto la ruta enseñaría un `target` vacío justo
      // en los verbos que acaban de entrar, que es donde más falta hace saber sobre
      // qué se escribió.
      writeTarget: target.token,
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

  // A este return sólo llega la LECTURA: la escritura retornó arriba. Por eso aquí no
  // se devuelve `writeTarget` — no hay ninguno, y añadirlo «por simetría» sería un
  // campo que promete algo que este camino nunca tiene.
  return { ...result, columns: cols, rows, totalRows: rows.length, bindings, explain: !!explain };
};

/**
 * C2·1 · `runQuery` instrumentado — la 2ª entrada de la puerta, medida.
 *
 * Envuelve al cuerpo en vez de sembrar `recordAccessEvent` por dentro, y eso no
 * es comodidad: **el cuerpo tiene una docena de puntos de rechazo** (verbo no
 * autorizado, sin workspace, sin tablas, plan fallido, cross-workspace ×2…) y
 * uno nuevo aparecería sin medir. Envolviendo, un rechazo futuro queda contado
 * por construcción.
 *
 * Emite DOS granos, porque uno solo no contesta las preguntas de C2·2:
 *  · **un `query`** por llamada, a nivel de workspace, con la huella del SQL →
 *    responde «quién consulta y cuánto»;
 *  · **un `read` por tabla base** resuelta, tomada de `result.bindings` → es lo
 *    único que responde «qué tablas se leen y cuáles no toca nadie».
 *
 * `bindings` ya venía en el resultado (era observabilidad para el editor), así
 * que el grano por tabla sale **sin tocar una línea** del cuerpo.
 */
export const runQuery: RunQuery = async (rawSql, principal, opts) => {
  const t0 = performance.now();
  // La huella se calcula una vez y se reutiliza en los dos granos. Es el SQL
  // normalizado y hasheado — el literal no entra nunca en la auditoría (R4).
  const queryHash = fingerprintQuery(rawSql);
  try {
    const result = await runQueryInner(rawSql, principal, opts);
    const durationMs = performance.now() - t0;
    emitDoorEvent(principal, null, 'query', 'ok', {
      durationMs,
      queryHash,
      rowsReturned: result.totalRows,
      engine: result.engine ?? null,
    });
    // Una lectura por tabla base. `inline:` fuera: son relaciones de metadata
    // con cuerpo literal, no objetos gobernados del Warehouse.
    for (const b of result.bindings ?? []) {
      if (!b.datasetId || b.datasetId.startsWith('inline:')) continue;
      emitDoorEvent(principal, b.datasetId, 'read', 'ok', {
        queryHash,
        engine: result.engine ?? null,
      });
    }
    return result;
  } catch (e) {
    emitDoorEvent(principal, null, 'query', e instanceof QueryRejectedError ? 'denied' : 'error', {
      durationMs: performance.now() - t0,
      queryHash,
      deniedReason: e instanceof QueryRejectedError ? e.code : (e as Error)?.message?.slice(0, 200),
    });
    throw e;
  }
};
