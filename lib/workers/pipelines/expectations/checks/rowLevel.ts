// lib/workers/pipelines/expectations/checks/rowLevel.ts
// ═══════════════════════════════════════════════════════════════════
// Row-level expectation checker. Takes a boolean ConditionValue and
// asserts it holds for EVERY produced row. Pure validation.
//
// Reuses the Split compiler's `compileConditionValue` (the single source
// of truth for ConditionValue → SQL, recursive through the expression
// catalog), so a row-level expectation supports exactly the expressions
// the rest of the pipeline does. Columns are projected out of the JSONB
// blob via `sourceProjection` (typed, same casts as everywhere else) so
// the compiled predicate — which references columns as bare identifiers
// — binds to real typed columns.
//
// Three-valued logic, identical to Split: a row VIOLATES the condition
// when the predicate is NOT TRUE (i.e. FALSE or NULL). We count
// violations in one pass; any violation fails (or warns) the build.
// A condition that can't be compiled (unsupported expression, malformed
// spec) is 'skipped' with the reason logged — we don't fail a build on
// something that isn't a data-quality problem.
// ═══════════════════════════════════════════════════════════════════

import type { ExpectationContext, ExpectationOutcome } from '../types';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { compileConditionValue } from '@/lib/pipelines/compilers/split';
import { ProblemReportError } from '@/lib/pipelines/problems';
import { sourceProjection } from '../../dataset-write-strategies/projection-sql';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

interface CountRow {
  total_rows: number;
  violations: number;
}

export async function checkRowLevel(
  expectation: Extract<DataExpectation, { type: 'row_level' }>,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> {
  const base = {
    id: expectation.id,
    type: 'row_level' as const,
    errorBehavior: expectation.errorBehavior,
  };

  const condition = expectation.condition;
  if (!condition) {
    return { ...base, status: 'skipped', reason: 'No condition configured' };
  }

  // Compile the boolean condition. `sourceRef` is unused by the value
  // compiler (columns emit as bare identifiers) but the type wants it.
  let predicate: string;
  try {
    predicate = compileConditionValue(condition, {
      sourceRef: '__rows',
      schema: ctx.outputSchema,
    });
  } catch (err) {
    const msg = err instanceof ProblemReportError
      ? err.report.message
      : err instanceof Error ? err.message : String(err);
    return { ...base, status: 'skipped', reason: `Condition could not be compiled: ${msg}` };
  }

  const projection = ctx.outputSchema.map(sourceProjection).join(',\n    ');
  const sql =
    `WITH __rows AS (\n` +
    `  SELECT ${projection}\n` +
    `  FROM dataset_rows\n` +
    `  WHERE dataset_id = $1\n` +
    `)\n` +
    `SELECT\n` +
    `  COUNT(*)::int AS total_rows,\n` +
    `  COUNT(*) FILTER (WHERE (${predicate}) IS NOT TRUE)::int AS violations\n` +
    `FROM __rows`;

  const __src = await resolveDatasetRowSource('pipeline.expectations', ctx.datasetId, { workspaceId: null });
  const rows = await __src.run({
    postgres: () => ctx.query<CountRow>(sql, [ctx.datasetId]),
  });
  const row = rows[0] ?? { total_rows: 0, violations: 0 };
  const metrics = { totalRows: row.total_rows, violations: row.violations };

  if (row.violations === 0) {
    return { ...base, status: 'pass', metrics };
  }
  return {
    ...base,
    status: 'fail',
    reason: `${row.violations} row${row.violations === 1 ? '' : 's'} violate the row-level condition.`,
    metrics,
  };
}
