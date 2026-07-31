// lib/workers/pipelines/expectations/checks/checkers.test.ts
// ═══════════════════════════════════════════════════════════════════
// Unit tests for the row_count / value_is_not_null /
// floats_and_doubles_are_not_nan / row_level validators. Each runs
// against a faked read-only `ctx.query` returning canned rows, so we
// assert verdict logic + reason copy + the shape of the emitted SQL.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi } from 'vitest';

// D·1 · La fuente de una expectation se resuelve por la puerta y se HIDRATA (ya no hay
// rama Postgres a la que caerse). Se mockea `resolveSqlSource` para que el unit test no
// necesite infra; `hydratedFrom` se deja real, que es lo que fija la forma del SQL.
vi.mock('@/lib/lakehouse/sql-source-hydration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveSqlSource: vi.fn(async () => ({ kind: 'hydrated', param: '[]' })),
}));
import { checkRowCount } from './rowCount';
import { checkValueIsNotNull } from './valueIsNotNull';
import { checkFloatsNotNan } from './floatsNotNan';
import { checkRowLevel } from './rowLevel';
import type { ExpectationContext } from '../types';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import type { ConditionValue } from '@/lib/pipelines/conditionValue';

const SCHEMA: SchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false },
  { name: 'amount', type: 'Double', nullable: true },
  { name: 'region', type: 'String', nullable: true },
];

function makeCtx(rows: Record<string, number>[], schema: SchemaColumn[] = SCHEMA) {
  const query = vi.fn().mockResolvedValue(rows);
  const ctx: ExpectationContext = {
    query, datasetId: 'ds-1', outputSchema: schema, outputName: 'Output A',
  };
  return { ctx, query };
}

// ── row_count ──────────────────────────────────────────────────────
type RC = Extract<DataExpectation, { type: 'row_count' }>;
const rc = (min: number | null, max: number | null, eb: 'fail' | 'warn' = 'fail'): RC =>
  ({ id: 'rc', type: 'row_count', errorBehavior: eb, min, max });

describe('checkRowCount', () => {
  it('skips when no bounds are set', async () => {
    const { ctx, query } = makeCtx([]);
    expect((await checkRowCount(rc(null, null), ctx)).status).toBe('skipped');
    expect(query).not.toHaveBeenCalled();
  });
  it('passes within range', async () => {
    const { ctx } = makeCtx([{ n: 50 }]);
    expect((await checkRowCount(rc(1, 100), ctx)).status).toBe('pass');
  });
  it('fails below the minimum', async () => {
    const { ctx } = makeCtx([{ n: 0 }]);
    const o = await checkRowCount(rc(1, null), ctx);
    expect(o.status).toBe('fail');
    expect(o.reason).toContain('below the minimum of 1');
  });
  it('fails above the maximum', async () => {
    const { ctx } = makeCtx([{ n: 200 }]);
    const o = await checkRowCount(rc(null, 100), ctx);
    expect(o.status).toBe('fail');
    expect(o.reason).toContain('above the maximum of 100');
  });
});

// ── value_is_not_null ──────────────────────────────────────────────
type VNN = Extract<DataExpectation, { type: 'value_is_not_null' }>;
const vnn = (columns: string[], eb: 'fail' | 'warn' = 'fail'): VNN =>
  ({ id: 'v', type: 'value_is_not_null', errorBehavior: eb, columns });

describe('checkValueIsNotNull', () => {
  it('passes when no nulls', async () => {
    const { ctx } = makeCtx([{ hit_0: 0, hit_1: 0, total: 10 }]);
    expect((await checkValueIsNotNull(vnn(['id', 'region']), ctx)).status).toBe('pass');
  });
  it('fails and lists only the offending columns + counts', async () => {
    const { ctx } = makeCtx([{ hit_0: 0, hit_1: 3, total: 10 }]);
    const o = await checkValueIsNotNull(vnn(['id', 'region']), ctx);
    expect(o.status).toBe('fail');
    expect(o.columns).toEqual(['region']);
    expect(o.reason).toContain('region (3)');
  });
  it('skips when no columns selected (no query)', async () => {
    const { ctx, query } = makeCtx([]);
    expect((await checkValueIsNotNull(vnn([]), ctx)).status).toBe('skipped');
    expect(query).not.toHaveBeenCalled();
  });
  it('fails (without querying) on a column missing from the output', async () => {
    const { ctx, query } = makeCtx([]);
    const o = await checkValueIsNotNull(vnn(['ghost']), ctx);
    expect(o.status).toBe('fail');
    expect(o.reason).toContain('ghost');
    expect(query).not.toHaveBeenCalled();
  });
  it('emits a per-column null FILTER bound to the dataset id', async () => {
    const { ctx, query } = makeCtx([{ hit_0: 0, total: 1 }]);
    await checkValueIsNotNull(vnn(['region']), ctx);
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(['[]']);          // D·1 · la carga hidratada, no el datasetId
    expect(sql).toContain("(data->>'region') IS NULL");
    expect(sql).not.toContain('dataset_rows');
  });
});

// ── floats_and_doubles_are_not_nan ─────────────────────────────────
type FNN = Extract<DataExpectation, { type: 'floats_and_doubles_are_not_nan' }>;
const fnn = (columns: string[], eb: 'fail' | 'warn' = 'fail'): FNN =>
  ({ id: 'f', type: 'floats_and_doubles_are_not_nan', errorBehavior: eb, columns });

describe('checkFloatsNotNan', () => {
  it('passes when no NaN', async () => {
    const { ctx } = makeCtx([{ hit_0: 0, total: 5 }]);
    expect((await checkFloatsNotNan(fnn(['amount']), ctx)).status).toBe('pass');
  });
  it('fails with offending column + count', async () => {
    const { ctx } = makeCtx([{ hit_0: 2, total: 5 }]);
    const o = await checkFloatsNotNan(fnn(['amount']), ctx);
    expect(o.status).toBe('fail');
    expect(o.columns).toEqual(['amount']);
    expect(o.reason).toContain('amount (2)');
  });
  it("detects NaN via the serialised 'NaN' string", async () => {
    const { ctx, query } = makeCtx([{ hit_0: 0, total: 5 }]);
    await checkFloatsNotNan(fnn(['amount']), ctx);
    const [sql] = query.mock.calls[0];
    expect(sql).toContain("(data->>'amount') = 'NaN'");
  });
});

// ── row_level ──────────────────────────────────────────────────────
type RL = Extract<DataExpectation, { type: 'row_level' }>;
const rl = (condition: ConditionValue, eb: 'fail' | 'warn' = 'fail'): RL =>
  ({ id: 'rl', type: 'row_level', errorBehavior: eb, condition });
const GT: ConditionValue = {
  kind: 'expression', expressionId: 'greater_than',
  args: { a: { kind: 'column', columnName: 'amount' }, b: { kind: 'value', baseType: 'Double', value: '0' } },
};

describe('checkRowLevel', () => {
  it('passes when there are no violations', async () => {
    const { ctx } = makeCtx([{ total_rows: 10, violations: 0 }]);
    expect((await checkRowLevel(rl(GT), ctx)).status).toBe('pass');
  });
  it('fails counting the violating rows', async () => {
    const { ctx } = makeCtx([{ total_rows: 10, violations: 3 }]);
    const o = await checkRowLevel(rl(GT), ctx);
    expect(o.status).toBe('fail');
    expect(o.reason).toContain('3 rows violate');
  });
  it('skips when no condition is configured (no query)', async () => {
    const { ctx, query } = makeCtx([]);
    expect((await checkRowLevel(rl(null), ctx)).status).toBe('skipped');
    expect(query).not.toHaveBeenCalled();
  });
  it('skips (never crashes the build) when the condition cannot compile', async () => {
    const { ctx } = makeCtx([]);
    const bad: ConditionValue = { kind: 'expression', expressionId: 'case', args: {} };
    const o = await checkRowLevel(rl(bad), ctx);
    expect(o.status).toBe('skipped');
    expect(o.reason).toContain('could not be compiled');
  });
  it('emits the JSONB projection + compiled predicate with three-valued logic', async () => {
    const { ctx, query } = makeCtx([{ total_rows: 1, violations: 0 }]);
    await checkRowLevel(rl(GT), ctx);
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual(['[]']);          // D·1 · la carga hidratada, no el datasetId
    expect(sql).toContain('jsonb_to_recordset($1::jsonb)');
    expect(sql).not.toContain('dataset_rows');
    expect(sql).toContain('IS NOT TRUE');
    expect(sql).toContain('"amount"');
  });
});
