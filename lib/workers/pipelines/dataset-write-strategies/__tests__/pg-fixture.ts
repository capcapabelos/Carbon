// lib/workers/pipelines/dataset-write-strategies/__tests__/pg-fixture.ts
// ═══════════════════════════════════════════════════════════════════
// In-memory Postgres fixture for the strategy behavior tests. Runs
// the real SQL the strategies emit against a real PG planner (via
// `@electric-sql/pglite` — PG compiled to WASM, no Docker, no
// external service), so the tests catch SQL bugs that the Phase C
// mock-based tests can't see.
//
// Provides:
//   • `createPgFixture()` — boots a fresh DB per test, bootstraps
//     the minimal `dataset_rows` schema the strategies depend on,
//     returns a `PoolClient`-shape adapter the strategies use
//     unchanged + seed/dump helpers + a `close()` for teardown.
//   • Test datasets are identified by `uuid` to match the real
//     schema's `dataset_id::uuid` casts in the strategy SQL.
//
// Scope: only the columns the strategies actually touch
// (`dataset_id`, `transaction_id`, `row_index`, `data`). The
// production `dataset_rows` carries more columns (id, created_at,
// updated_at, etc.) that the strategies don't reference, so we
// omit them — keeping the fixture schema minimal makes intent clear.
// ═══════════════════════════════════════════════════════════════════

import { PGlite } from '@electric-sql/pglite';
import type { PoolClient } from 'pg';

/** Minimal `dataset_rows` schema. PK matches the production
 *  `(dataset_id, row_index)` uniqueness so strategy SQL that relies
 *  on row_index being unique per dataset behaves identically. */
const DATASET_ROWS_SCHEMA = `
  CREATE TABLE dataset_rows (
    dataset_id uuid NOT NULL,
    transaction_id uuid,
    row_index integer NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (dataset_id, row_index)
  );
`;

export interface PgFixture {
  /** `PoolClient`-shape adapter the strategies call `.query` on. */
  client: PoolClient;
  /** Seed rows into a dataset. `rows[i]` lands at row_index `i`,
   *  serialised as JSONB. PK + non-PK columns alike go in `data`. */
  seedRows(datasetId: string, rows: Array<Record<string, unknown>>): Promise<void>;
  /** Read all rows for a dataset, ordered by row_index. Each entry
   *  carries the row_index alongside the JSONB so tests can assert
   *  both the contents AND the sequencing (important for append
   *  modes that offset by MAX(row_index)). */
  dumpRows(datasetId: string): Promise<Array<{ row_index: number; data: Record<string, unknown> }>>;
  /** Tear down the in-memory DB. Always call in afterEach. */
  close(): Promise<void>;
}

export async function createPgFixture(): Promise<PgFixture> {
  const db = new PGlite();
  await db.query(DATASET_ROWS_SCHEMA);

  // Adapter: pglite returns `{ rows, fields, affectedRows }`; the
  // `pg` PoolClient contract is `{ rows, rowCount, fields, … }`.
  // We map `affectedRows → rowCount` so the strategies (which read
  // `insertRes.rowCount ?? 0`) keep working unchanged.
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      const result = await db.query(sql, params ?? []);
      return {
        rows: result.rows,
        rowCount: result.affectedRows ?? result.rows.length,
        fields: [],
        command: '',
        oid: 0,
      };
    },
  } as unknown as PoolClient;

  return {
    client,
    async seedRows(datasetId, rows) {
      for (let i = 0; i < rows.length; i += 1) {
        await db.query(
          `INSERT INTO dataset_rows (dataset_id, row_index, data)
           VALUES ($1::uuid, $2::int, $3::jsonb)`,
          [datasetId, i, JSON.stringify(rows[i])],
        );
      }
    },
    async dumpRows(datasetId) {
      const result = await db.query<{ row_index: number; data: Record<string, unknown> }>(
        `SELECT row_index, data
         FROM dataset_rows
         WHERE dataset_id = $1::uuid
         ORDER BY row_index ASC`,
        [datasetId],
      );
      return result.rows;
    },
    async close() {
      await db.close();
    },
  };
}

// ── Deterministic UUIDs used across the behavior tests ────────────
// Tests use fixed UUIDs (rather than random) so assertion failures
// surface the test scenario in error messages cleanly, not a churn
// of "uuid-12345 vs uuid-67890". Two reserved scenarios are enough
// for source ↔ target setups.
export const SOURCE_DS_ID = '11111111-1111-1111-1111-111111111111';
export const TARGET_DS_ID = '22222222-2222-2222-2222-222222222222';
export const TXN_ID       = '00000000-0000-0000-0000-000000000001';
