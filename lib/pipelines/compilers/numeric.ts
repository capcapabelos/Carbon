// lib/pipelines/compilers/numeric.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Numeric transforms. Most produce a derived column;
// Round/ABS preserve the input column type. Divide guards against
// divide-by-zero with NULLIF.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  buildColumnOrLiteralExpr,
  buildLenientGuard,
  CompileFn,
  CompiledStep,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireNumber,
  requireString,
} from './_helpers';

function nAryArithmetic(op: '+' | '*'): CompileFn {
  return (state, inputRef, inputSchema) => {
    const cols   = (state.params.columns as string[]) ?? [];
    const output = requireString(state.params.output, `${op === '+' ? 'Add' : 'Multiply'}: output`);
    if (cols.length === 0) {
      throw new Error(`${op === '+' ? 'Add numbers' : 'Multiply'}: at least one column required`);
    }
    cols.forEach((c) => requireColumn(inputSchema, c, 'Numeric'));
    const expr = `(${cols.map((c) => quoteIdent(c)).join(` ${op} `)})`;
    return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
  };
}

const compileAddNumbers = nAryArithmetic('+');
const compileMultiply   = nAryArithmetic('*');

const compileSubtract: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,  'Subtract: left');
  const right  = requireString(state.params.right, 'Subtract: right');
  const output = requireString(state.params.output, 'Subtract: output');
  requireColumn(inputSchema, left,  'Subtract left');
  requireColumn(inputSchema, right, 'Subtract right');
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(left)} - ${quoteIdent(right)})`,
    output, 'Decimal',
  );
};

const compileDivide: CompileFn = (state, inputRef, inputSchema) => {
  const numerator   = requireString(state.params.numerator,   'Divide: numerator');
  const denominator = requireString(state.params.denominator, 'Divide: denominator');
  const output      = requireString(state.params.output,      'Divide: output');
  requireColumn(inputSchema, numerator,   'Divide numerator');
  requireColumn(inputSchema, denominator, 'Divide denominator');
  // Phase F4 — cast the numerator to numeric so Integer/Integer does
  // true division (7/2 = 3.5), not Postgres integer division (3) that
  // silently truncates while we declare the output 'Decimal'.
  return addColumnStep(
    inputRef, inputSchema,
    `(${quoteIdent(numerator)}::numeric / NULLIF(${quoteIdent(denominator)}, 0))`,
    output, 'Decimal',
  );
};

const compileRound: CompileFn = (state, inputRef, inputSchema) => {
  const column   = requireString(state.params.column, 'Round: column');
  const decimals = requireNumber(state.params.decimals ?? 0, 'Round: decimals');
  const output   = String(state.params.output ?? '{col}_rounded').replace(/\{col\}/g, column);
  const inputCol = requireColumn(inputSchema, column, 'Round');
  return addColumnStep(
    inputRef, inputSchema,
    `ROUND(${quoteIdent(column)}::numeric, ${Math.floor(decimals)})`,
    output, inputCol.type,
  );
};

const compileAbs: CompileFn = (state, inputRef, inputSchema) => {
  const column   = requireString(state.params.column, 'Absolute value: column');
  const output   = String(state.params.output ?? '{col}_abs').replace(/\{col\}/g, column);
  const inputCol = requireColumn(inputSchema, column, 'Absolute value');
  return addColumnStep(inputRef, inputSchema, `ABS(${quoteIdent(column)})`, output, inputCol.type);
};

const compileModulo: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column, 'Modulo: column');
  const divisor = requireNumber(state.params.divisor, 'Modulo: divisor');
  if (divisor === 0) throw new Error('Modulo: divisor cannot be zero');
  const output  = String(state.params.output ?? '{col}_mod').replace(/\{col\}/g, column);
  // Phase 3 — preserve input type (MOD on Decimal returns Decimal,
  // MOD on Integer returns Integer in Postgres). Pre-Phase-3 was
  // hardcoded to 'Integer' which drifted for Decimal inputs.
  const inputCol = requireColumn(inputSchema, column, 'Modulo');
  return addColumnStep(
    inputRef, inputSchema,
    `MOD(${quoteIdent(column)}, ${divisor})`,
    output, inputCol.type,
  );
};

// Format a numeric column using Postgres's TO_CHAR pattern language.
// The pattern goes verbatim — quoted as a literal so a stray '
// can't break out. Examples: `FM999,999.00`, `0.00%`, `9.99EEEE`,
// `$999,999.00`. Output is a String column.
const compileFormatNumber: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column, 'Format number: column');
  const pattern = requireString(state.params.pattern, 'Format number: pattern');
  const output  = String(state.params.output ?? '{col}_formatted').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Format number');
  // Cast to numeric defensively — TO_CHAR only accepts the numeric
  // family, but the column may be Integer/Decimal/etc. The runtime
  // cast normalises them all.
  const expr = `TO_CHAR(${quoteIdent(column)}::numeric, ${quoteLiteral(pattern)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

// ── Q.Numeric Phase A — math basics ─────────────────────────────────
// Factory for SQL_FN(col) → Decimal-output single-column transforms
// (SQRT/EXP). Ceil/Floor/Negate use the input type and live below.

// Phase 4 — `safeGuard` (when provided) enables `on_error: 'Set to
// NULL'` lenient mode. The factory wraps the SQL in a CASE-WHEN
// guard and populates `runtimeFallbacks` so the preview badge can
// count rows whose input was outside the function's domain.
function decimalUnaryCompiler(
  label: string,
  sqlFn: string,
  defaultSuffix: string,
  opts: {
    /** Builds a domain-validity predicate for the `on_error` lenient
     *  path. Receives the quoted column reference. Omit for fns
     *  whose domain is the whole real line (e.g. EXP). */
    safeGuard?: (quotedCol: string) => string;
  } = {},
): CompileFn {
  return (state, inputRef, inputSchema): CompiledStep => {
    const column = requireString(state.params.column, `${label}: column`);
    const output = String(state.params.output ?? `{col}_${defaultSuffix}`).replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, label);
    const colRef = quoteIdent(column);
    const strictExpr = `${sqlFn}(${colRef})`;
    const onError = String(state.params.on_error ?? 'Abort');
    const lenient = onError === 'Set to NULL' && !!opts.safeGuard;
    if (!lenient) {
      return addColumnStep(inputRef, inputSchema, strictExpr, output, 'Decimal');
    }
    const { expr, fallback } = buildLenientGuard({
      column,
      safeGuard: opts.safeGuard!(colRef),
      strictExpr,
      fallbackExpr: 'NULL',
    });
    const step = addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
    return { ...step, runtimeFallbacks: [fallback] };
  };
}

const compileSqrt = decimalUnaryCompiler('Square root', 'SQRT', 'sqrt', {
  safeGuard: (col) => `${col} >= 0`,
});
const compileExp  = decimalUnaryCompiler('Exponential', 'EXP',  'exp');
const compileLn   = decimalUnaryCompiler('Logarithm',   'LN',   'ln', {
  safeGuard: (col) => `${col} > 0`,
});

// Ceil/Floor/Negate preserve the input column type (so an Integer
// stays Integer). Postgres's CEILING/FLOOR on integer args returns
// integer; on numeric returns numeric.
function preserveTypeUnaryCompiler(label: string, expr: (col: string) => string, defaultSuffix: string): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column   = requireString(state.params.column, `${label}: column`);
    const output   = String(state.params.output ?? `{col}_${defaultSuffix}`).replace(/\{col\}/g, column);
    const inputCol = requireColumn(inputSchema, column, label);
    return addColumnStep(inputRef, inputSchema, expr(quoteIdent(column)), output, inputCol.type);
  };
}

const compileCeil   = preserveTypeUnaryCompiler('Ceil',   (c) => `CEILING(${c})`, 'ceil');
const compileFloor  = preserveTypeUnaryCompiler('Floor',  (c) => `FLOOR(${c})`,   'floor');
const compileNegate = preserveTypeUnaryCompiler('Negate', (c) => `(-${c})`,       'neg');

// Power: column-or-literal exponent (mirrors `right` in Equals/Greater
// than). Phase 6 — `exponent` migrated to columnOrLiteral so the user
// writes a literal `2` / `0.5` (auto-typed) or picks a Numeric column
// from the dropdown. The helper validates and emits the right SQL.
const compilePowerOf: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Power of: column');
  const output = String(state.params.output ?? '{col}_pow').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Power of');
  const { sql: exponentSql } = buildColumnOrLiteralExpr(
    state.params.exponent, inputSchema, 'Power of: exponent',
  );
  return addColumnStep(
    inputRef, inputSchema,
    `POWER(${quoteIdent(column)}, ${exponentSql})`,
    output, 'Decimal',
  );
};

// ── Q.Numeric Phase B — Logarithm with base ─────────────────────────

const compileLogarithmWithBase: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Logarithm with base: column');
  const base   = requireNumber(state.params.base,   'Logarithm with base: base');
  if (base <= 0 || base === 1) {
    throw new Error('Logarithm with base: base must be positive and not equal to 1');
  }
  const output = String(state.params.output ?? '{col}_log').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Logarithm with base');
  const colRef = quoteIdent(column);
  // Postgres's two-arg LOG(base, num) needs numeric for both — cast
  // the base literal so Integer columns work transparently.
  const strictExpr = `LOG(${base}::numeric, ${colRef}::numeric)`;
  // Phase 4 — lenient mode for `on_error: 'Set to NULL'` (LOG of
  // zero or negative throws at runtime).
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') {
    return addColumnStep(inputRef, inputSchema, strictExpr, output, 'Decimal');
  }
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard: `${colRef} > 0`,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
  return { ...step, runtimeFallbacks: [fallback] };
};

// ── Q.Numeric Phase C — Positive modulo ─────────────────────────────
// Result is always in [0, divisor). Useful for hash buckets, clock
// arithmetic, "what day-of-week index" style ops where SQL's % can
// emit negative remainders for negative inputs.

const compilePositiveModulo: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column, 'Positive modulo: column');
  const divisor = requireNumber(state.params.divisor, 'Positive modulo: divisor');
  if (divisor === 0) throw new Error('Positive modulo: divisor cannot be zero');
  const output = String(state.params.output ?? '{col}_pmod').replace(/\{col\}/g, column);
  // Phase 3 — preserve input type (same fix as Modulo).
  const inputCol = requireColumn(inputSchema, column, 'Positive modulo');
  const expr = `MOD(MOD(${quoteIdent(column)}, ${divisor}) + ${divisor}, ${divisor})`;
  return addColumnStep(inputRef, inputSchema, expr, output, inputCol.type);
};

// ── Q.Numeric Phase D — unit conversions ────────────────────────────
// Each dimension keeps a factor table normalised to the SI base unit.
// Conversion `from → to` = col * (factors[from] / factors[to]).

const DISTANCE_TO_METERS: Record<string, number> = {
  Meters:      1,
  Kilometers:  1000,
  Centimeters: 0.01,
  Millimeters: 0.001,
  Miles:       1609.344,
  Feet:        0.3048,
  Inches:      0.0254,
  Yards:       0.9144,
};

const WEIGHT_TO_GRAMS: Record<string, number> = {
  Grams:       1,
  Kilograms:   1000,
  Milligrams:  0.001,
  Pounds:      453.59237,
  Ounces:      28.349523125,
  'Metric tons': 1_000_000,
};

function unitConversionCompiler(
  label: string,
  factors: Record<string, number>,
): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column = requireString(state.params.column, `${label}: column`);
    const from   = requireString(state.params.from,   `${label}: from`);
    const to     = requireString(state.params.to,     `${label}: to`);
    const output = String(state.params.output ?? '{col}_converted').replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, label);
    const fromFactor = factors[from];
    const toFactor   = factors[to];
    if (fromFactor === undefined) throw new Error(`${label}: unknown source unit "${from}"`);
    if (toFactor   === undefined) throw new Error(`${label}: unknown target unit "${to}"`);
    if (from === to) {
      // Pass-through — emit the column as-is so type is preserved.
      const inputCol = requireColumn(inputSchema, column);
      return addColumnStep(inputRef, inputSchema, quoteIdent(column), output, inputCol.type);
    }
    const ratio = fromFactor / toFactor;
    return addColumnStep(
      inputRef, inputSchema,
      `(${quoteIdent(column)} * ${ratio})`,
      output, 'Decimal',
    );
  };
}

const compileConvertDistance = unitConversionCompiler('Convert between distance units', DISTANCE_TO_METERS);
const compileConvertWeight   = unitConversionCompiler('Convert between weight units',   WEIGHT_TO_GRAMS);

export const NUMERIC_COMPILERS = {
  'Add numbers':    compileAddNumbers,
  'Subtract':       compileSubtract,
  'Multiply':       compileMultiply,
  'Divide':         compileDivide,
  'Round':          compileRound,
  'Absolute value': compileAbs,
  'Modulo':         compileModulo,
  'Format number':  compileFormatNumber,
  // Q.Numeric — Phase A
  'Power of':       compilePowerOf,
  'Square root':    compileSqrt,
  'Exponential':    compileExp,
  'Ceil':           compileCeil,
  'Floor':          compileFloor,
  'Negate':         compileNegate,
  // Q.Numeric — Phase B
  'Logarithm':              compileLn,
  'Logarithm with base':    compileLogarithmWithBase,
  // Q.Numeric — Phase C
  'Positive modulo': compilePositiveModulo,
  // Q.Numeric — Phase D
  'Convert between distance units': compileConvertDistance,
  'Convert between weight units':   compileConvertWeight,
} as const;
