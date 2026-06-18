// lib/workers/pipelines/expectations/checks/floatsNotNan.ts
// ═══════════════════════════════════════════════════════════════════
// "Floats and Doubles are not NaN" expectation checker. Asserts no
// selected column contains a NaN in any produced row. Pure validation —
// one pass counting NaN per column.
//
// NaN representation: JSON has no NaN, so Postgres serialises a float
// NaN into JSONB as the string "NaN" (to_jsonb('NaN'::float8) → '"NaN"').
// Hence `data->>'col' = 'NaN'` detects it without a cast (cast-free →
// can't throw on a stray non-numeric value).
// ═══════════════════════════════════════════════════════════════════

import type { ExpectationContext, ExpectationOutcome } from '../types';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { findMissingColumns, countByColumnPredicate } from './_shared';

export async function checkFloatsNotNan(
  expectation: Extract<DataExpectation, { type: 'floats_and_doubles_are_not_nan' }>,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> {
  const base = {
    id: expectation.id,
    type: 'floats_and_doubles_are_not_nan' as const,
    errorBehavior: expectation.errorBehavior,
    columns: expectation.columns,
  };

  if (expectation.columns.length === 0) {
    return { ...base, status: 'skipped', reason: 'No columns selected' };
  }
  const missing = findMissingColumns(ctx.outputSchema, expectation.columns);
  if (missing.length > 0) {
    return {
      ...base,
      status: 'fail',
      reason: `References column${missing.length > 1 ? 's' : ''} not in the output: ${missing.join(', ')}`,
    };
  }

  const { total, offenders } = await countByColumnPredicate(
    ctx,
    expectation.columns,
    (keyExpr) => `${keyExpr} = 'NaN'`,
  );
  const metrics = { totalRows: total, offendingColumns: offenders.length };

  if (offenders.length === 0) {
    return { ...base, status: 'pass', metrics };
  }
  return {
    ...base,
    status: 'fail',
    columns: offenders.map((o) => o.name),
    reason: `NaN values found in ${offenders.map((o) => `${o.name} (${o.count})`).join(', ')}.`,
    metrics,
  };
}
