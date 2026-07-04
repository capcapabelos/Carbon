// lib/pipelines/dataset-build-lock.ts
// ═══════════════════════════════════════════════════════════════════
// Serialize pipeline BUILDS that write the same produced dataset (P0.4).
//
// Today a build's write is a single atomic `WITH…DELETE…INSERT` statement, so two
// concurrent builds of the same output can't corrupt each other (last-writer-wins,
// no torn state). But there is NO advisory lock / FOR UPDATE on the produced
// dataset — the atomicity is what masks the missing serialization. When 2d.1 moves
// the write to a NATIVE external commit (ml-runner → Iceberg), that single-statement
// atomicity is gone and `append`-from-max becomes unsafe under concurrency
// (two builds reading the same MAX(row_index) → colliding indexes). This is the
// serialization prerequisite for the native flip.
//
// Mechanism: `pg_advisory_xact_lock` — TRANSACTION-scoped, so it is released
// automatically on COMMIT/ROLLBACK and can never leak a session lock. Keyed by a
// fixed namespace + the dataset id's hash so it never collides with other advisory
// locks in the app.
//
// Deadlock-freedom (by construction): every build tx acquires AT MOST ONE lock
// (deploy output = one tx per output; the model pre-pass = one tx per model; a
// design-time Apply = its single output) — a split writes TWO datasets in one tx,
// so it acquires them in SORTED id order (`lockDatasetsForWrite`). A deadlock cycle
// needs two txs each holding a lock the other wants; with ≤1 lock per tx (and split
// acquiring in a canonical order) no cycle can form. Re-locking the same key in the
// same tx is a harmless no-op (advisory locks are re-entrant, counted, released
// together at tx end).
//
// Call ONCE per produced dataset, on the write tx's `client`, as early as the
// dataset id is known and BEFORE the first DELETE/INSERT.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';

// 'pplo' (pipeline-output) as an int4 — a fixed namespace for our build locks so
// they never collide with any other pg_advisory lock elsewhere in the app.
const BUILD_LOCK_NS = 0x70706c6f;

/** Acquire the transaction-scoped write lock for one produced dataset. Blocks
 *  until a concurrent build of the SAME dataset commits/rolls back. */
export async function lockDatasetForWrite(client: PoolClient, datasetId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2::text))', [
    BUILD_LOCK_NS,
    datasetId,
  ]);
}

/** Multi-target variant (the Split path writes two datasets in ONE statement):
 *  acquire the locks in a canonical (sorted, de-duped) order so concurrent builds
 *  take them in the same order → no deadlock. */
export async function lockDatasetsForWrite(client: PoolClient, datasetIds: string[]): Promise<void> {
  const sorted = [...new Set(datasetIds)].sort();
  for (const id of sorted) await lockDatasetForWrite(client, id);
}
