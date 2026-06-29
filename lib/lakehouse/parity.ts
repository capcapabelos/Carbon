// lib/lakehouse/parity.ts
//
// Records Postgres-vs-Iceberg parity samples (Stage 0b · P2) into
// lakehouse_read_parity — the evidence a reader graduates shadow→iceberg on.
// Stage 0a supports only COUNT-level parity (the writer discards row_index, so
// there is no key to order/checksum on); keyset/typed unlock in Phase 4.
//
// Parity is collected by the canary (scripts/lakehouse-canary.ts) at the dataset
// level on a schedule, NOT per-request — that keeps it off every reader's hot
// path while still giving sustained evidence per dataset.

export type ParityLevel = 'count' | 'keyset' | 'typed';

export interface ParitySample {
  readerId: string;
  datasetId: string;
  matched: boolean;
  level?: ParityLevel;
  pgRows?: number | null;
  icebergRows?: number | null;
  pgTxn?: string | null;
  icebergSnapshotId?: number | null;
  diffSummary?: Record<string, unknown> | null;
}

interface ParityRow {
  reader_id: string;
  dataset_id: string;
  matched: boolean;
  level: ParityLevel;
  pg_rows: number | null;
  iceberg_rows: number | null;
  pg_txn: string | null;
  iceberg_snapshot_id: number | null;
  diff_summary: Record<string, unknown> | null;
}

export interface ParityDeps {
  insert?: (row: ParityRow) => Promise<void>;
}

/** Map a sample to the lakehouse_read_parity row shape. */
export function toParityRow(s: ParitySample): ParityRow {
  return {
    reader_id: s.readerId,
    dataset_id: s.datasetId,
    matched: s.matched,
    level: s.level ?? 'count',
    pg_rows: s.pgRows ?? null,
    iceberg_rows: s.icebergRows ?? null,
    pg_txn: s.pgTxn ?? null,
    iceberg_snapshot_id: s.icebergSnapshotId ?? null,
    diff_summary: s.diffSummary ?? null,
  };
}

async function defaultInsert(row: ParityRow): Promise<void> {
  // Lazy import so this module is unit-testable without Supabase env vars.
  const mod = await import('@/lib/db/client');
  const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;
  const { error } = await supabaseAdmin.from('lakehouse_read_parity').insert(row);
  if (error) throw new Error(`recordParity insert failed: ${error.message}`);
}

export async function recordParity(sample: ParitySample, deps: ParityDeps = {}): Promise<void> {
  const insert = deps.insert ?? defaultInsert;
  await insert(toParityRow(sample));
}
