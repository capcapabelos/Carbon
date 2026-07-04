// lib/lakehouse/reader-flags.ts
//
// The Stage 0b reader registry — the per-reader migration plan from doc 02 §9,
// expressed as code. Every reader that goes through the read-router seam
// (resolveDatasetRowSource) must be registered here with:
//   - defaultMode : the compile-time mode (everything starts `off` in P0;
//                   flips happen via the lakehouse_read_flags runtime override,
//                   or by bumping defaultMode in a later phase)
//   - freshness   : STRICT (read-your-writes → Iceberg only when caught up) or
//                   EVENTUAL (lag-tolerant → Iceberg whenever a snapshot exists)
//   - difficulty  : migration difficulty (audit estimate)
//
// Reader IDs are stable strings; renaming one is a breaking change to any
// lakehouse_read_flags override that targets it.

export type ReadMode = 'off' | 'shadow' | 'iceberg' | 'iceberg_only';
export type Freshness = 'STRICT' | 'EVENTUAL';
export type Difficulty = 'trivial' | 'low' | 'medium' | 'high';

export interface ReaderSpec {
  readerId: string;
  defaultMode: ReadMode;
  freshness: Freshness;
  difficulty: Difficulty;
  description: string;
}

function spec(
  readerId: string,
  freshness: Freshness,
  difficulty: Difficulty,
  description: string,
  defaultMode: ReadMode = 'off',
): ReaderSpec {
  return { readerId, defaultMode, freshness, difficulty, description };
}

/**
 * Registry of every Stage 0b dataset-row reader. Order follows the migration
 * sequence (doc 02 §9): EVENTUAL lag-tolerant first wave, then STRICT
 * interactive readers (gated, expected to stay on Postgres until the Carbon
 * cache lands in Stage 1).
 */
export const READER_REGISTRY: Record<string, ReaderSpec> = {
  // ── EVENTUAL · lag-tolerant · first wave (seq 2-6) ──
  'studio.digest': spec(
    'studio.digest', 'EVENTUAL', 'low',
    'AI Studio column-profiling sampler (lib/workers/studio/digest-worker.ts). Stride row_index%step sampling needs reservoir/file sampling on Iceberg.',
  ),
  'studio.training_pairs': spec(
    'studio.training_pairs', 'EVENTUAL', 'low',
    'AI Studio training-pair sampler (lib/workers/studio/training-pair-worker.ts). Background, read-only, no FK.',
  ),
  'sdk.rows': spec(
    'sdk.rows', 'EVENTUAL', 'low',
    'SDK v1 rows API JSON + NDJSON (app/api/sdk/v1/datasets/[nameOrId]/rows/route.ts) — TAMBIÉN el path de lectura de notebooks (node.transforms.Dataset.read_table). Migrado a la facade loadItemForConsumption: JSON→read({offset,limit}) posicional, NDJSON→stream() keyset; el overlay de branch (dataset_branch_rows) lo resuelve el router vía ItemRef.branchId (plano PG).',
  ),
  'export.stream': spec(
    'export.stream', 'EVENTUAL', 'low',
    'Table-export worker streamRows (lib/workers/table-export/run-export.ts). Ledger/watermark planning stays on PG; delta mode blocked until Phase 4 row_index.',
  ),
  'dataspace.preview': spec(
    'dataspace.preview', 'EVENTUAL', 'low',
    'Data Space catalog interface preview (components/workspace/tabs/dataspace) via loadItemForConsumption. Read-only governed preview of any table; EVENTUAL + PG fallback. Defaults to iceberg so native tables (no dataset_rows) render their sample.',
    'iceberg',
  ),
  'graph.kuzu': spec(
    'graph.kuzu', 'EVENTUAL', 'medium',
    'Kuzu graph hydration (lib/graphs/kuzu-engine.ts + services/kuzu-service hydrator). Bulk node/edge load.',
  ),
  'dashboards.aggregate': spec(
    'dashboards.aggregate', 'EVENTUAL', 'low',
    'Dashboards AGGREGATE query path only (app/api/dashboards/query/route.ts). Live-SQL CTE with data->> projection is Stage 1 (JSONB-operator).',
  ),
  'objects.sync': spec(
    'objects.sync', 'EVENTUAL', 'medium',
    'Object sync / bulk-create (app/api/model/objects/sync.ts). Migrado a la facade loadItemForConsumption → read({afterRowIndex,limit,includeIdentity}) keyset. El gate de identidad (Iceberg identity-backfilled sirve Iceberg con __row_id/__row_index; el resto PG) ahora lo posee el ROUTER (includeIdentity sobre Iceberg no-ready → PG), no el puerto. EVENTUAL + fallback PG lo mantienen seguro.',
    'iceberg',
  ),

  // ── STRICT · interactive · gated (seq 7) — expected to STAY on Postgres ──
  // until the benchmark gate passes (Carbon cache, Stage 1). STRICT keeps them
  // on PG automatically whenever Iceberg is not caught up.
  'datasets.browse': spec(
    'datasets.browse', 'STRICT', 'high',
    'Core /api/datasets row fetch hub — DatasetTab, DataAssetView, ExploreSource. Migrado a la facade loadItemForConsumption (unfiltered browse, keyset ambos modos); el filtro substring data::text ILIKE no es expresable en la contract y se queda en el seam→PG. Read-your-writes, p95-sensitive.',
  ),
  'pipeline.source': spec(
    'pipeline.source', 'STRICT', 'high',
    'Pipeline compute SOURCE read — el input del WITH...INSERT de un pipeline (lib/pipelines/sourceCte.ts vía lib/pipelines/source-resolver.ts). STRICT: un pipeline necesita datos completos read-your-writes (un snapshot Iceberg rezagado se saltaría escrituras recientes). Hoy mode=off -> PG (branch dataset_rows); cuando el source es Iceberg-nativo, el resolver lo hidrata en una temp table con la forma de dataset_rows para que el SQL compilado corra idéntico. Cierra el linchpin (el último read hardcodeado del pipeline).',
  ),
  'datasets.rows.lookup': spec(
    'datasets.rows.lookup', 'STRICT', 'high',
    'Single-row pre-mutate lookup (app/api/datasets/rows/route.ts). Read-your-writes; mutation itself stays on PG (write path).',
  ),
  'model.objects.grid': spec(
    'model.objects.grid', 'STRICT', 'high',
    'Object-type grid con keyset pagination (app/api/model/objects/route.ts) sobre la vista objects_resolved. DESACOPLADO de dataset_rows: desde la mig. 20261228 la vista lee objects.base_properties (denormalizado, Track A de objects.sync), NO hace ya LEFT JOIN dataset_rows → SEGURO para datasets nativos sin migración (base_properties vive en PG). El seam solo se usa en el path de bulk-create.',
  ),
  'graph.explorer.search': spec(
    'graph.explorer.search', 'STRICT', 'high',
    'Graph explorer faceted search (app/api/graphs/explorer/search/route.ts). Migrado a la facade loadItemForConsumption → read({filters:[contains]}); el substring por columna hace pushdown a data->>col ILIKE en el fallback PG.',
  ),
  'objects.links': spec(
    'objects.links', 'STRICT', 'high',
    'Object links/relationships endpoint (app/api/model/objects/links/route.ts) via objects_resolved. Read-your-writes for relationship navigation.',
  ),

  // ── Stage 1 · Fase 0b · readers wired at mode=off (previously unregistered) ──
  // Direct dataset_rows reads found in the Fase 0 audit that had no registry
  // entry. Wired through resolveDatasetRowSource at mode=off (no behaviour
  // change) so they are enumerated + flippable; each drops off the CI ratchet
  // allowlist once wired.
  'graph.explorer.values': spec(
    'graph.explorer.values', 'STRICT', 'high',
    'Graph explorer distinct column values (app/api/graphs/explorer/values/route.ts). Migrado a la facade loadItemForConsumption → aggregate({contains}); el narrowing tecleado hace pushdown a data->>col ILIKE en el fallback PG.',
  ),
  'graph.explorer.data': spec(
    'graph.explorer.data', 'STRICT', 'high',
    'Graph explorer node+edge data load (app/api/graphs/explorer/data/route.ts). Migrado a la facade loadItemForConsumption → read() (muestreo keyset de nodos + scan acotado de aristas). Ruta ya no toca dataset_rows.',
  ),
  'model.schema.infer': spec(
    'model.schema.infer', 'EVENTUAL', 'low',
    'Schema inference + column sampling (app/api/model/schema/route.ts). Background, read-only.',
  ),
  'sdk.files.list': spec(
    'sdk.files.list', 'EVENTUAL', 'low',
    'SDK v1 file-backed dataset manifest list (app/api/sdk/v1/datasets/[nameOrId]/files/route.ts). N/A (control-plane): lee el MANIFIESTO de un dataset content_type=file (nombres + signed-URLs), no filas tabulares — nunca va a Iceberg, se queda en PG por diseño (como el writer dataset.manifest). Registrado por completitud del seam.',
  ),
  'mediaset.item': spec(
    'mediaset.item', 'EVENTUAL', 'low',
    'Media-set item read (app/api/projects/media-set/item/route.ts).',
  ),
  'pipeline.expectations': spec(
    'pipeline.expectations', 'EVENTUAL', 'medium',
    'Pipeline data-quality expectation checks (lib/workers/pipelines/expectations/checks/*). Background validation during deploy. Source-respecting (P0.1): las checks resuelven la fuente por resolveSqlSource (hydrate-to-inline-jsonb) en _shared.resolveExpectationSource → PG hoy vía ctx.query (read-your-writes), un output nativo hidrata la snapshot; no valida en falso sobre dataset_rows drenado.',
  ),
  'datasets.export.legacy': spec(
    'datasets.export.legacy', 'EVENTUAL', 'low',
    'Legacy dataset export endpoint (app/api/datasets/[id]/export/route.ts). Superseded by table-export, kept for back-compat. Migrado a la facade loadItemForConsumption → stream() (snapshot completo, mismo estado que browse); el filtro por-transacción legacy lo subsume la facade (lee el estado actual).',
  ),
  'sql-editor.query': spec(
    'sql-editor.query', 'EVENTUAL', 'medium',
    'User-facing SQL Editor internal mode (app/api/sql-editor/execute/route.ts). Live-SQL CTE sobre dataset_rows con JSONB operators, ejecutado en BEGIN READ ONLY. Migrado a la facade vía hydrate-to-inline-jsonb (lib/lakehouse/sql-source-hydration.ts): un dataset nativo se hidrata a jsonb_to_recordset (función PURA → válida en read-only, sin relajar el sandbox); PG queda el default no-op. El literal dataset_rows persiste como el path PG (allowlisted; sandbox a nivel DB-role).',
  ),
};

export function getReaderSpec(readerId: string): ReaderSpec | undefined {
  return READER_REGISTRY[readerId];
}
