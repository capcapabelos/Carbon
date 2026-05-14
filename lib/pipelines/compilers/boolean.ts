// lib/pipelines/compilers/boolean.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Boolean transforms.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  assertHomogeneousGroup,
  buildColumnOrLiteralExpr,
  CompileFn,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireString,
} from './_helpers';

function nAryBoolean(op: 'AND' | 'OR'): CompileFn {
  return (state, inputRef, inputSchema) => {
    const cols   = (state.params.columns as string[]) ?? [];
    const output = requireString(state.params.output, `${op}: output`);
    if (cols.length === 0) {
      throw new Error(`${op === 'AND' ? 'And' : 'Or'}: at least one column required`);
    }
    cols.forEach((c) => requireColumn(inputSchema, c, op));
    const expr = `(${cols.map((c) => quoteIdent(c)).join(` ${op} `)})`;
    return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
  };
}

const compileAnd = nAryBoolean('AND');
const compileOr  = nAryBoolean('OR');

const compileNot: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Not: column');
  const output = String(state.params.output ?? '{col}_not').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Not');
  return addColumnStep(inputRef, inputSchema, `(NOT ${quoteIdent(column)})`, output, 'Boolean');
};

const compileEquals: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,  'Equals: left');
  const output = requireString(state.params.output, 'Equals: output');
  requireColumn(inputSchema, left, 'Equals left');
  // Phase 6 — `right` is now a structured `columnOrLiteral` value.
  // The helper validates column refs against the input schema and
  // emits typed casts for typed literals. Legacy raw-string
  // persistence is migrated transparently by `parseColumnOrLiteral`.
  const { sql: rightSql } = buildColumnOrLiteralExpr(state.params.right, inputSchema, 'Equals: right');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(left)} = ${rightSql})`,
    output, 'Boolean',
  );
};

// Q.Boolean Phase A — pairwise comparisons share the Equals shape:
// `left` (column) <op> `right` (column-or-literal). Phase 6 — `right`
// goes through the columnOrLiteral helper.
function comparisonCompiler(label: string, op: '>' | '>=' | '<' | '<='): CompileFn {
  return (state, inputRef, inputSchema) => {
    const left   = requireString(state.params.left,  `${label}: left`);
    const output = requireString(state.params.output, `${label}: output`);
    requireColumn(inputSchema, left, `${label} left`);
    const { sql: rightSql } = buildColumnOrLiteralExpr(state.params.right, inputSchema, `${label}: right`);
    return addColumnStep(
      inputRef, inputSchema,
      `(${quoteIdent(left)} ${op} ${rightSql})`,
      output, 'Boolean',
    );
  };
}

const compileGreaterThan         = comparisonCompiler('Greater than',           '>');
const compileGreaterThanOrEquals = comparisonCompiler('Greater than or equals', '>=');
const compileLessThan            = comparisonCompiler('Less than',              '<');
const compileLessThanOrEquals    = comparisonCompiler('Less than or equals',    '<=');

// Q.Boolean Phase B — Is in (membership) / Least / Greatest.

const compileIsIn: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column, 'Is in: column');
  const valuesRaw = requireString(state.params.values, 'Is in: values');
  const output    = requireString(state.params.output, 'Is in: output');
  requireColumn(inputSchema, column, 'Is in');

  let values: unknown[];
  try {
    values = JSON.parse(valuesRaw);
  } catch (e: any) {
    throw new Error(`Is in: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Is in: values must be a non-empty JSON array');
  }
  // Mirror Create null value: cast column to text and compare against
  // string literals. Lets users mix numeric + string sentinels in the
  // same array without bothering with Postgres type coercion.
  const inList = values.map((v) => quoteLiteral(String(v))).join(', ');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(column)}::text IN (${inList}))`,
    output, 'Boolean',
  );
};

function leastGreatestCompiler(label: string, sql: 'LEAST' | 'GREATEST'): CompileFn {
  return (state, inputRef, inputSchema) => {
    const cols   = (state.params.columns as string[]) ?? [];
    const output = requireString(state.params.output, `${label}: output`);
    if (cols.length === 0) {
      throw new Error(`${label}: at least one column required`);
    }
    const firstCol = requireColumn(inputSchema, cols[0], label);
    cols.slice(1).forEach((c) => requireColumn(inputSchema, c, label));
    // Phase 3 — LEAST/GREATEST need a common type across args
    // (Postgres errors with "function least(integer, text) does not
    // exist" otherwise). Catch heterogeneous picks at compile time.
    assertHomogeneousGroup(cols, inputSchema, label);
    const expr = `${sql}(${cols.map((c) => quoteIdent(c)).join(', ')})`;
    return addColumnStep(inputRef, inputSchema, expr, output, firstCol.type);
  };
}

const compileLeast    = leastGreatestCompiler('Least',    'LEAST');
const compileGreatest = leastGreatestCompiler('Greatest', 'GREATEST');

// Q.Boolean Phase E — "Not any" — TRUE iff none of the inputs is TRUE.
const compileNotAny: CompileFn = (state, inputRef, inputSchema) => {
  const cols   = (state.params.columns as string[]) ?? [];
  const output = requireString(state.params.output, 'Not any: output');
  if (cols.length === 0) {
    throw new Error('Not any: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Not any'));
  const expr = `(NOT (${cols.map((c) => quoteIdent(c)).join(' OR ')}))`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
};

const compileIsNull: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is null: column');
  const output = String(state.params.output ?? '{col}_is_null').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is null');
  return addColumnStep(inputRef, inputSchema, `(${quoteIdent(column)} IS NULL)`, output, 'Boolean');
};

const compileIsNotNull: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is not null: column');
  const output = String(state.params.output ?? '{col}_is_not_null').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is not null');
  return addColumnStep(inputRef, inputSchema, `(${quoteIdent(column)} IS NOT NULL)`, output, 'Boolean');
};

export const BOOLEAN_COMPILERS = {
  'And':                     compileAnd,
  'Or':                      compileOr,
  'Not':                     compileNot,
  'Equals':                  compileEquals,
  'Greater than':            compileGreaterThan,
  'Greater than or equals':  compileGreaterThanOrEquals,
  'Less than':               compileLessThan,
  'Less than or equals':     compileLessThanOrEquals,
  'Is in':                   compileIsIn,
  'Least':                   compileLeast,
  'Greatest':                compileGreatest,
  'Is null':                 compileIsNull,
  'Is not null':             compileIsNotNull,
  'Not any':                 compileNotAny,
} as const;
