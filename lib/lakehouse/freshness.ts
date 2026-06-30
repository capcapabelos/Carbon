// lib/lakehouse/freshness.ts
//
// The Stage 0b freshness oracle (doc 02 §3.2). Answers, per dataset, "has the
// Iceberg lakehouse caught up to the latest committed Postgres state?" so the
// read-router can let a read-your-writes (STRICT) reader touch Iceberg safely
// under Stage 0a's ~1-min sync lag — or fall back to Postgres.
//
// The logic lives in SQL (public.iceberg_freshness, migration 20261225) so it is
// the single source of truth and directly testable via psql. This module is a
// thin typed wrapper over the RPC.
//
// CORRECTED oracle: do NOT key on datasets.current_transaction_id (written only
// by SDK/branch RPCs, never by ingest/pipeline — it would pin STRICT readers to
// PG forever for the majority of datasets). The SQL function compares the latest
// succeeded sync txn against MAX(dataset_transactions_all committed), the same
// union the poller follows — writer-agnostic.

export interface IcebergFreshness {
  datasetId: string;
  /** A succeeded sync exists for the LATEST committed ledger txn → STRICT readers
   *  may serve Iceberg. */
  caughtUp: boolean;
  /** Any succeeded snapshot exists → EVENTUAL readers may serve Iceberg. */
  hasSucceededSnapshot: boolean;
  latestCommittedTxn: string | null;
  latestSucceededSnapshotId: number | null;
  committedAt: string | null;
}

const notFresh = (datasetId: string): IcebergFreshness => ({
  datasetId,
  caughtUp: false,
  hasSucceededSnapshot: false,
  latestCommittedTxn: null,
  latestSucceededSnapshotId: null,
  committedAt: null,
});

interface FreshnessRow {
  caught_up: boolean;
  has_succeeded_snapshot: boolean;
  latest_committed_txn: string | null;
  latest_succeeded_snapshot_id: number | string | null;
  committed_at: string | null;
}

/**
 * Resolve the lakehouse freshness for a dataset. Throws on RPC error — the
 * read-router catches and fails safe to Postgres.
 *
 * The Supabase client is imported lazily so this module (and the read-router)
 * can be imported in unit tests without the Supabase env vars present.
 */
export async function icebergFreshness(datasetId: string): Promise<IcebergFreshness> {
  const mod = await import('@/lib/db/client');
  const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;

  const { data, error } = await supabaseAdmin.rpc('iceberg_freshness', {
    p_dataset_id: datasetId,
  });
  if (error) {
    throw new Error(`iceberg_freshness(${datasetId}) failed: ${error.message}`);
  }

  const row: FreshnessRow | undefined = Array.isArray(data) ? data[0] : data;
  if (!row) return notFresh(datasetId);

  return {
    datasetId,
    caughtUp: !!row.caught_up,
    hasSucceededSnapshot: !!row.has_succeeded_snapshot,
    latestCommittedTxn: row.latest_committed_txn ?? null,
    latestSucceededSnapshotId:
      row.latest_succeeded_snapshot_id != null ? Number(row.latest_succeeded_snapshot_id) : null,
    committedAt: row.committed_at ?? null,
  };
}

/**
 * Stage 1 · Fase 2 (WS4) capability gate: does the dataset's LATEST succeeded
 * Iceberg snapshot carry the reserved identity columns (__row_index / __row_id)?
 *
 * Identity-needing readers (keyset pagination, id resolution — objects.sync and
 * the STRICT interactive readers) must consult this before serving from Iceberg:
 * an identity-less (pre-Fase-2, not-yet-backfilled) table cannot answer ordered /
 * keyset / id reads, so those readers stay on Postgres until the dataset is
 * re-snapshotted with identity (scripts/backfill-iceberg.ts --identity).
 *
 * Fails SAFE: any error → false (→ Postgres), like the freshness oracle.
 */
export async function icebergIdentityReady(datasetId: string): Promise<boolean> {
  try {
    const mod = await import('@/lib/db/client');
    const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;
    const { data, error } = await supabaseAdmin
      .from('iceberg_sync_log')
      .select('has_identity')
      .eq('dataset_id', datasetId)
      .eq('status', 'succeeded')
      .order('finished_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (error) return false;
    return data?.has_identity === true;
  } catch {
    return false;
  }
}
