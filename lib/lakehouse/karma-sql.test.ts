import { describe, it, expect, vi, beforeEach } from 'vitest';

// The seam gates on the facade (isIcebergSource) and speaks to the engine over the
// client; mock both so the unit test needs no infra and no running Karma.
vi.mock('@/lib/lakehouse/sql-source-hydration', () => ({ isIcebergSource: vi.fn() }));
vi.mock('@/lib/lakehouse/karma-client', () => ({
  karmaSqlEnabled: vi.fn(),
  karmaExecuteSql: vi.fn(),
}));

import { isIcebergSource } from '@/lib/lakehouse/sql-source-hydration';
import { karmaSqlEnabled, karmaExecuteSql } from '@/lib/lakehouse/karma-client';
import { tryKarmaSql, icebergTableRef } from './karma-sql';

const mockIce = isIcebergSource as unknown as ReturnType<typeof vi.fn>;
const mockEnabled = karmaSqlEnabled as unknown as ReturnType<typeof vi.fn>;
const mockExec = karmaExecuteSql as unknown as ReturnType<typeof vi.fn>;

const attempt = (over: Record<string, unknown> = {}) => ({
  sql: 'SELECT id FROM t',
  tables: [{ name: 't', datasetId: 'd-1', isView: false }],
  limit: 100,
  userId: 'u',
  ...over,
});

describe('icebergTableRef', () => {
  it('maps a dataset id → datasets.ds_<uuid-no-dashes>', () => {
    expect(icebergTableRef('ab-cd-ef')).toEqual({
      datasetId: 'ab-cd-ef',
      namespace: 'datasets',
      table: 'ds_abcdef',
    });
  });
});

describe('tryKarmaSql', () => {
  beforeEach(() => {
    mockIce.mockReset();
    mockEnabled.mockReset();
    mockExec.mockReset();
  });

  it('disabled engine → null, without touching the facade', async () => {
    mockEnabled.mockReturnValue(false);
    expect(await tryKarmaSql(attempt())).toBeNull();
    expect(mockIce).not.toHaveBeenCalled();
  });

  it('a referenced view → null (PG expands views today)', async () => {
    mockEnabled.mockReturnValue(true);
    const r = await tryKarmaSql(attempt({ tables: [{ name: 'v', datasetId: 'd', isView: true }] }));
    expect(r).toBeNull();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it('an unknown table → null', async () => {
    mockEnabled.mockReturnValue(true);
    const r = await tryKarmaSql(attempt({ tables: [{ name: 'x', datasetId: null, isView: false }] }));
    expect(r).toBeNull();
  });

  it('a non-Iceberg (PG-sourced) table → null, Karma not called', async () => {
    mockEnabled.mockReturnValue(true);
    mockIce.mockResolvedValue(false);
    expect(await tryKarmaSql(attempt())).toBeNull();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it('all tables Iceberg → calls Karma with the coordinate map + returns its response', async () => {
    mockEnabled.mockReturnValue(true);
    mockIce.mockResolvedValue(true);
    const out = { columns: [{ name: 'id', type: 'Int64' }], rows: [{ id: 1 }] };
    mockExec.mockResolvedValue(out);

    const res = await tryKarmaSql(attempt());
    expect(res).toEqual(out);
    expect(mockExec).toHaveBeenCalledWith({
      sql: 'SELECT id FROM t',
      tables: { t: { datasetId: 'd-1', namespace: 'datasets', table: 'ds_d1' } },
      limit: 100,
      user: 'u',
    });
  });

  it('Karma error → null (PG fallback), never propagates', async () => {
    mockEnabled.mockReturnValue(true);
    mockIce.mockResolvedValue(true);
    mockExec.mockRejectedValue(new Error('boom'));
    expect(await tryKarmaSql(attempt())).toBeNull();
  });
});
