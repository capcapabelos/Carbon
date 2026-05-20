// lib/pipelines/compilers/join.ts
// ═══════════════════════════════════════════════════════════════════
// Join compiler — emits the SELECT for a join transform_path.
//
// Architectural shape: this module does NOT plug into the CompileFn
// registry that powers single-source transform chains. Joins are
// whole-operation + dual-input + terminal — they don't fit the
// per-widget chain abstraction. Instead we expose a parallel entry
// point (`compileJoin`) that the runtime branch in `transformPaths.ts`
// calls when `source_dataset_right IS NOT NULL`.
//
// CTE convention: the compiler emits SQL assuming TWO source CTEs are
// already in scope — `__left__` and `__right__` (constants exported
// below). The runtime is responsible for building those CTEs via
// `projectionForColumn` from `sourceCte.ts` and stitching them in
// front of the compiler output.
//
// SQL strategy per join type (decisión cerrada, mayo 2026):
//   inner / left / outer        →  real `<KIND> JOIN ... ON predicate`
//   cross                       →  `CROSS JOIN` (no predicate)
//   anti / semi                 →  `WHERE [NOT] EXISTS (SELECT 1 FROM R WHERE pred)`
//
// Why EXISTS for anti/semi (vs LEFT JOIN + IS NULL): the latter
// requires a "probe" column from the right side that's guaranteed
// non-null on match — if the chosen column is nullable in the source,
// `IS NULL` is ambiguous between "no match" and "matched but the value
// was NULL". EXISTS sidesteps that, and Postgres' planner handles it
// at least as well as the LEFT JOIN form in practice.
//
// Validation: this module assumes the spec has already been gated by
// `validateJoinSpec`. The convenience wrapper `validateAndCompileJoin`
// runs the validator first and returns an empty-SQL CompiledJoin with
// problems if there are any errors — that's the entry point the
// runtime should use unless it has a reason to compile a pre-validated
// spec directly.
// ═══════════════════════════════════════════════════════════════════

import {
  JOIN_WIDGET_ID,
  validateJoinSpec,
  type JoinSpec,
  type JoinType,
} from '../joinSpec';
import type { ProblemReport } from '../problems';
import { quoteIdent, type SchemaColumn } from './_helpers';

// ─────────────────────────────────────────────────────── Public API

/** CTE name the compiler expects for the left input. The runtime must
 *  define a CTE with this exact identifier before the compiled SELECT. */
export const JOIN_LEFT_CTE = '__left__';
/** CTE name the compiler expects for the right input. */
export const JOIN_RIGHT_CTE = '__right__';

export interface CompiledJoin {
  /** Final SELECT — to be wrapped in `WITH __left__ AS (...), __right__
   *  AS (...), <compiled.sql>` and then framed by INSERT INTO
   *  dataset_rows by the runtime. Empty string when validation failed
   *  (check `problems` for severity === 'error'). */
  sql: string;
  outputSchema: SchemaColumn[];
  problems: ProblemReport[];
}

export interface CompileJoinOptions {
  /** Hard SQL-level cap on rows the join is allowed to materialise.
   *  Currently only honoured for `joinType: 'cross'` — that's the
   *  one shape whose cardinality grows unboundedly from the inputs.
   *  When set, the emitted SELECT carries `LIMIT (maxOutputRows + 1)`
   *  — the `+1` is a sentinel so the runtime can detect truncation
   *  post-insert. Other join types are filter-bounded so the cap is
   *  redundant for them. */
  maxOutputRows?: number;
}

/** Validate the spec first; if it has errors, return an empty
 *  CompiledJoin carrying the problems. Otherwise compile.
 *  Recommended entry point for the runtime — single call covers both
 *  the gate and the compile in the right order, and warnings from the
 *  validator are propagated alongside any compile-side problems. */
export function validateAndCompileJoin(
  spec: JoinSpec,
  left:  { ref?: string; schema: SchemaColumn[] },
  right: { ref?: string; schema: SchemaColumn[] },
  options?: CompileJoinOptions,
): CompiledJoin {
  const { errors, warnings } = validateJoinSpec(spec, left.schema, right.schema);
  if (errors.length > 0) {
    return { sql: '', outputSchema: [], problems: [...errors, ...warnings] };
  }
  const compiled = compileJoin(spec, left, right, options);
  return {
    ...compiled,
    problems: [...warnings, ...compiled.problems],
  };
}

/** Lower-level compile. Assumes the spec has already passed
 *  `validateJoinSpec` (the runtime should use `validateAndCompileJoin`
 *  unless it has a reason to skip the gate). */
export function compileJoin(
  spec: JoinSpec,
  left:  { ref?: string; schema: SchemaColumn[] },
  right: { ref?: string; schema: SchemaColumn[] },
  options?: CompileJoinOptions,
): CompiledJoin {
  const leftRef  = left.ref  ?? JOIN_LEFT_CTE;
  const rightRef = right.ref ?? JOIN_RIGHT_CTE;
  const problems: ProblemReport[] = [];

  const outputSchema = computeOutputSchema(spec, left.schema, right.schema);

  // Defensive: validator should have caught zero-column projections.
  // If it didn't, fail loud here instead of producing `SELECT FROM`
  // (Postgres syntax error with no actionable message).
  if (outputSchema.length === 0) {
    problems.push({
      widgetId: JOIN_WIDGET_ID,
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: 'Join produces zero output columns — select at least one column from the inputs.',
      actionable: 'Open Select columns and check at least one column on either side.',
      context: { joinType: spec.joinType },
    });
    return { sql: '', outputSchema: [], problems };
  }

  // Defensive: validator should have rejected non-cross with no
  // conditions, but defend in depth — `ON ` with an empty predicate
  // is a Postgres syntax error, not a clean ProblemReport, so we'd
  // lose the structured surface if we let it through.
  if (spec.joinType !== 'cross' && spec.conditions.length === 0) {
    problems.push({
      widgetId: JOIN_WIDGET_ID,
      severity: 'error',
      dimension: 'param',
      code: 'JOIN_EMPTY_CONDITIONS',
      message: `A ${spec.joinType} join needs at least one match condition.`,
      actionable: 'Add a match condition, or switch to a Cross join.',
      context: { joinType: spec.joinType },
    });
    return { sql: '', outputSchema: [], problems };
  }

  const selectList = buildSelectList(spec, left.schema, right.schema);
  const sql = buildJoinSql(spec, leftRef, rightRef, selectList, options);

  return { sql, outputSchema, problems };
}

// ─────────────────────────────────────────────────────── SQL shape

function buildJoinSql(
  spec: JoinSpec,
  leftRef: string,
  rightRef: string,
  selectList: string,
  options?: CompileJoinOptions,
): string {
  const head = `SELECT\n  ${selectList}\nFROM ${leftRef} L`;

  switch (spec.joinType) {
    case 'inner':
    case 'left':
    case 'outer': {
      const keyword = JOIN_KEYWORD[spec.joinType];
      const predicate = buildMatchPredicate(spec);
      return `${head}\n${keyword} ${rightRef} R\n  ON ${predicate}`;
    }
    case 'cross': {
      // Backstop against pre-flight count drift between the estimate
      // and exec — fetch one row past the cap so the runtime can
      // detect truncation by comparing the inserted rowCount to
      // `maxOutputRows`. Integer-typed cap → no injection surface.
      const cap = options?.maxOutputRows;
      const limitClause =
        typeof cap === 'number' && Number.isFinite(cap) && cap > 0
          ? `\nLIMIT ${Math.floor(cap) + 1}`
          : '';
      return `${head}\nCROSS JOIN ${rightRef} R${limitClause}`;
    }
    case 'anti':
    case 'semi': {
      const predicate = buildMatchPredicate(spec);
      const negate = spec.joinType === 'anti' ? 'NOT ' : '';
      return (
        `${head}\n` +
        `WHERE ${negate}EXISTS (\n` +
        `  SELECT 1 FROM ${rightRef} R WHERE ${predicate}\n` +
        `)`
      );
    }
  }
}

const JOIN_KEYWORD: Record<'inner' | 'left' | 'outer', string> = {
  inner: 'INNER JOIN',
  left:  'LEFT JOIN',
  outer: 'FULL OUTER JOIN',
};

// ─────────────────────────────────────────────────────── Predicate

/** Compose the ON / WHERE predicate from `spec.conditions`. MVP only
 *  supports `op: 'eq'`; the type is open for future range / null-safe
 *  ops without a signature change. Conditions are joined by AND
 *  (`matchMode: 'all'`) or OR (`'any'`) — no parenthesised grouping at
 *  this layer (UI doesn't expose nesting either).
 *
 *  Each pairwise predicate is wrapped in parens so AND/OR precedence
 *  is unambiguous even when the user has a single condition (cheap
 *  paren noise is preferable to a precedence bug). */
function buildMatchPredicate(spec: JoinSpec): string {
  const glue = spec.matchMode === 'all' ? 'AND' : 'OR';
  const parts = spec.conditions.map((c) => {
    const op = OPERATOR_SQL[c.op];
    return `(L.${quoteIdent(c.leftCol)} ${op} R.${quoteIdent(c.rightCol)})`;
  });
  return parts.join(` ${glue} `);
}

const OPERATOR_SQL: Record<'eq', string> = {
  eq: '=',
};

// ─────────────────────────────────────────────────────── Projection

function buildSelectList(
  spec: JoinSpec,
  leftSchema: SchemaColumn[],
  rightSchema: SchemaColumn[],
): string {
  const projectsRight = projectsRightSide(spec.joinType);
  const prefix = (spec.rightPrefix ?? '').trim();

  const leftSet = new Set(leftSchema.map((c) => c.name));
  const rightSet = new Set(rightSchema.map((c) => c.name));

  const parts: string[] = [];

  for (const name of spec.leftColumns) {
    if (!leftSet.has(name)) continue;
    parts.push(`L.${quoteIdent(name)} AS ${quoteIdent(name)}`);
  }

  if (projectsRight) {
    for (const name of spec.rightColumns) {
      if (!rightSet.has(name)) continue;
      const outName = prefix ? `${prefix}${name}` : name;
      parts.push(`R.${quoteIdent(name)} AS ${quoteIdent(outName)}`);
    }
  }

  return parts.join(',\n  ');
}

function computeOutputSchema(
  spec: JoinSpec,
  leftSchema: SchemaColumn[],
  rightSchema: SchemaColumn[],
): SchemaColumn[] {
  const leftByName  = new Map(leftSchema.map((c) => [c.name, c]));
  const rightByName = new Map(rightSchema.map((c) => [c.name, c]));
  const projectsRight = projectsRightSide(spec.joinType);
  const prefix = (spec.rightPrefix ?? '').trim();

  const cols: SchemaColumn[] = [];

  for (const name of spec.leftColumns) {
    const src = leftByName.get(name);
    if (!src) continue;
    cols.push({
      name,
      type: src.type,
      nullable: src.nullable || spec.joinType === 'outer',
      // Preserve the upstream PK flag — the left side of a join still
      // identifies rows in the joined output (the right side does too
      // for inner joins, but conflict resolution there is the user's
      // call via column rename; we forward what we have and the output
      // editor's heuristic picks one if both sides claim PK).
      isPrimaryKey: src.isPrimaryKey,
    });
  }

  if (projectsRight) {
    for (const name of spec.rightColumns) {
      const src = rightByName.get(name);
      if (!src) continue;
      const outName = prefix ? `${prefix}${name}` : name;
      cols.push({
        name: outName,
        type: src.type,
        nullable: src.nullable
          || spec.joinType === 'left'
          || spec.joinType === 'outer',
        isPrimaryKey: src.isPrimaryKey,
      });
    }
  }

  return cols;
}

function projectsRightSide(t: JoinType): boolean {
  return t !== 'anti' && t !== 'semi';
}
