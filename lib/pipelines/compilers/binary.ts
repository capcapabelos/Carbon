// lib/pipelines/compilers/binary.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Binary transforms.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  assertColumnType,
  buildLenientGuard,
  CompiledStep,
  CompileFn,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireNumber,
  requireString,
} from './_helpers';
import { toCanonicalName } from '@/lib/types/base-types';

// Phase 4 — pre-validation regexes for lenient codec modes. Match the
// allowed alphabet of each format; rows that don't match return NULL
// in lenient mode and trigger a `runtimeFallbacks` count badge.
const BASE64_REGEX = '^[A-Za-z0-9+/]*={0,2}$';
const HEX_REGEX    = '^[0-9a-fA-F]*$';

const compileBinaryLength: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Binary length: column');
  const output = String(state.params.output ?? '{col}_length').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Binary length');
  return addColumnStep(
    inputRef, inputSchema,
    `OCTET_LENGTH(${quoteIdent(column)})`,
    output, 'Integer',
  );
};

const compileEncodeBase64: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Encode base64: column');
  const output = String(state.params.output ?? '{col}_b64').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Encode base64');
  return addColumnStep(
    inputRef, inputSchema,
    `ENCODE(${quoteIdent(column)}, 'base64')`,
    output, 'String',
  );
};

const compileDecodeBase64: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Decode base64: column');
  const output = String(state.params.output ?? '{col}_decoded').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Decode base64');
  const colRef = quoteIdent(column);
  // Phase F4 — DECODE takes TEXT; the base64 lives in a String column.
  // The `::text` makes the cast explicit (no-op for a String column)
  // instead of failing "function decode(bytea, unknown) does not exist".
  const strictExpr = `DECODE(${colRef}::text, 'base64')`;
  // Phase 4 — `on_error: 'Set to NULL'` pre-validates the base64
  // alphabet so malformed input returns NULL instead of aborting.
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') {
    return addColumnStep(inputRef, inputSchema, strictExpr, output, 'Binary');
  }
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard: `${colRef}::text ~ ${quoteLiteral(BASE64_REGEX)}`,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Binary');
  return { ...step, runtimeFallbacks: [fallback] };
};

// Variant of Decode base64 that goes the extra step and returns text.
// Common case: the blob holds a UTF-8 string we want as a column.
const VALID_ENCODINGS = new Set(['UTF8', 'LATIN1', 'WIN1252']);
const compileDecodeBase64ToString: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column   = requireString(state.params.column, 'Decode base64 to string: column');
  const encoding = String(state.params.encoding ?? 'UTF8').toUpperCase();
  const output   = String(state.params.output ?? '{col}_decoded_text').replace(/\{col\}/g, column);
  if (!VALID_ENCODINGS.has(encoding)) {
    throw new Error(`Decode base64 to string: unsupported encoding "${encoding}"`);
  }
  requireColumn(inputSchema, column, 'Decode base64 to string');
  const colRef = quoteIdent(column);
  // Postgres `convert_from(bytea, encoding)` returns text. The inner
  // input may already be bytea (Binary column) or text — either way
  // DECODE accepts text and returns bytea, so we wrap defensively.
  const strictExpr = `convert_from(DECODE(${colRef}::text, 'base64'), '${encoding}')`;
  // Phase 4 — lenient mode pre-validates base64 syntax. (UTF-8
  // byte-sequence errors aren't pre-validated — they're rare and
  // hard to express as a regex.)
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') {
    return addColumnStep(inputRef, inputSchema, strictExpr, output, 'String');
  }
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard: `${colRef}::text ~ ${quoteLiteral(BASE64_REGEX)}`,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'String');
  return { ...step, runtimeFallbacks: [fallback] };
};

// ── Q.Binary Phase A — bit shifts ───────────────────────────────────
// Postgres `<<` and `>>` operate on integer types. Float/Decimal cols
// will surface a runtime error. We don't pre-validate the column type
// because the BASE_TYPES group is "Numeric" (covers all numerics).

function bitShiftCompiler(label: string, op: '<<' | '>>', defaultSuffix: string): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column = requireString(state.params.column, `${label}: column`);
    const bits   = requireNumber(state.params.bits,   `${label}: bits`);
    if (bits < 0) throw new Error(`${label}: bits must be non-negative (got ${bits})`);
    const output = String(state.params.output ?? `{col}_${defaultSuffix}`).replace(/\{col\}/g, column);
    // Phase 3 — Postgres `<<` / `>>` only operate on integer family
    // (Short / Integer / Long); Decimal/Float/Double would surface
    // a confusing "operator does not exist" runtime error. Reject
    // up-front with COLUMN_TYPE_MISMATCH.
    const inputCol = assertColumnType(
      column, inputSchema, ['Short', 'Integer', 'Long'], label,
    );
    return addColumnStep(
      inputRef, inputSchema,
      `(${quoteIdent(column)} ${op} ${Math.floor(bits)})`,
      output, inputCol.type,
    );
  };
}

const compileBitShiftLeft  = bitShiftCompiler('Bit shift left',  '<<', 'shl');
const compileBitShiftRight = bitShiftCompiler('Bit shift right', '>>', 'shr');

// ── Q.Binary Phase B — hex codecs ───────────────────────────────────

const compileEncodeHex: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Encode hex: column');
  const output = String(state.params.output ?? '{col}_hex').replace(/\{col\}/g, column);
  const inputCol = requireColumn(inputSchema, column, 'Encode hex');
  // Phase F4 — type-dispatch the input. `col::bytea` on TEXT is an
  // I/O reparse through byteain, NOT a byte view: a lone backslash
  // ('C:\temp') aborts the run and a '\x…'-prefixed string silently
  // re-encodes the wrong bytes. `convert_to(col, 'UTF8')` is the real
  // UTF-8 byte view and is total over text. Already-bytea columns pass
  // straight to ENCODE.
  const colRef = quoteIdent(column);
  const byteExpr = toCanonicalName(inputCol.type) === 'Binary'
    ? colRef
    : `convert_to(${colRef}, 'UTF8')`;
  return addColumnStep(
    inputRef, inputSchema,
    `ENCODE(${byteExpr}, 'hex')`,
    output, 'String',
  );
};

const compileDecodeHex: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column = requireString(state.params.column, 'Decode hex: column');
  const output = String(state.params.output ?? '{col}_decoded').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Decode hex');
  const colRef = quoteIdent(column);
  const strictExpr = `DECODE(${colRef}, 'hex')`;
  const onError = String(state.params.on_error ?? 'Abort');
  if (onError !== 'Set to NULL') {
    return addColumnStep(inputRef, inputSchema, strictExpr, output, 'Binary');
  }
  // Phase 4 — pre-validate hex alphabet (must be even-length too,
  // since hex bytes are pairs; odd-length input also throws in PG).
  const safeGuard =
    `${colRef}::text ~ ${quoteLiteral(HEX_REGEX)} ` +
    `AND LENGTH(${colRef}::text) % 2 = 0`;
  const { expr, fallback } = buildLenientGuard({
    column,
    safeGuard,
    strictExpr,
    fallbackExpr: 'NULL',
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Binary');
  return { ...step, runtimeFallbacks: [fallback] };
};

// ── Q.Binary Phase C — Skip bytes ───────────────────────────────────

const compileSkipBytes: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Skip bytes: column');
  const n      = requireNumber(state.params.n,      'Skip bytes: n');
  if (n < 0) throw new Error(`Skip bytes: n must be non-negative (got ${n})`);
  const output = String(state.params.output ?? '{col}_stripped').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Skip bytes');
  // Postgres SUBSTRING is 1-based: skip first N bytes → start at N+1.
  return addColumnStep(
    inputRef, inputSchema,
    `SUBSTRING(${quoteIdent(column)} FROM ${Math.floor(n) + 1})`,
    output, 'Binary',
  );
};

export const BINARY_COMPILERS = {
  'Binary length':            compileBinaryLength,
  'Encode base64':            compileEncodeBase64,
  'Decode base64':            compileDecodeBase64,
  'Decode base64 to string':  compileDecodeBase64ToString,
  // Q.Binary — Phase A
  'Bit shift left':           compileBitShiftLeft,
  'Bit shift right':          compileBitShiftRight,
  // Q.Binary — Phase B
  'Encode hex':               compileEncodeHex,
  'Decode hex':               compileDecodeHex,
  // Q.Binary — Phase C
  'Skip bytes':               compileSkipBytes,
} as const;
