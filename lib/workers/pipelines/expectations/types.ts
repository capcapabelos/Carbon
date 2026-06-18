// lib/workers/pipelines/expectations/types.ts
// ═══════════════════════════════════════════════════════════════════
// Shared types for build-time data-expectation enforcement.
//
// Expectations are VALIDATORS, nothing more. At the tail of a dataset
// materialise (after rows are written + reconciled) every configured
// expectation is evaluated against the freshly-produced `dataset_rows`
// and yields an `ExpectationOutcome`. They assert data quality — they
// NEVER mutate the dataset, its schema, or any PK/ontology metadata.
// (A primary_key expectation checks uniqueness + non-null; it does not
// assign a primary key — that lives entirely in the sync / write-mode
// layer, see `lib/schema/detectPrimaryKey.ts`.)
//
// That read-only contract is made STRUCTURAL here: the context hands a
// checker a query function, never a writable client, so a checker
// physically cannot INSERT/UPDATE.
//
// The orchestrator (`runExpectations`) collapses the outcomes into a
// build verdict:
//   · any 'fail'-behavior expectation that failed → throw
//     `ExpectationCheckError` → the caller's SAVEPOINT rolls the whole
//     output back, so bad data never lands.
//   · any 'warn'-behavior expectation that failed → surfaced as a
//     warning on the deploy task; the build proceeds.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import type {
  DataExpectation,
  ExpectationType,
  ExpectationErrorBehavior,
} from '@/lib/pipelines/dataExpectations';

/** Read-only query into the produced rows — the ONLY data access a
 *  checker gets. Returns the result rows directly. Deliberately NOT the
 *  raw `PoolClient`: expectations validate, they never write, and
 *  exposing a query-only handle makes that guarantee impossible to
 *  violate (no INSERT/UPDATE/DDL reachable from a checker). */
export type ExpectationQuery = <R = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<R[]>;

/** Everything a per-type checker needs to evaluate against the
 *  produced dataset. `outputSchema` carries the produced column
 *  names/types (the JSONB keys in `dataset_rows.data`). */
export interface ExpectationContext {
  /** Read-only access to the produced rows. */
  query: ExpectationQuery;
  /** The produced dataset whose rows are being validated. */
  datasetId: string;
  outputSchema: SchemaColumn[];
  /** Output node name — for human-readable error/log messages. */
  outputName: string;
}

export type ExpectationStatus = 'pass' | 'fail' | 'skipped';

/** Result of evaluating a single expectation. */
export interface ExpectationOutcome {
  id: string;
  type: ExpectationType;
  errorBehavior: ExpectationErrorBehavior;
  status: ExpectationStatus;
  /** Human-readable explanation, set when `status` is 'fail' (why it
   *  failed) or 'skipped' (why it couldn't run). Omitted on 'pass'. */
  reason?: string;
  /** Columns involved in the failure — lets the deploy panel point
   *  the user straight at the offending fields. */
  columns?: string[];
  /** Raw counts behind the verdict (total/null/duplicate rows, …).
   *  Surfaced into structured worker logs, not the UI. */
  metrics?: Record<string, number>;
}

/** A per-type checker: pure evaluation, no throw. Returns the outcome
 *  (pass/fail/skipped) so the orchestrator owns the build verdict. */
export type ExpectationChecker<T extends DataExpectation = DataExpectation> = (
  expectation: T,
  ctx: ExpectationContext,
) => Promise<ExpectationOutcome>;

/** Trimmed outcome shape threaded back to the deploy task for 'warn'
 *  failures (the build succeeded but the panel shows a caution chip). */
export interface ExpectationWarning {
  id: string;
  type: ExpectationType;
  reason: string;
  columns?: string[];
}
