// lib/workers/polling/fanout-orchestrator.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the network client — the orchestrator's job is coordination, not HTTP.
vi.mock('@/lib/lakehouse/fanout-client', () => ({
  initLakehouseTable: vi.fn(),
  stageLakehouseParquet: vi.fn(),
  commitLakehouseFiles: vi.fn(),
}));

import {
  commitLakehouseFiles,
  initLakehouseTable,
  stageLakehouseParquet,
} from '@/lib/lakehouse/fanout-client';
import { runPartitionedSync, type PartitionStreamSource } from './fanout-orchestrator';
import {
  PARTITION_ROW_INDEX_STRIDE,
  planNumericPartitions,
  type PartitionPlan,
} from './partition-plan';

const FIELDS = [{ name: 'id', type: 'long', nullable: true }];

function planOf(n: number): PartitionPlan {
  return {
    cursorColumn: 'id',
    strategy: 'sequence',
    partitions: planNumericPartitions('id', 1, 1000, n)!,
  };
}

/** A source that yields `rowsPerPartition` synthetic rows per range, recording the
 *  StreamRowsConfig it was asked for (to assert the partition bounds). */
function fakeSource(rowsPerPartition: number) {
  const calls: Array<{ lo: unknown; hi: unknown }> = [];
  const source: PartitionStreamSource = {
    async *streamRows(config) {
      calls.push({ lo: config.partitionLo, hi: config.partitionHi });
      yield {
        rows: Array.from({ length: rowsPerPartition }, (_, i) => ({ id: i })),
        lastValue: null,
      };
    },
  };
  return { source, calls };
}

beforeEach(() => {
  vi.mocked(initLakehouseTable).mockReset();
  vi.mocked(stageLakehouseParquet).mockReset();
  vi.mocked(commitLakehouseFiles).mockReset();

  vi.mocked(initLakehouseTable).mockResolvedValue({
    identifier: 'datasets.ds_x',
    location: 's3://wh/datasets/ds_x',
    startOffset: 0,
  });
  // stage: count the rows it was handed, path keyed by the reserved base.
  vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows, opts) => {
    let n = 0;
    for await (const _row of rows) n += 1;
    const base = opts?.rowIndexBase ?? 0;
    return {
      paths: [`s3://wh/data/p${base}.parquet`],
      rows: n,
      sizeBytes: n * 10,
      rowIndexStart: base,
      rowIndexEnd: base + n,
    };
  });
  vi.mocked(commitLakehouseFiles).mockImplementation(async (_ds, opts) => ({
    identifier: 'datasets.ds_x',
    rows: opts.expectedTotal,
    snapshotId: 1,
    location: 's3://wh/datasets/ds_x',
    sizeBytes: opts.sizeBytes ?? 0,
  }));
});

describe('runPartitionedSync', () => {
  it('inits once, stages every partition with a disjoint reserved base, commits once', async () => {
    const plan = planOf(4);
    const { source, calls } = fakeSource(5);

    const result = await runPartitionedSync(source, {
      datasetId: 'x',
      fields: FIELDS,
      plan,
      tableName: 't',
      batchSize: 500,
      concurrency: 4,
    });

    // init exactly once, as a fresh replace.
    expect(initLakehouseTable).toHaveBeenCalledTimes(1);
    expect(vi.mocked(initLakehouseTable).mock.calls[0][2]).toMatchObject({ writeMode: 'replace' });

    // one stage per partition, each with rowIndexBase = startOffset(0) + i*stride.
    expect(stageLakehouseParquet).toHaveBeenCalledTimes(4);
    const bases = vi
      .mocked(stageLakehouseParquet)
      .mock.calls.map((c) => c[3]!.rowIndexBase)
      .sort((a, b) => (a as number) - (b as number));
    expect(bases).toEqual([
      0,
      PARTITION_ROW_INDEX_STRIDE,
      2 * PARTITION_ROW_INDEX_STRIDE,
      3 * PARTITION_ROW_INDEX_STRIDE,
    ]);

    // the source was asked for exactly the plan's ranges (order-independent).
    const asked = calls.map((c) => `${c.lo}..${c.hi}`).sort();
    const expected = plan.partitions.map((p) => `${p.lo}..${p.hi}`).sort();
    expect(asked).toEqual(expected);

    // ONE commit, all files, expected_total = every partition's rows.
    expect(commitLakehouseFiles).toHaveBeenCalledTimes(1);
    const commitArg = vi.mocked(commitLakehouseFiles).mock.calls[0][1];
    expect(commitArg.paths).toHaveLength(4);
    expect(commitArg.expectedTotal).toBe(20); // 4 partitions × 5 rows
    expect(result.totalRows).toBe(20);
    expect(result.commit.snapshotId).toBe(1);
  });

  it('adds the table start offset to every reserved base (append mode)', async () => {
    vi.mocked(initLakehouseTable).mockResolvedValue({
      identifier: 'datasets.ds_x',
      location: 's3://wh/datasets/ds_x',
      startOffset: 100,
    });
    const plan = planOf(2);
    const { source } = fakeSource(3);

    const result = await runPartitionedSync(source, {
      datasetId: 'x',
      fields: FIELDS,
      plan,
      tableName: 't',
      batchSize: 500,
      concurrency: 2,
      writeMode: 'append',
    });

    const bases = vi
      .mocked(stageLakehouseParquet)
      .mock.calls.map((c) => c[3]!.rowIndexBase)
      .sort((a, b) => (a as number) - (b as number));
    expect(bases).toEqual([100, 100 + PARTITION_ROW_INDEX_STRIDE]);
    // expected_total = offset + all staged rows.
    expect(vi.mocked(commitLakehouseFiles).mock.calls[0][1].expectedTotal).toBe(106);
    expect(result.totalRows).toBe(6);
  });

  it('aborts (no commit) when a partition exhausts its retries', async () => {
    vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows, opts) => {
      for await (const _row of rows) { /* drain */ }
      if (opts?.rowIndexBase === PARTITION_ROW_INDEX_STRIDE) throw new Error('503 admission');
      return {
        paths: ['p'],
        rows: 1,
        sizeBytes: 1,
        rowIndexStart: opts?.rowIndexBase ?? 0,
        rowIndexEnd: (opts?.rowIndexBase ?? 0) + 1,
      };
    });

    await expect(
      runPartitionedSync(fakeSource(1).source, {
        datasetId: 'x',
        fields: FIELDS,
        plan: planOf(3),
        tableName: 't',
        batchSize: 500,
        concurrency: 3,
        maxAttemptsPerPartition: 2,
        retryBaseDelayMs: 1,
      }),
    ).rejects.toThrow(/partition 1 failed after 2 attempt/);

    expect(commitLakehouseFiles).not.toHaveBeenCalled();
  });

  it('retries a transient partition failure and still commits', async () => {
    const attempts: Record<number, number> = {};
    vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows, opts) => {
      for await (const _row of rows) { /* drain */ }
      const base = opts?.rowIndexBase ?? 0;
      attempts[base] = (attempts[base] ?? 0) + 1;
      // The second partition fails twice, then succeeds on the 3rd attempt.
      if (base === PARTITION_ROW_INDEX_STRIDE && attempts[base] < 3) {
        throw new Error('transient blip');
      }
      return {
        paths: [`p${base}`],
        rows: 1,
        sizeBytes: 1,
        rowIndexStart: base,
        rowIndexEnd: base + 1,
      };
    });

    const result = await runPartitionedSync(fakeSource(1).source, {
      datasetId: 'x',
      fields: FIELDS,
      plan: planOf(2),
      tableName: 't',
      batchSize: 500,
      concurrency: 2,
      maxAttemptsPerPartition: 3,
      retryBaseDelayMs: 1,
    });

    expect(attempts[PARTITION_ROW_INDEX_STRIDE]).toBe(3); // retried until success
    expect(commitLakehouseFiles).toHaveBeenCalledTimes(1);
    expect(result.totalRows).toBe(2);
  });

  it('fires the manifest hooks (onInit + onPartitionStaged per partition)', async () => {
    const onInit = vi.fn();
    const onPartitionStaged = vi.fn();
    await runPartitionedSync(
      fakeSource(2).source,
      { datasetId: 'x', fields: FIELDS, plan: planOf(3), tableName: 't', batchSize: 500, concurrency: 1 },
      { onInit, onPartitionStaged },
    );
    expect(onInit).toHaveBeenCalledTimes(1);
    expect(onPartitionStaged).toHaveBeenCalledTimes(3);
  });
});
