// lib/pipelines/joinSpec.ts
// ═══════════════════════════════════════════════════════════════════
// JoinSpec — declarative shape of a join transform_path.
//
// Lives in `transform_paths.widget_snapshot` (jsonb) when the row has
// `source_dataset_right IS NOT NULL`. Same storage pattern as the
// regular transform stack (which puts a WidgetState[] there) — keeps
// the schema simple at the cost of opaque jsonb. The compiler
// (`lib/pipelines/compilers/join.ts`) is the single owner of the shape.
//
// `validateJoinSpec` is the pre-compile gate: it produces ProblemReports
// against the two input schemas and the spec itself. Compile only runs
// when this returns zero errors — coherent with how `compileStack`
// gates on per-widget validation before emitting SQL.
//
// MVP scope (decisions cerradas, mayo 2026):
//   - 6 join types: inner / left / outer / anti / semi / cross.
//   - Equality only (`op: 'eq'`). Range / null-safe deferred.
//   - matchMode 'all' (AND) or 'any' (OR) — global, no parens / grouping.
//   - Output collision = error (no auto-suffix). User resolves via
//     rightPrefix or by deselecting columns.
//   - rightColumns ignored for anti/semi (those return left-only).
//   - conditions ignored for cross (cartesian product, no predicate).
// ═══════════════════════════════════════════════════════════════════

import { problem, type ProblemReport, type ProblemReportError } from './problems';
import { getBaseType } from '@/lib/types/base-types';
import type { SchemaColumn } from './sqlCompiler';

// ─────────────────────────────────────────────────────── Types

/** Tag for `widget_snapshot.kind` — distinguishes a join payload from
 *  the legacy `WidgetState[]` array used by single-source transforms.
 *  The runtime branch in `transformPaths.ts` keys off
 *  `source_dataset_right IS NOT NULL`, not this tag, but the tag is
 *  here so the jsonb is self-describing for telemetry / debugging. */
export const JOIN_SPEC_KIND = 'join' as const;

export type JoinType = 'inner' | 'left' | 'outer' | 'anti' | 'semi' | 'cross';
export const JOIN_TYPES: readonly JoinType[] = [
  'inner', 'left', 'outer', 'anti', 'semi', 'cross',
] as const;

export type JoinOperator = 'eq';

export interface JoinCondition {
  leftCol: string;
  rightCol: string;
  /** MVP: only `'eq'`. Reserved for future range / null-safe ops. */
  op: JoinOperator;
}

export type JoinMatchMode = 'all' | 'any';

export interface JoinSpec {
  kind: typeof JOIN_SPEC_KIND;
  joinType: JoinType;
  matchMode: JoinMatchMode;
  conditions: JoinCondition[];
  /** Columns from the left input to project in the output. Must be a
   *  subset of the left schema's column names. */
  leftColumns: string[];
  /** Columns from the right input to project in the output. Must be a
   *  subset of the right schema's column names. Ignored for anti/semi
   *  (those return left-only). */
  rightColumns: string[];
  /** Optional prefix to apply to right column names in the output, to
   *  disambiguate collisions with left names. Empty / undefined ⇒ no
   *  prefix. The compiler still emits JOIN_OUTPUT_COLLISION if even
   *  with the prefix two output names collide. */
  rightPrefix?: string;
}

/** Result of `validateJoinSpec`. The caller (the runtime branch in
 *  `transformPaths.ts`) refuses to compile when `errors.length > 0`
 *  and surfaces all reports via the standard `pipeline_run_problems`
 *  persistence. */
export interface JoinSpecValidation {
  errors: ProblemReport[];
  warnings: ProblemReport[];
}

// ─────────────────────────────────────────────────────── Shape guard

/** Type guard for the jsonb-stored spec. Used by the runtime branch
 *  before passing to `validateJoinSpec` so a structurally broken
 *  payload (someone hand-edited the row) surfaces as a single,
 *  well-shaped error instead of multiple field-level crashes. */
export function isJoinSpec(value: unknown): value is JoinSpec {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.kind !== JOIN_SPEC_KIND) return false;
  if (typeof v.joinType !== 'string' || !JOIN_TYPES.includes(v.joinType as JoinType)) {
    return false;
  }
  if (v.matchMode !== 'all' && v.matchMode !== 'any') return false;
  if (!Array.isArray(v.conditions)) return false;
  if (!Array.isArray(v.leftColumns)) return false;
  if (!Array.isArray(v.rightColumns)) return false;
  return true;
}

// ─────────────────────────────────────────────────────── Validator

/** Widget id stamped on every join-related ProblemReport. The
 *  transform_paths row is the join (1:1), so there's no per-widget
 *  granularity — a single sentinel keeps the existing problem
 *  persistence + UI surface working unchanged. */
export const JOIN_WIDGET_ID = '__join__';

/** Validate a JoinSpec against the two input schemas. Returns
 *  ProblemReports — never throws. The compiler refuses to emit SQL
 *  when `errors.length > 0`; warnings are persisted but don't block.
 *
 *  Checks performed:
 *    1. JOIN_EMPTY_CONDITIONS  — non-cross types need ≥1 condition.
 *    2. JOIN_COLUMN_NOT_FOUND  — every leftCol / rightCol referenced in
 *                                conditions or projections exists in
 *                                the matching schema.
 *    3. JOIN_TYPE_MISMATCH     — paired condition columns share
 *                                compatGroup (numeric joins numeric,
 *                                etc.). Cross-group joins are likely
 *                                user error.
 *    4. JOIN_OUTPUT_COLLISION  — after applying rightPrefix, the union
 *                                of projected names is unique. (Anti/
 *                                semi skip this — their output is
 *                                left-only by definition.)
 */
export function validateJoinSpec(
  spec: JoinSpec,
  leftSchema: SchemaColumn[],
  rightSchema: SchemaColumn[],
): JoinSpecValidation {
  const errors: ProblemReport[] = [];
  const warnings: ProblemReport[] = [];

  const push = (err: ProblemReportError) => {
    errors.push({ widgetId: JOIN_WIDGET_ID, ...err.report });
  };

  const leftByName = new Map(leftSchema.map((c) => [c.name, c]));
  const rightByName = new Map(rightSchema.map((c) => [c.name, c]));

  // ─── 1. Empty conditions (non-cross only) ──────────────────────
  if (spec.joinType !== 'cross' && spec.conditions.length === 0) {
    push(problem({
      severity: 'error',
      dimension: 'param',
      code: 'JOIN_EMPTY_CONDITIONS',
      message: `A ${spec.joinType} join needs at least one match condition.`,
      actionable: 'Add a match condition (left column = right column), or switch to a Cross join.',
      context: { joinType: spec.joinType },
    }));
    // Don't early-return — keep validating column refs so the user
    // sees all errors at once.
  }

  // Cross join: conditions are silently ignored by the compiler. Emit
  // a warning so the user knows their predicate won't run — this is
  // a common gotcha when switching joinType from inner to cross with
  // pre-existing conditions still in state.
  if (spec.joinType === 'cross' && spec.conditions.length > 0) {
    warnings.push({
      widgetId: JOIN_WIDGET_ID,
      severity: 'warning',
      dimension: 'param',
      code: 'INVALID_PARAM_VALUE',
      message: `Cross join ignores match conditions — ${spec.conditions.length} condition${spec.conditions.length === 1 ? ' is' : 's are'} present but won't be applied.`,
      actionable: 'Switch to Inner / Left / Outer to use the conditions, or remove them.',
      context: { joinType: 'cross', ignoredConditions: spec.conditions.length },
    });
  }

  // ─── 2. Column existence + 3. type compatibility (conditions) ──
  for (let i = 0; i < spec.conditions.length; i++) {
    const cond = spec.conditions[i];

    const leftCol = leftByName.get(cond.leftCol);
    if (!leftCol) {
      push(problem({
        severity: 'error',
        dimension: 'schema',
        code: 'JOIN_COLUMN_NOT_FOUND',
        message: `Match condition #${i + 1}: left column "${cond.leftCol}" does not exist in the left input.`,
        actionable: 'Pick an existing column from the left input.',
        context: { side: 'left', column: cond.leftCol, conditionIndex: i },
      }));
    }

    const rightCol = rightByName.get(cond.rightCol);
    if (!rightCol) {
      push(problem({
        severity: 'error',
        dimension: 'schema',
        code: 'JOIN_COLUMN_NOT_FOUND',
        message: `Match condition #${i + 1}: right column "${cond.rightCol}" does not exist in the right input.`,
        actionable: 'Pick an existing column from the right input.',
        context: { side: 'right', column: cond.rightCol, conditionIndex: i },
      }));
    }

    if (leftCol && rightCol) {
      const lg = getBaseType(leftCol.type)?.compatGroup;
      const rg = getBaseType(rightCol.type)?.compatGroup;
      if (lg && rg && lg !== rg) {
        push(problem({
          severity: 'error',
          dimension: 'type-guard',
          code: 'JOIN_TYPE_MISMATCH',
          message: `Match condition #${i + 1}: "${cond.leftCol}" (${leftCol.type}) and "${cond.rightCol}" (${rightCol.type}) are not comparable.`,
          actionable: `Cast one side to a compatible type before joining (e.g. cast ${rg === 'string' ? cond.leftCol : cond.rightCol} to ${rg === 'string' ? 'String' : leftCol.type}).`,
          context: {
            leftColumn: cond.leftCol, leftType: leftCol.type, leftGroup: lg,
            rightColumn: cond.rightCol, rightType: rightCol.type, rightGroup: rg,
            conditionIndex: i,
          },
        }));
      }
    }
  }

  // ─── 4. Column existence (projections) ─────────────────────────
  // Anti and semi return left-only — they ignore rightColumns by
  // definition, so we skip validation on that side for them.
  for (const name of spec.leftColumns) {
    if (!leftByName.has(name)) {
      push(problem({
        severity: 'error',
        dimension: 'schema',
        code: 'JOIN_COLUMN_NOT_FOUND',
        message: `Projected left column "${name}" does not exist in the left input.`,
        actionable: 'Re-select columns from the left input.',
        context: { side: 'left', column: name, role: 'projection' },
      }));
    }
  }

  const projectsRight = spec.joinType !== 'anti' && spec.joinType !== 'semi';
  if (projectsRight) {
    for (const name of spec.rightColumns) {
      if (!rightByName.has(name)) {
        push(problem({
          severity: 'error',
          dimension: 'schema',
          code: 'JOIN_COLUMN_NOT_FOUND',
          message: `Projected right column "${name}" does not exist in the right input.`,
          actionable: 'Re-select columns from the right input.',
          context: { side: 'right', column: name, role: 'projection' },
        }));
      }
    }
  }

  // ─── 5. Output name collisions ─────────────────────────────────
  // Skip for anti/semi (left-only output, no collision surface).
  // Run even when there are upstream errors — the user benefits from
  // seeing all problems at once.
  if (projectsRight) {
    const prefix = spec.rightPrefix?.trim() || '';
    const seen = new Map<string, 'left' | 'right'>();
    for (const name of spec.leftColumns) {
      if (leftByName.has(name)) seen.set(name, 'left');
    }
    for (const name of spec.rightColumns) {
      if (!rightByName.has(name)) continue;
      const outName = prefix ? `${prefix}${name}` : name;
      const prior = seen.get(outName);
      if (prior) {
        push(problem({
          severity: 'error',
          dimension: 'schema',
          code: 'JOIN_OUTPUT_COLLISION',
          message: prefix
            ? `Output column "${outName}" collides between left and right even with prefix "${prefix}".`
            : `Output column "${outName}" exists on both sides. Add a "right prefix" or deselect one of the columns.`,
          actionable: prefix
            ? 'Change the right prefix, rename the conflicting column upstream, or deselect one of the two.'
            : 'Add a right prefix, or deselect the column on one side.',
          context: { column: outName, prior, rightPrefix: prefix || null },
        }));
      } else {
        seen.set(outName, 'right');
      }
    }
  }

  return { errors, warnings };
}
