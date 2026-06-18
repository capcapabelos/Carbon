// lib/pipelines/compilers/split.ts
// ═══════════════════════════════════════════════════════════════════
// Split compiler — emits TWO SELECTs (matched + unmatched) for a
// Split transform_path.
//
// Architectural shape: like the join compiler, this lives outside the
// per-widget CompileFn registry. Splits are whole-operation + single-
// input + dual-output. The runtime branch in `transformPaths.ts` calls
// `validateAndCompileSplit` when `widget_snapshot.kind === 'split'`
// and materialises each branch as its own transform_paths row keyed
// off `output_branch ∈ {matched, unmatched}`.
//
// CTE convention: the compiler emits SQL assuming the source CTE is
// in scope as `__source__`. The runtime wraps the compiler output
// with `WITH __source__ AS (<actual source SQL>) ...` before framing
// the INSERT INTO dataset_rows.
//
// NULL semantics — three-valued logic over the predicate:
//   pred = TRUE  → matched
//   pred = FALSE → unmatched
//   pred = NULL  → unmatched
//
// We use `IS TRUE` / `IS NOT TRUE` at the outer boundary so the
// partition is exhaustive (every row lands in exactly one branch)
// and the SQL is self-documenting — readers don't need to remember
// which side of the predicate NULL falls on.
//
// Validation: this module assumes the spec has already been gated by
// `validateSplitSpec`. The wrapper `validateAndCompileSplit` runs the
// validator first and returns empty SQL with problems if it errors.
// ═══════════════════════════════════════════════════════════════════

import {
  SPLIT_SPEC_KIND,
  SPLIT_WIDGET_ID,
  validateSplitSpec,
  type SplitSpec,
  type SplitCondition,
} from '../splitSpec';
import { getOperator } from '../operators/catalog';
import { getExpression } from '../expressions/catalog';
import type { ConditionValue, ExpressionArg } from '../conditionValue';
import { problem, ProblemReportError, type ProblemReport } from '../problems';
import { quoteIdent, quoteLiteral, litToTypedSql, type SchemaColumn } from './_helpers';

// ─────────────────────────────────────────────────────── Public API

/** CTE name the compiler expects for the source input. The runtime
 *  must define a CTE with this exact identifier before the compiled
 *  SELECT — same convention as `JOIN_LEFT_CTE` / `JOIN_RIGHT_CTE`. */
export const SPLIT_SOURCE_CTE = '__source__';

export interface CompiledSplit {
  /** `SELECT * FROM __source__ WHERE (<predicate>) IS TRUE` — to be
   *  wrapped by the runtime in `WITH __source__ AS (...) ...` and
   *  framed by `INSERT INTO matched_branch_rows`. Empty string when
   *  validation failed (check `problems` for severity === 'error'). */
  matchedSql: string;
  /** `SELECT * FROM __source__ WHERE (<predicate>) IS NOT TRUE` —
   *  same framing as matchedSql, materialised into the unmatched
   *  branch dataset. */
  unmatchedSql: string;
  /** Both branches share the source's schema — Split is a partition
   *  not a projection, so output columns are identical to input. */
  outputSchema: SchemaColumn[];
  problems: ProblemReport[];
}

export interface CompileSplitOptions {
  /** Optional SQL-level row cap, applied to each branch independently.
   *  Split doesn't multiply cardinality (matched + unmatched ≤ source)
   *  so this is mostly defensive — covers a runaway expression in the
   *  predicate that would otherwise hit statement_timeout. */
  maxOutputRows?: number;
}

/** Validate the spec first; if it has errors, return empty SQL and
 *  the problems. Otherwise compile. Recommended entry point for the
 *  runtime — single call covers both the gate and the compile, with
 *  validator warnings propagated alongside compile-side problems. */
export function validateAndCompileSplit(
  spec: SplitSpec,
  source: { ref?: string; schema: SchemaColumn[] },
  options?: CompileSplitOptions,
): CompiledSplit {
  const { errors, warnings } = validateSplitSpec(spec, source.schema);
  if (errors.length > 0) {
    return {
      matchedSql: '',
      unmatchedSql: '',
      outputSchema: [],
      problems: [...errors, ...warnings],
    };
  }
  const compiled = compileSplit(spec, source, options);
  return {
    ...compiled,
    problems: [...warnings, ...compiled.problems],
  };
}

/** Lower-level compile. Assumes the spec has already passed
 *  `validateSplitSpec` (callers should normally use
 *  `validateAndCompileSplit`). Wraps the body in a try/catch so any
 *  per-expression `ProblemReportError` thrown by deep helpers is
 *  captured into the problems array and surfaces as empty SQL —
 *  the runtime never sees a raw throw. */
export function compileSplit(
  spec: SplitSpec,
  source: { ref?: string; schema: SchemaColumn[] },
  options?: CompileSplitOptions,
): CompiledSplit {
  const sourceRef = source.ref ?? SPLIT_SOURCE_CTE;
  const problems: ProblemReport[] = [];

  // Defensive: validator should have rejected empty conditions, but
  // a hand-crafted spec would otherwise produce a SQL syntax error
  // (`WHERE  IS TRUE`). Fail loud with the structured code.
  if (spec.conditions.length === 0) {
    problems.push({
      widgetId: SPLIT_WIDGET_ID,
      severity: 'error',
      dimension: 'param',
      code: 'SPLIT_EMPTY_CONDITIONS',
      message: 'A Split must have at least one condition.',
      actionable: 'Add a condition with a source, operator, and target.',
    });
    return { matchedSql: '', unmatchedSql: '', outputSchema: [], problems };
  }

  try {
    const ctx: CompileCtx = { sourceRef, schema: source.schema };
    const predicate = buildPredicate(spec, ctx);
    const limitClause = buildLimitClause(options);
    const matchedSql = `SELECT * FROM ${sourceRef} WHERE (${predicate}) IS TRUE${limitClause}`;
    const unmatchedSql = `SELECT * FROM ${sourceRef} WHERE (${predicate}) IS NOT TRUE${limitClause}`;
    return {
      matchedSql,
      unmatchedSql,
      outputSchema: source.schema,
      problems,
    };
  } catch (err) {
    if (err instanceof ProblemReportError) {
      problems.push({ widgetId: SPLIT_WIDGET_ID, ...err.report });
    } else {
      problems.push({
        widgetId: SPLIT_WIDGET_ID,
        severity: 'error',
        dimension: 'compile',
        code: 'COMPILE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return { matchedSql: '', unmatchedSql: '', outputSchema: [], problems };
  }
}

// ─────────────────────────────────────────────────────── Internal types

export interface CompileCtx {
  sourceRef: string;
  schema: SchemaColumn[];
}

// ─────────────────────────────────────────────────────── Predicate composition

/** Compose the WHERE predicate from `spec.conditions`. Conditions are
 *  joined by AND (`matchMode: 'all'`) or OR (`'any'`) — no parenthesised
 *  grouping at this layer (UI doesn't expose nesting either). Each
 *  condition is wrapped in parens so AND/OR precedence is unambiguous
 *  regardless of count. */
function buildPredicate(spec: SplitSpec, ctx: CompileCtx): string {
  const glue = spec.matchMode === 'all' ? 'AND' : 'OR';
  const parts = spec.conditions.map((c) => `(${compileCondition(c, ctx)})`);
  return parts.join(` ${glue} `);
}

function buildLimitClause(opts?: CompileSplitOptions): string {
  const cap = opts?.maxOutputRows;
  if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) return '';
  return ` LIMIT ${Math.floor(cap) + 1}`;
}

// ─────────────────────────────────────────────────────── Condition dispatch

/** Compile a single condition to its SQL expression. Dispatches by
 *  operator id; cardinality drives which sides of `right` to evaluate. */
function compileCondition(c: SplitCondition, ctx: CompileCtx): string {
  const op = getOperator(c.operatorId);
  if (!op) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'SPLIT_INVALID_OPERATOR',
      message: `Unknown operator "${c.operatorId}".`,
      context: { operatorId: c.operatorId },
    });
  }

  const left = compileConditionValue(c.left, ctx);

  switch (op.id) {
    // Unary — right operand ignored.
    case 'is_null':     return `${left} IS NULL`;
    case 'is_not_null': return `${left} IS NOT NULL`;
    // Variadic — right is ConditionValue[].
    case 'one_of': {
      const list = Array.isArray(c.right) ? c.right : c.right === null ? [] : [c.right];
      const parts = list.map((v) => compileConditionValue(v, ctx));
      return `${left} IN (${parts.join(', ')})`;
    }
    // Single — right is one ConditionValue.
    case 'eq':
    case 'neq':
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const right = compileConditionValue(rightSingle(c.right), ctx);
      const sqlOp = SQL_OPERATOR[op.id];
      return `${left} ${sqlOp} ${right}`;
    }
    default: {
      throw problem({
        severity: 'error',
        dimension: 'compile',
        code: 'SPLIT_INVALID_OPERATOR',
        message: `Operator "${op.id}" has no SQL emitter.`,
        context: { operatorId: op.id },
      });
    }
  }
}

const SQL_OPERATOR: Record<string, string> = {
  eq: '=',
  neq: '<>',
  gt:  '>',
  gte: '>=',
  lt:  '<',
  lte: '<=',
};

function rightSingle(r: ConditionValue | ConditionValue[]): ConditionValue {
  return Array.isArray(r) ? r[0] ?? null : r;
}

// ─────────────────────────────────────────────────────── ConditionValue → SQL

/** Compile one operand (left, right-single, or any nested expression
 *  arg) to a parenthesised SQL fragment. Recursive through expressions
 *  so a `cast(coalesce(a, b), Integer)` flattens into the right shape. */
export function compileConditionValue(v: ConditionValue, ctx: CompileCtx): string {
  if (v === null) {
    // Defensive — validator should have caught nulls. Emit SQL NULL
    // so the surrounding predicate stays valid syntactically.
    return 'NULL';
  }
  switch (v.kind) {
    case 'value':  return compileLiteral(v.baseType, v.value);
    case 'column': return quoteIdent(v.columnName);
    case 'expression': {
      const def = getExpression(v.expressionId);
      if (!def) {
        throw problem({
          severity: 'error',
          dimension: 'param',
          code: 'SPLIT_INVALID_EXPRESSION',
          message: `Unknown expression "${v.expressionId}".`,
          context: { expressionId: v.expressionId },
        });
      }
      const compiler = EXPRESSION_COMPILERS[v.expressionId];
      if (!compiler) {
        throw problem({
          severity: 'error',
          dimension: 'compile',
          code: 'SPLIT_INVALID_EXPRESSION',
          message: `Expression "${v.expressionId}" has no SQL emitter.`,
          context: { expressionId: v.expressionId },
        });
      }
      return compiler(v.args, ctx);
    }
  }
}

/** Emit a typed SQL literal for a `{ kind: 'value' }` operand. Empty
 *  strings on non-String types fall back to NULL — the validator
 *  should have rejected empties on required slots, so this branch is
 *  defensive for hand-crafted specs. */
function compileLiteral(baseType: string, value: string): string {
  if (value === '' && baseType !== 'String' && baseType !== 'Boolean') return 'NULL';
  // Structured / array / binary — emit as text for now; specialised
  // codecs (jsonb, array, bytea) handled by future hardening if needed.
  if (baseType === 'Array' || baseType === 'Object' || baseType === 'Binary') {
    return quoteLiteral(value);
  }
  return litToTypedSql(value, baseType);
}

// ─────────────────────────────────────────────────────── Expression compilers

type ExpressionCompileFn = (
  args: Record<string, ExpressionArg>,
  ctx: CompileCtx,
) => string;

/** Read a single value-kind arg from the args record and compile it. */
function arg(args: Record<string, ExpressionArg>, name: string, ctx: CompileCtx): string {
  const a = args[name];
  return compileConditionValue(a as ConditionValue, ctx);
}

/** Optional value-kind arg — returns null when the arg is null/absent. */
function argOpt(
  args: Record<string, ExpressionArg>,
  name: string,
  ctx: CompileCtx,
): string | null {
  const a = args[name];
  if (a === null || a === undefined) return null;
  return compileConditionValue(a as ConditionValue, ctx);
}

/** Read a variadic value-kind arg as an array of SQL fragments. */
function argList(
  args: Record<string, ExpressionArg>,
  name: string,
  ctx: CompileCtx,
): string[] {
  const a = args[name];
  if (!Array.isArray(a)) return [];
  return a.map((v) => compileConditionValue(v as ConditionValue, ctx));
}

/** Read an enum-kind arg (string). Throws if absent — enum slots
 *  always have a default value committed by the UI, so absence
 *  indicates a malformed spec. */
function argEnum(args: Record<string, ExpressionArg>, name: string): string {
  const a = args[name];
  if (typeof a !== 'string' || a.length === 0) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `Expression enum arg "${name}" is empty.`,
      context: { argName: name },
    });
  }
  return a;
}

/** Read a boolean-kind arg (toggle). Absent / non-true → false, matching
 *  the catalog's `defaultValue` convention for optional toggles. */
function argBool(args: Record<string, ExpressionArg>, name: string): boolean {
  return args[name] === true;
}

// Postgres EXTRACT field names per our enum values.
const EXTRACT_FIELD: Record<string, string> = {
  year:       'year',
  quarter:    'quarter',
  month:      'month',
  day:        'day',
  hour:       'hour',
  minute:     'minute',
  second:     'second',
  dayofweek:  'dow',
};

// Postgres interval unit per our date-unit enum.
const INTERVAL_UNIT: Record<string, string> = {
  years:   'years',
  months:  'months',
  days:    'days',
  hours:   'hours',
  minutes: 'minutes',
  seconds: 'seconds',
};

// Postgres pg_type per cast.target_type enum option.
const PG_CAST_TYPE: Record<string, string> = {
  String:    'text',
  Integer:   'integer',
  Long:      'bigint',
  Short:     'smallint',
  Float:     'real',
  Double:    'double precision',
  Decimal:   'numeric',
  Boolean:   'boolean',
  Date:      'date',
  Timestamp: 'timestamptz',
};

const EXPRESSION_COMPILERS: Record<string, ExpressionCompileFn> = {
  // ── Conditional & null ─────────────────────────────────────────
  if: (args, ctx) => {
    const cond = arg(args, 'condition', ctx);
    const thn  = arg(args, 'then', ctx);
    const els  = arg(args, 'else', ctx);
    return `CASE WHEN ${cond} THEN ${thn} ELSE ${els} END`;
  },
  case: () => {
    // Branches editor is deferred (Phase 7+). Emit a clear error so
    // a user who exports a `case` spec gets actionable feedback.
    throw problem({
      severity: 'error',
      dimension: 'compile',
      code: 'SPLIT_INVALID_EXPRESSION',
      message: 'Case (when/then) is not supported yet — use nested If for now.',
      actionable: 'Replace the case expression with chained If expressions.',
    });
  },
  coalesce: (args, ctx) => {
    const parts = argList(args, 'values', ctx);
    if (parts.length === 0) return 'NULL';
    return `COALESCE(${parts.join(', ')})`;
  },
  is_null: (args, ctx) => {
    const v = arg(args, 'value', ctx);
    return argBool(args, 'treat_empty_as_null')
      ? `((${v}) IS NULL OR (${v})::text = '')`
      : `((${v}) IS NULL)`;
  },

  // ── Boolean predicates ─────────────────────────────────────────
  // Catalog boolean-returning expressions. These double as row-level
  // data-expectation conditions, so every boolean expression the
  // PipelineConditionInput can author must have an emitter here.
  is_not_null: (args, ctx) => {
    const v = arg(args, 'value', ctx);
    return argBool(args, 'treat_empty_as_null')
      ? `((${v}) IS NOT NULL AND (${v})::text <> '')`
      : `((${v}) IS NOT NULL)`;
  },
  and: (args, ctx) => {
    const parts = argList(args, 'conditions', ctx);
    return parts.length ? `(${parts.join(' AND ')})` : 'TRUE';
  },
  or: (args, ctx) => {
    const parts = argList(args, 'conditions', ctx);
    return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
  },
  not: (args, ctx) => `(NOT (${arg(args, 'condition', ctx)}))`,
  equals: (args, ctx) => {
    const a = arg(args, 'a', ctx);
    const b = arg(args, 'b', ctx);
    return argBool(args, 'null_safe')
      ? `(${a} IS NOT DISTINCT FROM ${b})`
      : `(${a} = ${b})`;
  },
  not_equals: (args, ctx) => {
    const a = arg(args, 'a', ctx);
    const b = arg(args, 'b', ctx);
    return argBool(args, 'null_safe')
      ? `(${a} IS DISTINCT FROM ${b})`
      : `(${a} <> ${b})`;
  },
  greater_than:          (args, ctx) => `(${arg(args, 'a', ctx)} > ${arg(args, 'b', ctx)})`,
  greater_than_or_equal: (args, ctx) => `(${arg(args, 'a', ctx)} >= ${arg(args, 'b', ctx)})`,
  less_than:             (args, ctx) => `(${arg(args, 'a', ctx)} < ${arg(args, 'b', ctx)})`,
  less_than_or_equal:    (args, ctx) => `(${arg(args, 'a', ctx)} <= ${arg(args, 'b', ctx)})`,
  is_in: (args, ctx) => {
    const value = arg(args, 'value', ctx);
    const opts = argList(args, 'options', ctx);
    return opts.length ? `(${value} IN (${opts.join(', ')}))` : 'FALSE';
  },
  starts_with: (args, ctx) => {
    const s = `(${arg(args, 'string', ctx)})::text`;
    const prefix = `(${arg(args, 'prefix', ctx)})::text`;
    // Postgres native starts_with(text, text) → boolean (PG 11+);
    // lower() both sides for case-insensitivity.
    return argBool(args, 'ignore_case')
      ? `starts_with(lower(${s}), lower(${prefix}))`
      : `starts_with(${s}, ${prefix})`;
  },
  ends_with: (args, ctx) => {
    const ic = argBool(args, 'ignore_case');
    const s = ic ? `lower((${arg(args, 'string', ctx)})::text)` : `(${arg(args, 'string', ctx)})::text`;
    const suf = ic ? `lower((${arg(args, 'suffix', ctx)})::text)` : `(${arg(args, 'suffix', ctx)})::text`;
    // No native ends_with — compare the tail of the string to the suffix.
    return `(RIGHT(${s}, LENGTH(${suf})) = ${suf})`;
  },

  cast: (args, ctx) => {
    const value = arg(args, 'value', ctx);
    const target = argEnum(args, 'target_type');
    const pg = PG_CAST_TYPE[target];
    if (!pg) {
      throw problem({
        severity: 'error',
        dimension: 'param',
        code: 'INVALID_PARAM_VALUE',
        message: `Cast target "${target}" is not a recognised base type.`,
        context: { target },
      });
    }
    return `CAST(${value} AS ${pg})`;
  },

  // ── Math ───────────────────────────────────────────────────────
  absolute_value: (args, ctx) => `ABS(${arg(args, 'value', ctx)})`,
  round: (args, ctx) => {
    const value = arg(args, 'value', ctx);
    const decimals = argOpt(args, 'decimals', ctx);
    return decimals !== null
      ? `ROUND((${value})::numeric, ${decimals})`
      : `ROUND((${value})::numeric)`;
  },
  ceil:  (args, ctx) => `CEIL(${arg(args, 'value', ctx)})`,
  floor: (args, ctx) => `FLOOR(${arg(args, 'value', ctx)})`,
  power: (args, ctx) => `POWER(${arg(args, 'base', ctx)}, ${arg(args, 'exponent', ctx)})`,

  // ── Comparison & aggregate-row ─────────────────────────────────
  between: (args, ctx) => {
    const value = arg(args, 'value', ctx);
    const lower = arg(args, 'lower', ctx);
    const upper = arg(args, 'upper', ctx);
    return `(${value} BETWEEN ${lower} AND ${upper})`;
  },
  greatest: (args, ctx) => {
    const parts = argList(args, 'values', ctx);
    return `GREATEST(${parts.join(', ')})`;
  },
  least: (args, ctx) => {
    const parts = argList(args, 'values', ctx);
    return `LEAST(${parts.join(', ')})`;
  },

  // ── String ─────────────────────────────────────────────────────
  concat: (args, ctx) => `CONCAT(${argList(args, 'values', ctx).join(', ')})`,
  substring: (args, ctx) => {
    const s = arg(args, 'string', ctx);
    const start = arg(args, 'start', ctx);
    const length = argOpt(args, 'length', ctx);
    return length !== null
      ? `SUBSTRING(${s} FROM ${start} FOR ${length})`
      : `SUBSTRING(${s} FROM ${start})`;
  },
  length: (args, ctx) => `LENGTH(${arg(args, 'string', ctx)})`,
  upper:  (args, ctx) => `UPPER(${arg(args, 'string', ctx)})`,
  lower:  (args, ctx) => `LOWER(${arg(args, 'string', ctx)})`,
  trim: (args, ctx) => {
    const s = arg(args, 'string', ctx);
    const chars = argOpt(args, 'chars', ctx);
    return chars !== null ? `TRIM(${chars} FROM ${s})` : `TRIM(${s})`;
  },
  replace: (args, ctx) =>
    `REPLACE(${arg(args, 'string', ctx)}, ${arg(args, 'search', ctx)}, ${arg(args, 'replacement', ctx)})`,
  regex_replace: (args, ctx) =>
    `REGEXP_REPLACE(${arg(args, 'string', ctx)}, ${arg(args, 'pattern', ctx)}, ${arg(args, 'replacement', ctx)}, 'g')`,
  contains: (args, ctx) =>
    `POSITION(${arg(args, 'search', ctx)} IN ${arg(args, 'string', ctx)}) > 0`,
  split: (args, ctx) =>
    `STRING_TO_ARRAY(${arg(args, 'string', ctx)}, ${arg(args, 'delimiter', ctx)})`,

  // ── Date & Time ────────────────────────────────────────────────
  current_timestamp: () => 'CURRENT_TIMESTAMP',
  current_date:      () => 'CURRENT_DATE',
  add_to_date: (args, ctx) => {
    const date = arg(args, 'date', ctx);
    const amount = arg(args, 'amount', ctx);
    const unit = INTERVAL_UNIT[argEnum(args, 'unit')] ?? 'days';
    // Build an interval at runtime via string concat — Postgres parses
    // `'5 days'::interval` cleanly. Amount is cast to text for the
    // concat; the interval keyword is interpolated from our whitelist.
    return `(${date} + ((${amount})::text || ' ${unit}')::interval)`;
  },
  date_diff: (args, ctx) => {
    const start = arg(args, 'start', ctx);
    const end = arg(args, 'end', ctx);
    const unit = argEnum(args, 'unit');
    // EXTRACT(EPOCH FROM diff) gives seconds; divide by unit constant.
    const SECS: Record<string, number> = {
      seconds: 1, minutes: 60, hours: 3600, days: 86400,
      months: 2629800, years: 31557600,
    };
    const div = SECS[unit] ?? 1;
    return `FLOOR(EXTRACT(EPOCH FROM ((${end})::timestamptz - (${start})::timestamptz)) / ${div})`;
  },
  date_part: (args, ctx) => {
    const date = arg(args, 'date', ctx);
    const field = EXTRACT_FIELD[argEnum(args, 'part')] ?? 'year';
    return `EXTRACT(${field} FROM ${date})`;
  },
  format_timestamp: (args, ctx) =>
    `TO_CHAR(${arg(args, 'timestamp', ctx)}, ${arg(args, 'format', ctx)})`,

  // ── Array ──────────────────────────────────────────────────────
  array_contains: (args, ctx) =>
    `(${arg(args, 'element', ctx)} = ANY(${arg(args, 'array', ctx)}))`,
  array_length: (args, ctx) =>
    `COALESCE(ARRAY_LENGTH(${arg(args, 'array', ctx)}, 1), 0)`,
  array_element: (args, ctx) => {
    // Postgres arrays are 1-indexed; user-facing index is 0-based to
    // match Foundry / most expression libs. Add 1 at compile time.
    const array = arg(args, 'array', ctx);
    const index = arg(args, 'index', ctx);
    return `(${array})[(${index}) + 1]`;
  },
  array_distinct: (args, ctx) => {
    const array = arg(args, 'array', ctx);
    return `ARRAY(SELECT DISTINCT u FROM UNNEST(${array}) AS u)`;
  },

  // ── Object / Map ───────────────────────────────────────────────
  // Stored as jsonb in Postgres — our Object base type maps there.
  get_field: (args, ctx) =>
    `(${arg(args, 'object', ctx)} ->> ${arg(args, 'field', ctx)})`,
  has_key: (args, ctx) =>
    `((${arg(args, 'object', ctx)}) ? (${arg(args, 'key', ctx)}))`,
  json_parse: (args, ctx) =>
    `((${arg(args, 'string', ctx)})::jsonb)`,
};
