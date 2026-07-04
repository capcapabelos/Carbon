// __tests__/append-new.behavior.test.ts
// ═══════════════════════════════════════════════════════════════════
// Real-PG behavior tests for append_new. Verifies that PG actually:
//   • filters source rows whose PK exists in the target (NOT EXISTS
//     + IS NOT DISTINCT FROM anti-join)
//   • appends survivors with row_index = MAX(existing) + row_number()
//   • leaves previous target rows completely untouched (no value
//     refresh, no row deletion)
//   • reports `rowsSkipped` as the difference between source_count
//     and inserted_count
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apply } from '../append-new';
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

describe('append_new behavior (pglite)', () => {
  it('skips colliding PKs and appends only new rows with continued row_index', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'B', value: 'bb' },  // collides — skipped
      { id: 'C', value: 'cc' },  // new — appended
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(3);

    // Previous rows untouched (B still 'b', not 'bb')
    const byId = Object.fromEntries(rows.map((r) => [r.data.id as string, r.data.value]));
    expect(byId).toEqual({ A: 'a', B: 'b', C: 'cc' });

    // Continued row_index: previous max was 1, C lands at 2
    const cRow = rows.find((r) => r.data.id === 'C')!;
    expect(cRow.row_index).toBe(2);

    // Telemetry: 2 source rows, 1 inserted → 1 skipped
    expect(result).toEqual({ rowsWritten: 1, rowsSkipped: 1, rowsPreserved: 0 });
  });

  it('empty target: appends every source row starting at row_index 0', async () => {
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

  it('all source PKs collide: zero inserts, target unchanged', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
      { id: 'B', value: 'b' },
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: 'A', value: 'A-NEW' },
      { id: 'B', value: 'B-NEW' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(2);
    const byId = Object.fromEntries(rows.map((r) => [r.data.id as string, r.data.value]));
    // Original values untouched — append_new NEVER refreshes.
    expect(byId).toEqual({ A: 'a', B: 'b' });
    expect(result).toEqual({ rowsWritten: 0, rowsSkipped: 2, rowsPreserved: 0 });
  });

  it('empty source: no-op, target unchanged', async () => {
    await fx.seedRows(TARGET_DS_ID, [
      { id: 'A', value: 'a' },
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(1);
    expect(result).toEqual({ rowsWritten: 0, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('NULL-safe match: rows with NULL PKs collide via IS NOT DISTINCT FROM', async () => {
    // Both target and source carry a NULL-id row. Under plain `=`,
    // NULL != NULL — the strategy would insert a duplicate. Under
    // IS NOT DISTINCT FROM (NULL-safe), they're "equal" so the new
    // NULL row gets skipped.
    await fx.seedRows(TARGET_DS_ID, [
      { id: null, value: 'previous-null' },
      { id: 'A',  value: 'a' },
    ]);
    await fx.seedRows(SOURCE_DS_ID, [
      { id: null, value: 'new-null' },     // collides — skipped
      { id: 'B',  value: 'b' },             // new — appended
    ]);

    const result = await apply(buildCtx());

    const rows = await fx.dumpRows(TARGET_DS_ID);
    expect(rows).toHaveLength(3);
    // Original NULL row preserved with its original value
    const nullRow = rows.find((r) => r.data.id === null);
    expect(nullRow?.data.value).toBe('previous-null');
    expect(result.rowsWritten).toBe(1);
    expect(result.rowsSkipped).toBe(1);
  });
});
