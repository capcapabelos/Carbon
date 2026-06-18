// lib/workers/pipelines/expectations/checks/valueIsNotNull.ts
// ═══════════════════════════════════════════════════════════════════
// "Value is not null" expectation checker. Asserts every selected
// column has no null in any produced row. Pure validation — one pass
// counting nulls per column. `data->>'col' IS NULL` is universally
// correct (absent key + JSON null both surface as SQL NULL).
// ═══════════════════════════════════════════════════════════════════

import type { ExpectationContext, ExpectationOutcome } from '../types';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { findMissingColumns, countByColumnPredicate } from './_shared';

export async function checkValueIsNotNull(
  expectation: Extract<DataExpectation, { type: 'value_is_not_null' }>,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> {
  const base = {
    id: expectation.id,
    type: 'value_is_not_null' as const,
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
    (keyExpr) => `${keyExpr} IS NULL`,
  );
  const metrics = { totalRows: total, offendingColumns: offenders.length };

  if (offenders.length === 0) {
    return { ...base, status: 'pass', metrics };
  }
  return {
    ...base,
    status: 'fail',
    columns: offenders.map((o) => o.name),
    reason: `Null values found in ${offenders.map((o) => `${o.name} (${o.count})`).join(', ')}.`,
    metrics,
  };
}
