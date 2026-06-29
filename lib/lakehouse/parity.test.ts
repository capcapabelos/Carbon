// lib/lakehouse/parity.test.ts
import { describe, it, expect } from 'vitest';
import { toParityRow, recordParity, type ParitySample } from './parity';

const base: ParitySample = {
  readerId: 'canary',
  datasetId: '00000000-0000-0000-0000-000000000001',
  matched: true,
};

describe('toParityRow', () => {
  it('maps a full sample to the row shape with defaults', () => {
    expect(toParityRow(base)).toEqual({
      reader_id: 'canary',
      dataset_id: '00000000-0000-0000-0000-000000000001',
      matched: true,
      level: 'count',
      pg_rows: null,
      iceberg_rows: null,
      pg_txn: null,
      iceberg_snapshot_id: null,
      diff_summary: null,
    });
  });

  it('carries explicit fields through', () => {
    const row = toParityRow({
      ...base,
      matched: false,
      level: 'keyset',
      pgRows: 100,
      icebergRows: 98,
      pgTxn: 'txn-1',
      icebergSnapshotId: 42,
      diffSummary: { caughtUp: false },
    });
    expect(row.matched).toBe(false);
    expect(row.level).toBe('keyset');
    expect(row.pg_rows).toBe(100);
    expect(row.iceberg_rows).toBe(98);
    expect(row.pg_txn).toBe('txn-1');
    expect(row.iceberg_snapshot_id).toBe(42);
    expect(row.diff_summary).toEqual({ caughtUp: false });
  });
});

describe('recordParity', () => {
  it('inserts the mapped row through the injected inserter', async () => {
    const captured: unknown[] = [];
    await recordParity(
      { ...base, pgRows: 5, icebergRows: 5 },
      { insert: async (row) => void captured.push(row) },
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      reader_id: 'canary',
      matched: true,
      level: 'count',
      pg_rows: 5,
      iceberg_rows: 5,
    });
  });

  it('propagates an inserter failure', async () => {
    await expect(
      recordParity(base, {
        insert: async () => {
          throw new Error('db down');
        },
      }),
    ).rejects.toThrow(/db down/);
  });
});
