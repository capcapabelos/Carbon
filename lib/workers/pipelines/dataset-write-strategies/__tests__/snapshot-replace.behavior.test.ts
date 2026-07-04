// __tests__/snapshot-replace.behavior.test.ts
// ═══════════════════════════════════════════════════════════════════
// Real-PG behavior tests for snapshot_replace. Runs the strategy's
// SQL against an in-memory PG (pglite) so we validate the MERGE
// semantics end-to-end — not just that the right query string was
// composed, but that PG actually:
//   • dedupes intra-source duplicates via DISTINCT ON
//   • orders by `__src_row_index__ DESC` so last-wins beats first
//   • preserves previous target rows whose PK isn't in the new
//     deduped set via the NOT EXISTS anti-join
//   • atomically swaps DELETE + INSERT in one statement via the
//     data-modifying CTE
//   • assigns sequential row_indexes starting at 0
//
// Phase C asserted the SQL strings; Phase D asserts what PG does
// with them. Tests are intentionally small (3-row scenarios) so a
// failure is grep-able in the assertion output.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apply } from '../snapshot-replace';
import type { DatasetOutputNodeSpec } from '../../dataset-output-materialiser';
import { createPgFixture, type PgFixture, SOURCE_DS_ID, TARGET_DS_ID, TXN_ID } from './pg-fixture';

const upstreamSchema = [
  { name: 'id',    type: 'String', nullable: false },
  { name: 'value', type: 'String', nullable: true  },
];
const outputSchema = upstreamSchema;
const output: DatasetOutputNodeSpec = {
  outputId: 'out-1',
  name: 'test output',
  sourceDatasetId: SOURCE_DS_ID,
};

let fx: PgFixture;
beforeEach(async () => { fx = await createPgFixture(); });
afterEach(async () => { await fx.close(); });

function buildCtx() {
  return {
    client: fx.client,
    targetDatasetId: TARGET_DS_ID,
    sourceDatasetId: SOURCE_DS_ID,
    sourceTable: 'dataset_rows',
    primaryKeys: ['id'],
    transactionId: TXN_ID,
    upstreamSchema,
    outputSchema,
    output,
  };
}

describe('snapshot_replace behavior (pglite)', () => {
  it('merges by PK: new wins on collision, preserves uncollided previous rows', async () => {
    // Previous output: A,a / B,b / C,c
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
      { id: 'C', value: 'c' },
    ]);
    // New source: A,aa / B,bb / B,bbb — collides on A, B (intra-dup)
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'aa' },
      { id: 'B', value: 'bb' },
      { id: 'B', value: 'bbb' },
    ]);

    const result = await apply(buildCtx());

    // last-wins on intra-source dup: row_index 2 (bbb) beats row_index 1 (bb).
    // Preserves C from the previous target (not in new PKs).
    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(3);
    const byId = Object.fromEntries(rows.map((r) => [r.data.id as string, r.data.value]));
    expect(byId).toEqual({ A: 'aa', B: 'bbb', C: 'c' });

    // row_indexes are sequential starting at 0
    expect(rows.map((r) => r.row_index).sort()).toEqual([0, 1, 2]);

    // Telemetry: 3 source rows → 2 deduped (1 skipped via DISTINCT ON);
    // 1 previous row preserved (C); 3 rows written total (2 new + 1 old).
    expect(result.rowsWritten).toBe(3);
    expect(result.rowsSkipped).toBe(1);
    expect(result.rowsPreserved).toBe(1);
  });

  it('first deploy (empty target): inserts every deduped source row, preserves 0', async () => {
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'aa' },
      { id: 'B', value: 'bb' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('empty source: preserves every previous row (sensible no-op MERGE)', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
    ]);

    const result = await apply(buildCtx());

    // No new rows to merge, so the merge leaves the previous output
    // intact. The DELETE+INSERT cycle still runs (under-the-hood),
    // but every previous row resurfaces via the preserved branch.
    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    const ids = rows.map((r) => r.data.id).sort();
    expect(ids).toEqual(['A', 'B']);
    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 2 });
  });

  it('all source PKs collide: preserves 0, replaces every previous row', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'aa' },
      { id: 'B', value: 'bb' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    const byId = Object.fromEntries(rows.map((r) => [r.data.id as string, r.data.value]));
    expect(byId).toEqual({ A: 'aa', B: 'bb' });
    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('honours composite PK: dedupes by tuple (id, region)', async () => {
    const schemaWithRegion = [
      { name: 'id',     type: 'String', nullable: false },
      { name: 'region', type: 'String', nullable: false },
      { name: 'value',  type: 'String', nullable: true  },
    ];
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', region: 'EU', value: 'a-eu' },
      { id: 'A', region: 'US', value: 'a-us' },
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', region: 'EU', value: 'A-EU' },  // collides with EU only
    ]);

    const result = await apply({
      ...buildCtx(),
      primaryKeys: ['id', 'region'],
      upstreamSchema: schemaWithRegion,
      outputSchema: schemaWithRegion,
    });

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    const byKey = Object.fromEntries(
      rows.map((r) => [`${r.data.id}-${r.data.region}`, r.data.value]),
    );
    // EU got merged (new wins); US is preserved (no collision).
    expect(byKey).toEqual({ 'A-EU': 'A-EU', 'A-US': 'a-us' });
    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 1 });
  });
});
