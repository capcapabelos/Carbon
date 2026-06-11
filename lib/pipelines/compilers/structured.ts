// lib/pipelines/compilers/structured.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Structured (Object / Array / Vector) transforms.
//
// Inputs of group 'Structured' come projected as `jsonb` (see
// runtime.ts SQL_CAST). All the helpers here operate on jsonb values.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  buildLenientGuard,
  CompiledStep,
  CompileFn,
  litToJsonbSql,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireString,
  type RuntimeFallbackInfo,
  type SchemaColumn,
} from './_helpers';
// Phase 9 — array lambda predicates compile through a real grammar
// (parser + AST + emitter) instead of the legacy token-aware rewriter.
// The legacy `rewriteArrayPredicate` passed unknown SQL tokens through
// verbatim — a vector for cross-workspace exfiltration under the
// service-role pool. The new `compileArrayPredicate` rejects anything
// outside a restricted grammar. The element alias (`__e`) is
// unchanged so the surrounding SQL framing keeps working.
import { ARRAY_LAMBDA_ELEMENT_ALIAS, compileArrayPredicate } from './arrayPredicate';
import type { WidgetState } from '../transformSpecs';

// Phase 4 — wrap a JSONB-array operation in a `jsonb_typeof = 'array'`
// guard when the widget opts into `on_error: 'Set to NULL'`. Returns
// the (possibly-wrapped) SQL and the runtimeFallbacks entry the
// preview endpoint counts. Used by 8 single-column array transforms
// (Array distinct/length/max/min/filter/All/Any/elements-distinct).
function withArrayShapeGuard(
  state: WidgetState,
  column: string,
  strictExpr: string,
): { expr: string; runtimeFallbacks?: RuntimeFallbackInfo[] } {
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') return { expr: strictExpr };
  const colRef = quoteIdent(column);
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard: `jsonb_typeof(${colRef}) = 'array'`,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  return { expr, runtimeFallbacks: [fallback] };
}

// Two-column variant for `Arrays have intersection` — guard checks
// both inputs. Attribution falls on the `left` column for the
// preview badge; the failPredicate references both sides.
function withTwoArrayShapeGuard(
  state: WidgetState,
  left: string,
  right: string,
  strictExpr: string,
): { expr: string; runtimeFallbacks?: RuntimeFallbackInfo[] } {
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') return { expr: strictExpr };
  const lRef = quoteIdent(left);
  const rRef = quoteIdent(right);
  const safeGuard =
    `jsonb_typeof(${lRef}) = 'array' AND jsonb_typeof(${rRef}) = 'array'`;
  const { expr, fallback } = buildLenientGuard({
    column: left,
    safeGuard,
    strictExpr,
    fallbackExpr: 'NULL',
    failPredicate:
      `(NOT (${safeGuard}) AND ${lRef} IS NOT NULL AND ${rRef} IS NOT NULL)`,
  });
  return { expr, runtimeFallbacks: [fallback] };
}

const compileAddOrUpdateMap: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Add/update map: column');
  const key    = requireString(state.params.key,    'Add/update map: key');
  const value  = requireString(state.params.value,  'Add/update map: value');
  const output = String(state.params.output ?? '{col}_updated').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Add/update map');
  // Phase 3 — `litToJsonbSql` infers the primitive's JSONB type
  // (boolean / number / null / string) instead of forcing text. Lets
  // users genuinely add `{ "active": true }` or `{ "count": 42 }`.
  const expr = `jsonb_set(${quoteIdent(column)}, ARRAY[${quoteLiteral(key)}], ${litToJsonbSql(value)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Object');
};

const compileAddOrUpdateStructField: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Add/update struct: column');
  const field  = requireString(state.params.field,  'Add/update struct: field');
  const value  = requireString(state.params.value,  'Add/update struct: value');
  const output = String(state.params.output ?? '{col}_updated').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Add/update struct');
  const expr = `jsonb_set(${quoteIdent(column)}, ARRAY[${quoteLiteral(field)}], ${litToJsonbSql(value)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Object');
};

const compileArrayContains: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Array contains: column');
  const value  = requireString(state.params.value,  'Array contains: value');
  const output = String(state.params.output ?? '{col}_contains').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array contains');
  // Phase 3 — preserve the primitive's JSONB type so `[1, 2, 3] @>
  // [42]` matches numeric arrays correctly (pre-Phase-3 every value
  // was forced to text → silently missed numeric / boolean elements).
  const expr = `(${quoteIdent(column)} @> jsonb_build_array(${litToJsonbSql(value)}))`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
};

const compileArrayDistinct: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Array distinct: column');
  const output = String(state.params.output ?? '{col}_distinct').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array distinct');
  const strictExpr =
    `(SELECT jsonb_agg(DISTINCT __elem) FROM jsonb_array_elements(${quoteIdent(column)}) AS __elem)`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Array');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

const compileArrayLength: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Array length: column');
  const output = String(state.params.output ?? '{col}_length').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array length');
  const strictExpr = `jsonb_array_length(${quoteIdent(column)})`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Integer');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

function arrayMinMax(which: 'MAX' | 'MIN'): CompileFn {
  return (state, inputRef, inputSchema): CompiledStep => {
    const column = requireString(state.params.column, `Array ${which.toLowerCase()}: column`);
    const output = String(state.params.output ?? `{col}_${which.toLowerCase()}`).replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, `Array ${which.toLowerCase()}`);
    // Phase F4 — only fold NUMBER elements. The old form cast every
    // element `__elem::text::numeric`, so a JSON null ('null'::numeric)
    // or a string element aborted the whole run — even in lenient mode,
    // whose guard only checked `jsonb_typeof(col) = 'array'`, not the
    // elements. Filtering to number elements makes MAX/MIN skip them
    // (as SQL MAX skips NULL); an all-non-number array yields NULL.
    const strictExpr =
      `(SELECT ${which}(__elem::text::numeric) FROM jsonb_array_elements(${quoteIdent(column)}) AS __elem ` +
      `WHERE jsonb_typeof(__elem) = 'number')`;
    const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
    const step = addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
    return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
  };
}

const compileArrayMax = arrayMinMax('MAX');
const compileArrayMin = arrayMinMax('MIN');

// Q.Boolean Phase D — Structured-side predicates.
// All operate on jsonb (the runtime projection of any Structured col).

const compileArrayContainsNull: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Array contains null: column');
  const output = String(state.params.output ?? '{col}_has_null').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array contains null');
  // The jsonb @> operator with `'[null]'` is the canonical "array
  // contains a JSON null element" check (much cheaper than unnesting).
  const expr = `(${quoteIdent(column)} @> '[null]'::jsonb)`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
};

const compileArrayElementsAreDistinct: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Array elements are distinct: column');
  const output = String(state.params.output ?? '{col}_distinct_elements').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array elements are distinct');
  // Compare cardinality(input) vs cardinality(distinct input). Both
  // sides treat JSON null as a regular value (jsonb_array_elements
  // emits SQL non-NULL rows even for JSON null elements), so the
  // count is honest. NULL input → NULL output (standard SQL).
  const strictExpr =
    `(jsonb_array_length(${quoteIdent(column)}) = ` +
    `(SELECT COUNT(DISTINCT __e) FROM jsonb_array_elements(${quoteIdent(column)}) AS __e))`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

const compileArraysHaveIntersection: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const left   = requireString(state.params.left,   'Arrays have intersection: left');
  const right  = requireString(state.params.right,  'Arrays have intersection: right');
  const output = requireString(state.params.output, 'Arrays have intersection: output');
  requireColumn(inputSchema, left,  'Arrays have intersection left');
  requireColumn(inputSchema, right, 'Arrays have intersection right');
  // Postgres has no native overlap operator on jsonb arrays. Idiom:
  // unnest the left side and ask the right side if it contains any
  // element. EXISTS short-circuits, so this is O(|left|) worst case.
  const strictExpr =
    `(EXISTS (SELECT 1 FROM jsonb_array_elements(${quoteIdent(left)}) AS __e ` +
    `WHERE ${quoteIdent(right)} @> jsonb_build_array(__e)))`;
  const { expr, runtimeFallbacks } = withTwoArrayShapeGuard(state, left, right, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

const compileIsEmptyStruct: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Is empty struct: column');
  const output = String(state.params.output ?? '{col}_is_empty').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Is empty struct');
  // Strict object check — `'[]'::jsonb` and scalars don't qualify.
  const expr = `(${quoteIdent(column)} = '{}'::jsonb)`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
};

// ── Array lambdas (filter / all / any) ──────────────────────────────
// User predicate references the element as `x` (with optional dot/index
// path). The evaluator rewrites it into `__e`-bound JSONB extractions.
// See arrayLambda.ts for the convention.

const compileArrayFilter: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column     = requireString(state.params.column,     'Array filter: column');
  const expression = requireString(state.params.expression, 'Array filter: expression');
  const output     = String(state.params.output ?? '{col}_filtered').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Array filter');
  const predicate = compileArrayPredicate(expression);
  // COALESCE → empty arrays after filtering stay as `[]` instead of NULL.
  const strictExpr =
    `COALESCE(\n` +
    `      (SELECT jsonb_agg(${ARRAY_LAMBDA_ELEMENT_ALIAS})\n` +
    `       FROM jsonb_array_elements(${quoteIdent(column)}) AS ${ARRAY_LAMBDA_ELEMENT_ALIAS}\n` +
    `       WHERE ${predicate}),\n` +
    `      '[]'::jsonb\n` +
    `    )`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Array');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

const compileAllArrayElementsSatisfy: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column     = requireString(state.params.column,     'All array elements satisfy: column');
  const expression = requireString(state.params.expression, 'All array elements satisfy: expression');
  const output     = String(state.params.output ?? '{col}_all').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'All array elements satisfy');
  const predicate = compileArrayPredicate(expression);
  // NOT EXISTS over the negation — naturally returns TRUE for empty
  // arrays (vacuous truth), which matches the standard semantics.
  const strictExpr =
    `(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${quoteIdent(column)}) AS ${ARRAY_LAMBDA_ELEMENT_ALIAS} WHERE NOT (${predicate})))`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

const compileAnyArrayElementSatisfies: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column     = requireString(state.params.column,     'Any array element satisfies: column');
  const expression = requireString(state.params.expression, 'Any array element satisfies: expression');
  const output     = String(state.params.output ?? '{col}_any').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Any array element satisfies');
  const predicate = compileArrayPredicate(expression);
  const strictExpr =
    `(EXISTS (SELECT 1 FROM jsonb_array_elements(${quoteIdent(column)}) AS ${ARRAY_LAMBDA_ELEMENT_ALIAS} WHERE ${predicate}))`;
  const { expr, runtimeFallbacks } = withArrayShapeGuard(state, column, strictExpr);
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
  return runtimeFallbacks ? { ...step, runtimeFallbacks } : step;
};

// ── Q.Structured Phase A — JSONB path parser ────────────────────────
// Parses dot-notation paths into a chained jsonb extraction expression.
// Examples (with terminalText=true):
//   "name"               → col->>'name'
//   "address.city"       → col->'address'->>'city'
//   "items.0.price"      → col->'items'->0->>'price'   (numeric → array index)
// With terminalText=false (JSON return), every step uses `->`.

function jsonPathToSql(baseExpr: string, path: string, terminalText: boolean): string {
  const segments = path.split('.').map((s) => s.trim()).filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error(`Invalid struct field path: "${path}"`);
  }
  let expr = baseExpr;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    const op = isLast && terminalText ? '->>' : '->';
    // Numeric segments are array indices; non-numeric are object keys.
    const isNumeric = /^\d+$/.test(seg);
    const operand = isNumeric ? seg : `'${seg.replace(/'/g, "''")}'`;
    expr = `${expr}${op}${operand}`;
  }
  return expr;
}

function pathToColumnSlug(path: string): string {
  return path.replace(/\./g, '_');
}

const compileGetStructField: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Get struct field: column');
  const path   = requireString(state.params.field,  'Get struct field: field');
  const asType = String(state.params.as_type ?? 'Text');
  const slug   = pathToColumnSlug(path);
  const output = String(state.params.output ?? '{col}_{field}')
    .replace(/\{col\}/g, column)
    .replace(/\{field\}/g, slug);
  requireColumn(inputSchema, column, 'Get struct field');
  const terminalText = asType === 'Text';
  const expr = jsonPathToSql(quoteIdent(column), path, terminalText);
  const outputType = terminalText ? 'String' : 'Object';
  return addColumnStep(inputRef, inputSchema, expr, output, outputType);
};

// Multi-add of N derived columns — mirrors `addColumnStep` shape but
// projects every input column explicitly so the schema is preserved.
const compileExtractManyStructFields: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column, 'Extract many struct fields: column');
  const fieldsRaw = requireString(state.params.fields, 'Extract many struct fields: fields');
  const prefix    = String(state.params.prefix ?? '');
  const asType    = String(state.params.as_type ?? 'Text');
  requireColumn(inputSchema, column, 'Extract many struct fields');

  let paths: unknown[];
  try {
    paths = JSON.parse(fieldsRaw);
  } catch (e: any) {
    throw new Error(`Extract many struct fields: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error('Extract many struct fields: fields must be a non-empty JSON array');
  }

  const terminalText = asType === 'Text';
  const newColType = terminalText ? 'String' : 'Object';
  const projections: string[] = [];
  const newSchemaCols: SchemaColumn[] = [];
  const seenNames = new Set(inputSchema.map((c) => c.name));
  for (const p of paths) {
    if (typeof p !== 'string' || p.trim() === '') {
      throw new Error('Extract many struct fields: every path must be a non-empty string');
    }
    const path = p.trim();
    const colName = `${prefix}${pathToColumnSlug(path)}`;
    if (seenNames.has(colName)) {
      throw new Error(`Extract many struct fields: output name "${colName}" collides with an existing column — set a prefix`);
    }
    seenNames.add(colName);
    const expr = jsonPathToSql(quoteIdent(column), path, terminalText);
    projections.push(`${expr} AS ${quoteIdent(colName)}`);
    newSchemaCols.push({ name: colName, type: newColType, nullable: true });
  }

  const sql = `  SELECT *,\n         ${projections.join(',\n         ')}\n  FROM ${inputRef}`;
  return { sql, outputSchema: [...inputSchema, ...newSchemaCols] };
};

// ── Q.Structured Phase B — construction + rename ────────────────────

const compileCreateStructColumn: CompileFn = (state, inputRef, inputSchema) => {
  const mappingsRaw = requireString(state.params.mappings, 'Create struct column: mappings');
  const output      = requireString(state.params.output,   'Create struct column: output');

  let mappings: Record<string, unknown>;
  try {
    mappings = JSON.parse(mappingsRaw);
  } catch (e: any) {
    throw new Error(`Create struct column: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
    throw new Error('Create struct column: mappings must be a JSON object');
  }
  const entries = Object.entries(mappings);
  if (entries.length === 0) {
    throw new Error('Create struct column: at least one mapping required');
  }

  const args: string[] = [];
  for (const [key, sourceCol] of entries) {
    if (typeof sourceCol !== 'string' || sourceCol.trim() === '') {
      throw new Error(`Create struct column: value for "${key}" must be a column name`);
    }
    requireColumn(inputSchema, sourceCol, 'Create struct column source');
    args.push(`${quoteLiteral(key)}, ${quoteIdent(sourceCol)}`);
  }
  const expr = `jsonb_build_object(${args.join(', ')})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Object');
};

const compileRenameStructField: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column,   'Rename struct field: column');
  const oldName = requireString(state.params.old_name, 'Rename struct field: old_name');
  const newName = requireString(state.params.new_name, 'Rename struct field: new_name');
  const output  = String(state.params.output ?? '{col}_renamed').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Rename struct field');
  // CASE preserves shape on missing key — silent pass-through is the
  // sane default for renaming a key that may not be in every row.
  const col = quoteIdent(column);
  const oldL = quoteLiteral(oldName);
  const newL = quoteLiteral(newName);
  const expr =
    `CASE WHEN ${col} ? ${oldL} ` +
    `THEN jsonb_set(${col} - ${oldL}, ARRAY[${newL}], ${col}->${oldL}) ` +
    `ELSE ${col} END`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Object');
};

// ── Q.Structured Phase C — flatten (schema-changing) ────────────────
// Like Extract many, but DROPS the source column. Output schema =
// (input - column) + N flattened cols.

const compileFlattenStruct: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column, 'Flatten struct: column');
  const fieldsRaw = requireString(state.params.fields, 'Flatten struct: fields');
  const prefix    = String(state.params.prefix ?? '');
  const asType    = String(state.params.as_type ?? 'Text');
  requireColumn(inputSchema, column, 'Flatten struct');

  let paths: unknown[];
  try {
    paths = JSON.parse(fieldsRaw);
  } catch (e: any) {
    throw new Error(`Flatten struct: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error('Flatten struct: fields must be a non-empty JSON array');
  }

  const terminalText = asType === 'Text';
  const newColType = terminalText ? 'String' : 'Object';
  // Project every input col EXCEPT the one we're flattening.
  const keptCols = inputSchema.filter((c) => c.name !== column);
  const projections: string[] = keptCols.map((c) => quoteIdent(c.name));
  const newSchemaCols: SchemaColumn[] = [];
  const seenNames = new Set(keptCols.map((c) => c.name));
  for (const p of paths) {
    if (typeof p !== 'string' || p.trim() === '') {
      throw new Error('Flatten struct: every path must be a non-empty string');
    }
    const path = p.trim();
    const colName = `${prefix}${pathToColumnSlug(path)}`;
    if (seenNames.has(colName)) {
      throw new Error(`Flatten struct: output name "${colName}" collides with an existing column — set a prefix`);
    }
    seenNames.add(colName);
    const expr = jsonPathToSql(quoteIdent(column), path, terminalText);
    projections.push(`${expr} AS ${quoteIdent(colName)}`);
    newSchemaCols.push({ name: colName, type: newColType, nullable: true });
  }

  const sql = `  SELECT ${projections.join(', ')}\n  FROM ${inputRef}`;
  return { sql, outputSchema: [...keptCols, ...newSchemaCols] };
};

export const STRUCTURED_COMPILERS = {
  'Add or update map':              compileAddOrUpdateMap,
  'Add or update struct field':     compileAddOrUpdateStructField,
  'Array contains':                 compileArrayContains,
  'Array contains null':            compileArrayContainsNull,
  'Array distinct':                 compileArrayDistinct,
  'Array elements are distinct':    compileArrayElementsAreDistinct,
  'Array filter':                   compileArrayFilter,
  'Array length':                   compileArrayLength,
  'Array max':                      compileArrayMax,
  'Array min':                      compileArrayMin,
  'Arrays have intersection':       compileArraysHaveIntersection,
  'Is empty struct':                compileIsEmptyStruct,
  'All array elements satisfy':     compileAllArrayElementsSatisfy,
  'Any array element satisfies':    compileAnyArrayElementSatisfies,
  // Q.Structured — Phase A
  'Get struct field':               compileGetStructField,
  'Extract many struct fields':     compileExtractManyStructFields,
  // Q.Structured — Phase B
  'Create struct column':           compileCreateStructColumn,
  'Rename struct field':            compileRenameStructField,
  // Q.Structured — Phase C
  'Flatten struct':                 compileFlattenStruct,
} as const;
