// lib/workers/pipelines/dataset-write-strategies/append-new.test.ts
// ═══════════════════════════════════════════════════════════════════
// Append-only-new-rows strategy unit tests. Verifies the SQL contains
// an anti-join (NOT EXISTS + IS NOT DISTINCT FROM) against existing
// target PKs, and that the WriteResult maps the (source_count,
// inserted_count) stat row correctly.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { apply, appendNewStrategy } from './append-new';
import { makeMockClient, makeCtx } from './_test-helpers';

const SCHEMA = [
  { name: 'id',    type: 'Integer', nullable: false },
  { name: 'name',  type: 'String',  nullable: true  },
  { name: 'email', type: 'String',  nullable: true  },
];

describe('append-new strategy', () => {
  it('issues a single CTE-chained statement (no separate DELETE)', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 5, inserted_count: 3 }] }]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(handle.calls).toHaveLength(1);
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('INSERT INTO dataset_rows');
    expect(sql).not.toContain('DELETE FROM dataset_rows');
  });

  it('contains the anti-join keywords (NOT EXISTS + IS NOT DISTINCT FROM)', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 0, inserted_count: 0 }] }]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('IS NOT DISTINCT FROM');
    expect(sql).toContain('__existing_pks__');
    expect(sql).toContain('__filtered__');
  });

  it('extracts each PK column with its declared cast from data->>', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 0, inserted_count: 0 }] }]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id', 'email'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain(`(data->>'id')::int AS "id"`);
    expect(sql).toContain(`(data->>'email')::text AS "email"`);
  });

  it('offsets row_index by MAX(target row_index)', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 0, inserted_count: 0 }] }]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    expect(sql).toContain('COALESCE');
    expect(sql).toContain('MAX(row_index)');
    expect(sql).toContain('row_number() OVER ()');
  });

  it('returns rowsWritten = inserted_count, rowsSkipped = source - inserted, rowsPreserved = 0', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 10, inserted_count: 7 }] }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result).toEqual({ rowsWritten: 7, rowsSkipped: 3, rowsPreserved: 0 });
  });

  it('clamps rowsSkipped to 0 when inserted_count exceeds source_count (defensive)', async () => {
    // Pathological response: shouldn't happen in practice, but the
    // strategy must not surface a negative skipped count.
    const handle = makeMockClient([{ rows: [{ source_count: 3, inserted_count: 5 }] }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result.rowsSkipped).toBe(0);
  });

  it('falls back to zero counts when the stat query returns no rows', async () => {
    const handle = makeMockClient([{ rows: [] }]);
    const result = await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(result).toEqual({ rowsWritten: 0, rowsSkipped: 0, rowsPreserved: 0 });
  });

  it('passes (sourceDatasetId, targetDatasetId, transactionId) as $1, $2, $3', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 0, inserted_count: 0 }] }]);
    await apply(makeCtx({
      client: handle.client,
      sourceDatasetId: 'SRC',
      targetDatasetId: 'TGT',
      transactionId:   'TXN',
      primaryKeys: ['id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    expect(handle.calls[0]!.params).toEqual(['SRC', 'TGT', 'TXN']);
  });

  it('honours PK pick order in the SQL (deterministic anti-join shape)', async () => {
    const handle = makeMockClient([{ rows: [{ source_count: 0, inserted_count: 0 }] }]);
    await apply(makeCtx({
      client: handle.client,
      primaryKeys: ['email', 'id'],
      outputSchema: SCHEMA,
      upstreamSchema: SCHEMA,
    }));
    const sql = handle.calls[0]!.sql;
    const emailIdx = sql.indexOf(`AS "email"`);
    const idIdx    = sql.indexOf(`AS "id"`);
    // The PK SELECT list ordering follows the user's pick.
    expect(emailIdx).toBeLessThan(idIdx);
  });

  it('exports the same apply function on the strategy object', () => {
    expect(appendNewStrategy.apply).toBe(apply);
  });
});
