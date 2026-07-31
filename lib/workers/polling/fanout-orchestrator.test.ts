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
import { planNumericPartitions, type PartitionPlan } from './partition-plan';

// P·3 · Las particiones ya no llevan un `rowIndexBase` reservado, así que estos tests no
// pueden identificarlas por él. Se identifican por su LÍMITE DE CURSOR (`lo`), que es lo
// único que de verdad distingue una partición — y es estable entre reintentos.

const FIELDS = [{ name: 'id', type: 'long', nullable: true }];

function planOf(n: number): PartitionPlan {
  return {
    cursorColumn: 'id',
    strategy: 'sequence',
    partitions: planNumericPartitions('id', 1, 1000, n)!,
  };
}

/** A source that yields `rowsPerPartition` synthetic rows per range, recording the
 *  StreamRowsConfig it was asked for (to assert the partition bounds). Each row carries
 *  its partition's `lo` so the stage mock can tell partitions apart without a reserved
 *  identity base. */
function fakeSource(rowsPerPartition: number) {
  const calls: Array<{ lo: unknown; hi: unknown }> = [];
  const source: PartitionStreamSource = {
    async *streamRows(config) {
      calls.push({ lo: config.partitionLo, hi: config.partitionHi });
      yield {
        rows: Array.from({ length: rowsPerPartition }, (_, i) => ({ id: i, __lo: config.partitionLo })),
        lastValue: null,
      };
    },
  };
  return { source, calls };
}

/** Drain a staged stream, returning (row count, the partition's `lo` bound). */
async function drain(rows: AsyncIterable<Record<string, unknown>>): Promise<[number, unknown]> {
  let n = 0;
  let lo: unknown;
  for await (const r of rows) {
    if (n === 0) lo = r.__lo;
    n += 1;
  }
  return [n, lo];
}

beforeEach(() => {
  vi.mocked(initLakehouseTable).mockReset();
  vi.mocked(stageLakehouseParquet).mockReset();
  vi.mocked(commitLakehouseFiles).mockReset();

  vi.mocked(initLakehouseTable).mockResolvedValue({
    identifier: 'datasets.ds_x',
    location: 's3://wh/datasets/ds_x',
    existingRows: 0,
  });
  // stage: count the rows it was handed; the path is keyed by the partition's bound.
  vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows) => {
    const [n, lo] = await drain(rows);
    return { paths: [`s3://wh/data/p${lo}.parquet`], rows: n, sizeBytes: n * 10 };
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
  it('inits once, stages every partition, commits once', async () => {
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

    // one stage per partition, and NINGUNA lleva ya base de identidad reservada.
    expect(stageLakehouseParquet).toHaveBeenCalledTimes(4);
    for (const call of vi.mocked(stageLakehouseParquet).mock.calls) {
      expect(call[3] ?? {}).not.toHaveProperty('rowIndexBase');
    }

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

  // `existingRows` sobrevive a P·3 porque es un CONTEO, no una base de identidad: es lo
  // que hace que `expectedTotal` detecte una escritura parcial en el commit.
  it('cuenta las filas que la tabla ya tenía en el expectedTotal (append)', async () => {
    vi.mocked(initLakehouseTable).mockResolvedValue({
      identifier: 'datasets.ds_x',
      location: 's3://wh/datasets/ds_x',
      existingRows: 100,
    });
    const result = await runPartitionedSync(fakeSource(3).source, {
      datasetId: 'x',
      fields: FIELDS,
      plan: planOf(2),
      tableName: 't',
      batchSize: 500,
      concurrency: 2,
      writeMode: 'append',
    });

    // expected_total = filas existentes + todas las stageadas.
    expect(vi.mocked(commitLakehouseFiles).mock.calls[0][1].expectedTotal).toBe(106);
    expect(result.totalRows).toBe(6);
  });

  it('aborts (no commit) when a partition exhausts its retries', async () => {
    // planOf(3) sobre [1,1000] → starts 1/335/669, así que la partición 1 es la de lo=335.
    vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows) => {
      const [, lo] = await drain(rows);
      if (lo === 335) throw new Error('503 admission');
      return { paths: ['p'], rows: 1, sizeBytes: 1 };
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
    const attempts: Record<string, number> = {};
    // planOf(2) sobre [1,1000] → starts 1/501, así que la partición 1 es la de lo=501.
    vi.mocked(stageLakehouseParquet).mockImplementation(async (_ds, _fields, rows) => {
      const [, lo] = await drain(rows);
      const key = String(lo);
      attempts[key] = (attempts[key] ?? 0) + 1;
      // The second partition fails twice, then succeeds on the 3rd attempt.
      if (lo === 501 && attempts[key] < 3) throw new Error('transient blip');
      return { paths: [`p${key}`], rows: 1, sizeBytes: 1 };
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

    expect(attempts['501']).toBe(3); // retried until success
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
