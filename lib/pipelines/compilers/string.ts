// lib/pipelines/compilers/string.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — String transforms. All produce a derived column appended
// to the input; the original column is preserved.
//
// Q.String iteration adds 13 daily-use transforms (predicates, casing,
// delimiters, padding, regex extract, URL encode, SHA-256 hash) and
// enhances `Replace` with a literal/regex mode toggle.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  CompileFn,
  quoteIdent,
  quoteLiteral,
  replaceColumnStep,
  requireColumn,
  requireNumber,
  requireString,
  validateRegexSyntax,
} from './_helpers';

function singleColTextStep(
  pgFn: string,
  defaultSuffix: string,
): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column = requireString(state.params.column, `${pgFn}: column`);
    const output = String(state.params.output ?? `{col}_${defaultSuffix}`).replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, pgFn);
    return addColumnStep(
      inputRef, inputSchema,
      `${pgFn}(${quoteIdent(column)})`,
      output,
      'String',
    );
  };
}

const compileLowerCase = singleColTextStep('LOWER', 'lower');
const compileUpperCase = singleColTextStep('UPPER', 'upper');
const compileTrim      = singleColTextStep('TRIM',  'trimmed');

const compileSubstring: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Substring: column');
  const start  = requireNumber(state.params.start,  'Substring: start');
  const length = requireNumber(state.params.length, 'Substring: length');
  const output = String(state.params.output ?? '{col}_substr').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Substring');
  return addColumnStep(
    inputRef, inputSchema,
    `SUBSTRING(${quoteIdent(column)} FROM ${Math.floor(start)} FOR ${Math.floor(length)})`,
    output,
    'String',
  );
};

const compileLength: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Length: column');
  const output = String(state.params.output ?? '{col}_length').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Length');
  return addColumnStep(inputRef, inputSchema, `LENGTH(${quoteIdent(column)})`, output, 'Integer');
};

const compileConcatenate: CompileFn = (state, inputRef, inputSchema) => {
  const cols      = (state.params.columns as string[]) ?? [];
  const separator = String(state.params.separator ?? '');
  const output    = requireString(state.params.output, 'Concatenate: output');
  if (cols.length === 0) throw new Error('Concatenate strings: at least one column required');
  cols.forEach((c) => requireColumn(inputSchema, c, 'Concatenate'));
  const args = cols.map((c) => quoteIdent(c)).join(', ');
  const expr = `CONCAT_WS(${quoteLiteral(separator)}, ${args})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

const compileReplace: CompileFn = (state, inputRef, inputSchema) => {
  const column      = requireString(state.params.column, 'Replace: column');
  const pattern     = requireString(state.params.pattern, 'Replace: pattern');
  const replacement = String(state.params.replacement ?? '');
  const isRegex     = String(state.params.regex ?? 'Literal') === 'Regex';
  const output      = String(state.params.output ?? '{col}_replaced').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Replace');
  // Phase 3 — regex mode validates pattern syntax in JS so a malformed
  // regex fails fast with a clear message instead of an opaque PG
  // runtime error. (Literal mode skips validation — the Find string
  // is taken verbatim.)
  if (isRegex) validateRegexSyntax(pattern, 'Replace');
  // Q.String enhancement — regex mode swaps `REPLACE` for
  // `regexp_replace` with the global 'g' flag (replace all matches).
  // Literal mode keeps the original Phase F behaviour.
  const expr = isRegex
    ? `REGEXP_REPLACE(${quoteIdent(column)}, ${quoteLiteral(pattern)}, ${quoteLiteral(replacement)}, 'g')`
    : `REPLACE(${quoteIdent(column)}, ${quoteLiteral(pattern)}, ${quoteLiteral(replacement)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

const compileMatchRegex: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column, 'Match regex: column');
  const pattern = requireString(state.params.pattern, 'Match regex: pattern');
  const output  = String(state.params.output ?? '{col}_match').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Match regex');
  validateRegexSyntax(pattern, 'Match regex');
  // Postgres `~` operator returns true on regex match.
  const expr = `(${quoteIdent(column)} ~ ${quoteLiteral(pattern)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Boolean');
};

// ─────────────────────────────────────── Q.String additions

// Predicate helper — output Boolean column from a comparison.
function predicateStep(
  state: { params: Record<string, unknown> },
  inputRef: string,
  inputSchema: { name: string; type: string; nullable: boolean }[],
  fieldId: 'prefix' | 'suffix' | 'substring',
  exprBuilder: (colRef: string, valueLit: string) => string,
  defaultOutputSuffix: string,
  label: string,
) {
  const column = requireString(state.params.column, `${label}: column`);
  const value  = requireString(state.params[fieldId], `${label}: ${fieldId}`);
  const output = String(state.params.output ?? `{col}_${defaultOutputSuffix}`).replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, label);
  return addColumnStep(
    inputRef, inputSchema,
    exprBuilder(quoteIdent(column), quoteLiteral(value)),
    output, 'Boolean',
  );
}

const compileStartsWith: CompileFn = (state, inputRef, inputSchema) =>
  predicateStep(
    state, inputRef, inputSchema, 'prefix',
    // Postgres has `^@` (starts-with operator) — faster than LIKE
    // for indexed columns.
    (col, val) => `(${col} ^@ ${val})`,
    'starts_with', 'Starts with',
  );

const compileEndsWith: CompileFn = (state, inputRef, inputSchema) =>
  predicateStep(
    state, inputRef, inputSchema, 'suffix',
    // Phase F4 — literal-safe ends-with. The old `col LIKE '%' || suffix`
    // treated the user's suffix as a LIKE pattern, so a `%` or `_` in
    // the value silently became a wildcard ('100%' matched as CONTAINS).
    // Comparing the right-hand slice is exact: RIGHT(col, len) = suffix.
    (col, val) => `(RIGHT(${col}, LENGTH(${val})) = ${val})`,
    'ends_with', 'Ends with',
  );

const compileStringContains: CompileFn = (state, inputRef, inputSchema) => {
  const caseSensitive = String(state.params.case_sensitive ?? 'Yes') === 'Yes';
  return predicateStep(
    state, inputRef, inputSchema, 'substring',
    // POSITION (= STRPOS) is the standard literal-contains check —
    // returns 0 when the substring isn't present. For case-insensitive
    // we lower-both-sides; cheaper than ILIKE for non-pattern lookups.
    (col, val) => caseSensitive
      ? `(POSITION(${val} IN ${col}) > 0)`
      : `(POSITION(LOWER(${val}) IN LOWER(${col})) > 0)`,
    'contains', 'String contains',
  );
};

const compileTitleCase: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Title case: column');
  const output = String(state.params.output ?? '{col}_titled').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Title case');
  return addColumnStep(inputRef, inputSchema, `INITCAP(${quoteIdent(column)})`, output, 'String');
};

const compileNullifyEmptyString: CompileFn = (state, inputRef, inputSchema) => {
  const cols = (state.params.columns as string[]) ?? [];
  const trim = String(state.params.trim ?? 'Yes') === 'Yes';
  if (cols.length === 0) {
    throw new Error('Nullify empty string: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Nullify empty string'));

  const replacements: Record<string, { expr: string; newType: string }> = {};
  for (const c of cols) {
    const orig = requireColumn(inputSchema, c);
    const colRef = quoteIdent(c);
    // NULLIF(x, '') → NULL when x = ''. With trim mode, we compare
    // BTRIM(x, ' \t\n\r') against '' so whitespace-only also becomes
    // NULL but the value itself isn't trimmed.
    const expr = trim
      ? `CASE WHEN BTRIM(${colRef}::text) = '' THEN NULL ELSE ${colRef} END`
      : `NULLIF(${colRef}::text, '')`;
    replacements[c] = { expr, newType: orig.type };
  }
  return replaceColumnStep(inputRef, inputSchema, replacements);
};

const compileSplitString: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column,    'Split string: column');
  const delimiter = requireString(state.params.delimiter, 'Split string: delimiter');
  const output    = String(state.params.output ?? '{col}_parts').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Split string');
  // string_to_array returns text[]; we surface the column as
  // Structured (Array). Downstream Array-* transforms can operate
  // on it. (Strictly speaking it's text[], not jsonb — Postgres
  // arrays survive in the runtime's column projection because
  // they're encoded as JSON when written to dataset_rows.)
  const expr = `string_to_array(${quoteIdent(column)}, ${quoteLiteral(delimiter)})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Array');
};

const compileLeftOfDelimiter: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column,    'Left of delimiter: column');
  const delimiter = requireString(state.params.delimiter, 'Left of delimiter: delimiter');
  const output    = String(state.params.output ?? '{col}_left').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Left of delimiter');
  // split_part(col, delim, 1) returns the portion before the first
  // occurrence of delim. When delim isn't present, returns the whole
  // string — sane default.
  const expr = `split_part(${quoteIdent(column)}, ${quoteLiteral(delimiter)}, 1)`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

const compileRightOfDelimiter: CompileFn = (state, inputRef, inputSchema) => {
  const column    = requireString(state.params.column,    'Right of delimiter: column');
  const delimiter = requireString(state.params.delimiter, 'Right of delimiter: delimiter');
  const output    = String(state.params.output ?? '{col}_right').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Right of delimiter');
  // Postgres has no built-in "everything after first occurrence";
  // SUBSTRING with POSITION + LENGTH(delim) gives it. When the
  // delimiter is absent, POSITION returns 0 and the SUBSTRING starts
  // at index `(0 + len(delim)) = len(delim)+1` which yields '' — we
  // fall back to the whole string in that case via COALESCE.
  const colRef = quoteIdent(column);
  const delimLit = quoteLiteral(delimiter);
  const expr =
    `CASE WHEN POSITION(${delimLit} IN ${colRef}) > 0 ` +
    `THEN SUBSTRING(${colRef} FROM POSITION(${delimLit} IN ${colRef}) + LENGTH(${delimLit})) ` +
    `ELSE ${colRef} END`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

function paddingStep(side: 'L' | 'R'): CompileFn {
  return (state, inputRef, inputSchema) => {
    const label = side === 'L' ? 'Left pad' : 'Right pad';
    const column = requireString(state.params.column, `${label}: column`);
    const length = requireNumber(state.params.length, `${label}: length`);
    const fill   = String(state.params.fill ?? ' ');
    if (length <= 0) throw new Error(`${label}: length must be positive`);
    if (fill === '') throw new Error(`${label}: fill character cannot be empty`);
    const output = String(state.params.output ?? `{col}_${side === 'L' ? 'lpad' : 'rpad'}`).replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, label);
    const fn = side === 'L' ? 'LPAD' : 'RPAD';
    const expr = `${fn}(${quoteIdent(column)}, ${Math.floor(length)}, ${quoteLiteral(fill)})`;
    return addColumnStep(inputRef, inputSchema, expr, output, 'String');
  };
}

const compileLeftPad  = paddingStep('L');
const compileRightPad = paddingStep('R');

const compileRegexExtract: CompileFn = (state, inputRef, inputSchema) => {
  const column  = requireString(state.params.column,  'Regex extract: column');
  const pattern = requireString(state.params.pattern, 'Regex extract: pattern');
  const groupN  = state.params.group != null
    ? requireNumber(state.params.group, 'Regex extract: group')
    : 1;
  const output  = String(state.params.output ?? '{col}_extracted').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Regex extract');
  validateRegexSyntax(pattern, 'Regex extract');

  const colRef = quoteIdent(column);
  // Phase F4 — group=0 must be the FULL match even when the pattern has
  // its own capture groups. The old `[1]` returned the first CAPTURE in
  // that case, not the whole match. Wrapping the pattern in an outer
  // group and reading `[1]` yields the full match regardless of inner
  // groups (those shift to [2]…, which we don't read for group 0).
  // group>=1 keeps the original pattern and reads the Nth user capture.
  const expr = groupN === 0
    ? `(regexp_match(${colRef}, ${quoteLiteral('(' + pattern + ')')}))[1]`
    : `(regexp_match(${colRef}, ${quoteLiteral(pattern)}))[${Math.floor(groupN)}]`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

const compileUrlEncode: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'URL encode: column');
  const output = String(state.params.output ?? '{col}_encoded').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'URL encode');
  // Postgres has no built-in url_encode. We approximate the most
  // common reserved chars with chained REPLACEs. % MUST be replaced
  // first (otherwise the substitutions for other chars would be
  // re-encoded). Coverage: space, &, =, ?, #, +, /, %. Sufficient
  // for query-string and path-component encoding in practice. For
  // full RFC 3986 compliance, install the `pgcrypto` + `urlencode`
  // extensions (out of scope for v1).
  const colRef = quoteIdent(column);
  const expr =
    `replace(replace(replace(replace(replace(replace(replace(replace(\n` +
    `        ${colRef},\n` +
    `        '%', '%25'),\n` +
    `        ' ', '%20'),\n` +
    `        '&', '%26'),\n` +
    `        '=', '%3D'),\n` +
    `        '?', '%3F'),\n` +
    `        '#', '%23'),\n` +
    `        '+', '%2B'),\n` +
    `        '/', '%2F')`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

// Hash family — pgcrypto's `digest()` returns bytea; encode hex for a
// stable string output that round-trips cleanly through dataset_rows.
function hashCompiler(label: string, algorithm: string, defaultSuffix: string): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column = requireString(state.params.column, `${label}: column`);
    const output = String(state.params.output ?? `{col}_${defaultSuffix}`).replace(/\{col\}/g, column);
    requireColumn(inputSchema, column, label);
    const expr = `encode(digest(${quoteIdent(column)}::text, '${algorithm}'), 'hex')`;
    return addColumnStep(inputRef, inputSchema, expr, output, 'String');
  };
}

const compileHashSha256 = hashCompiler('Hash SHA-256', 'sha256', 'hash');
const compileHashMd5    = hashCompiler('Hash MD5',     'md5',    'md5');
const compileHashSha1   = hashCompiler('Hash SHA-1',   'sha1',   'sha1');

export const STRING_COMPILERS = {
  'Lower case':            compileLowerCase,
  'Upper case':            compileUpperCase,
  'Trim':                  compileTrim,
  'Substring':             compileSubstring,
  'Length':                compileLength,
  'Concatenate strings':   compileConcatenate,
  'Replace':               compileReplace,
  'Match regex':           compileMatchRegex,
  'Starts with':           compileStartsWith,
  'Ends with':             compileEndsWith,
  'String contains':       compileStringContains,
  'Title case':            compileTitleCase,
  'Nullify empty string':  compileNullifyEmptyString,
  'Split string':          compileSplitString,
  'Left of delimiter':     compileLeftOfDelimiter,
  'Right of delimiter':    compileRightOfDelimiter,
  'Left pad':              compileLeftPad,
  'Right pad':             compileRightPad,
  'Regex extract':         compileRegexExtract,
  'URL encode':            compileUrlEncode,
  'Hash SHA-256':          compileHashSha256,
  'Hash MD5':              compileHashMd5,
  'Hash SHA-1':            compileHashSha1,
} as const;
