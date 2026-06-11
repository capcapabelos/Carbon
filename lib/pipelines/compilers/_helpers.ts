// lib/pipelines/compilers/_helpers.ts
// ═══════════════════════════════════════════════════════════════════
// Shared utilities for the per-transform SQL compilers. Phase F splits
// compilers by category — every category file imports from here.
//
// Phase 1 (audit hardening) — adds reusable validators that codify the
// patterns identified by the iterability audit (output collisions,
// type guards, fn-aware aggs, regex syntax, literal type inference,
// homogeneity, typed-literal SQL). Every helper throws
// `ProblemReportError` with a stable `ProblemCode` so the compileStack
// catch block can record structured problems instead of opaque strings.
// ═══════════════════════════════════════════════════════════════════

import {
  parseColumnOrLiteral,
  type ColumnOrLiteralValue,
  type WidgetState,
} from '../transformSpecs';
import { problem, ProblemReportError } from '../problems';
import { getBaseType, toCanonicalName } from '@/lib/types/base-types';

// Re-export so per-category compilers can import the problem factory
// from a single surface (`./_helpers`) without a second import line.
export { problem, ProblemReportError } from '../problems';

export interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
  /** True when the ingestion layer marked this column as the table's
   *  primary key. Database adapters (Postgres / MySQL / Oracle / etc.)
   *  introspect `information_schema.key_column_usage` and set this
   *  during sync; cloud connectors without introspection rely on the
   *  heuristic fallback in `columnsToSchema()`. Surfaced through the
   *  effective-schema endpoint so output editors (object_type detail's
   *  PK + Title auto-assignment, in particular) can pick the right
   *  property without re-running heuristics on the client. */
  isPrimaryKey?: boolean;
}

/** T1.2 — generic runtime-fallback metadata. Any transform that
 *  short-circuits a per-row computation when input is unfit (Cast in
 *  lenient/default modes, Parse JSON string with on_error, Map values
 *  set to NULL on unmapped, …) populates one entry per affected
 *  column. The preview endpoint runs a single batch COUNT query
 *  against `inputCteName WHERE failPredicate` to surface "X rows hit
 *  the fallback" badges in the widget UI. */
export interface RuntimeFallbackInfo {
  /** Column whose per-row fallback may have fired for some rows. */
  column: string;
  /** Predicate (Postgres SQL) that, when evaluated against the
   *  step's INPUT cte, is `true` for rows whose value triggered the
   *  fallback. Rows already NULL are NOT counted (the predicate must
   *  exclude them — e.g. with `AND col IS NOT NULL`). */
  failPredicate: string;
}

export interface CompiledStep {
  sql: string;
  outputSchema: SchemaColumn[];
  /** T1.2 — per-step runtime fallbacks (renamed from `lenientCasts`
   *  in C.4). Generalised so any fallible transform can populate it,
   *  not just Cast. Empty/undefined when the step has no fallbacks. */
  runtimeFallbacks?: RuntimeFallbackInfo[];
}

export type CompileFn = (
  state: WidgetState,
  inputRef: string,
  inputSchema: SchemaColumn[],
) => CompiledStep;

/** Quote a Postgres identifier. Doubles embedded `"` per SQL spec. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Quote a string literal — doubles embedded `'`. Use for values, NOT
 *  identifiers. SQL injection mitigation for compile-time constants
 *  the user typed into a `text` field that we splice into the query. */
export function quoteLiteral(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** Substitute `{col}` and `{fn}` placeholders in an output naming
 *  pattern. Used by every transform that writes a derived column. */
export function applyOutputPattern(pattern: string, col: string, fn?: string): string {
  let out = pattern.replace(/\{col\}/g, col);
  if (fn !== undefined) out = out.replace(/\{fn\}/g, fn.toLowerCase());
  return out;
}

/** Common case: project the input as-is and append a single derived
 *  column. Output schema = input + new col with the given type.
 *
 *  Phase 3 — calls `validateOutputName` so a collision with an
 *  existing input column is caught at compile-time with a clean
 *  OUTPUT_COLLISION code instead of silently producing ambiguous
 *  SQL (`SELECT *, expr AS X` where `*` already includes `X`). */
export function addColumnStep(
  inputRef: string,
  inputSchema: SchemaColumn[],
  expression: string,
  outputName: string,
  outputType: string,
): CompiledStep {
  validateOutputName(inputSchema, outputName);
  const sql = `  SELECT *, ${expression} AS ${quoteIdent(outputName)}\n  FROM ${inputRef}`;
  return {
    sql,
    outputSchema: [
      ...inputSchema,
      { name: outputName, type: outputType, nullable: true },
    ],
  };
}

/** Project all columns explicitly while replacing one column with a
 *  new expression — used by Cast, Fill nulls, Rename column, and the
 *  multi-rename helpers.
 *
 *  Phase 3 — guards against output-schema duplicate names. If any
 *  rename produces a name that another column (renamed or kept-as-is)
 *  already projects, throw OUTPUT_COLLISION instead of emitting
 *  ambiguous SQL. */
export function replaceColumnStep(
  inputRef: string,
  inputSchema: SchemaColumn[],
  replacements: Record<string, { expr: string; newName?: string; newType: string }>,
): CompiledStep {
  const selectParts: string[] = [];
  const outputSchema: SchemaColumn[] = [];
  const seenOutputNames = new Set<string>();
  for (const c of inputSchema) {
    const r = replacements[c.name];
    const finalName = r ? (r.newName ?? c.name) : c.name;
    // Detect a rename whose target collides with another projected
    // column. (Same-name replacements pass through trivially since
    // the source column is being replaced, not duplicated.)
    if (seenOutputNames.has(finalName)) {
      throw problem({
        severity: 'error',
        dimension: 'schema',
        code: 'OUTPUT_COLLISION',
        message: `Output column "${finalName}" collides with an existing column`,
        actionable: 'Pick a different output name, or drop the colliding column first.',
        context: { name: finalName },
      });
    }
    seenOutputNames.add(finalName);
    if (r) {
      selectParts.push(`${r.expr} AS ${quoteIdent(finalName)}`);
      // Forward isPrimaryKey: a rename or a cast of a PK column
      // keeps the row-identifier semantics — only the name / type
      // surface changes. Without this the flag drops as soon as the
      // user casts `id` to a different SQL type.
      outputSchema.push({
        name: finalName,
        type: r.newType,
        nullable: c.nullable,
        isPrimaryKey: c.isPrimaryKey,
      });
    } else {
      selectParts.push(quoteIdent(c.name));
      outputSchema.push(c);
    }
  }
  const sql = `  SELECT ${selectParts.join(', ')}\n  FROM ${inputRef}`;
  return { sql, outputSchema };
}

/** Resolve a column from the schema or throw with a clear message. */
export function requireColumn(schema: SchemaColumn[], name: string, label = 'column'): SchemaColumn {
  const found = schema.find((c) => c.name === name);
  if (!found) {
    throw problem({
      severity: 'error',
      dimension: 'schema',
      code: 'COLUMN_NOT_FOUND',
      message: `${label} "${name}" not found in input schema`,
      actionable: 'Verify the upstream widget produces this column, or pick a different one.',
      context: { column: name, label },
    });
  }
  return found;
}

/** Coerce + range-validate a numeric param. */
export function requireNumber(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'INVALID_PARAM_VALUE',
      message: `${label} must be a number`,
      actionable: 'Enter a valid numeric value.',
      context: { label, received: value },
    });
  }
  return n;
}

/** Coerce + non-empty validate a string param. */
export function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `${label} is required`,
      actionable: 'Fill in this required field.',
      context: { label },
    });
  }
  return value;
}

/** Convert ASC/DESC display → SQL keyword. */
export function directionSql(direction: unknown): 'ASC' | 'DESC' {
  return String(direction).toLowerCase().startsWith('desc') ? 'DESC' : 'ASC';
}

/** Q.Aggregate Phase C — translate a `nulls` field value to the SQL
 *  fragment to append after `ORDER BY col DIR`. Returns an empty
 *  string for "Default" (or any unrecognised value), which lets
 *  Postgres apply its built-in rule: NULLS LAST for ASC, NULLS FIRST
 *  for DESC. The leading space is part of the return so callers can
 *  splice it directly without conditional padding. */
export function nullsSql(value: unknown): '' | ' NULLS FIRST' | ' NULLS LAST' {
  const s = String(value ?? '').trim().toUpperCase();
  if (s === 'NULLS FIRST') return ' NULLS FIRST';
  if (s === 'NULLS LAST')  return ' NULLS LAST';
  return '';
}

// ── Aggregation function dispatcher ───────────────────────────────
// Used by Aggregate / Aggregate multiple columns / Rollup. Returns
// the function-call expression for a single column. Median uses
// `WITHIN GROUP` syntax — handled separately so we don't have to
// bake it into the table.

const SQL_AGG: Record<string, string> = {
  Sum:             'SUM',
  Avg:             'AVG',
  Count:           'COUNT',
  'Count distinct':'COUNT_DISTINCT',
  Min:             'MIN',
  Max:             'MAX',
  Stddev:          'STDDEV_SAMP',
  Variance:        'VAR_SAMP',
  First:           'FIRST_VALUE',
  Last:            'LAST_VALUE',
};

export function aggExpression(fn: string, columnRef: string): string {
  if (fn === 'Median') {
    return `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${columnRef})`;
  }
  if (fn === 'Count distinct') {
    return `COUNT(DISTINCT ${columnRef})`;
  }
  const sqlFn = SQL_AGG[fn];
  if (!sqlFn) throw new Error(`Unsupported aggregation function "${fn}"`);
  return `${sqlFn}(${columnRef})`;
}

export function inferAggOutputType(fn: string, inputType: string): string {
  if (fn === 'Count' || fn === 'Count distinct') return 'Long';
  if (fn === 'Min' || fn === 'Max' || fn === 'First' || fn === 'Last') return inputType;
  return 'Decimal';
}

// ═══════════════════════════════════════════════════════════════════
// Phase 1 helpers — patterns from the audit, codified once and reused.
// Each helper throws a `ProblemReportError` with a stable code so the
// compileStack catch block can record structured problems instead of
// opaque error strings.
// ═══════════════════════════════════════════════════════════════════

// ── Internal: type group lookup ────────────────────────────────────
// Resolves a base type ('Integer' / 'String' / 'GeoPoint' / …) to its
// group ('Numeric' / 'String' / 'Geospatial' / …) using BASE_TYPES as
// the source of truth. Unknown types return 'Unknown' (helpers treat
// that as "can't classify, allow" to avoid false positives on opaque
// types from external sources).

// Phase F0 — unify with the UI resolver (transformSpecs.getColumnGroup):
// resolve known raw db-type aliases ('int8' → 'Long' → Numeric) via
// toCanonicalName so a column stored as a raw type is type-guarded
// here exactly as the picker filters it. Genuinely opaque types
// (no canonical, no BASE_TYPES entry) stay 'Unknown' → permissive,
// preserving the compiler's "don't block what we can't classify" policy.
function getColumnGroupForType(type: string): string {
  const entry = getBaseType(toCanonicalName(type));
  return entry?.group ?? 'Unknown';
}

// ── 1. validateOutputName ──────────────────────────────────────────

/** Validate that an output column name doesn't collide with an
 *  existing column in the input schema. Opt-in: callers pass the
 *  schema and the prospective name; throws `OUTPUT_COLLISION` if a
 *  column with that name already exists. The `allowReplace` opt is
 *  used by transforms that intentionally replace an input column
 *  (e.g. Cast, Fill nulls — they project the column with the same
 *  name and a different expression, so a collision is the point).
 *
 *  Empty `name` throws `MISSING_PARAM` so this can subsume the
 *  required-field check for `output` fields. */
export function validateOutputName(
  schema: SchemaColumn[],
  name: string,
  opts: { label?: string; allowReplace?: boolean } = {},
): void {
  const { label = 'Output column name', allowReplace = false } = opts;
  if (!name || name.trim() === '') {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `${label} is required`,
      actionable: 'Fill in this required field.',
      context: { label },
    });
  }
  if (allowReplace) return;
  const collision = schema.find((c) => c.name === name);
  if (collision) {
    throw problem({
      severity: 'error',
      dimension: 'schema',
      code: 'OUTPUT_COLLISION',
      message: `${label} "${name}" collides with an existing column`,
      actionable: 'Pick a different output name, or use a prefix/suffix.',
      context: { name, label },
    });
  }
}

// ── 2. inferTypeFromLiteral ────────────────────────────────────────

/** Best-effort inference of a base type from a textual literal. Used
 *  by transforms that emit a constant or literal-driven derived
 *  column (Add constant column, If condition, Map values). Returns
 *  'String' as a safe fallback so downstream type matching never
 *  throws on opaque inputs. */
export function inferTypeFromLiteral(value: string): string {
  if (value === '') return 'String';
  const trimmed = value.trim();

  // Boolean
  if (/^(true|false)$/i.test(trimmed)) return 'Boolean';
  // Integer (no decimal point, no exponent)
  if (/^-?\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isSafeInteger(n)) return 'Integer';
    return 'Decimal'; // big int that exceeds JS safe range
  }
  // Decimal — has a dot, optionally exponent
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) return 'Decimal';
  // Timestamp YYYY-MM-DDTHH... or YYYY-MM-DD HH... (check before Date)
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed)) return 'Timestamp';
  // ISO Date YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'Date';
  return 'String';
}

// ── 3. assertHomogeneousGroup ──────────────────────────────────────

/** Assert that a set of columns are all in the same compatibility
 *  group. Used by COALESCE / LEAST / GREATEST where Postgres requires
 *  a common type. Returns the shared group name; throws
 *  `TYPE_HOMOGENEITY` on mismatch. Empty list returns '' — caller's
 *  required-fields check is responsible for rejecting empty input. */
export function assertHomogeneousGroup(
  cols: string[],
  schema: SchemaColumn[],
  label: string,
): string {
  if (cols.length === 0) return '';
  const groups = cols.map((c) => {
    const colSchema = schema.find((s) => s.name === c);
    return colSchema ? getColumnGroupForType(colSchema.type) : 'Unknown';
  });
  // Filter out 'Unknown' — opaque types can't disprove homogeneity.
  const classified = groups.filter((g) => g !== 'Unknown');
  const unique = new Set(classified);
  if (unique.size > 1) {
    throw problem({
      severity: 'error',
      dimension: 'type-guard',
      code: 'TYPE_HOMOGENEITY',
      message: `${label}: columns have incompatible type groups [${[...unique].join(', ')}]. Cast them to a common type first.`,
      actionable: 'Apply a Cast transform to unify the column types before this widget.',
      context: { columns: cols, groups },
    });
  }
  return [...unique][0] ?? 'Unknown';
}

// ── 4. validateRegexSyntax ─────────────────────────────────────────

/** Try to compile a Postgres-style regex pattern in JS. POSIX (PG)
 *  and PCRE (JS) differ on a few edge cases — lookaheads, named
 *  groups — but 90%+ of real-world patterns are compatible. We catch
 *  the obvious syntax errors that would otherwise only surface as an
 *  opaque runtime error from PG. */
export function validateRegexSyntax(pattern: string, label: string): void {
  if (!pattern) return; // caller's required-check handles emptiness
  try {
    // eslint-disable-next-line no-new
    new RegExp(pattern);
  } catch (e: any) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'INVALID_REGEX',
      message: `${label}: invalid regex pattern — ${e?.message ?? 'unknown syntax error'}`,
      actionable: 'Fix the regex syntax. Note: Postgres uses POSIX regex — some advanced features (lookaheads, named groups) may differ from JS.',
      context: { pattern, jsError: e?.message },
    });
  }
}

// ── 5. assertColumnGroup ───────────────────────────────────────────

/** Assert a column belongs to a specific type group. Stricter than
 *  the spec-level `acceptsGroups` (enforced at picker time) — useful
 *  when a compiler needs to verify the runtime type beyond what the
 *  picker enforced. Phase 2 will use this to add an `Integer` sub-
 *  group for Bit shifts, which need integer specifically rather than
 *  generic Numeric. */
export function assertColumnGroup(
  colName: string,
  schema: SchemaColumn[],
  requiredGroup: string,
  label: string,
): SchemaColumn {
  const col = requireColumn(schema, colName, label);
  const actualGroup = getColumnGroupForType(col.type);
  if (actualGroup === 'Unknown') return col; // opaque type → allow
  if (actualGroup !== requiredGroup) {
    throw problem({
      severity: 'error',
      dimension: 'type-guard',
      code: 'COLUMN_GROUP_MISMATCH',
      message: `${label}: column "${colName}" must be ${requiredGroup}, got ${actualGroup}`,
      actionable: `Pick a ${requiredGroup} column or apply a Cast first.`,
      context: { column: colName, expectedGroup: requiredGroup, actualGroup },
    });
  }
  return col;
}

// ── 5b. assertColumnType ───────────────────────────────────────────
// Stricter than `assertColumnGroup` — restricts to specific base
// types within a group. Closes the audit gap "Sub-group precision
// (Numeric ⊃ Integer)" — Bit shifts need integer-family specifically
// (Short / Integer / Long), not float / double / decimal.

/** Assert a column's exact base type is in the allowed list. Throws
 *  `COLUMN_TYPE_MISMATCH` on mismatch. Returns the column on success. */
export function assertColumnType(
  colName: string,
  schema: SchemaColumn[],
  allowedTypes: string[],
  label: string,
): SchemaColumn {
  const col = requireColumn(schema, colName, label);
  // Phase F0 — resolve raw db-type aliases ('int8' → 'Long') before
  // matching so a column stored as a raw type still satisfies a spec's
  // canonical acceptsTypes list.
  const canonical = toCanonicalName(col.type);
  if (allowedTypes.includes(canonical)) return col;
  // Opaque types: be conservative and let it through (same policy as
  // assertColumnGroup) — we can't classify what we can't recognise.
  if (!getBaseType(canonical)) return col;
  throw problem({
    severity: 'error',
    dimension: 'type-guard',
    code: 'COLUMN_TYPE_MISMATCH',
    message: `${label}: column "${colName}" must be one of [${allowedTypes.join(', ')}], got ${col.type}`,
    actionable: `Pick a column of type ${allowedTypes.join(' / ')}, or apply a Cast first.`,
    context: { column: colName, expectedTypes: allowedTypes, actualType: col.type },
  });
}

// ── 6. assertFnRequiredGroup ───────────────────────────────────────
// Closes the audit gap "fn-aware type guard en aggs" (Aggregate, Pivot,
// Rollup, Window). SUM/AVG/STDDEV/VARIANCE/MEDIAN/PERCENTILE require
// a Numeric arg; everything else (MIN/MAX/COUNT/FIRST/LAST) accepts
// any type.

const FN_REQUIRED_GROUP: Record<string, string> = {
  Sum:        'Numeric',
  Avg:        'Numeric',
  Stddev:     'Numeric',
  Variance:   'Numeric',
  Median:     'Numeric',
  Percentile: 'Numeric',
};

/** Assert that an aggregation function's argument column belongs to
 *  the type group the function requires. No-op for fns that accept
 *  any type. Throws `FN_GROUP_MISMATCH` on mismatch. */
export function assertFnRequiredGroup(
  fn: string,
  colName: string,
  schema: SchemaColumn[],
  label: string,
): void {
  const required = FN_REQUIRED_GROUP[fn];
  if (!required) return; // function accepts any type
  const col = schema.find((c) => c.name === colName);
  if (!col) return; // requireColumn handles missing-column elsewhere
  const actualGroup = getColumnGroupForType(col.type);
  if (actualGroup === 'Unknown') return; // opaque type → allow
  if (actualGroup !== required) {
    throw problem({
      severity: 'error',
      dimension: 'type-guard',
      code: 'FN_GROUP_MISMATCH',
      message: `${label}: ${fn} requires a ${required} column, got ${actualGroup} ("${colName}")`,
      actionable: `Pick a ${required} column or apply a Cast to ${required} first.`,
      context: { fn, column: colName, expectedGroup: required, actualGroup },
    });
  }
}

// ── 7. litToTypedSql ───────────────────────────────────────────────
// Postgres type names per base type — used by litToTypedSql.

const PG_TYPE_FOR: Record<string, string> = {
  Short:     'smallint',
  Integer:   'integer',
  Long:      'bigint',
  Float:     'real',
  Double:    'double precision',
  Decimal:   'numeric',
  Boolean:   'boolean',
  Date:      'date',
  Time:      'time',
  Timestamp: 'timestamptz',
};

function pgTypeFor(type: string): string {
  return PG_TYPE_FOR[type] ?? 'text';
}

// ── Phase 4 — generic lenient-mode helper ──────────────────────────
// Generalises the per-row "safe-guard then fall back to NULL" pattern
// already used by Cast (`on_error: 'Set to NULL'`). Phase 4 applies it
// across math domain (SQRT/LN/LOG), encoding/codec (Decode base64,
// Decode hex, URL decode), JSONB array-shape (9 transforms), and geo
// identical-points (Get bearing).
//
// The failPredicate is the canonical "did this row trigger the
// fallback?" filter — `/preview` runs a single batch COUNT against
// each step's input CTE to power the per-widget "X rows hit fallback"
// badge.

export interface LenientGuardOpts {
  /** Primary column (raw name) for fallback attribution — surfaces in
   *  the widget badge. For multi-column ops (Get bearing) pick one. */
  column: string;
  /** Postgres SQL predicate that evaluates TRUE when the input is
   *  "safe" for the strict path. NULL inputs naturally propagate as
   *  NULL through `safeGuard`, so they don't get counted. */
  safeGuard: string;
  /** Strict (non-lenient) SQL fragment — emitted in the THEN branch. */
  strictExpr: string;
  /** Fallback SQL fragment — emitted in the ELSE branch. Usually
   *  'NULL'; can be a typed cast or a constant. */
  fallbackExpr: string;
  /** Optional override for the failPredicate. Defaults to
   *  `(NOT (safeGuard) AND quoteIdent(column) IS NOT NULL)` which is
   *  correct for single-column guards. Multi-column ops can pass a
   *  custom expression. */
  failPredicate?: string;
}

export interface LenientGuardResult {
  /** The wrapped SQL expression — `CASE WHEN safeGuard THEN strict
   *  ELSE fallback END`. */
  expr: string;
  /** RuntimeFallbackInfo to push into the step's `runtimeFallbacks[]`
   *  so the preview endpoint counts triggers. */
  fallback: RuntimeFallbackInfo;
}

/** Wrap a fallible expression in a `CASE WHEN safe THEN strict ELSE
 *  fallback END` and return the wrapped expression + the
 *  failPredicate the preview endpoint counts. */
export function buildLenientGuard(opts: LenientGuardOpts): LenientGuardResult {
  const expr = `CASE WHEN ${opts.safeGuard} THEN ${opts.strictExpr} ELSE ${opts.fallbackExpr} END`;
  const failPredicate =
    opts.failPredicate ??
    `(NOT (${opts.safeGuard}) AND ${quoteIdent(opts.column)} IS NOT NULL)`;
  return { expr, fallback: { column: opts.column, failPredicate } };
}

// ── Phase 6 — columnOrLiteral SQL fragment builder ─────────────────
// Closes the audit gap "`right` freeform column-or-literal" — the
// comparison family (Equals/GT/GTE/LT/LTE) and Power of used to
// splice the right-hand side as raw SQL, exposing users to PG type
// errors and untyped column-vs-literal ambiguity. With this helper
// the persisted value has explicit `kind` + `literalType`, the
// emitted SQL is a properly quoted ident or typed literal, and
// column references are validated against the input schema.

export interface BuildColumnOrLiteralResult {
  /** The SQL fragment to splice into the surrounding expression. */
  sql: string;
  /** The normalised reference (post legacy-string parse). */
  ref: ColumnOrLiteralValue;
  /** Schema column when `ref.kind === 'column'`, undefined otherwise.
   *  Useful when the caller wants to compare types against another
   *  argument (e.g. left-vs-right type compatibility). */
  columnSchema?: SchemaColumn;
}

/** Resolve a `columnOrLiteral` field value into a SQL fragment.
 *  Validates column existence against the schema, applies typed casts
 *  for typed literals, and emits a clean error code on missing or
 *  malformed input. Accepts both the new typed shape and legacy
 *  raw-string persistence (handled by `parseColumnOrLiteral`). */
export function buildColumnOrLiteralExpr(
  raw: unknown,
  schema: SchemaColumn[],
  label: string,
): BuildColumnOrLiteralResult {
  const ref = parseColumnOrLiteral(raw);
  if (!ref.value || ref.value.trim() === '') {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `${label} is required`,
      actionable: ref.kind === 'column' ? 'Pick a column.' : 'Enter a literal value.',
      context: { label, kind: ref.kind },
    });
  }
  if (ref.kind === 'column') {
    const col = requireColumn(schema, ref.value, label);
    return { sql: quoteIdent(ref.value), ref, columnSchema: col };
  }
  // literal kind — typed cast when literalType is known and not String.
  if (ref.literalType && ref.literalType !== 'String') {
    return { sql: litToTypedSql(ref.value, ref.literalType), ref };
  }
  return { sql: quoteLiteral(ref.value), ref };
}

/** Convert a textual value into a SQL fragment that evaluates to a
 *  JSONB primitive of the appropriate type. Used by Add or update
 *  map / struct field and Array contains, where preserving the
 *  primitive's native JSONB type (number / boolean / null vs.
 *  string) matters for downstream matching:
 *    'true'   → `'true'::jsonb`        (boolean)
 *    'null'   → `'null'::jsonb`        (JSON null)
 *    '42'     → `to_jsonb('42'::numeric)`  (number)
 *    'hello'  → `to_jsonb('hello'::text)`  (string — fallback)
 *
 *  Closes the audit gap "JSONB value-as-text forced" — pre-Phase-3,
 *  every value was wrapped as `to_jsonb(...::text)`, so booleans and
 *  numbers became stringy ("true", "42") and `arr @> [42]` against
 *  numeric arrays silently missed. */
export function litToJsonbSql(value: string): string {
  const trimmed = value.trim();
  if (trimmed === 'true' || trimmed === 'false') return `'${trimmed}'::jsonb`;
  if (trimmed === 'null') return `'null'::jsonb`;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
    return `to_jsonb(${quoteLiteral(trimmed)}::numeric)`;
  }
  return `to_jsonb(${quoteLiteral(value)}::text)`;
}

/** Convert a textual literal to a SQL fragment cast to the target
 *  base type. Used by Fill nulls (column-type-aware default) and any
 *  transform that needs a typed literal in lenient/default modes
 *  (Map values default value, Cast as Decimal default).
 *
 *  Pre-validates the obvious cases at compile time so a bad literal
 *  surfaces a clear error instead of a runtime PG cast failure.
 *  Strings, dates, and times are passed through as text-cast since
 *  PG has good error messages for those. */
export function litToTypedSql(literal: string, targetType: string): string {
  const trimmed = literal.trim();
  const group = getColumnGroupForType(targetType);
  if (group === 'Numeric') {
    if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
      throw problem({
        severity: 'error',
        dimension: 'param',
        code: 'INVALID_LITERAL_CAST',
        message: `Literal "${literal}" is not a valid ${targetType} value`,
        actionable: 'Provide a numeric literal (e.g. 0, 3.14, 1.5e10).',
        context: { literal, targetType },
      });
    }
    return `${quoteLiteral(trimmed)}::${pgTypeFor(targetType)}`;
  }
  if (group === 'Boolean') {
    if (!/^(true|false|t|f|yes|no|1|0)$/i.test(trimmed)) {
      throw problem({
        severity: 'error',
        dimension: 'param',
        code: 'INVALID_LITERAL_CAST',
        message: `Literal "${literal}" is not a valid Boolean value`,
        actionable: 'Use true / false (or yes/no, 1/0).',
        context: { literal, targetType },
      });
    }
    return `${quoteLiteral(trimmed)}::boolean`;
  }
  if (group === 'Date & Time') {
    // Permissive — Postgres handles ISO formats and produces good
    // error messages on bad inputs. The cast surfaces issues at
    // runtime but with a clear column-bound error, not opaque.
    return `${quoteLiteral(trimmed)}::${pgTypeFor(targetType)}`;
  }
  // Default: treat as text — covers String, Identity, Object, etc.
  return quoteLiteral(literal);
}
