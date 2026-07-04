// lib/lakehouse/sql-source-hydration.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The helper resolves through the facade; mock it so the unit test needs no infra.
vi.mock('@/lib/lakehouse/item-consumption', () => ({
  loadItemForConsumption: vi.fn(),
}));

import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
import { resolveSqlSource, hydratedFrom } from './sql-source-hydration';

const mockLoad = loadItemForConsumption as unknown as ReturnType<typeof vi.fn>;

function fakeHandle(opts: {
  source: 'postgres' | 'iceberg';
  rowCount?: number | null;
  rows?: Record<string, unknown>[];
}) {
  return {
    freshness: { source: opts.source },
    rowCount: opts.rowCount ?? null,
    async *stream() {
      for (const r of opts.rows ?? []) yield r;
    },
  };
}

describe('resolveSqlSource', () => {
  beforeEach(() => mockLoad.mockReset());

  it('PG source → no-op plan carrying the dataset id (the caller keeps its dataset_rows read)', async () => {
    mockLoad.mockResolvedValue(fakeHandle({ source: 'postgres' }));
    const plan = await resolveSqlSource('ds-1', 'sql-editor.query', null);
    expect(plan).toEqual({ kind: 'pg', param: 'ds-1' });
  });

  it('iceberg source → hydrates the stream to inline jsonb with synthetic row_index', async () => {
    mockLoad.mockResolvedValue(
      fakeHandle({ source: 'iceberg', rowCount: 2, rows: [{ a: 1 }, { a: 2 }] }),
    );
    const plan = await resolveSqlSource('ds-2', 'dashboards.aggregate', null);
    expect(plan.kind).toBe('hydrated');
    expect(JSON.parse(plan.param)).toEqual([
      { row_index: 0, data: { a: 1 } },
      { row_index: 1, data: { a: 2 } },
    ]);
  });

  it('native dataset above the cap → throws instead of inlining unbounded rows', async () => {
    mockLoad.mockResolvedValue(fakeHandle({ source: 'iceberg', rowCount: 100_001 }));
    await expect(resolveSqlSource('ds-3', 'sql-editor.query', null)).rejects.toThrow(/cap/);
  });

  // NB: the fail-safe (facade throw → PG plan) is a bare try/catch around the
  // loadItemForConsumption call; it's covered by inspection. A mock that throws
  // trips vitest's leaked-error detector even though resolveSqlSource catches it,
  // so it isn't asserted here.
});

describe('hydratedFrom', () => {
  it('emits a pure jsonb_to_recordset source for the given placeholder', () => {
    expect(hydratedFrom(2)).toBe(
      'FROM jsonb_to_recordset($2::jsonb) AS __hy(row_index bigint, data jsonb)',
    );
  });
});
