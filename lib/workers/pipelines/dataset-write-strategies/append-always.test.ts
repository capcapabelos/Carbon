// lib/workers/pipelines/dataset-write-strategies/append-always.test.ts
// ═══════════════════════════════════════════════════════════════════
// Append-always strategy unit tests. Verifies SQL composition + the
// WriteResult mapping by mocking the PoolClient. Real semantic checks
// (does the SQL actually preserve previous rows?) belong in Phase D.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { apply, appendAlwaysStrategy } from './append-always';
import { makeMockClient, makeCtx } from './_test-helpers';

describe('append-always strategy', () => {
  it('issues a single INSERT-SELECT statement (no DELETE, no anti-join)', async () => {
    const handle = makeMockClient([{ rowCount: 3 }]);
    await apply(makeCtx({ client: handle.client }));

    expect(handle.calls).toHaveLength(1);
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('INSERT INTO dataset_rows');
    expect(sql).not.toContain('DELETE FROM dataset_rows');
    expect(sql).not.toContain('NOT EXISTS');
    expect(sql).not.toContain('DISTINCT ON');
  });

  it('offsets row_index by MAX(existing) so new rows continue the sequence', async () => {
    const handle = makeMockClient([{ rowCount: 2 }]);
    await apply(makeCtx({ client: handle.client }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('MAX(row_index)');
    expect(sql).toContain('COALESCE');
    expect(sql).toContain('row_number() OVER ()');
  });

  it('passes (sourceDatasetId, targetDatasetId, transactionId) as $1, $2, $3', async () => {
    const handle = makeMockClient([{ rowCount: 0 }]);
    await apply(makeCtx({
      client: handle.client,
      sourceDatasetId: 'SRC',
      targetDatasetId: 'TGT',
      transactionId:   'TXN',
    }));
    expect(handle.calls[0]!.params).toEqual(['SRC', 'TGT', 'TXN']);
  });

  it('returns rowsWritten = INSERT rowCount, rowsSkipped = 0, rowsPreserved = 0', async () => {
    const handle = makeMockClient([{ rowCount: 17 }]);
    const result = await apply(makeCtx({ client: handle.client }));
    expect(result).toEqual({ rowsWritten: 17, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('treats null rowCount as 0 (defensive for some pg drivers)', async () => {
    const handle = makeMockClient([{ rowCount: null as unknown as number }]);
    const result = await apply(makeCtx({ client: handle.client }));
    expect(result.rowsWritten).toBe(0);
  });

  it('exports the same apply function on the strategy object', () => {
    expect(appendAlwaysStrategy.apply).toBe(apply);
  });
});
