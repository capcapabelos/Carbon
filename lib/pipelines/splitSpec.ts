// lib/pipelines/splitSpec.ts
// ═══════════════════════════════════════════════════════════════════
// SplitSpec — declarative shape of a Split transform_path.
//
// Stored in `transform_paths.widget_snapshot` (jsonb) on a row whose
// runtime branch dispatches on `kind === 'split'` (mirrors the join
// pattern keyed off `source_dataset_right`). One Split spec produces
// two materialised outputs — matched (rows where the predicate is
// TRUE) and unmatched (rows where it's FALSE or NULL). The runtime
// persists each as its own `transform_paths` row distinguished by
// `output_branch ∈ {matched, unmatched}`, both sharing the same
// `widget_snapshot` so re-hydration on edit fetches them as a pair.
//
// `validateSplitSpec` is the pre-compile gate: emits ProblemReports
// against the source schema, the operator catalog, and the expression
// catalog. The compiler refuses to emit SQL while `errors.length > 0`.
//
// MVP scope (decisions cerradas, mayo 2026):
//   - Conditions are AND/OR-combined globally (`matchMode`); no
//     parenthesised groups yet.
//   - 9 operators from `lib/pipelines/operators/catalog.ts`:
//       is_null, is_not_null, eq, neq, one_of, gt, gte, lt, lte.
//   - 36 curated expressions from `lib/pipelines/expressions/catalog.ts`,
//     polymorphic returnType resolved at compile by `compileSplit`.
//   - Cross-type comparisons handled via the UI auto-cast wrap; the
//     spec stores the wrapped `cast(column, target=X)` expression
//     verbatim. Validator does NOT re-enforce type compatibility —
//     by the time the spec arrives, mismatches are already wrapped.
//   - Variadic operators (one_of) carry their right operand as a
//     ConditionValue[]; unary operators (is_null / is_not_null)
//     carry whatever was last in `right` but the compiler ignores it.
// ═══════════════════════════════════════════════════════════════════

import { problem, type ProblemReport, type ProblemReportError } from './problems';
import { getOperator } from './operators/catalog';
import { getExpression } from './expressions/catalog';
import type { ConditionValue, ExpressionArg } from './conditionValue';
import type { SchemaColumn } from './sqlCompiler';

// ─────────────────────────────────────────────────────── Constants

/** Tag for `widget_snapshot.kind` — distinguishes a Split payload
 *  from the join payload and from the legacy `WidgetState[]` array.
 *  The runtime branch in `transformPaths.ts` reads this to dispatch. */
export const SPLIT_SPEC_KIND = 'split' as const;

/** Widget id stamped on every Split-related ProblemReport. The
 *  transform_paths row is the Split (1:1 per branch — both branches
 *  share the same widget id since they're co-authored by the spec). */
export const SPLIT_WIDGET_ID = '__split__';

/** Output branch label — distinguishes the two materialised datasets
 *  emitted by a single SplitSpec. */
export type SplitOutputBranch = 'matched' | 'unmatched';
export const SPLIT_OUTPUT_BRANCHES: readonly SplitOutputBranch[] = [
  'matched',
  'unmatched',
] as const;

// ─────────────────────────────────────────────────────── Types

/** AND/OR combinator across conditions when there are multiple.
 *  Single-condition specs ignore this. */
export type SplitMatchMode = 'all' | 'any';

export interface SplitCondition {
  /** Left operand — column / literal value / expression. Required;
   *  validator emits MISSING_PARAM when left is null or empty. */
  left: ConditionValue;
  /** Operator id from `lib/pipelines/operators/catalog.ts` (one of
   *  is_null / is_not_null / eq / neq / one_of / gt / gte / lt / lte). */
  operatorId: string;
  /** Right operand. Shape depends on the operator's cardinality:
   *    - unary   → ignored (the operator's predicate is self-contained)
   *    - single  → ConditionValue
   *    - variadic → ConditionValue[]
   *  The wire format always stores whatever the UI emitted; the
   *  validator and compiler dispatch on cardinality. */
  right: ConditionValue | ConditionValue[];
}

export interface SplitSpec {
  kind: typeof SPLIT_SPEC_KIND;
  matchMode: SplitMatchMode;
  conditions: SplitCondition[];
}

export interface SplitSpecValidation {
  errors: ProblemReport[];
  warnings: ProblemReport[];
}

// ─────────────────────────────────────────────────────── Shape guard

/** Type guard for the jsonb-stored spec. Used by the runtime branch
 *  before passing to `validateSplitSpec` so a structurally broken
 *  payload (hand-edited row, schema drift) surfaces as a single
 *  well-shaped error instead of multiple field-level crashes. */
export function isSplitSpec(value: unknown): value is SplitSpec {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.kind !== SPLIT_SPEC_KIND) return false;
  if (v.matchMode !== 'all' && v.matchMode !== 'any') return false;
  if (!Array.isArray(v.conditions)) return false;
  return true;
}

// ─────────────────────────────────────────────────────── Validator

/** Validate a SplitSpec against the source schema and the operator /
 *  expression catalogs. Returns ProblemReports — never throws.
 *
 *  Checks performed:
 *    1. SPLIT_EMPTY_CONDITIONS  — at least one condition required.
 *    2. SPLIT_INVALID_OPERATOR  — every condition's operatorId resolves.
 *    3. MISSING_PARAM           — left, right (single), and every
 *                                 variadic slot must be filled.
 *    4. SPLIT_COLUMN_NOT_FOUND  — every column reference (left, right,
 *                                 nested expression args) exists.
 *    5. SPLIT_INVALID_EXPRESSION — every expression's expressionId
 *                                  resolves to a catalog entry.
 *
 *  Type compatibility (SPLIT_TYPE_MISMATCH) is NOT enforced here —
 *  the UI's auto-cast wrap ensures mismatched columns are wrapped in
 *  `cast(col, target=X)` before reaching the spec. The validator
 *  trusts that contract; revisit if direct API callers ever exercise
 *  this path without going through the UI.
 */
export function validateSplitSpec(
  spec: SplitSpec,
  schema: SchemaColumn[],
): SplitSpecValidation {
  const errors: ProblemReport[] = [];
  const warnings: ProblemReport[] = [];

  const push = (err: ProblemReportError) => {
    errors.push({ widgetId: SPLIT_WIDGET_ID, ...err.report });
  };
  const pushWarning = (w: ProblemReportError) => {
    warnings.push({ widgetId: SPLIT_WIDGET_ID, ...w.report });
  };

  const colsByName = new Map(schema.map((c) => [c.name, c]));

  // ─── 1. Empty conditions ───────────────────────────────────────
  if (spec.conditions.length === 0) {
    push(problem({
      severity: 'error',
      dimension: 'param',
      code: 'SPLIT_EMPTY_CONDITIONS',
      message: 'A Split must have at least one condition.',
      actionable: 'Add a condition with a source, operator, and target.',
    }));
    return { errors, warnings };
  }

  // ─── 2-5. Per-condition validation (errors only) ──────────────
  for (let i = 0; i < spec.conditions.length; i++) {
    validateCondition(spec.conditions[i], i, colsByName, push);
  }

  // ─── 6. Per-condition warnings (don't block apply) ────────────
  // Foundry-parity advisory diagnostics. These never gate compile —
  // they surface in the Pipeline errors / per-widget tooltip so the
  // user notices likely misconfigurations without us refusing to run.
  for (let i = 0; i < spec.conditions.length; i++) {
    warnConditionConstants(spec.conditions[i], i, pushWarning);
  }

  return { errors, warnings };
}

/** Synchronous helper: true when a SplitSpec contains any advisory
 *  the validator would emit purely from the spec shape (no schema
 *  required). Lets the canvas decide whether to surface a Split in
 *  the Pipeline errors view without an async dataset fetch. */
export function splitHasAdvisories(spec: SplitSpec): boolean {
  for (let i = 0; i < spec.conditions.length; i++) {
    const c = spec.conditions[i];
    const op = getOperator(c.operatorId);
    if (!c.left || c.left.kind !== 'value') continue;
    if (op?.cardinality === 'unary') return true;
    if (op?.cardinality === 'variadic') {
      const list = Array.isArray(c.right) ? c.right : c.right === null ? [] : [c.right];
      if (list.length > 0 && list.every((slot) => slot != null && slot.kind === 'value')) return true;
      continue;
    }
    const single = Array.isArray(c.right) ? c.right[0] ?? null : c.right;
    if (single && single.kind === 'value') return true;
  }
  return false;
}

/** Warn when a condition's operands are all literals. The result of
 *  comparing two constants is itself a constant (TRUE / FALSE / NULL),
 *  which means EITHER every row lands in the same branch (matched
 *  is full and unmatched is empty, or vice versa) — almost certainly
 *  not what the user intended. Mirrors Foundry's warning:
 *    "Comparison between literal values will always be true or false.
 *     Did you mean to use a column?"
 *  Non-fatal — the apply runs and the row partition still works,
 *  it's just probably wrong. */
function warnConditionConstants(
  c: SplitCondition,
  index: number,
  pushWarning: (w: ProblemReportError) => void,
): void {
  const label = `Condition ${index + 1}`;
  const op = getOperator(c.operatorId);

  // Left must be present + a literal — otherwise the comparison can
  // depend on row data, no warning.
  if (!c.left || c.left.kind !== 'value') return;

  // Unary ops (IS NULL / IS NOT NULL): a literal left is trivially
  // constant (`'foo' IS NULL` = false). One warning, no right side.
  if (op?.cardinality === 'unary') {
    pushWarning(problem({
      severity: 'warning',
      dimension: 'param',
      code: 'SPLIT_CONSTANT_COMPARISON',
      message: `Warning in ${label.toLowerCase()}: Comparison between literal values will always be true or false. Did you mean to use a column?`,
      actionable: 'Replace the literal source with a column reference.',
      context: { conditionIndex: index, operatorId: c.operatorId },
    }));
    return;
  }

  // Variadic (IN / NOT IN): warn only if EVERY right slot is a literal.
  if (op?.cardinality === 'variadic') {
    const list = Array.isArray(c.right) ? c.right : c.right === null ? [] : [c.right];
    if (list.length === 0) return; // empty already an error
    if (list.every((slot) => slot != null && slot.kind === 'value')) {
      pushWarning(problem({
        severity: 'warning',
        dimension: 'param',
        code: 'SPLIT_CONSTANT_COMPARISON',
        message: `Warning in ${label.toLowerCase()}: Comparison between literal values will always be true or false. Did you mean to use a column?`,
        actionable: 'Use a column reference on at least one side of the comparison.',
        context: { conditionIndex: index, operatorId: c.operatorId },
      }));
    }
    return;
  }

  // 'single' cardinality (default): warn when right is a literal too.
  const single = Array.isArray(c.right) ? c.right[0] ?? null : c.right;
  if (single && single.kind === 'value') {
    pushWarning(problem({
      severity: 'warning',
      dimension: 'param',
      code: 'SPLIT_CONSTANT_COMPARISON',
      message: `Warning in ${label.toLowerCase()}: Comparison between literal values will always be true or false. Did you mean to use a column?`,
      actionable: 'Use a column reference on at least one side of the comparison.',
      context: { conditionIndex: index, operatorId: c.operatorId },
    }));
  }
}

function validateCondition(
  c: SplitCondition,
  index: number,
  colsByName: Map<string, SchemaColumn>,
  push: (err: ProblemReportError) => void,
): void {
  const label = `Condition ${index + 1}`;

  // Operator must resolve to a catalog entry.
  const op = getOperator(c.operatorId);
  if (!op) {
    push(problem({
      severity: 'error',
      dimension: 'param',
      code: 'SPLIT_INVALID_OPERATOR',
      message: `${label}: unknown operator "${c.operatorId}".`,
      actionable: 'Pick a valid operator from the dropdown.',
      context: { conditionIndex: index, operatorId: c.operatorId },
    }));
    // Continue — left/right still need shape validation independent of op.
  }

  // Left operand must be filled.
  if (!isFilled(c.left)) {
    push(problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `${label}: source operand is empty.`,
      actionable: 'Pick a column, value, or expression for the left side.',
      context: { conditionIndex: index, side: 'left' },
    }));
  } else {
    validateConditionValueRefs(c.left, `${label} (left)`, index, 'left', colsByName, push);
  }

  // Right operand: dispatch by operator cardinality.
  if (!op) return; // can't validate cardinality without a known op
  if (op.cardinality === 'unary') return;

  if (op.cardinality === 'variadic') {
    const list = Array.isArray(c.right) ? c.right : c.right === null ? [] : [c.right];
    if (list.length === 0) {
      push(problem({
        severity: 'error',
        dimension: 'param',
        code: 'MISSING_PARAM',
        message: `${label}: ${op.id} needs at least one value.`,
        actionable: 'Add one or more values to compare against.',
        context: { conditionIndex: index, side: 'right', operatorId: op.id },
      }));
      return;
    }
    for (let j = 0; j < list.length; j++) {
      const slot = list[j];
      if (!isFilled(slot)) {
        push(problem({
          severity: 'error',
          dimension: 'param',
          code: 'MISSING_PARAM',
          message: `${label}: value ${j + 1} is empty.`,
          actionable: 'Fill the value or remove the slot.',
          context: { conditionIndex: index, side: 'right', slot: j },
        }));
      } else {
        validateConditionValueRefs(slot, `${label} (value ${j + 1})`, index, 'right', colsByName, push);
      }
    }
    return;
  }

  // 'single'
  const single = Array.isArray(c.right) ? c.right[0] ?? null : c.right;
  if (!isFilled(single)) {
    push(problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `${label}: target operand is empty.`,
      actionable: 'Pick a column, value, or expression for the right side.',
      context: { conditionIndex: index, side: 'right' },
    }));
  } else {
    validateConditionValueRefs(single, `${label} (right)`, index, 'right', colsByName, push);
  }
}

/** Walk a ConditionValue tree, validating column references and
 *  expression catalog membership. Recursive into expression args so
 *  nested literals (e.g. `cast(col, target=Integer)`) get their inner
 *  column checked. */
function validateConditionValueRefs(
  v: ConditionValue,
  contextLabel: string,
  conditionIndex: number,
  side: 'left' | 'right',
  colsByName: Map<string, SchemaColumn>,
  push: (err: ProblemReportError) => void,
): void {
  if (v === null) return;
  switch (v.kind) {
    case 'value':
      // Literals are validated structurally — no references to check.
      return;
    case 'column': {
      if (!colsByName.has(v.columnName)) {
        push(problem({
          severity: 'error',
          dimension: 'schema',
          code: 'SPLIT_COLUMN_NOT_FOUND',
          message: `${contextLabel}: column "${v.columnName}" does not exist in the source dataset.`,
          actionable: 'Pick an existing column or remove this reference.',
          context: { conditionIndex, side, column: v.columnName },
        }));
      }
      return;
    }
    case 'expression': {
      const def = getExpression(v.expressionId);
      if (!def) {
        push(problem({
          severity: 'error',
          dimension: 'param',
          code: 'SPLIT_INVALID_EXPRESSION',
          message: `${contextLabel}: unknown expression "${v.expressionId}".`,
          actionable: 'Re-pick the expression from the Expressions tab.',
          context: { conditionIndex, side, expressionId: v.expressionId },
        }));
        return;
      }
      // Recurse into each param. Skip 'enum' (a plain string with no
      // refs to check) and 'branches' (deferred until case ships).
      for (const param of def.params) {
        const arg = v.args[param.name];
        if (param.kind === 'value') {
          if (param.variadic) {
            if (!Array.isArray(arg)) continue;
            for (let i = 0; i < arg.length; i++) {
              validateConditionValueRefs(
                arg[i] as ConditionValue,
                `${contextLabel} > ${param.label} ${i + 1}`,
                conditionIndex,
                side,
                colsByName,
                push,
              );
            }
          } else {
            validateConditionValueRefs(
              arg as ConditionValue,
              `${contextLabel} > ${param.label}`,
              conditionIndex,
              side,
              colsByName,
              push,
            );
          }
        }
      }
      return;
    }
  }
}

/** Lightweight "is this slot actually populated" check shared by the
 *  validator and any UI code that wants to test readiness without
 *  duplicating the union-narrowing. */
export function isFilled(v: ConditionValue): boolean {
  if (v === null) return false;
  switch (v.kind) {
    case 'value':
      // Boolean editor commits 'true' or 'false' — both non-empty.
      // Other types only count as filled when the literal has content.
      return v.value.length > 0 || v.baseType === 'Boolean';
    case 'column':     return v.columnName.length > 0;
    case 'expression': return v.expressionId.length > 0;
  }
}

// ─────────────────────────────────────────────────────── UI bridge

/** Build a canonical SplitSpec from a list of conditions + match
 *  mode. The caller (PipelineSplitView) strips its UI-only `id`
 *  before passing here. Stable output: identical UI state yields a
 *  byte-identical JSON.stringify, which is the join key for the
 *  idempotency check in the API layer. */
export function buildSplitSpec(
  conditions: SplitCondition[],
  matchMode: SplitMatchMode,
): SplitSpec {
  return {
    kind: SPLIT_SPEC_KIND,
    matchMode,
    conditions,
  };
}

/** UI-facing match-mode label — verbose form used by the Split
 *  builder's "Include rows that match" toggle. */
export type SplitMatchModeUI = 'all conditions' | 'any condition';

/** Inverse of `buildSplitSpec` — decode a persisted spec back into
 *  the editor's UI state. Adds an UI-only `id` to each condition so
 *  React keys stay stable across edits. The caller is responsible
 *  for the id generator (passed in so the component can use its own
 *  closure-stable function and not collide with stale ids on
 *  subsequent re-hydrates). */
export function specToConditions<TId extends string>(
  spec: SplitSpec,
  newId: () => TId,
): {
  conditions: Array<SplitCondition & { id: TId }>;
  matchMode: SplitMatchModeUI;
} {
  return {
    conditions: spec.conditions.map((c) => ({
      id: newId(),
      left: c.left,
      operatorId: c.operatorId,
      right: c.right,
    })),
    matchMode: spec.matchMode === 'all' ? 'all conditions' : 'any condition',
  };
}

/** UI ↔ spec match-mode coercion. Centralised so the verbose UI
 *  labels and the canonical spec values stay in sync as the codebase
 *  evolves. */
export function matchModeToSpec(ui: SplitMatchModeUI): SplitMatchMode {
  return ui === 'all conditions' ? 'all' : 'any';
}
