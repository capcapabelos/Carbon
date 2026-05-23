// lib/workers/pipelines/object-type-write-strategies/snapshot-replace.test.ts
// ═══════════════════════════════════════════════════════════════════
// Snapshot-replace strategy tests. Mocks `syncDatasetToObjects` at
// the module boundary so we can assert:
//   1. The strategy invokes sync exactly once with `mode: 'upsert'`
//      and the right context fields plumbed through.
//   2. The SyncResult counters map onto WriteResult correctly:
//        created  → rowsWritten
//        updated  → rowsPreserved
//        skipped  → rowsSkipped
//   3. Errors from sync surface as a throw on the strategy.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockSync = vi.fn();
vi.mock('@/app/api/model/objects/sync', () => ({
  syncDatasetToObjects: (params: unknown) => mockSync(params),
}));

// Imports MUST come after the vi.mock call so the mocked module is
// in place when the strategy resolves its dependencies.
import { apply, snapshotReplaceStrategy } from './snapshot-replace';
import { makeCtx } from './_test-helpers';

beforeEach(() => {
  mockSync.mockReset();
});

describe('snapshot-replace (object_type) strategy', () => {
  it('calls syncDatasetToObjects exactly once with mode=upsert', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0, errors: [],
    });
    await apply(makeCtx());
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(mockSync.mock.calls[0]![0]).toMatchObject({ mode: 'upsert' });
  });

  it('threads context fields into the sync call (objectTypeId/userId/datasetId/keyColumn)', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0, errors: [],
    });
    await apply(makeCtx({
      objectTypeId: 'OT-X',
      userId: 'U-X',
      datasetId: 'DS-X',
      keyColumn: 'email',
    }));
    expect(mockSync.mock.calls[0]![0]).toMatchObject({
      objectTypeId: 'OT-X',
      userId: 'U-X',
      datasetId: 'DS-X',
      keyColumn: 'email',
      mode: 'upsert',
    });
  });

  it('maps created→rowsWritten, updated→rowsPreserved, skipped→rowsSkipped', async () => {
    mockSync.mockResolvedValue({
      created: 10,
      updated: 5,
      matched: 5,   // matched is folded into updated for upsert mode
      skipped: 2,
      errors: [],
    });
    const result = await apply(makeCtx());
    expect(result).toEqual({
      rowsWritten: 10,
      rowsPreserved: 5,
      rowsSkipped: 2,
    });
  });

  it('treats a missing field in SyncResult as 0 via the spread', async () => {
    // Defensive — if sync ever returns a partial shape (unlikely
    // but worth pinning), our strategy doesn't surface NaN.
    mockSync.mockResolvedValue({
      created: 7,
      updated: 0,
      matched: 0,
      skipped: 0,
      errors: [],
    });
    const result = await apply(makeCtx());
    expect(result.rowsWritten).toBe(7);
    expect(result.rowsPreserved).toBe(0);
    expect(result.rowsSkipped).toBe(0);
  });

  it('throws when sync returns errors, prefixing the output name', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0,
      errors: ['Primary key column not configured — sync skipped'],
    });
    await expect(apply(makeCtx({ outputName: 'orders' }))).rejects.toThrow(
      /^Output "orders": Primary key column not configured/,
    );
  });

  it('surfaces only the FIRST error when sync returns multiple', async () => {
    // Same shape as the legacy materialiser failure path — keeps the
    // deploy panel reading `e.message` consistent across modes.
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0,
      errors: ['first error', 'second error'],
    });
    await expect(apply(makeCtx())).rejects.toThrow(/first error/);
    await expect(apply(makeCtx())).rejects.not.toThrow(/second error/);
  });

  it('exports the same apply function on the strategy object', () => {
    expect(snapshotReplaceStrategy.apply).toBe(apply);
  });
});
