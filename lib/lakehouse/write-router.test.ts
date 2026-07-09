// lib/lakehouse/write-router.test.ts
import { describe, it, expect } from 'vitest';
import { resolveDatasetRowSink, type SinkRouterDeps } from './write-router';
import type { SinkMode } from './port-registry';

const DS = '00000000-0000-0000-0000-000000000001';
const DS2 = '00000000-0000-0000-0000-000000000002';
const WS = '00000000-0000-0000-0000-0000000000ff';

interface TestFlag {
  mode: SinkMode;
  scope_workspace_id: string | null;
  scope_dataset_id: string | null;
}

const deps = (flags: TestFlag[]): SinkRouterDeps => ({
  loadFlags: async () => flags,
});

const global = (mode: SinkMode): TestFlag => ({
  mode,
  scope_workspace_id: null,
  scope_dataset_id: null,
});

const forDataset = (mode: SinkMode, datasetId: string): TestFlag => ({
  mode,
  scope_workspace_id: null,
  scope_dataset_id: datasetId,
});

const forWorkspace = (mode: SinkMode, workspaceId: string): TestFlag => ({
  mode,
  scope_workspace_id: workspaceId,
  scope_dataset_id: null,
});

describe('resolveDatasetRowSink', () => {
  it('throws on an unregistered writer', async () => {
    await expect(
      resolveDatasetRowSink('nope.nope', DS, {}, deps([])),
    ).rejects.toThrow(/unknown writerId/);
  });

  it('default (no flags) on a pg-default writer → pg / postgres sink', async () => {
    // ingest.stream stays pg (defaultMode + maxMode 'pg'); with no flag it resolves to
    // the compile-time pg default. (sync.full's default was bumped to iceberg_native in
    // the Fase-4 "R2 by default" change — covered by the explicit-flag test below.)
    const sink = await resolveDatasetRowSink('ingest.stream', DS, {}, deps([]));
    expect(sink.mode).toBe('pg');
    expect(sink.sink).toBe('postgres');
    expect(sink.reason).toBe('mode=pg');
    await expect(sink.run({ postgres: async () => 'PG' })).resolves.toBe('PG');
  });

  it('iceberg_native flag on an oleada-1 writer → iceberg sink', async () => {
    const sink = await resolveDatasetRowSink(
      'sync.full',
      DS,
      {},
      deps([global('iceberg_native')]),
    );
    expect(sink.mode).toBe('iceberg_native');
    expect(sink.sink).toBe('iceberg');
    expect(sink.clamped).toBe(false);
    await expect(
      sink.run({ postgres: async () => 'PG', iceberg: async () => 'ICE' }),
    ).resolves.toBe('ICE');
  });

  it('iceberg sink with NO iceberg executor → throws (no PG fallback)', async () => {
    const sink = await resolveDatasetRowSink(
      'ingest.api',
      DS,
      {},
      deps([global('iceberg_native')]),
    );
    expect(sink.sink).toBe('iceberg');
    await expect(sink.run({ postgres: async () => 'PG' })).rejects.toThrow(
      /no iceberg executor/,
    );
  });

  it('iceberg write error does NOT fall back to Postgres — it rethrows', async () => {
    const sink = await resolveDatasetRowSink(
      'sync.full',
      DS,
      {},
      deps([global('iceberg_native')]),
    );
    let pgCalled = false;
    await expect(
      sink.run({
        postgres: async () => {
          pgCalled = true;
          return 'PG';
        },
        iceberg: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow(/boom/);
    expect(pgCalled).toBe(false);
  });

  it('a pg-ceiling writer is CLAMPED to pg even when flagged iceberg_native', async () => {
    // ingest.stream keeps maxMode='pg' (its open/write/commit protocol has no clean
    // Iceberg mapping — deferred to Karma), so an iceberg_native flag is clamped down to
    // the ceiling. (sync.append's ceiling was raised to iceberg_native, so it no longer
    // clamps — see the cdc.append test below for a raised-ceiling writer.)
    const sink = await resolveDatasetRowSink(
      'ingest.stream',
      DS,
      {},
      deps([global('iceberg_native')]),
    );
    expect(sink.requestedMode).toBe('iceberg_native');
    expect(sink.mode).toBe('pg');
    expect(sink.sink).toBe('postgres');
    expect(sink.clamped).toBe(true);
    expect(sink.reason).toMatch(/clamped iceberg_native→pg/);
  });

  it('cdc.append resolves iceberg_native when flagged (oleada-2 ceiling)', async () => {
    // The "Stage 0c oleada 2" commit built the iceberg append path for CDC
    // (writer.write_append), raising cdc.append's ceiling to iceberg_native — so a
    // flag is honoured, not clamped.
    const sink = await resolveDatasetRowSink(
      'cdc.append',
      DS,
      {},
      deps([global('iceberg_native')]),
    );
    expect(sink.mode).toBe('iceberg_native');
    expect(sink.sink).toBe('iceberg');
    expect(sink.clamped).toBe(false);
  });

  it('dual resolves to a postgres sink (P1 — synchronous dual is P3)', async () => {
    const sink = await resolveDatasetRowSink(
      'sync.full',
      DS,
      {},
      deps([global('dual')]),
    );
    expect(sink.mode).toBe('dual');
    expect(sink.sink).toBe('postgres');
    expect(sink.reason).toBe('dual→pg-authoritative');
    await expect(sink.run({ postgres: async () => 'PG' })).resolves.toBe('PG');
  });

  it('scope precedence: dataset > workspace > global', async () => {
    const flags = [
      global('pg'),
      forWorkspace('dual', WS),
      forDataset('iceberg_native', DS),
    ];
    // dataset-scoped wins for DS
    const a = await resolveDatasetRowSink('sync.full', DS, { workspaceId: WS }, deps(flags));
    expect(a.mode).toBe('iceberg_native');
    // workspace-scoped wins for a different dataset in the same workspace
    const b = await resolveDatasetRowSink('sync.full', DS2, { workspaceId: WS }, deps(flags));
    expect(b.mode).toBe('dual');
    // global wins with no workspace
    const c = await resolveDatasetRowSink('sync.full', DS2, {}, deps(flags));
    expect(c.mode).toBe('pg');
  });
});
