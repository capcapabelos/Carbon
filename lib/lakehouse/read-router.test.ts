// lib/lakehouse/read-router.test.ts
import { describe, it, expect } from 'vitest';
import { resolveDatasetRowSource, type RouterDeps } from './read-router';
import type { ReadMode } from './port-registry';
import type { IcebergFreshness } from './freshness';

const DS = '00000000-0000-0000-0000-000000000001';
const WS = '00000000-0000-0000-0000-0000000000ff';

const fresh = (o: Partial<IcebergFreshness> = {}): IcebergFreshness => ({
  datasetId: DS,
  caughtUp: false,
  hasSucceededSnapshot: false,
  latestCommittedTxn: null,
  latestSucceededSnapshotId: null,
  committedAt: null,
  ...o,
});

interface TestFlag {
  mode: ReadMode;
  scope_workspace_id: string | null;
  scope_dataset_id: string | null;
}

const deps = (flags: TestFlag[], freshness: IcebergFreshness): RouterDeps => ({
  loadFlags: async () => flags,
  getFreshness: async () => freshness,
});

const global = (mode: ReadMode): TestFlag => ({
  mode,
  scope_workspace_id: null,
  scope_dataset_id: null,
});

const forDataset = (mode: ReadMode, datasetId: string): TestFlag => ({
  mode,
  scope_workspace_id: null,
  scope_dataset_id: datasetId,
});

const forWorkspace = (mode: ReadMode, workspaceId: string): TestFlag => ({
  mode,
  scope_workspace_id: workspaceId,
  scope_dataset_id: null,
});

describe('resolveDatasetRowSource', () => {
  it('throws on an unregistered reader', async () => {
    await expect(resolveDatasetRowSource('nope.nope', DS, {}, deps([], fresh()))).rejects.toThrow(
      /unknown readerId/,
    );
  });

  it('mode=off → Postgres regardless of freshness', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([], fresh({ caughtUp: true, hasSucceededSnapshot: true })),
    );
    expect(src.source).toBe('postgres');
    expect(src.mode).toBe('off');
    expect(src.reason).toBe('mode=off');
    await expect(src.run({ postgres: async () => 'PG' })).resolves.toBe('PG');
  });

  it('EVENTUAL + iceberg mode + a snapshot exists → Iceberg', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([global('iceberg')], fresh({ hasSucceededSnapshot: true, caughtUp: false })),
    );
    expect(src.freshness).toBe('EVENTUAL');
    expect(src.source).toBe('iceberg');
  });

  it('EVENTUAL + iceberg mode + NO snapshot → Postgres', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([global('iceberg')], fresh({ hasSucceededSnapshot: false })),
    );
    expect(src.source).toBe('postgres');
    expect(src.reason).toBe('no-succeeded-snapshot→pg');
  });

  it('STRICT + iceberg mode + not caught up → Postgres', async () => {
    const src = await resolveDatasetRowSource(
      'datasets.browse',
      DS,
      {},
      deps([global('iceberg')], fresh({ caughtUp: false, hasSucceededSnapshot: true })),
    );
    expect(src.freshness).toBe('STRICT');
    expect(src.source).toBe('postgres');
    expect(src.reason).toBe('strict-not-caught-up→pg');
  });

  it('STRICT + iceberg mode + caught up → Iceberg', async () => {
    const src = await resolveDatasetRowSource(
      'datasets.browse',
      DS,
      {},
      deps([global('iceberg')], fresh({ caughtUp: true, hasSucceededSnapshot: true, latestSucceededSnapshotId: 42 })),
    );
    expect(src.source).toBe('iceberg');
    expect(src.icebergSnapshotId).toBe(42);
  });

  it('most specific scope wins: dataset override beats global', async () => {
    const flags = [global('off'), forDataset('iceberg', DS)];
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps(flags, fresh({ hasSucceededSnapshot: true })),
    );
    expect(src.mode).toBe('iceberg');
    expect(src.source).toBe('iceberg');
  });

  it('workspace override beats global, loses to dataset', async () => {
    const flags = [global('off'), forWorkspace('iceberg', WS)];
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      { workspaceId: WS },
      deps(flags, fresh({ hasSucceededSnapshot: true })),
    );
    expect(src.mode).toBe('iceberg');
  });

  it('run(): iceberg mode falls back to Postgres when the Iceberg read throws', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([global('iceberg')], fresh({ hasSucceededSnapshot: true })),
    );
    expect(src.source).toBe('iceberg');
    const out = await src.run({
      postgres: async () => 'PG',
      iceberg: async () => {
        throw new Error('boom');
      },
    });
    expect(out).toBe('PG');
  });

  it('run(): iceberg_only with no iceberg executor throws (no silent PG fallback)', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([global('iceberg_only')], fresh({ hasSucceededSnapshot: true })),
    );
    expect(src.source).toBe('iceberg');
    await expect(src.run({ postgres: async () => 'PG' })).rejects.toThrow(/iceberg_only/);
  });

  it('run(): iceberg mode serves Iceberg when it succeeds', async () => {
    const src = await resolveDatasetRowSource(
      'sdk.rows',
      DS,
      {},
      deps([global('iceberg')], fresh({ hasSucceededSnapshot: true })),
    );
    const out = await src.run({ postgres: async () => 'PG', iceberg: async () => 'ICE' });
    expect(out).toBe('ICE');
  });

  it('fails safe to Postgres when the freshness oracle errors', async () => {
    const src = await resolveDatasetRowSource('datasets.browse', DS, {}, {
      loadFlags: async () => [global('iceberg')],
      getFreshness: async () => {
        throw new Error('db down');
      },
    });
    expect(src.source).toBe('postgres');
    expect(src.reason).toMatch(/freshness-error/);
  });
});
