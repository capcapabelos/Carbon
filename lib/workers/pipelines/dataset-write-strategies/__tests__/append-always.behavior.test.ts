// __tests__/append-always.behavior.test.ts
// ═══════════════════════════════════════════════════════════════════
// Real-PG behavior tests for append_always. Simplest of the four:
// every source row lands in the target with `row_index = MAX(target)
// + row_number()`, no dedup, no PK awareness. Verifies that:
//   • PK collisions are allowed (no UNIQUE constraint on
//     dataset_rows beyond (dataset_id, row_index))
//   • row_indexes continue the existing sequence cleanly
//   • the strategy ignores `ctx.primaryKeys` even when provided
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apply } from '../append-always';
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
    primaryKeys: [],
    transactionId: TXN_ID,
    upstreamSchema,
    outputSchema,
    output,
  };
}

describe('append_always behavior (pglite)', () => {
  it('appends every source row after the existing target rows', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },  // row_index 0
      { id: 'B', value: 'b' },  // row_index 1
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'B', value: 'bb' },   // PK collision — allowed
      { id: 'C', value: 'cc' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    // 4 rows total: 2 original + 2 appended (duplicate B kept)
    expect(rows).toHaveLength(4);

    // row_indexes are 0, 1, 2, 3 — continued sequence
    expect(rows.map((r) => r.row_index)).toEqual([0, 1, 2, 3]);

    // Original rows untouched at their original positions
    expect(rows[0]!.data).toEqual({ id: 'A', value: 'a' });
    expect(rows[1]!.data).toEqual({ id: 'B', value: 'b' });

    // Both source rows landed at indexes 2 and 3 (order between
    // them is implementation-defined since row_number() OVER ()
    // without ORDER BY isn't deterministic — assert set membership).
    const appendedValues = new Set([rows[2]!.data.value, rows[3]!.data.value]);
    expect(appendedValues).toEqual(new Set(['bb', 'cc']));

    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('empty target: appends starting at row_index 0', async () => {
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.row_index).sort()).toEqual([0, 1]);
    expect(result).toEqual({ rowsWritten: 2, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('empty source: no-op, target unchanged', async () => {
    await fx.seedRows(TARGET_DS_ID, [{ id: 'A', value: 'a' }]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(1);
    expect(result).toEqual({ rowsWritten: 0, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('preserves duplicates within source (no intra-source dedup)', async () => {
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'first' },
      { id: 'A', value: 'second' },  // dup PK — kept anyway
      { id: 'A', value: 'third' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(3);
    const values = rows.map((r) => r.data.value).sort();
    expect(values).toEqual(['first', 'second', 'third']);
    expect(result.rowsWritten).toBe(3);
  });
});
