// lib/workers/pipelines/dataset-write-strategies/snapshot-replace.test.ts
// ═══════════════════════════════════════════════════════════════════
// Snapshot-replace strategy unit tests. The SQL is the most involved
// of the four — a CTE chain with last-wins dedup, anti-join for
// preservation, atomic DELETE+INSERT swap. We assert the structural
// invariants (keywords, tie-break ordering, helper-column stripping)
// + the stat-row mapping; semantic correctness is Phase D territory.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { apply, snapshotReplaceStrategy } from './snapshot-replace';
import { makeMockClient, makeCtx } from './_test-helpers';

const SCHEMA = [
  { name: 'id',     type: 'Integer', nullable: false },
  { name: 'name',   type: 'String',  nullable: true  },
  { name: 'region', type: 'String',  nullable: true  },
];

const ZERO_STATS = {
  rows: [{
    source_count: 0,
    new_count: 0,
    preserved_count: 0,
    inserted_count: 0,
  }],
};

describe('snapshot-replace strategy', () => {
  it('emits one CTE-chained statement with both DELETE and INSERT', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(handle.calls).toHaveLength(1);
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('DELETE FROM dataset_rows');
    expect(sql).toContain('INSERT INTO dataset_rows');
    expect(sql).toContain('__wipe__');
    expect(sql).toContain('__inserted__');
  });

  it('uses DISTINCT ON + ORDER BY pk, __src_row_index__ DESC for last-wins dedup', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('DISTINCT ON');
    expect(sql).toMatch(/ORDER BY[\s\S]+__src_row_index__"?\s+DESC/);
  });

  it('preserves previous target rows via NOT EXISTS anti-join (NULL-safe)', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('__preserved__');
    expect(sql).toContain('__preserved_candidates__');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('IS NOT DISTINCT FROM');
  });

  it('combines new + preserved via UNION ALL', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('__combined__');
    expect(sql).toContain('UNION ALL');
  });

  it('strips __src_row_index__ from the new-rows JSON payload', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain(`to_jsonb(__new_deduped__.*) - '__src_row_index__'`);
  });

  it('maps the stat row to the right WriteResult shape', async () => {
    const handle = makeMockClient([{
      rows: [{
        source_count: 10,
        new_count: 8,        // 2 intra-source duplicates dropped
        preserved_count: 5,
        inserted_count: 13,  // = new + preserved
      }],
    }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result).toEqual({
      rowsWritten: 13,
      rowsSkipped: 2,   // intra-source dedup count
      rowsPreserved: 5,
    });
  });

  it('clamps rowsSkipped to 0 when new_count exceeds source_count (defensive)', async () => {
    const handle = makeMockClient([{
      rows: [{
        source_count: 3,
        new_count: 5,
        preserved_count: 0,
        inserted_count: 5,
      }],
    }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result.rowsSkipped).toBe(0);
  });

  it('falls back to zero counts when stat query returns no rows', async () => {
    const handle = makeMockClient([{ rows: [] }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result).toEqual({ rowsWritten: 0, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('passes (sourceDatasetId, targetDatasetId, transactionId) as $1, $2, $3', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      sourceDatasetId: 'SRC',
      targetDatasetId: 'TGT',
      transactionId:   'TXN',
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(handle.calls[0]!.params).toEqual(['SRC', 'TGT', 'TXN']);
  });

  it('honours composite PK ordering in DISTINCT ON / ORDER BY', async () => {
    const handle = makeMockClient([ZERO_STATS]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['region', 'id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    // DISTINCT ON list mirrors the user's pick order
    expect(sql).toMatch(/DISTINCT ON \("region", "id"\)/);
  });

  it('exports the same apply function on the strategy object', () => {
    expect(snapshotReplaceStrategy.apply).toBe(apply);
  });
});
