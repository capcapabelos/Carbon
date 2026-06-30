// lib/workers/pipelines/expectations/checks/rowCount.ts
// ═══════════════════════════════════════════════════════════════════
// Row-count expectation checker. Asserts the produced row count sits
// within [min, max] (either bound optional). Pure validation — a single
// COUNT(*) over the produced rows.
// ═══════════════════════════════════════════════════════════════════

import type { ExpectationContext, ExpectationOutcome } from '../types';
import type { DataExpectation } from '@/lib/pipelines/dataExpectations';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

export async function checkRowCount(
  expectation: Extract<DataExpectation, { type: 'row_count' }>,
  ctx: ExpectationContext,
): Promise<ExpectationOutcome> {
  const base = {
    id: expectation.id,
    type: 'row_count' as const,
    errorBehavior: expectation.errorBehavior,
  };

  const { min, max } = expectation;
  // No bounds → nothing to assert. The editor normally requires at
  // least one bound; a legacy/partial spec shouldn't crash the build.
  if (min == null && max == null) {
    return { ...base, status: 'skipped', reason: 'No row-count bounds set' };
  }

  const __src = await resolveDatasetRowSource('pipeline.expectations', ctx.datasetId, { workspaceId: null });
  const rows = await __src.run({
    postgres: () =>
      ctx.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM dataset_rows WHERE dataset_id = $1`,
        [ctx.datasetId],
      ),
  });
  const n = rows[0]?.n ?? 0;
  const metrics = { rowCount: n };

  const belowMin = min != null && n < min;
  const aboveMax = max != null && n > max;
  if (!belowMin && !aboveMax) {
    return { ...base, status: 'pass', metrics };
  }

  const reason = belowMin
    ? `Row count ${n} is below the minimum of ${min}.`
    : `Row count ${n} is above the maximum of ${max}.`;
  return { ...base, status: 'fail', reason, metrics };
}
