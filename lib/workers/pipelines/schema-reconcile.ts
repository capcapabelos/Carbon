// lib/workers/pipelines/schema-reconcile.ts
// ═══════════════════════════════════════════════════════════════════
// Strip stale JSONB keys from a produced dataset's rows after a write.
//
// The write strategies live in `dataset-write-strategies/` — each one
// produces fresh JSONB blobs for new rows but PRESERVES the original
// `data` for rows the strategy chose not to touch:
//   • snapshot_replace / default — `__preserved__` branch carries the
//     original target row's `data` verbatim into the rewrite.
//   • append_new / append_always — never touch existing target rows.
//
// When the user excludes a column from the projection (or renames one),
// those preserved rows still carry the old key in their JSONB, even
// though the `datasets.schema` row was updated to the new column set.
// Symptoms:
//   • The DataMine debugger / raw-row inspector shows ghost columns.
//   • Bloat: a JSONB blob that should be 200 bytes carries 1KB of
//     dropped keys from prior schema versions.
//   • Subtle: if the user re-adds a previously-excluded column, the
//     preserved rows resurrect their old values — almost never what
//     the user expects when they "re-add a column".
//
// This module fixes that with one bounded UPDATE per deploy:
//
//   (un UPDATE que podaba del blob JSONB las claves fuera de esquema)
//
// The pre-filter `data - $2::text[] != '{}'` (PG's JSONB-minus-text[]
// operator) only writes rows that actually carry stale keys, so the
// happy path (schema unchanged) costs N predicate evaluations and zero
// UPDATEs. Stays inside the materialiser's SAVEPOINT — a throw rolls
// back the prune alongside the rest of the deploy.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';

export interface ReconcileResult {
  /** Number of rows whose JSONB had at least one stale key removed.
   *  Zero on a no-op deploy (schema unchanged or first build). */
  rowsReconciled: number;
}

/** Strip stale keys from every row of `targetDatasetId` whose JSONB
 *  carries a key not in `expectedColumnNames`. Idempotent: re-running
 *  immediately is a no-op. */
export async function reconcileDatasetSchema(
  client: PoolClient,
  targetDatasetId: string,
  expectedColumnNames: string[],
): Promise<ReconcileResult> {
  // Defensive: an empty expected set would prune EVERY key from EVERY
  // row, leaving rows with `'{}'::jsonb`. That can't be right —
  // outputSchema.length === 0 is checked at the materialiser's gate
  // (step 3) and throws before we get here. Belt + braces: bail out
  // rather than corrupt data.
  if (expectedColumnNames.length === 0) {
    return { rowsReconciled: 0 };
  }

  // 🗑️ D·1 · NO-OP. Esto emitía un `UPDATE` sobre el plano legacy para PODAR del blob
  // `data` (JSONB) las claves que el esquema ya no declara. Era un problema INTRÍNSECO
  // a guardar cada fila como un blob: al re-añadir una columna, los valores viejos
  // resucitaban. Un formato columnar no tiene ese problema —la evolución de esquema ES
  // la operación—, así que esto no es una capacidad que reconstruir: es un artefacto de
  // la forma que se retira. Se conserva la firma para no tocar a los llamantes.
  void client; void targetDatasetId; void expectedColumnNames;
  return { rowsReconciled: 0 };
}
