// lib/workers/pipelines/expectations/runExpectations.ts
// ═══════════════════════════════════════════════════════════════════
// Orchestrator for build-time data-expectation enforcement.
//
// Expectations are pure VALIDATORS — they assert data quality against
// the produced rows and never mutate anything (see ./types.ts for the
// read-only contract). This orchestrator evaluates each configured
// expectation, then collapses the outcomes into a build verdict:
//   · ≥1 'fail'-behavior expectation failed → throw ExpectationCheckError
//     (caller's SAVEPOINT rolls the output back — bad data never lands).
//   · 'warn'-behavior failures → logged + returned as warnings; build
//     proceeds.
//   · 'pass'/'skipped' → no-op.
//
// Dispatch is a single exhaustive `switch` (`dispatchChecker`): each
// `case` narrows the expectation to its variant, so checkers receive a
// precisely-typed value with no casts. Adding a new expectation's
// enforcement = one `case` + its checker. Types without a `case` yet
// fall through to `null` → recorded as 'skipped' so the gap is honest
// in the worker log rather than silently passing. (Today: primary_key.)
// ═══════════════════════════════════════════════════════════════════

import { workerLogger } from '@/lib/logger';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { ExpectationCheckError } from './errors';
import { checkPrimaryKey } from './checks/primaryKey';
import { checkRowCount } from './checks/rowCount';
import { checkValueIsNotNull } from './checks/valueIsNotNull';
import { checkFloatsNotNan } from './checks/floatsNotNan';
import { checkRowLevel } from './checks/rowLevel';
import type {
  ExpectationContext,
  ExpectationOutcome,
  ExpectationWarning,
} from './types';

/** Route one expectation to its checker. Returns null for types whose
 *  enforcement isn't built yet → the orchestrator records 'skipped'.
 *  Every checker invoked here is a read-only validator (the context
 *  grants no write access), so a `case` can only ever assert, never
 *  mutate the dataset or its PK/ontology metadata. */
function dispatchChecker(
  exp: DataExpectation,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> | null {
  switch (exp.type) {
    case 'primary_key':
      return checkPrimaryKey(exp, ctx);
    case 'row_count':
      return checkRowCount(exp, ctx);
    case 'value_is_not_null':
      return checkValueIsNotNull(exp, ctx);
    case 'floats_and_doubles_are_not_nan':
      return checkFloatsNotNan(exp, ctx);
    case 'row_level':
      return checkRowLevel(exp, ctx);
    // value_is_one_of is hidden from the picker (Configure expectations)
    // so it can't be authored; falls through to 'skipped' if a legacy
    // spec carries one.
    default:
      return null;
  }
}

export interface RunExpectationsResult {
  outcomes: ExpectationOutcome[];
  /** 'warn'-behavior failures — the build proceeded but the panel
   *  should surface them. */
  warnings: ExpectationWarning[];
}

export async function runExpectations(
  expectations: DataExpectation[] | undefined,
  ctx: ExpectationContext,
): Promise<RunExpectationsResult> {
  if (!expectations || expectations.length === 0) {
    return { outcomes: [], warnings: [] };
  }

  const outcomes: ExpectationOutcome[] = [];
  for (const exp of expectations) {
    const pending = dispatchChecker(exp, ctx);
    if (!pending) {
      outcomes.push({
        id: exp.id,
        type: exp.type,
        errorBehavior: exp.errorBehavior,
        status: 'skipped',
        reason: 'Enforcement for this expectation type is not yet implemented',
      });
      workerLogger.info(
        { outputName: ctx.outputName, expectationType: exp.type, expectationId: exp.id },
        '[expectations] skipped — enforcement pending',
      );
      continue;
    }
    outcomes.push(await pending);
  }

  const hardFailures = outcomes.filter(
    (o) => o.status === 'fail' && o.errorBehavior === 'fail',
  );
  const warnFailures = outcomes.filter(
    (o) => o.status === 'fail' && o.errorBehavior === 'warn',
  );

  for (const o of [...hardFailures, ...warnFailures]) {
    workerLogger.warn(
      {
        outputName: ctx.outputName,
        datasetId: ctx.datasetId,
        expectationType: o.type,
        expectationId: o.id,
        errorBehavior: o.errorBehavior,
        reason: o.reason,
        ...o.metrics,
      },
      '[expectations] expectation failed',
    );
  }

  if (hardFailures.length > 0) {
    throw new ExpectationCheckError(hardFailures, ctx.outputName);
  }

  const warnings: ExpectationWarning[] = warnFailures.map((o) => ({
    id: o.id,
    type: o.type,
    reason: o.reason ?? 'Expectation not met',
    columns: o.columns,
  }));
  return { outcomes, warnings };
}
