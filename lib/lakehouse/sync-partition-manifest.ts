// lib/lakehouse/sync-partition-manifest.ts
//
// Fase 5 · F2b — control-plane helpers for the fan-out staging manifest
// (public.lakehouse_sync_partitions, migration 20260643). One row per partition of a
// fan-out full_sync: the coordinator inserts N 'pending' rows on init, each partition
// worker marks its row 'staged' with the R2 paths, and the barrier marks them
// 'committed'. This is what makes the fan-out resumable + observable.
//
// BEST-EFFORT by design: the manifest is NOT required for data-plane correctness (the
// fan-out writes the snapshot regardless). A manifest write failure is logged and
// swallowed so it never aborts a running sync — a lost manifest only degrades
// resumability/observability, and F3's resume path tolerates gaps.

import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import type { PartitionOutcome } from '@/lib/workers/polling/fanout-orchestrator';
import type { PartitionPlan } from '@/lib/workers/polling/partition-plan';

const TABLE = 'lakehouse_sync_partitions';

export interface ManifestContext {
  /** Minted per fan-out run (identifies this full_sync's partition set). */
  syncRunId: string;
  datasetId: string;
  workspaceId: string | null;
  writeMode: 'replace' | 'append';
}

/**
 * Insert one 'pending' manifest row per partition. Called from the orchestrator's
 * onInit hook. Range bounds are stored as text (null = unbounded).
 *
 * P·3 · Ya no lleva `row_index_base` (ni la firma el `startOffset` del que se derivaba):
 * la reserva de rangos se fue con el keyset que la justificaba, y las dos columnas las
 * suelta la migración 20261255. Lo que el manifiesto sigue guardando —el reparto del
 * cursor, los paths y el estado— es resumibilidad, no identidad de fila.
 */
export async function insertPartitionPlan(
  ctx: ManifestContext,
  plan: PartitionPlan,
): Promise<void> {
  const rows = plan.partitions.map((p) => ({
    sync_run_id: ctx.syncRunId,
    dataset_id: ctx.datasetId,
    workspace_id: ctx.workspaceId,
    partition_index: p.index,
    write_mode: ctx.writeMode,
    cursor_column: plan.cursorColumn,
    range_lo: p.lo == null ? null : String(p.lo),
    range_hi: p.hi == null ? null : String(p.hi),
    status: 'pending',
  }));
  const { error } = await supabaseAdmin.from(TABLE).insert(rows);
  if (error) {
    workerLogger.warn(
      { syncRunId: ctx.syncRunId, datasetId: ctx.datasetId, error: error.message },
      '⚠️ [fan-out manifest] insert plan failed (non-fatal — resumability degraded)',
    );
  }
}

/** Mark one partition 'staged' with its R2 paths + counts. */
export async function markPartitionStaged(
  syncRunId: string,
  outcome: PartitionOutcome,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from(TABLE)
    .update({
      status: 'staged',
      paths: outcome.paths,
      rows: outcome.rows,
      size_bytes: outcome.sizeBytes,
      updated_at: new Date().toISOString(),
    })
    .eq('sync_run_id', syncRunId)
    .eq('partition_index', outcome.index);
  if (error) {
    workerLogger.warn(
      { syncRunId, partition: outcome.index, error: error.message },
      '⚠️ [fan-out manifest] mark staged failed (non-fatal)',
    );
  }
}

/** Mark the whole run's 'staged' partitions 'committed' after the barrier snapshot. */
export async function markPartitionsCommitted(syncRunId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from(TABLE)
    .update({ status: 'committed', updated_at: new Date().toISOString() })
    .eq('sync_run_id', syncRunId)
    .eq('status', 'staged');
  if (error) {
    workerLogger.warn(
      { syncRunId, error: error.message },
      '⚠️ [fan-out manifest] mark committed failed (non-fatal)',
    );
  }
}

/**
 * Mark every NON-committed partition of a run 'failed' (with the abort reason). Called
 * when the fan-out aborts so the run's staged Parquet files are flagged for a future
 * orphan GC and operators can see WHY it aborted. Already-committed partitions (there
 * shouldn't be any on an abort, since commit is the last step) are left untouched.
 */
export async function markRunFailed(syncRunId: string, reason?: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from(TABLE)
    .update({
      status: 'failed',
      error: reason ? reason.slice(0, 500) : null,
      updated_at: new Date().toISOString(),
    })
    .eq('sync_run_id', syncRunId)
    .neq('status', 'committed');
  if (error) {
    workerLogger.warn(
      { syncRunId, error: error.message },
      '⚠️ [fan-out manifest] mark failed failed (non-fatal)',
    );
  }
}
