// lib/lakehouse/port-registry.ts
//
// EL registry ÚNICO de puertos del warehouse. Unifica los antes-separados
// reader-flags.ts + writer-flags.ts (que duplicaban `Difficulty`, el helper
// `spec()`, `FlagRow`, `pickMode` y el flag-loader con cache).
//
// Un PUERTO es una operación sobre la singularidad-warehouse: un READER (lee
// filas) o un WRITER (escribe filas). Los namespaces de portId son DISJUNTOS
// (un id es reader XOR writer), así que caben en un solo mapa discriminado por
// `kind`. Cada puerto declara su modo compile-time + política, flippable en
// runtime vía lakehouse_read_flags / lakehouse_write_flags (scope
// dataset > workspace > global > default).
//
// Los portId son strings ESTABLES; renombrar uno rompe cualquier override de
// flags que lo apunte.

// El eje MOTOR (`Engine`) es vocabulario de la piedra del contrato (Junction).
// Import type-only → se borra en compilación (cero ciclo en runtime).
import type { Engine } from '../compute/contract';

// ══════════════════════════════════════════════════════════════════════════
// Ejes
// ══════════════════════════════════════════════════════════════════════════

/** Dificultad de migración (estimación de auditoría). Eje compartido. */
export type Difficulty = 'trivial' | 'low' | 'medium' | 'high';

// ── Eje READ ──
export type ReadMode = 'off' | 'shadow' | 'iceberg' | 'iceberg_only';
/** STRICT (read-your-writes → Iceberg solo si caught up) o EVENTUAL (tolera lag). */
export type Freshness = 'STRICT' | 'EVENTUAL';

// ── Eje WRITE ──
export type SinkMode = 'pg' | 'dual' | 'iceberg_native';
/** 1 = oleada limpia (full_sync + file ingest); 2 = source-level wave. */
export type Wave = 1 | 2;

// pg < dual < iceberg_native. Usado para clampear un flag runtime al techo del writer.
const MODE_RANK: Record<SinkMode, number> = { pg: 0, dual: 1, iceberg_native: 2 };
export function rankSinkMode(mode: SinkMode): number {
  return MODE_RANK[mode];
}
/** El más conservador (menor rank) de dos sink modes. */
export function clampSinkMode(requested: SinkMode, ceiling: SinkMode): SinkMode {
  return MODE_RANK[requested] <= MODE_RANK[ceiling] ? requested : ceiling;
}

// ══════════════════════════════════════════════════════════════════════════
// Especificaciones de puerto (discriminadas por `kind`)
// ══════════════════════════════════════════════════════════════════════════

/** Motor con el que un puerto opera el substrato `iceberg` (F2). Hasta F2 un puerto
 *  NUNCA declaraba motor: el modo decía dónde viven los bytes y el ejecutor quedaba
 *  implícito (siempre ml-runner). Omitido = `mlrunner` (el default de hoy); el router
 *  lo estampa en el resuelto. Sobre substrato `pg` el motor es siempre `pg`, así que
 *  este campo NO aplica ahí. Ver docs/architecture/junction.md §4. */
type PortEngine = Engine;

export interface ReaderPort {
  kind: 'reader';
  portId: string;
  defaultMode: ReadMode;
  freshness: Freshness;
  difficulty: Difficulty;
  description: string;
  /** Motor para el substrato iceberg (default `mlrunner`). Inerte hasta F4. */
  engine?: PortEngine;
}

export interface WriterPort {
  kind: 'writer';
  portId: string;
  defaultMode: SinkMode;
  /** Techo de capacidad. El router clampa cualquier flag runtime a esto. */
  maxMode: SinkMode;
  wave: Wave;
  difficulty: Difficulty;
  description: string;
  /** Motor para el substrato iceberg (default `mlrunner`). Inerte hasta F4. */
  engine?: PortEngine;
}

export type PortSpec = ReaderPort | WriterPort;

// Alias de compatibilidad (nombres que usaban los routers/consumidores).
export type ReaderSpec = ReaderPort;
export type WriterSpec = WriterPort;

// ── Helpers de construcción (antes `spec()` duplicado en cada fichero) ──
function reader(
  portId: string,
  freshness: Freshness,
  difficulty: Difficulty,
  description: string,
  defaultMode: ReadMode = 'off',
): ReaderPort {
  return { kind: 'reader', portId, defaultMode, freshness, difficulty, description };
}

function writer(
  portId: string,
  wave: Wave,
  maxMode: SinkMode,
  difficulty: Difficulty,
  description: string,
  defaultMode: SinkMode = 'pg',
): WriterPort {
  return { kind: 'writer', portId, defaultMode, maxMode, wave, difficulty, description };
}

// ══════════════════════════════════════════════════════════════════════════
// EL registry único
// ══════════════════════════════════════════════════════════════════════════

export const PORT_REGISTRY: Record<string, PortSpec> = {
  // ════════════════════ READERS (Stage 0b) ════════════════════
  // Orden = secuencia de migración (doc 02 §9): EVENTUAL lag-tolerant primero,
  // luego STRICT interactivos (gated, se quedan en PG hasta el Carbon cache).

  // ── EVENTUAL · lag-tolerant · first wave ──
  'studio.digest': reader(
    'studio.digest', 'EVENTUAL', 'low',
    'AI Studio column-profiling sampler (lib/workers/studio/digest-worker.ts). Stride row_index%step sampling needs reservoir/file sampling on Iceberg.',
  ),
  'studio.training_pairs': reader(
    'studio.training_pairs', 'EVENTUAL', 'low',
    'AI Studio training-pair sampler (lib/workers/studio/training-pair-worker.ts). Background, read-only, no FK.',
  ),
  'sdk.rows': reader(
    'sdk.rows', 'EVENTUAL', 'low',
    'SDK v1 rows API JSON + NDJSON (app/api/sdk/v1/datasets/[nameOrId]/rows/route.ts) — TAMBIÉN el path de lectura de notebooks (node.transforms.Dataset.read_table). Migrado a la facade loadItemForConsumption: JSON→read({offset,limit}) posicional, NDJSON→stream() keyset; el overlay de branch (dataset_branch_rows) lo resuelve el router vía ItemRef.branchId (plano PG).',
  ),
  'export.stream': reader(
    'export.stream', 'EVENTUAL', 'low',
    'Table-export worker streamRows (lib/workers/table-export/run-export.ts). Ledger/watermark planning stays on PG; delta mode blocked until Phase 4 row_index.',
  ),
  'dataspace.preview': reader(
    'dataspace.preview', 'EVENTUAL', 'low',
    'Data Space catalog interface preview (components/workspace/tabs/dataspace) via loadItemForConsumption. Read-only governed preview of any table; EVENTUAL + PG fallback. Defaults to iceberg so native tables (no dataset_rows) render their sample.',
    'iceberg',
  ),
  'graph.kuzu': reader(
    'graph.kuzu', 'EVENTUAL', 'medium',
    'Kuzu graph hydration (lib/graphs/kuzu-engine.ts + services/kuzu-service hydrator). Bulk node/edge load.',
  ),
  'dashboards.aggregate': reader(
    'dashboards.aggregate', 'EVENTUAL', 'low',
    'Dashboards AGGREGATE query path only (app/api/dashboards/query/route.ts). Live-SQL CTE with data->> projection is Stage 1 (JSONB-operator).',
  ),
  'objects.sync': reader(
    'objects.sync', 'EVENTUAL', 'medium',
    'Object sync / bulk-create (app/api/model/objects/sync.ts) por la facade loadItemForConsumption → read({offset,limit}): avanza por VENTANAS del resultado, con el orden que declara la puerta (PK). D·4: consume filas de NEGOCIO — ni identidad sintética ni puntero de procedencia.',
    'iceberg',
  ),

  // ── STRICT · interactive · gated — se quedan en Postgres hasta el benchmark gate ──
  'datasets.browse': reader(
    'datasets.browse', 'STRICT', 'high',
    'Core /api/datasets row fetch hub — DatasetTab, DataAssetView, ExploreSource. Migrado a la facade loadItemForConsumption (unfiltered browse, keyset ambos modos); el filtro substring data::text ILIKE no es expresable en la contract y se queda en el seam→PG. Read-your-writes, p95-sensitive.',
  ),
  'pipeline.source': reader(
    'pipeline.source', 'STRICT', 'high',
    'Pipeline compute SOURCE read — el input del WITH...INSERT de un pipeline (lib/pipelines/sourceCte.ts vía lib/pipelines/source-resolver.ts). STRICT: un pipeline necesita datos completos read-your-writes. D·1: ya NO hay rama PG — el resolver hidrata SIEMPRE el item en una temp table `ON COMMIT DROP` con la forma que el SQL compilado espera. El camino DELTA queda cerrado fail-loud (la ventana incremental es del ledger PG).',
  ),
  'pipeline.preview': reader(
    'pipeline.preview', 'STRICT', 'medium',
    'Preview de la pila de transforms (app/api/pipelines/[id]/transforms/preview). Corre en BEGIN READ ONLY, así que NO puede crear la temp del linchpin: usa la otra primitiva de hidratación, `resolveSqlSource` + `hydratedFrom` (jsonb_to_recordset inline, función pura). D·1: antes leía `dataset_rows` por el defecto de buildSourceCTE.',
  ),
  'datasets.rows.lookup': reader(
    'datasets.rows.lookup', 'STRICT', 'high',
    'Single-row pre-mutate lookup (app/api/datasets/rows/route.ts). Read-your-writes; mutation itself stays on PG (write path).',
  ),
  'model.objects.grid': reader(
    'model.objects.grid', 'STRICT', 'high',
    'Bulk-create de objetos desde un dataset (app/api/model/objects/route.ts handleBulkCreate) por la facade → read({limit}); la clave del objeto sale de su columna de PK. Nota: el GRID (el GET) NO usa este puerto — lee la vista objects_resolved (base_properties denormalizado, mig. 20261228).',
  ),
  'graph.explorer.search': reader(
    'graph.explorer.search', 'STRICT', 'high',
    'Graph explorer faceted search (app/api/graphs/explorer/search/route.ts). Migrado a la facade loadItemForConsumption → read({filters:[contains]}); el substring por columna hace pushdown a data->>col ILIKE en el fallback PG.',
  ),
  'objects.links': reader(
    'objects.links', 'STRICT', 'high',
    'Object links/relationships endpoint (app/api/model/objects/links/route.ts) via objects_resolved. Read-your-writes for relationship navigation.',
  ),

  // ── Stage 1 · Fase 0b · readers wired at mode=off ──
  'graph.explorer.values': reader(
    'graph.explorer.values', 'STRICT', 'high',
    'Graph explorer distinct column values (app/api/graphs/explorer/values/route.ts). Migrado a la facade loadItemForConsumption → aggregate({contains}); el narrowing tecleado hace pushdown a data->>col ILIKE en el fallback PG.',
  ),
  'graph.explorer.data': reader(
    'graph.explorer.data', 'STRICT', 'high',
    'Graph explorer node+edge data load (app/api/graphs/explorer/data/route.ts). Migrado a la facade loadItemForConsumption → read() (muestreo keyset de nodos + scan acotado de aristas). Ruta ya no toca dataset_rows.',
  ),
  'model.schema.infer': reader(
    'model.schema.infer', 'EVENTUAL', 'low',
    'Schema inference + column sampling (app/api/model/schema/route.ts). Background, read-only.',
  ),
  'sdk.files.list': reader(
    'sdk.files.list', 'EVENTUAL', 'low',
    'SDK v1 file-backed dataset manifest list (app/api/sdk/v1/datasets/[nameOrId]/files/route.ts). N/A (control-plane): lee el MANIFIESTO de un dataset content_type=file (nombres + signed-URLs), no filas tabulares — nunca va a Iceberg, se queda en PG por diseño (como el writer dataset.manifest). Registrado por completitud del seam.',
  ),
  'mediaset.item': reader(
    'mediaset.item', 'EVENTUAL', 'low',
    'Media-set item read (app/api/projects/media-set/item/route.ts).',
  ),
  'pipeline.expectations': reader(
    'pipeline.expectations', 'EVENTUAL', 'medium',
    'Pipeline data-quality expectation checks (lib/workers/pipelines/expectations/checks/*). Background validation during deploy. Source-respecting (P0.1): las checks resuelven la fuente por resolveSqlSource (hydrate-to-inline-jsonb) en _shared.resolveExpectationSource → PG hoy vía ctx.query (read-your-writes), un output nativo hidrata la snapshot; no valida en falso sobre dataset_rows drenado.',
  ),
  'datasets.export.legacy': reader(
    'datasets.export.legacy', 'EVENTUAL', 'low',
    'Legacy dataset export endpoint (app/api/datasets/[id]/export/route.ts). Superseded by table-export, kept for back-compat. Migrado a la facade loadItemForConsumption → stream() (snapshot completo, mismo estado que browse); el filtro por-transacción legacy lo subsume la facade (lee el estado actual).',
  ),
  'sql-editor.query': reader(
    'sql-editor.query', 'EVENTUAL', 'medium',
    'User-facing SQL Editor internal mode (app/api/sql-editor/execute/route.ts). Live-SQL CTE sobre dataset_rows con JSONB operators, ejecutado en BEGIN READ ONLY. Migrado a la facade vía hydrate-to-inline-jsonb (lib/lakehouse/sql-source-hydration.ts): un dataset nativo se hidrata a jsonb_to_recordset (función PURA → válida en read-only, sin relajar el sandbox); PG queda el default no-op. El literal dataset_rows persiste como el path PG (allowlisted; sandbox a nivel DB-role).',
  ),

  // ════════════════════ WRITERS (Stage 0c) ════════════════════
  // Orden = secuencia de migración (doc 04 §5): oleada 1 (full materialization →
  // eligible for iceberg_native) primero, luego oleada-2 locked a PG (maxMode 'pg').

  // ── Oleada 1 · full materialization · eligible for iceberg_native ──
  'sync.full': writer(
    'sync.full', 1, 'iceberg_native', 'medium',
    'Polling full_sync — DatasetWriter.writeDatasetStreaming mode=REPLACE (lib/workers/polling/dataset-writer.ts). Full snapshot; maps 1:1 onto write_overwrite(). Carries row_index into the Iceberg schema. Fase 4: defaultMode=iceberg_native — R2 is the compile-time default (no runtime global flag needed); a dataset stays on PG only via a dataset-scoped `pg` pin (pipeline inputs).',
    'iceberg_native',
  ),
  'ingest.api': writer(
    'ingest.api', 1, 'iceberg_native', 'medium',
    'File-upload parse (app/api/datasets/parse) + legacy /api/datasets/ingest (route.ts:159). Batch full materialization of a dataset — same snapshot shape as full_sync.',
  ),

  // ── Oleada 2 · source-level wave · LOCKED to Postgres (maxMode pg) donde aplica ──
  'sync.incremental': writer(
    'sync.incremental', 2, 'iceberg_native', 'high',
    'Polling incremental_sync / incremental_poll — DatasetWriter mode=UPSERT. Iceberg merge-on-read by the dataset PRIMARY KEY (PyIceberg table.upsert(join_cols=pk)): update matched, insert new, never delete absent. Fase 4: defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),
  'sync.append': writer(
    'sync.append', 2, 'iceberg_native', 'medium',
    'Polling APPEND — DatasetWriter mode=APPEND (log/event data). Fase 4: iceberg write_append (writeDatasetIcebergNative maps APPEND→append); defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),
  'cdc.append': writer(
    'cdc.append', 2, 'iceberg_native', 'high',
    'CDC change stream (lib/workers/cdc/sink.ts) — append-only changelog. Iceberg append; row_index continued from the table total (monotonic), __is_deleted/__timestamp/__lsn carried as columns. Fase 4: defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),
  'pipeline.output': writer(
    'pipeline.output', 2, 'iceberg_native', 'high',
    'Pipeline output write (dataset-output-materialiser + transform-paths + model-node). 2d.1b: maxMode iceberg_native — CAPAZ de escribir el tridente vía facade.write (lib/pipelines/native-output-write.ts → writeOutputToTrident), pero defaultMode sigue pg → flip opt-in por-dataset (canary). replace-first (un output nativo es full-rebuild=snapshot; el delta y el merge-preservante Tier B son posteriores). El compute sigue en PG — el motor es Karma (Iceberg sobre DataFusion), aún no llegado. WIRED: transform (applyTransformPath). Fail-loud pendiente: join/split/deploy-strategies/model (throw hasta cablearse; seguro porque defaultMode=pg).',
  ),
  'sql-editor.dml': writer(
    'sql-editor.dml', 2, 'iceberg_native', 'high',
    'User-facing SQL Editor governed DML (F4 — app/api/sql-editor/execute/route.ts). CTAS/INSERT/UPDATE/DELETE/MERGE ejecutados ENGINE-side por DuckDB (duck-server allow_writes) envueltos en un hermano de withNativeControlPlane (ledger + iceberg_sync_log + datasets stats). Reader era sql-editor.query; reader/writer son namespaces disjuntos → este writer es NUEVO. **SIN CONSUMIDORES: ningún código resuelve este writerId todavía.** ⚠️ Su inertidad NO viene de `defaultMode=pg`: viene de que `runQuery` RECHAZA todo DML (`write-not-enabled`, F4b), que es su camino real. El comentario anterior decía que el PG-sink «lanza (fail-loud)» — eso dejó de ser cierto cuando el brazo PG de la puerta pasó a delegar en el escritor PG (door-first, `9280006`): hoy un `write()` con este writerId escribiría `dataset_rows` en silencio. Aquí `pg` es un artefacto del default del helper, NO una decisión: nadie eligió Postgres para el DML del SQL Editor. Al cablear F4b, fijar el modo a propósito. Ver docs/architecture/junction-write-spectrum.md §10. La tenencia se enforcea aguas arriba (destino autorizado fuera-de-banda) + deny-by-default server-side (write_target). NO es un 3er sink: DuckDB es el motor detrás del sink iceberg.',
  ),
  'manual.table': writer(
    'manual.table', 2, 'iceberg_native', 'medium',
    'Manual-table apply (app/api/pipelines/[id]/manual-table/route.ts) — hand-authored rows. La ruta ya escribe nativo en sink iceberg: replace snapshot tras commitear la txn de artefacto/metadata (writeIcebergNativeSnapshot writeMode=replace). Paso 6 (2026-07-03): defaultMode=iceberg_native — R2 por defecto. Su consumidor primario (pipelines vía el source-resolver del linchpin) ya maneja el source nativo (hydrate). Hereda el gate system-wide de objects_resolved/dashboards (2c), común a todo dataset nativo (p.ej. sync.full); reversible + pinnable por dataset vía lakehouse_write_flags.',
    'iceberg_native',
  ),
  'ingest.stream': writer(
    'ingest.stream', 2, 'pg', 'medium',
    'Streaming transaction write_rows (app/api/datasets/ingest/route.ts handleWriteRows). Fase 4 DEFERRED: the open/write/commit protocol maps awkwardly to Iceberg (append-per-batch → snapshot proliferation; commit/abort do not map). Needs a staging-append design (buffer batches → one snapshot on commit) or Karma. Stays pg.',
  ),
  'row.edit': writer(
    'row.edit', 2, 'pg', 'medium',
    'Single-row UI edit/delete (app/api/datasets/rows/route.ts PUT/DELETE). CERRADO en P·2 (409 row_not_addressable): sólo sabía escribir el plano legacy. El brazo nativo —DELETE/MERGE por la puerta, direccionado por clave primaria— es de la spec del plano Iceberg.',
  ),
  'dataset.manifest': writer(
    'dataset.manifest', 2, 'pg', 'low',
    'Manifiesto de un dataset file-backed (notebooks + sdk/v1 files upload + fileBackedDatasetUpload). D·2 · MUDADO A INDEX: los punteros a fichero viven en `dataset_file_manifest` (mig. 20261258), su propia tabla, con `lib/datasets/file-manifest.ts` como puerta única. No son dato tabular — por eso no fueron a Iceberg cuando se demolió el plano PG, volvieron a Index.',
  ),
};

// ══════════════════════════════════════════════════════════════════════════
// Getters (con narrowing por kind — un id del otro kind devuelve undefined)
// ══════════════════════════════════════════════════════════════════════════

export function getPort(portId: string): PortSpec | undefined {
  return PORT_REGISTRY[portId];
}

export function getReaderSpec(portId: string): ReaderPort | undefined {
  const p = PORT_REGISTRY[portId];
  return p && p.kind === 'reader' ? p : undefined;
}

export function getWriterSpec(portId: string): WriterPort | undefined {
  const p = PORT_REGISTRY[portId];
  return p && p.kind === 'writer' ? p : undefined;
}

// Vistas derivadas por lado (para scripts/consumidores que iteran un solo eje).
export const READER_REGISTRY: Record<string, ReaderPort> = Object.fromEntries(
  Object.entries(PORT_REGISTRY).filter(([, p]) => p.kind === 'reader'),
) as Record<string, ReaderPort>;

export const WRITER_REGISTRY: Record<string, WriterPort> = Object.fromEntries(
  Object.entries(PORT_REGISTRY).filter(([, p]) => p.kind === 'writer'),
) as Record<string, WriterPort>;

/**
 * Puente del WriteMode del DatasetWriter (operación de fila) → writerId de routing.
 * String union plano (no el `WriteMode` del DatasetWriter) para no importar la capa
 * worker aquí — el writer nos importa a nosotros, no al revés.
 */
export function writerIdForWriteMode(mode: 'UPSERT' | 'REPLACE' | 'APPEND'): string {
  switch (mode) {
    case 'REPLACE':
      return 'sync.full';
    case 'UPSERT':
      return 'sync.incremental';
    case 'APPEND':
      return 'sync.append';
  }
}

// ══════════════════════════════════════════════════════════════════════════
// Máquina de flags COMPARTIDA (antes duplicada en read-router + write-router)
// ══════════════════════════════════════════════════════════════════════════

export interface FlagRow<M extends string> {
  mode: M;
  scope_workspace_id: string | null;
  scope_dataset_id: string | null;
}

/** Precedencia de scope: dataset > workspace > global > default del registry. */
export function pickPortMode<M extends string>(
  flags: FlagRow<M>[],
  datasetId: string,
  workspaceId: string | null,
  fallback: M,
): M {
  const ds = flags.find((f) => f.scope_dataset_id === datasetId);
  if (ds) return ds.mode;
  if (workspaceId) {
    const ws = flags.find(
      (f) => f.scope_dataset_id == null && f.scope_workspace_id === workspaceId,
    );
    if (ws) return ws.mode;
  }
  const global = flags.find(
    (f) => f.scope_dataset_id == null && f.scope_workspace_id == null,
  );
  return global?.mode ?? fallback;
}

/**
 * Fabrica un loader de flags con cache TTL, parametrizado por la tabla + la
 * columna de id del puerto (`lakehouse_read_flags`/`reader_id` o
 * `lakehouse_write_flags`/`writer_id`). Cada loader cierra sobre su propio cache.
 * Los flags cambian solo por UPDATE operativo → un TTL corto deja el overhead
 * per-op cerca de cero; un flip surte efecto dentro del TTL.
 */
export function makeFlagLoader<M extends string>(
  table: string,
  idColumn: string,
  logTag: string,
  ttlMs = 10_000,
) {
  const cache = new Map<string, { at: number; flags: FlagRow<M>[] }>();
  return async function loadFlags(portId: string): Promise<FlagRow<M>[]> {
    const now = Date.now();
    const cached = cache.get(portId);
    if (cached && now - cached.at < ttlMs) return cached.flags;

    // Lazy import para que el módulo sea testeable sin env de Supabase.
    const mod = await import('@/lib/db/client');
    const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;
    const { data, error } = await supabaseAdmin
      .from(table)
      .select('mode, scope_workspace_id, scope_dataset_id')
      .eq(idColumn, portId);
    if (error) {
      console.warn(
        `[${logTag}] flag load failed for "${portId}": ${error.message} — using registry default`,
      );
      return cached?.flags ?? [];
    }
    const flags = (data ?? []) as FlagRow<M>[];
    cache.set(portId, { at: now, flags });
    return flags;
  };
}
