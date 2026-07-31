// lib/workers/pipelines/expectations/checks/primaryKey.test.ts
// ═══════════════════════════════════════════════════════════════════
// Unit tests for the primary-key expectation checker. The SQL itself
// is exercised against a faked pg client (canned count rows) — we
// assert the verdict logic (pass/fail/skip), the reason copy, and that
// the emitted SQL carries the dataset id + a null predicate per key
// column.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi } from 'vitest';

// D·1 · La fuente de una expectation se resuelve por la puerta y se HIDRATA (ya no hay
// rama Postgres a la que caerse). Se mockea `resolveSqlSource` para que el unit test no
// necesite infra; `hydratedFrom` se deja real, que es lo que fija la forma del SQL.
vi.mock('@/lib/lakehouse/sql-source-hydration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveSqlSource: vi.fn(async () => ({ kind: 'hydrated', param: '[]' })),
}));
import { checkPrimaryKey } from './primaryKey';
import type { ExpectationContext } from '../types';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';

type PK = Extract<DataExpectation, { type: 'primary_key' }>;

const SCHEMA: SchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false },
  { name: 'region', type: 'String', nullable: true },
  { name: 'amount', type: 'Double', nullable: true },
];

function makeCtx(
  countRow: { total_rows: number; null_rows: number; dup_groups: number; dup_excess: number } | null,
  schema: SchemaColumn[] = SCHEMA,
) {
  // ctx.query is read-only and returns result ROWS directly (not a
  // pg `{ rows }` envelope).
  const query = vi.fn().mockResolvedValue(countRow ? [countRow] : []);
  const ctx: ExpectationContext = {
    query,
    datasetId: 'ds-1',
    outputSchema: schema,
    outputName: 'Output A',
  };
  return { ctx, query };
}

function pk(columns: string[], errorBehavior: 'fail' | 'warn' = 'fail'): PK {
  return { id: 'e1', type: 'primary_key', errorBehavior, columns };
}

describe('checkPrimaryKey', () => {
  it('passes when there are no nulls and no duplicates', async () => {
    const { ctx } = makeCtx({ total_rows: 100, null_rows: 0, dup_groups: 0, dup_excess: 0 });
    const out = await checkPrimaryKey(pk(['id']), ctx);
    expect(out.status).toBe('pass');
    expect(out.reason).toBeUndefined();
    expect(out.metrics).toMatchObject({ totalRows: 100, nullRows: 0, duplicateGroups: 0 });
  });

  it('fails and explains null key rows', async () => {
    const { ctx } = makeCtx({ total_rows: 100, null_rows: 3, dup_groups: 0, dup_excess: 0 });
    const out = await checkPrimaryKey(pk(['id', 'region']), ctx);
    expect(out.status).toBe('fail');
    expect(out.reason).toContain('3 rows with a null key value');
    expect(out.reason).toContain('id, region');
  });

  it('fails and explains duplicate key combinations', async () => {
    const { ctx } = makeCtx({ total_rows: 100, null_rows: 0, dup_groups: 2, dup_excess: 5 });
    const out = await checkPrimaryKey(pk(['id']), ctx);
    expect(out.status).toBe('fail');
    expect(out.reason).toContain('2 duplicate key combinations');
    expect(out.reason).toContain('5 extra rows');
  });

  it('singularises the copy for a single offending row/group', async () => {
    const { ctx } = makeCtx({ total_rows: 10, null_rows: 1, dup_groups: 1, dup_excess: 1 });
    const out = await checkPrimaryKey(pk(['id']), ctx);
    expect(out.reason).toContain('1 row with a null key value');
    expect(out.reason).toContain('1 duplicate key combination (1 extra row)');
  });

  it('skips when no key columns are selected', async () => {
    const { ctx, query } = makeCtx(null);
    const out = await checkPrimaryKey(pk([]), ctx);
    expect(out.status).toBe('skipped');
    expect(query).not.toHaveBeenCalled();
  });

  it('fails (without querying) when a key column is missing from the output', async () => {
    const { ctx, query } = makeCtx(null);
    const out = await checkPrimaryKey(pk(['id', 'ghost']), ctx);
    expect(out.status).toBe('fail');
    expect(out.reason).toContain('ghost');
    expect(query).not.toHaveBeenCalled();
  });

  // D·1 · `$1` ya NO es el datasetId: es la carga hidratada. La expectation valida el
  // resultado que la puerta sirve, no una tabla concreta.
  it('emite el SQL sobre la fuente HIDRATADA, con un predicado null por columna clave', async () => {
    const { ctx, query } = makeCtx({ total_rows: 1, null_rows: 0, dup_groups: 0, dup_excess: 0 });
    await checkPrimaryKey(pk(['id', 'region']), ctx);
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(['[]']);
    expect(sql).toContain("(data->>'id') IS NULL");
    expect(sql).toContain("(data->>'region') IS NULL");
    expect(sql).toContain('jsonb_to_recordset($1::jsonb)');
    expect(sql).not.toContain('dataset_rows');
    expect(sql).toContain('HAVING COUNT(*) > 1');
  });

  it('carries the configured errorBehavior through to the outcome', async () => {
    const { ctx } = makeCtx({ total_rows: 1, null_rows: 1, dup_groups: 0, dup_excess: 0 });
    const out = await checkPrimaryKey(pk(['id'], 'warn'), ctx);
    expect(out.errorBehavior).toBe('warn');
    expect(out.status).toBe('fail');
  });
});
