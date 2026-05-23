// __tests__/default.behavior.test.ts
// ═══════════════════════════════════════════════════════════════════
// Real-PG behavior test for the `default` write mode. Until upstream
// transaction-type metadata lands, default is a permanent alias of
// snapshot_replace. This test runs the same canonical merge scenario
// (3-row previous + 3-row source with intra-dup) through BOTH the
// default and snapshot_replace strategies and asserts they produce
// byte-identical output rows + identical WriteResult counters.
//
// If a future PR forks default into its own implementation (e.g.
// when txn-type metadata lands and `default` becomes "auto-pick"),
// this test fails — surfacing the semantic shift before it ships
// to users.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultStrategy } from '../default';
import { snapshotReplaceStrategy } from '../snapshot-replace';
import type { DatasetOutputNodeSpec } from '../../dataset-output-materialiser';
import {
  createPgFixture,
  type PgFixture,
  SOURCE_DS_ID,
  TARGET_DS_ID,
  TXN_ID,
} from './pg-fixture';

const upstreamSchema = [
  { name: 'id',    type: 'String', nullable: false },
  { name: 'value', type: 'String', nullable: true  },
];
const output: DatasetOutputNodeSpec = {
  outputId: 'out-1',
  name: 'test output',
  sourceDatasetId: SOURCE_DS_ID,
};

let fx: PgFixture;
beforeEach(async () => { fx = await createPgFixture(); });
afterEach(async () => { await fx.close(); });

async function runOnceWith(strategy: { apply: (ctx: never) => Promise<unknown> }) {
  // Reset rows between runs so both strategies see the same input
  // state — the second run inherits whatever the first run wrote
  // otherwise, defeating the comparison.
  await fx.client.query(`DELETE FROM dataset_rows WHERE dataset_id = $1::uuid`, [TARGET_DS_ID]);
  await fx.client.query(`DELETE FROM dataset_rows WHERE dataset_id = $1::uuid`, [SOURCE_DS_ID]);

  await fx.seedRows(TARGET_DS_ID, [
    { id: 'A', value: 'a' },
    { id: 'B', value: 'b' },
    { id: 'C', value: 'c' },
  ]);
  await fx.seedRows(SOURCE_DS_ID, [
    { id: 'A', value: 'aa' },
    { id: 'B', value: 'bb' },
    { id: 'B', value: 'bbb' },
  ]);

  const result = await strategy.apply({
    client: fx.client,
    targetDatasetId: TARGET_DS_ID,
    sourceDatasetId: SOURCE_DS_ID,
    primaryKeys: ['id'],
    transactionId: TXN_ID,
    upstreamSchema,
    outputSchema: upstreamSchema,
    output,
  } as never);

  const rows = await fx.dumpRows(TARGET_DS_ID);
  return { result, rows };
}

describe('default behavior (pglite)', () => {
  it('produces byte-identical output to snapshot_replace for the canonical merge scenario', async () => {
    const defaultRun  = await runOnceWith(defaultStrategy);
    const snapshotRun = await runOnceWith(snapshotReplaceStrategy);

    // Same WriteResult counters
    expect(defaultRun.result).toEqual(snapshotRun.result);

    // Same rows (set comparison — order may vary because
    // `row_number() OVER ()` over a UNION ALL isn't strictly ordered).
    const defaultPairs = defaultRun.rows
      .map((r) => `${r.data.id}=${r.data.value}`)
      .sort();
    const snapshotPairs = snapshotRun.rows
      .map((r) => `${r.data.id}=${r.data.value}`)
      .sort();
    expect(defaultPairs).toEqual(snapshotPairs);
  });
});
