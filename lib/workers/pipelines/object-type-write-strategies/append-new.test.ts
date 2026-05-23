// lib/workers/pipelines/object-type-write-strategies/append-new.test.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy tests. Same mock-the-sync-import
// pattern as snapshot-replace, with the inverse mode expectation
// (`insert_only`) and a different result mapping:
//
//   created            → rowsWritten
//   matched + skipped  → rowsSkipped   (PK collisions + null PKs)
//   rowsPreserved      → 0             (we don't touch existing)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockSync = vi.fn();
vi.mock('@/app/api/model/objects/sync', () => ({
  syncDatasetToObjects: (params: unknown) => mockSync(params),
}));

import { apply, appendNewStrategy } from './append-new';
import { makeCtx } from './_test-helpers';

beforeEach(() => {
  mockSync.mockReset();
});

describe('append-new (object_type) strategy', () => {
  it('calls syncDatasetToObjects exactly once with mode=insert_only', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0, errors: [],
    });
    await apply(makeCtx());
    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(mockSync.mock.calls[0]![0]).toMatchObject({ mode: 'insert_only' });
  });

  it('threads context fields into the sync call', async () => {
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
      mode: 'insert_only',
    });
  });

  it('maps created→rowsWritten and matched+skipped→rowsSkipped, with rowsPreserved=0', async () => {
    mockSync.mockResolvedValue({
      created: 7,
      updated: 0,    // insert_only mode never updates — sync keeps this at 0
      matched: 3,    // PKs already in target, intentionally skipped
      skipped: 2,    // null / blank PK rows
      errors: [],
    });
    const result = await apply(makeCtx());
    expect(result).toEqual({
      rowsWritten: 7,
      rowsSkipped: 5,   // 3 collisions + 2 nulls
      rowsPreserved: 0,
    });
  });

  it('reports rowsSkipped=0 when no rows hit the skip paths', async () => {
    mockSync.mockResolvedValue({
      created: 12, updated: 0, matched: 0, skipped: 0, errors: [],
    });
    const result = await apply(makeCtx());
    expect(result).toEqual({
      rowsWritten: 12,
      rowsSkipped: 0,
      rowsPreserved: 0,
    });
  });

  it('reports rowsWritten=0 when every source row collided (all matched)', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 10, skipped: 0, errors: [],
    });
    const result = await apply(makeCtx());
    expect(result).toEqual({
      rowsWritten: 0,
      rowsSkipped: 10,
      rowsPreserved: 0,
    });
  });

  it('throws when sync returns errors, prefixing the output name', async () => {
    mockSync.mockResolvedValue({
      created: 0, updated: 0, matched: 0, skipped: 0,
      errors: ['Object type not found'],
    });
    await expect(apply(makeCtx({ outputName: 'customers' }))).rejects.toThrow(
      /^Output "customers": Object type not found/,
    );
  });

  it('exports the same apply function on the strategy object', () => {
    expect(appendNewStrategy.apply).toBe(apply);
  });
});
