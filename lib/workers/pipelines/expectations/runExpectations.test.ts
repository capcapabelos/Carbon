// lib/workers/pipelines/expectations/runExpectations.test.ts
// ═══════════════════════════════════════════════════════════════════
// Tests for the expectation orchestrator: the build verdict logic
// (throw on 'fail', collect 'warn', skip unimplemented), independent of
// any specific checker's SQL.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi } from 'vitest';

// D·1 · La fuente de una expectation se resuelve por la puerta y se HIDRATA (ya no hay
// rama Postgres a la que caerse). Se mockea `resolveSqlSource` para que el unit test no
// necesite infra; `hydratedFrom` se deja real, que es lo que fija la forma del SQL.
vi.mock('@/lib/lakehouse/sql-source-hydration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveSqlSource: vi.fn(async () => ({ kind: 'hydrated', param: '[]' })),
}));
import { runExpectations } from './runExpectations';
import { ExpectationCheckError } from './errors';
import type { ExpectationContext } from './types';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';

const SCHEMA: SchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false },
];

// Drives `checkPrimaryKey` deterministically via the faked count row.
// ctx.query is read-only and resolves to result ROWS directly.
function ctxWith(countRow: Record<string, number>): ExpectationContext {
  const query = vi.fn().mockResolvedValue([countRow]);
  return {
    query,
    datasetId: 'ds-1',
    outputSchema: SCHEMA,
    outputName: 'Output A',
  };
}

const CLEAN = { total_rows: 5, null_rows: 0, dup_groups: 0, dup_excess: 0 };
const DIRTY = { total_rows: 5, null_rows: 2, dup_groups: 0, dup_excess: 0 };

function pkExp(errorBehavior: 'fail' | 'warn', id = 'e1'): DataExpectation {
  return { id, type: 'primary_key', errorBehavior, columns: ['id'] };
}

describe('runExpectations', () => {
  it('no-ops on empty / undefined expectations', async () => {
    expect(await runExpectations(undefined, ctxWith(CLEAN))).toEqual({ outcomes: [], warnings: [] });
    expect(await runExpectations([], ctxWith(CLEAN))).toEqual({ outcomes: [], warnings: [] });
  });

  it('passes a clean primary key without throwing or warning', async () => {
    const res = await runExpectations([pkExp('fail')], ctxWith(CLEAN));
    expect(res.warnings).toEqual([]);
    expect(res.outcomes[0].status).toBe('pass');
  });

  it('throws ExpectationCheckError when a fail-behavior expectation fails', async () => {
    await expect(runExpectations([pkExp('fail')], ctxWith(DIRTY))).rejects.toBeInstanceOf(
      ExpectationCheckError,
    );
  });

  it('does NOT throw for a warn-behavior failure — returns a warning', async () => {
    const res = await runExpectations([pkExp('warn')], ctxWith(DIRTY));
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatchObject({ id: 'e1', type: 'primary_key' });
    expect(res.warnings[0].reason).toContain('null key value');
  });

  it('skips (does not enforce) a type with no checker (value_is_one_of, hidden)', async () => {
    const oneOf: DataExpectation = {
      id: 'oo', type: 'value_is_one_of', errorBehavior: 'fail', column: 'region', values: ['a'],
    };
    const res = await runExpectations([oneOf], ctxWith(CLEAN));
    expect(res.outcomes[0].status).toBe('skipped');
    expect(res.warnings).toEqual([]);
  });

  it('a fail outranks a warn — throws even with warnings present', async () => {
    const res = runExpectations([pkExp('warn', 'w1'), pkExp('fail', 'f1')], ctxWith(DIRTY));
    await expect(res).rejects.toBeInstanceOf(ExpectationCheckError);
  });

  it('surfaces the headline failure on the thrown error', async () => {
    try {
      await runExpectations([pkExp('fail', 'f1')], ctxWith(DIRTY));
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ExpectationCheckError);
      const err = e as ExpectationCheckError;
      expect(err.code).toBe('expectation_failed');
      expect(err.primary.id).toBe('f1');
      expect(err.message).toContain('Output "Output A"');
    }
  });
});
