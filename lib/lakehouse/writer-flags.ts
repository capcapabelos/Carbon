// lib/lakehouse/writer-flags.ts
//
// The Stage 0c writer registry — the mirror image of reader-flags.ts (doc 04 §6).
// Every dataset-row WRITER that goes through the write-router seam
// (resolveDatasetRowSink) is registered here with:
//   - defaultMode : the compile-time sink mode (everything starts `pg` in P1;
//                   flips happen via the lakehouse_write_flags runtime override,
//                   or by bumping defaultMode in a later phase)
//   - maxMode     : the capability CEILING for this writer. The router clamps any
//                   runtime flag down to this. It is how oleada 2 surfaces stay
//                   locked to Postgres no matter what a flag says — the
//                   iceberg-native write path for incremental/CDC does not exist
//                   yet, so even a misconfigured flag cannot break them.
//   - wave        : 1 = oleada limpia (full_sync + file ingest); 2 = source-level
//                   wave (incremental / CDC / table exports / media sets — doc 04 §5).
//   - difficulty  : migration difficulty (audit estimate).
//
// Writer IDs are stable strings; renaming one is a breaking change to any
// lakehouse_write_flags override that targets it.
//
// NOTE on the type name: the DatasetWriter (lib/workers/polling/dataset-writer.ts)
// has its OWN `WriteMode` = 'UPSERT' | 'REPLACE' | 'APPEND' (the row operation).
// That is a different axis from the ROUTING decision here, so the routing mode is
// named `SinkMode` to avoid the collision. writerIdForWriteMode() bridges the two.

export type SinkMode = 'pg' | 'dual' | 'iceberg_native';
export type Wave = 1 | 2;
export type Difficulty = 'trivial' | 'low' | 'medium' | 'high';

// pg < dual < iceberg_native. Used to clamp a runtime flag to a writer's ceiling.
const MODE_RANK: Record<SinkMode, number> = { pg: 0, dual: 1, iceberg_native: 2 };

export function rankSinkMode(mode: SinkMode): number {
  return MODE_RANK[mode];
}

/** The more conservative (lower-rank) of two sink modes. */
export function clampSinkMode(requested: SinkMode, ceiling: SinkMode): SinkMode {
  return MODE_RANK[requested] <= MODE_RANK[ceiling] ? requested : ceiling;
}

export interface WriterSpec {
  writerId: string;
  defaultMode: SinkMode;
  maxMode: SinkMode;
  wave: Wave;
  difficulty: Difficulty;
  description: string;
}

function spec(
  writerId: string,
  wave: Wave,
  maxMode: SinkMode,
  difficulty: Difficulty,
  description: string,
  defaultMode: SinkMode = 'pg',
): WriterSpec {
  return { writerId, defaultMode, maxMode, wave, difficulty, description };
}

/**
 * Registry of every Stage 0c dataset-row writer. Order follows the migration
 * sequence (doc 04 §5): oleada 1 (full materialization → eligible for
 * iceberg_native) first, then the oleada-2 surfaces that are LOCKED to Postgres
 * (maxMode 'pg') until the source-level wave builds append/merge-on-read.
 */
export const WRITER_REGISTRY: Record<string, WriterSpec> = {
  // ── Oleada 1 · full materialization · eligible for iceberg_native ──
  'sync.full': spec(
    'sync.full', 1, 'iceberg_native', 'medium',
    'Polling full_sync — DatasetWriter.writeDatasetStreaming mode=REPLACE (lib/workers/polling/dataset-writer.ts). Full snapshot; maps 1:1 onto write_overwrite(). Carries row_index into the Iceberg schema. Fase 4: defaultMode=iceberg_native — R2 is the compile-time default (no runtime global flag needed); a dataset stays on PG only via a dataset-scoped `pg` pin (pipeline inputs).',
    'iceberg_native',
  ),
  'ingest.api': spec(
    'ingest.api', 1, 'iceberg_native', 'medium',
    'File-upload parse (app/api/datasets/parse) + legacy /api/datasets/ingest (route.ts:159). Batch full materialization of a dataset — same snapshot shape as full_sync.',
  ),

  // ── Oleada 2 · source-level wave · LOCKED to Postgres (maxMode pg) ──
  // Deferred by STRATEGY, not difficulty (doc 04 §5): unified under one
  // source-level seam alongside table exports + media set syncs. The iceberg
  // path for these needs append / merge-on-read on row identity — not built yet,
  // so the ceiling pins them to PG even if a flag is set by mistake.
  'sync.incremental': spec(
    'sync.incremental', 2, 'iceberg_native', 'high',
    'Polling incremental_sync / incremental_poll — DatasetWriter mode=UPSERT. Iceberg merge-on-read by the dataset PRIMARY KEY (PyIceberg table.upsert(join_cols=pk)): update matched, insert new, never delete absent. Fase 4: defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),
  'sync.append': spec(
    'sync.append', 2, 'iceberg_native', 'medium',
    'Polling APPEND — DatasetWriter mode=APPEND (log/event data). Fase 4: iceberg write_append (writeDatasetIcebergNative maps APPEND→append); defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),
  'cdc.append': spec(
    'cdc.append', 2, 'iceberg_native', 'high',
    'CDC change stream (lib/workers/cdc/sink.ts) — append-only changelog. Iceberg append; row_index continued from the table total (monotonic), __is_deleted/__timestamp/__lsn carried as columns. Fase 4: defaultMode=iceberg_native (R2 by default).',
    'iceberg_native',
  ),

  // ── Stage 1 · Fase 0 · seam-completeness · LOCKED to Postgres (maxMode pg) ──
  // These were the dataset_rows write LEAKS that bypassed the seam entirely.
  // Fase 0 routes each through resolveDatasetRowSink so the write side is 100%
  // seam-covered and flippable, with NO behaviour change: maxMode 'pg' clamps any
  // flag, so sink.run() always takes the postgres() branch today. Each grows an
  // iceberg executor in a later wave (pipeline.output + manual.table land with the
  // native pipeline compute in Fase 4 — see C3 split-brain note; the row-identity
  // ones follow the Phase-4 row_index/id work).
  'pipeline.output': spec(
    'pipeline.output', 2, 'iceberg_native', 'high',
    'Pipeline output write (dataset-output-materialiser + transform-paths + model-node). 2d.1b: maxMode iceberg_native — CAPAZ de escribir el tridente vía facade.write (lib/pipelines/native-output-write.ts → writeOutputToTrident), pero defaultMode sigue pg → flip opt-in por-dataset (canary). replace-first (un output nativo es full-rebuild=snapshot; el delta y el merge-preservante Tier B son posteriores). El compute sigue en PG — el motor es Karma (Iceberg sobre DataFusion), aún no llegado. WIRED: transform (applyTransformPath). Fail-loud pendiente: join/split/deploy-strategies/model (throw hasta cablearse; seguro porque defaultMode=pg).',
  ),
  'manual.table': spec(
    'manual.table', 2, 'iceberg_native', 'medium',
    'Manual-table apply (app/api/pipelines/[id]/manual-table/route.ts) — hand-authored rows. La ruta ya escribe nativo en sink iceberg: replace snapshot tras commitear la txn de artefacto/metadata (writeIcebergNativeSnapshot writeMode=replace). Paso 6 (2026-07-03): defaultMode=iceberg_native — R2 por defecto. Su consumidor primario (pipelines vía el source-resolver del linchpin) ya maneja el source nativo (hydrate). Hereda el gate system-wide de objects_resolved/dashboards (2c), común a todo dataset nativo (p.ej. sync.full); reversible + pinnable por dataset vía lakehouse_write_flags.',
    'iceberg_native',
  ),
  'ingest.stream': spec(
    'ingest.stream', 2, 'pg', 'medium',
    'Streaming transaction write_rows (app/api/datasets/ingest/route.ts handleWriteRows). Fase 4 DEFERRED: the open/write/commit protocol maps awkwardly to Iceberg (append-per-batch → snapshot proliferation; commit/abort do not map). Needs a staging-append design (buffer batches → one snapshot on commit) or Karma. Stays pg.',
  ),
  'row.edit': spec(
    'row.edit', 2, 'pg', 'medium',
    'Single-row UI edit/delete (app/api/datasets/rows/route.ts PUT/DELETE). Fase 4 DEFERRED → Karma: UPDATE maps to write_upsert by __row_id, but point DELETE has NO Iceberg primitive in writer.py (needs table.delete(filter) / merge-on-read delete). Mutations are Karma domain. Stays pg.',
  ),
  'dataset.manifest': spec(
    'dataset.manifest', 2, 'pg', 'low',
    'File-backed / media dataset manifest rows (notebooks + sdk/v1 files upload + fileBackedDatasetUpload). Fase 4 DECISION: STAYS PG — manifests are control-plane file pointers, not tabular data; they do not belong in Iceberg.',
  ),
};

export function getWriterSpec(writerId: string): WriterSpec | undefined {
  return WRITER_REGISTRY[writerId];
}

/**
 * Bridge the DatasetWriter's row-operation WriteMode to a routing writerId.
 * Typed as a plain string union (not the DatasetWriter's `WriteMode`) to keep
 * this module free of any worker-layer import — the writer imports us, not the
 * other way around.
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
