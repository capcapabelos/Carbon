// lib/pipelines/problems.ts
// ═══════════════════════════════════════════════════════════════════
// Phase 1 — Unified ProblemReport for the Transform Path.
//
// Every compile-time validation, runtime fallback, and runtime error
// from a pipeline transform converts to a ProblemReport. The report
// carries a stable code (for telemetry, docs links, error grouping)
// alongside the human-readable message. Compile-time helpers throw
// `ProblemReportError`; `compileStack` catches and attaches widgetId.
//
// Backward compatibility: `CompiledStack.compileErrors` (Map<id,msg>)
// is still emitted, derived from problems where severity === 'error'.
// ═══════════════════════════════════════════════════════════════════

/** Stable enum of problem codes. New entries are added per phase as
 *  the corresponding pattern is hardened. Codes never change once
 *  emitted (they're the join key for telemetry and docs). */
export type ProblemCode =
  // Generic — fall-through for anything not yet codified
  | 'COMPILE_ERROR'
  | 'MISSING_COMPILER'
  // Param validation (spec layer)
  | 'MISSING_PARAM'
  | 'INVALID_PARAM_VALUE'
  // Schema / column references
  | 'COLUMN_NOT_FOUND'
  | 'OUTPUT_COLLISION'
  // Type guards
  | 'COLUMN_GROUP_MISMATCH'
  | 'COLUMN_TYPE_MISMATCH'
  | 'FN_GROUP_MISMATCH'
  | 'TYPE_HOMOGENEITY'
  | 'INVALID_LITERAL_CAST'
  // Pattern validation
  | 'INVALID_REGEX'
  // Dependency
  | 'MISSING_CAPABILITY'
  // Joins (Phase 1 of Pipeline Joins MVP — see lib/pipelines/joinSpec.ts)
  | 'JOIN_COLUMN_NOT_FOUND'
  | 'JOIN_EMPTY_CONDITIONS'
  | 'JOIN_TYPE_MISMATCH'
  | 'JOIN_OUTPUT_COLLISION'
  // Cross-join cardinality guard (Phase 1 hardening). Pre-flight
  // estimates `|L| × |R|` against PIPELINE_JOIN_MAX_OUTPUT_ROWS; if
  // it exceeds the budget the apply is rejected before any rows are
  // materialised. The TRUNCATED warning fires post-insert when the
  // SQL-level `LIMIT N+1` backstop catches a race that slipped past
  // the pre-flight (rare; protects against count drift between
  // estimate and exec).
  | 'JOIN_CARDINALITY_EXCEEDED'
  | 'JOIN_RESULT_TRUNCATED'
  // Split (Phase 1 of Pipeline Split MVP — see lib/pipelines/splitSpec.ts)
  // Distinct codes per failure mode so the UI / telemetry can group
  // them independently from Join's surface even though they share
  // some dimensions (column-not-found, type-mismatch).
  | 'SPLIT_EMPTY_CONDITIONS'
  | 'SPLIT_COLUMN_NOT_FOUND'
  | 'SPLIT_INVALID_OPERATOR'
  | 'SPLIT_INVALID_EXPRESSION'
  | 'SPLIT_TYPE_MISMATCH'
  // Split advisory — both sides of a comparison are literals (no
  // column reference), so the predicate is constant. Severity is
  // 'warning': apply still runs, but the partition is degenerate.
  | 'SPLIT_CONSTANT_COMPARISON';

export type ProblemSeverity = 'error' | 'warning' | 'info';

export type ProblemDimension =
  | 'compile'          // could not produce SQL
  | 'schema'           // refers to a non-existent column / drift
  | 'param'            // required field missing or malformed
  | 'type-guard'       // type incompatibility detected at compile
  | 'null-handling'    // null semantics surfaced as warning
  | 'runtime-fallback' // operation is fallible at runtime, fallback path
  | 'drift'            // chain-level inconsistency
  | 'dependency';      // missing capability (PostGIS, pgcrypto, PG version)

export interface ProblemReport {
  /** The widget that produced this problem. Always populated — when a
   *  helper throws without a widget context, `compileStack` attaches
   *  the current widget's id. For chain-level problems (no specific
   *  widget), use the special id '__chain__'. */
  widgetId: string;
  severity: ProblemSeverity;
  dimension: ProblemDimension;
  /** Stable code — see `ProblemCode` for the catalog. */
  code: ProblemCode;
  /** Human-readable message — preserves backward-compat with the
   *  legacy plain-string error messages. */
  message: string;
  /** What the user can do to resolve. Optional but encouraged.
   *  Surfaces in the widget tooltip alongside the message. */
  actionable?: string;
  /** Structured payload for telemetry / advanced UI. Examples:
   *    { column: 'price', expectedGroup: 'Numeric', actualGroup: 'String' }
   *    { fn: 'Sum', column: 'name', requiredGroup: 'Numeric' } */
  context?: Record<string, unknown>;
}

/** Error subclass that carries a partial ProblemReport. Helpers throw
 *  this; `compileStack` catches it, attaches `widgetId`, and stores it
 *  in `CompiledStack.problems`. Plain `Error`s thrown from compilers
 *  are wrapped as `code: 'COMPILE_ERROR'`. */
export class ProblemReportError extends Error {
  readonly report: Omit<ProblemReport, 'widgetId'>;
  constructor(report: Omit<ProblemReport, 'widgetId'>) {
    super(report.message);
    this.name = 'ProblemReportError';
    this.report = report;
  }
}

/** Convenience constructor for the common case: emit a ProblemReport
 *  without the widgetId (which is added later by `compileStack`). */
export function problem(
  report: Omit<ProblemReport, 'widgetId'>,
): ProblemReportError {
  return new ProblemReportError(report);
}

/** Convert an unknown thrown value into a ProblemReport.
 *  - `ProblemReportError` → preserves its structured report
 *  - plain `Error`        → wraps as `code: 'COMPILE_ERROR'`
 *  - anything else        → wraps via String()
 *  Used by `compileStack`'s catch block to keep a single conversion
 *  surface. */
export function reportFromError(err: unknown, widgetId: string): ProblemReport {
  if (err instanceof ProblemReportError) {
    return { widgetId, ...err.report };
  }
  const message = err instanceof Error
    ? err.message
    : err == null
      ? 'Unknown compile error'
      : String(err);
  return {
    widgetId,
    severity: 'error',
    dimension: 'compile',
    code: 'COMPILE_ERROR',
    message,
  };
}
