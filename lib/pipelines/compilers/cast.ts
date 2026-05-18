// lib/pipelines/compilers/cast.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Type-cast transforms. Each replaces the listed columns
// with their casted values (same column name, new type). Unlisted
// columns pass through.
//
// Phase C.2 — lenient mode (`on_error: 'Set to NULL'`): the compiler
// wraps each cast in a regex-validated `CASE WHEN` so a single bad
// row can't abort the chain.
//
// Phase C.4 — "Set to default" mode + runtimeFallbacks metadata
// (renamed in T1.2 from lenientCasts; same shape, generalised so
// other transforms can populate it too). The "Set to default" branch
// returns a user-supplied fallback (cast to the target type) instead
// of NULL on cast failure. The metadata is consumed by the preview
// endpoint to count rows that exercised the fallback in the last run.
// ═══════════════════════════════════════════════════════════════════

import {
  CompileFn,
  CompiledStep,
  quoteIdent,
  quoteLiteral,
  replaceColumnStep,
  requireColumn,
  requireNumber,
  type SchemaColumn,
} from './_helpers';

interface CastOpts {
  /** Optional builder for the cast expression (e.g. `TO_DATE(col, 'YYYY-MM-DD')`).
   *  When omitted, falls back to `CAST(col AS sqlType)`. */
  exprBuilder?: (colRef: string) => string;
  /** Regex (no surrounding slashes) used to pre-validate the column's
   *  text representation before attempting the cast in lenient/default
   *  modes. Required for both 'Set to NULL' and 'Set to default'. */
  safeRegex?: string;
  /** When set, the matcher uses Postgres' `~*` (case-insensitive)
   *  operator instead of the default `~`. */
  caseInsensitive?: boolean;
  /** Compile-time hard-stop for combinations where lenient/default
   *  modes can't be statically supported (e.g. `Cast as Date` with a
   *  custom format). The message is surfaced verbatim to the user. */
  lenientDisallowedReason?: string;
}

function castColumns(
  state: { params: Record<string, unknown> },
  inputRef: string,
  inputSchema: SchemaColumn[],
  sqlType: string,
  baseType: string,
  opts: CastOpts = {},
): CompiledStep {
  const cols = (state.params.columns as string[]) ?? [];
  if (cols.length === 0) {
    throw new Error('Cast: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Cast column'));

  const onError = String(state.params.on_error ?? 'Abort');
  const defaultValue = state.params.default_value != null
    ? String(state.params.default_value)
    : '';

  const lenientNull    = onError === 'Set to NULL';
  const lenientDefault = onError === 'Set to default';
  const lenient = lenientNull || lenientDefault;

  if (lenient && opts.lenientDisallowedReason) {
    throw new Error(opts.lenientDisallowedReason);
  }
  if (lenientDefault && defaultValue.trim() === '') {
    throw new Error(
      'Cast: "Set to default" requires a non-empty default value. ' +
      'Add one in the Default value field, or switch to "Abort" / "Set to NULL".',
    );
  }

  // When the cast type doesn't declare a safeRegex (Cast as String —
  // CAST(any AS text) never fails), lenient mode is moot. Honour the
  // intent silently and fall through to a plain cast.
  const lenientApplicable = lenient && !!opts.safeRegex;

  const op = opts.caseInsensitive ? '~*' : '~';
  const replacements: Record<string, { expr: string; newType: string }> = {};

  // Phase C.4 / T1.2 — accumulate per-column failure predicates so
  // the preview endpoint can count cast errors in a single batch.
  const runtimeFallbacks: Array<{ column: string; failPredicate: string }> = [];

  for (const c of cols) {
    const colRef = quoteIdent(c);
    const baseExpr = opts.exprBuilder
      ? opts.exprBuilder(colRef)
      : `CAST(${colRef} AS ${sqlType})`;

    let finalExpr = baseExpr;
    if (lenientApplicable) {
      const guardSql = `${colRef}::text ${op} ${quoteLiteral(opts.safeRegex!)}`;
      const elseExpr = lenientDefault
        ? `${quoteLiteral(defaultValue)}::${sqlType}`
        : 'NULL';
      finalExpr = `CASE WHEN ${guardSql} THEN ${baseExpr} ELSE ${elseExpr} END`;

      // The fail predicate runs against the INPUT cte (the schema
      // before this step's replacements) — see compileStack for how
      // it's wired into the count batch.
      runtimeFallbacks.push({
        column: c,
        failPredicate: `(NOT (${guardSql}) AND ${colRef} IS NOT NULL)`,
      });
    }
    replacements[c] = { expr: finalExpr, newType: baseType };
  }

  const step = replaceColumnStep(inputRef, inputSchema, replacements);
  return runtimeFallbacks.length > 0
    ? { ...step, runtimeFallbacks }
    : step;
}

// ── Per-type compilers ────────────────────────────────────────────

const compileCastAsString: CompileFn = (state, inputRef, schema) =>
  castColumns(state, inputRef, schema, 'text', 'String');

const compileCastAsInteger: CompileFn = (state, inputRef, schema) =>
  castColumns(state, inputRef, schema, 'integer', 'Integer', {
    safeRegex: '^\\s*-?\\d+\\s*$',
  });

const compileCastAsDouble: CompileFn = (state, inputRef, schema) =>
  castColumns(state, inputRef, schema, 'double precision', 'Double', {
    safeRegex: '^\\s*-?\\d+(\\.\\d+)?([eE][+-]?\\d+)?\\s*$',
  });

const compileCastAsDecimal: CompileFn = (state, inputRef, schema) => {
  const precision = requireNumber(state.params.precision ?? 18, 'Cast as Decimal: precision');
  const scale     = requireNumber(state.params.scale     ?? 2,  'Cast as Decimal: scale');
  const sqlType = `numeric(${Math.floor(precision)}, ${Math.floor(scale)})`;
  return castColumns(state, inputRef, schema, sqlType, 'Decimal', {
    safeRegex: '^\\s*-?\\d+(\\.\\d+)?([eE][+-]?\\d+)?\\s*$',
  });
};

const compileCastAsBoolean: CompileFn = (state, inputRef, schema) =>
  castColumns(state, inputRef, schema, 'boolean', 'Boolean', {
    safeRegex: '^\\s*(true|false|t|f|yes|no|y|n|1|0|on|off)\\s*$',
    caseInsensitive: true,
  });

const compileCastAsDate: CompileFn = (state, inputRef, schema) => {
  const format = (state.params.format as string | null)?.trim();
  return castColumns(state, inputRef, schema, 'date', 'Date', {
    exprBuilder: format
      ? (col) => `TO_DATE(${col}::text, ${quoteLiteral(format)})`
      : undefined,
    safeRegex: '^\\s*\\d{4}-\\d{2}-\\d{2}',
    lenientDisallowedReason: format
      ? 'Cast as Date: lenient/default modes are not supported with a custom format pattern. Either remove the format or use Abort mode.'
      : undefined,
  });
};

const compileCastAsTimestamp: CompileFn = (state, inputRef, schema) => {
  const format = (state.params.format as string | null)?.trim();
  return castColumns(state, inputRef, schema, 'timestamptz', 'Timestamp', {
    exprBuilder: format
      ? (col) => `TO_TIMESTAMP(${col}::text, ${quoteLiteral(format)})`
      : undefined,
    safeRegex: '^\\s*\\d{4}-\\d{2}-\\d{2}',
    lenientDisallowedReason: format
      ? 'Cast as Timestamp: lenient/default modes are not supported with a custom format pattern. Either remove the format or use Abort mode.'
      : undefined,
  });
};

export const CAST_COMPILERS = {
  'Cast as String':    compileCastAsString,
  'Cast as Integer':   compileCastAsInteger,
  'Cast as Double':    compileCastAsDouble,
  'Cast as Decimal':   compileCastAsDecimal,
  'Cast as Boolean':   compileCastAsBoolean,
  'Cast as Date':      compileCastAsDate,
  'Cast as Timestamp': compileCastAsTimestamp,
} as const;
