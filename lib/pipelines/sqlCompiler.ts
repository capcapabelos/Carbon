// lib/pipelines/sqlCompiler.ts
// ═══════════════════════════════════════════════════════════════════
// SQL compiler entry point — types + stack chain. Per-transform
// compilers live in `./compilers/<category>.ts` (Phase F split).
//
// Trust boundary: `expression`-typed fields are user-typed SQL and go
// verbatim into the output. The execution endpoint runs this SQL
// under a least-privileged DB role scoped to the workspace's schema;
// treat the compiled string as untrusted SQL with respect to the
// broader database..
// ═══════════════════════════════════════════════════════════════════

import { COMPILERS, getCompiler } from './compilers';
import type { CompiledStep, CompileFn, RuntimeFallbackInfo, SchemaColumn } from './compilers';
import { problem, reportFromError, type ProblemReport } from './problems';
import {
  capabilityLabel,
  hasCapability,
  type CapabilityKey,
  type RuntimeCapabilities,
} from './capabilities';
import { getTransformSpec, type WidgetState } from './transformSpecs';

// Re-export the compiler-side types so existing callers don't need
// to change imports.
export type { CompileFn, CompiledStep, RuntimeFallbackInfo, SchemaColumn } from './compilers';
export { COMPILERS, getCompiler } from './compilers';
export type { ProblemReport, ProblemCode, ProblemSeverity, ProblemDimension } from './problems';
export type { RuntimeCapabilities, CapabilityKey } from './capabilities';

export interface CompiledStepInfo {
  /** Widget id this step compiled from. Lets the preview endpoint
   *  attribute lenient-cast counts back to a specific widget in the
   *  client's stack. */
  widgetId: string;
  /** CTE name this step writes into (`t1`, `t2`, …). */
  cteName: string;
  /** CTE name this step reads from (`__source__` for the first step,
   *  `t{i-1}` afterwards). The lenient-cast `failPredicate` runs
   *  against THIS cte, not the step's own output. */
  inputCteName: string;
  /** Runtime-fallback info propagated up from the step's
   *  `CompiledStep`. T1.2 — generalised from C.4's lenientCasts. */
  runtimeFallbacks?: RuntimeFallbackInfo[];
}

export interface CompiledStack {
  sql: string;
  outputSchema: SchemaColumn[];
  /** Phase C.4 Part 1 — per-step metadata. The preview endpoint walks
   *  this to build a single batch COUNT query for all lenient casts
   *  in the chain. Empty when no widgets have lenient mode active. */
  steps: CompiledStepInfo[];
  /** Phase 1 — unified problem reports (errors + warnings + info)
   *  for the entire stack. Each problem has a stable `code`,
   *  `severity`, `dimension`, and `widgetId`. Prefer this over
   *  `compileErrors` when building UI surfaces — the structured
   *  payload supports tooltips, telemetry, and docs links. */
  problems: ProblemReport[];
  /** Backward-compat — derived from `problems` filtered to
   *  `severity === 'error'`. Kept as `Map<widgetId, message>` for
   *  callers that haven't migrated to `problems`. A non-empty map
   *  means the chain is partial: failing widgets were skipped (their
   *  CTE was not emitted) and downstream widgets compiled against
   *  the schema as it was BEFORE the failure. Execution endpoints
   *  refuse to run the SQL when this map is non-empty. */
  compileErrors: Map<string, string>;
}

/**
 * Compile a stack of widgets into a single Postgres `WITH … SELECT`
 * chain rooted at `rootTable`. Each widget produces one CTE; the last
 * CTE's contents are projected as the final result.
 *
 * Empty stack short-circuits to `SELECT * FROM rootTable` so downstream
 * code can treat the result uniformly.
 *
 * @param widgets    Stack to compile (in pipeline order). Only the
 *                   widgets with `applied: true` participate — drafts
 *                   are skipped so the user can experiment without
 *                   breaking the chain. To compile every widget
 *                   regardless of state, pass `{ requireApplied: false }`.
 * @param rootTable  SQL identifier of the source dataset table.
 * @param rootSchema Schema of `rootTable`.
 */
export function compileStack(
  widgets: WidgetState[],
  rootTable: string,
  rootSchema: SchemaColumn[],
  opts: {
    requireApplied?: boolean;
    /** Phase 5 — runtime DB capabilities. When provided, transforms
     *  whose `spec.requiresCapability` is missing emit a
     *  `MISSING_CAPABILITY` ProblemReport and the chain is partial.
     *  When omitted (back-compat for existing callers / tests), the
     *  capability gate is a no-op. */
    capabilities?: RuntimeCapabilities;
  } = {},
): CompiledStack {
  const { requireApplied = true, capabilities } = opts;
  const filtered = requireApplied ? widgets.filter((w) => w.applied) : widgets;

  if (filtered.length === 0) {
    return {
      sql: `SELECT * FROM ${rootTable}`,
      outputSchema: rootSchema,
      steps: [],
      problems: [],
      compileErrors: new Map(),
    };
  }

  const ctes: string[] = [];
  const steps: CompiledStepInfo[] = [];
  const problems: ProblemReport[] = [];
  let currentRef = rootTable;
  let currentSchema = rootSchema;

  for (let i = 0; i < filtered.length; i++) {
    const widget = filtered[i];
    try {
      const compileFn: CompileFn | undefined = getCompiler(widget.type);
      if (!compileFn) {
        throw problem({
          severity: 'error',
          dimension: 'compile',
          code: 'MISSING_COMPILER',
          message: `No SQL compiler registered for transform "${widget.type}"`,
          actionable: 'Remove this widget — the transform may have been deprecated, or the compiler is not registered yet.',
          context: { transform: widget.type },
        });
      }
      // Phase 5 — capability gate. Runs BEFORE the compiler so we
      // never emit SQL that the runtime can't execute.
      if (capabilities) {
        const spec = getTransformSpec(widget.type);
        const required: CapabilityKey | undefined = spec?.requiresCapability;
        if (required && !hasCapability(capabilities, required)) {
          throw problem({
            severity: 'error',
            dimension: 'dependency',
            code: 'MISSING_CAPABILITY',
            message: `${widget.type} requires ${capabilityLabel(required)}, which is not available in this workspace.`,
            actionable: 'Contact your admin to install the dependency, or use a different transform.',
            context: { transform: widget.type, required },
          });
        }
      }
      const step = compileFn(widget, currentRef, currentSchema);
      const stepName = `t${ctes.length + 1}`;
      ctes.push(`${stepName} AS (\n${step.sql}\n)`);
      steps.push({
        widgetId: widget.id,
        cteName: stepName,
        inputCteName: currentRef,
        ...(step.runtimeFallbacks && step.runtimeFallbacks.length > 0
          ? { runtimeFallbacks: step.runtimeFallbacks }
          : {}),
      });
      currentRef = stepName;
      currentSchema = step.outputSchema;
    } catch (e: any) {
      // Capture the error and skip this widget. Downstream widgets see
      // the schema as it was BEFORE this failure — they may still
      // compile if they don't depend on this widget's output.
      problems.push(reportFromError(e, widget.id));
    }
  }

  const sql = ctes.length > 0
    ? `WITH ${ctes.join(',\n')}\nSELECT * FROM ${currentRef}`
    : `SELECT * FROM ${rootTable}`;

  // Derive the legacy `compileErrors` Map from `problems` (one entry
  // per widget — first error wins, mirroring pre-Phase-1 behaviour).
  const compileErrors = new Map<string, string>();
  for (const p of problems) {
    if (p.severity === 'error' && !compileErrors.has(p.widgetId)) {
      compileErrors.set(p.widgetId, p.message);
    }
  }

  return { sql, outputSchema: currentSchema, steps, problems, compileErrors };
}

/**
 * Lighter pre-flight that surfaces per-widget compile errors without
 * forcing the caller to inspect the full `CompiledStack`. Internally
 * runs `compileStack` and discards everything except `compileErrors`.
 *
 * Use from the UI to drive inline error indicators on every widget
 * change — the cost of generating the SQL string is negligible for
 * typical stack sizes (5-20 widgets).
 */
export function validateChainSchema(
  widgets: WidgetState[],
  rootSchema: SchemaColumn[],
): Map<string, string> {
  return compileStack(widgets, '__validation__', rootSchema, { requireApplied: false }).compileErrors;
}

// Suppress unused-import warning for COMPILERS — it's intentionally
// re-exported above for callers that want the full registry.
void COMPILERS;
