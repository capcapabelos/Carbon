// lib/pipelines/compilers/data-preparation.ts
// ═══════════════════════════════════════════════════════════════════
// Phase F — Data preparation transforms (and the two Phase C originals
// that semantically belong here: Filter rows, Drop column).
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  assertHomogeneousGroup,
  CompiledStep,
  CompileFn,
  directionSql,
  inferTypeFromLiteral,
  litToTypedSql,
  nullsSql,
  problem,
  quoteIdent,
  quoteLiteral,
  replaceColumnStep,
  requireColumn,
  requireNumber,
  requireString,
  type SchemaColumn,
} from './_helpers';

// ──────────────────────────────────────────────────── Filter rows
// Safe (operator-dispatch) replacement of the legacy raw-expression
// filter. The old shape spliced `params.expression` directly into the
// WHERE clause, which is a SQL-injection vector under the service-role
// runtime pool that bypasses RLS (a malicious expression could read
// cross-workspace data).
//
// New shape: column (identifier, validated) + operator (closed enum) +
// value (literal, escaped via quoteLiteral). The compiler dispatches
// per operator family and emits a single predicate — no raw splice
// reaches the SQL surface.
//
// Legacy snapshots whose params still carry `expression` surface a
// clean ProblemReport ("column is required") instead of executing
// unsafe SQL. The user recreates the filter with the new form.

const FILTER_OPERATORS = new Set([
  '=', '!=', '>', '<', '>=', '<=',
  'IS NULL', 'IS NOT NULL',
  'IN', 'NOT IN',
  'CONTAINS', 'STARTS WITH', 'ENDS WITH',
]);

const compileFilterRows: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const col = requireString(state.params.column, 'Filter rows: column');
  const op  = String(state.params.operator ?? '=').trim();
  if (!FILTER_OPERATORS.has(op)) {
    throw new Error(`Filter rows: unknown operator "${op}".`);
  }
  requireColumn(inputSchema, col, 'Filter rows column');

  const colSql = quoteIdent(col);
  const rawValue = state.params.value;
  const valueText = rawValue == null ? '' : String(rawValue);

  let predicate: string;

  switch (op) {
    case 'IS NULL':
    case 'IS NOT NULL':
      // Unary — value is ignored even if the user typed something.
      predicate = `${colSql} ${op}`;
      break;

    case 'IN':
    case 'NOT IN': {
      const trimmed = valueText.trim();
      if (!trimmed) {
        throw new Error(`Filter rows: "${op}" needs a comma-separated list of values.`);
      }
      const parts = trimmed
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
        .map((v) => quoteLiteral(v));
      if (parts.length === 0) {
        throw new Error(`Filter rows: "${op}" list contains no usable values.`);
      }
      predicate = `${colSql} ${op} (${parts.join(', ')})`;
      break;
    }

    case 'CONTAINS':
    case 'STARTS WITH':
    case 'ENDS WITH': {
      if (valueText === '') {
        throw new Error(`Filter rows: "${op}" needs a value.`);
      }
      const pattern =
        op === 'CONTAINS'    ? `%${valueText}%` :
        op === 'STARTS WITH' ? `${valueText}%` :
                               `%${valueText}`;
      predicate = `${colSql} LIKE ${quoteLiteral(pattern)}`;
      break;
    }

    default: {
      // Binary comparison: =, !=, >, <, >=, <=
      if (valueText === '') {
        throw new Error(`Filter rows: operator "${op}" needs a value.`);
      }
      // PG accepts both '!=' and '<>'; normalise to '<>' for portability.
      const sqlOp = op === '!=' ? '<>' : op;
      predicate = `${colSql} ${sqlOp} ${quoteLiteral(valueText)}`;
      break;
    }
  }

  return {
    sql: `  SELECT *\n  FROM ${inputRef}\n  WHERE ${predicate}`,
    outputSchema: inputSchema,
  };
};

// ──────────────────────────────────────────────────── Drop column

const compileDropColumn: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const dropped = new Set(((state.params.columns as string[]) ?? []));
  if (dropped.size === 0) {
    throw new Error('Drop column: at least one column must be selected');
  }
  // Phase 3 — verify every requested name exists. Pre-Phase-3 this
  // was silent: a typo or stale ref would skip the drop with no
  // feedback (audit gap "Drop column silent no-op").
  for (const name of dropped) {
    requireColumn(inputSchema, name, 'Drop column');
  }
  const remaining = inputSchema.filter((c) => !dropped.has(c.name));
  if (remaining.length === 0) {
    throw new Error('Drop column: at least one column must remain after the drop');
  }
  const cols = remaining.map((c) => quoteIdent(c.name)).join(', ');
  return {
    sql: `  SELECT ${cols}\n  FROM ${inputRef}`,
    outputSchema: remaining,
  };
};

// ──────────────────────────────────────────────────── Rename column

const compileRenameColumn: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column  = requireString(state.params.column, 'Rename column: column');
  const newName = requireString(state.params.new_name, 'Rename column: new_name');
  const old = requireColumn(inputSchema, column, 'Rename');
  return replaceColumnStep(inputRef, inputSchema, {
    [column]: { expr: quoteIdent(column), newName, newType: old.type },
  });
};

// ──────────────────────────────────────────────── Add constant column

const compileAddConstantColumn: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const name  = requireString(state.params.name, 'Add constant column: name');
  const value = requireString(state.params.value, 'Add constant column: value');
  // Phase 3 — infer the output type from the literal so downstream
  // transforms (Aggregate with Sum/Avg, Order by, type-aware joins,
  // etc.) see the right type. Numeric/Boolean/Date literals get
  // typed SQL casts so the actual column matches the declared type.
  const inferredType = inferTypeFromLiteral(value);
  const exprSql = inferredType === 'String'
    ? quoteLiteral(value)
    : litToTypedSql(value, inferredType);
  return addColumnStep(inputRef, inputSchema, exprSql, name, inferredType);
};

// ──────────────────────────────────────────────────── Fill nulls

const compileFillNulls: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const cols  = (state.params.columns as string[]) ?? [];
  const value = requireString(state.params.value, 'Fill nulls: value');
  if (cols.length === 0) {
    throw new Error('Fill nulls: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Fill nulls'));
  const replacements: Record<string, { expr: string; newType: string }> = {};
  for (const c of cols) {
    const orig = requireColumn(inputSchema, c);
    replacements[c] = {
      expr: `COALESCE(${quoteIdent(c)}, ${quoteLiteral(value)})`,
      newType: orig.type,
    };
  }
  return replaceColumnStep(inputRef, inputSchema, replacements);
};

// ──────────────────────────────────────────────── Drop duplicates

const compileDropDuplicates: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const cols = (state.params.columns as string[]) ?? [];
  if (cols.length === 0) {
    return {
      sql: `  SELECT DISTINCT *\n  FROM ${inputRef}`,
      outputSchema: inputSchema,
    };
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Drop duplicates'));
  const partition = cols.map((c) => quoteIdent(c)).join(', ');
  const sqlClean =
    `  SELECT ${inputSchema.map((c) => quoteIdent(c.name)).join(', ')}\n` +
    `  FROM (\n` +
    `    SELECT ${inputRef}.*,\n` +
    `           ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY 1) AS __rn\n` +
    `    FROM ${inputRef}\n` +
    `  ) __dedup\n` +
    `  WHERE __rn = 1`;
  return { sql: sqlClean, outputSchema: inputSchema };
};

// ──────────────────────────────────────────────────── Coalesce

const compileCoalesce: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const cols   = (state.params.columns as string[]) ?? [];
  const output = requireString(state.params.output, 'Coalesce: output');
  if (cols.length === 0) {
    throw new Error('Coalesce: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Coalesce'));
  // Phase 3 — Postgres requires a common type across COALESCE args
  // (no implicit cross-group casts). Catch heterogeneous picks at
  // compile-time instead of runtime "COALESCE types text and integer
  // cannot be matched".
  assertHomogeneousGroup(cols, inputSchema, 'Coalesce');
  const expr = `COALESCE(${cols.map((c) => quoteIdent(c)).join(', ')})`;
  // Take the type from the first column — caller chose ordering.
  const firstType = requireColumn(inputSchema, cols[0]).type;
  return addColumnStep(inputRef, inputSchema, expr, output, firstType);
};

// ──────────────────────────────────────────────────── Order by

const compileOrderBy: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column    = requireString(state.params.column, 'Order by: column');
  const direction = directionSql(state.params.direction);
  const nulls     = nullsSql(state.params.nulls);
  requireColumn(inputSchema, column, 'Order by');
  return {
    sql: `  SELECT *\n  FROM ${inputRef}\n  ORDER BY ${quoteIdent(column)} ${direction}${nulls}`,
    outputSchema: inputSchema,
  };
};

// ──────────────────────────────────────────────────── Limit

const compileLimit: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const n = requireNumber(state.params.n, 'Limit: n');
  if (n <= 0) throw new Error('Limit: n must be positive');
  return {
    sql: `  SELECT *\n  FROM ${inputRef}\n  LIMIT ${Math.floor(n)}`,
    outputSchema: inputSchema,
  };
};

// ──────────────────────────────────────────────────── Sample
// Phase 2 — `seed` field removed (it was declared in the spec but
// silently ignored — UI lie). Sampling is plainly Bernoulli now:
// each row passes with probability `fraction`, non-deterministic
// between runs. Reproducible sampling needs session-level setseed()
// which can't be guaranteed across CTE chains; deferred to a future
// hash-based variant if needed.

const compileSample: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const fraction = requireNumber(state.params.fraction, 'Sample: fraction');
  if (fraction <= 0 || fraction > 1) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'INVALID_PARAM_VALUE',
      message: 'Sample: fraction must be in (0, 1]',
      actionable: 'Pick a value strictly greater than 0 and at most 1.',
      context: { fraction },
    });
  }
  const sql = `  SELECT *\n  FROM ${inputRef}\n  WHERE random() < ${fraction}`;
  return { sql, outputSchema: inputSchema };
};

// ──────────────────────────────────────────────────── If condition
// Safe (operator-dispatch) predicate — mirrors Filter rows. The legacy
// shape that spliced `params.expression` raw into `CASE WHEN ...` was
// removed for the same SQL-injection rationale: pipeline runtime
// executes as service-role pool (RLS-bypassing) so a malicious
// expression could exfiltrate cross-workspace data.

const compileIfCondition: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const col = requireString(state.params.column, 'If condition: column');
  const op  = String(state.params.operator ?? '=').trim();
  if (!FILTER_OPERATORS.has(op)) {
    throw new Error(`If condition: unknown operator "${op}".`);
  }
  requireColumn(inputSchema, col, 'If condition column');
  const thenValue  = requireString(state.params.then_value,  'If condition: then');
  const elseValue  = (state.params.else_value as string | null) ?? null;
  const output     = requireString(state.params.output, 'If condition: output');

  const colSql = quoteIdent(col);
  const rawValue = state.params.value;
  const valueText = rawValue == null ? '' : String(rawValue);

  let predicate: string;
  switch (op) {
    case 'IS NULL':
    case 'IS NOT NULL':
      predicate = `${colSql} ${op}`;
      break;
    case 'IN':
    case 'NOT IN': {
      const trimmed = valueText.trim();
      if (!trimmed) {
        throw new Error(`If condition: "${op}" needs a comma-separated list of values.`);
      }
      const parts = trimmed
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
        .map((v) => quoteLiteral(v));
      if (parts.length === 0) {
        throw new Error(`If condition: "${op}" list contains no usable values.`);
      }
      predicate = `${colSql} ${op} (${parts.join(', ')})`;
      break;
    }
    case 'CONTAINS':
    case 'STARTS WITH':
    case 'ENDS WITH': {
      if (valueText === '') {
        throw new Error(`If condition: "${op}" needs a value.`);
      }
      const pattern =
        op === 'CONTAINS'    ? `%${valueText}%` :
        op === 'STARTS WITH' ? `${valueText}%` :
                               `%${valueText}`;
      predicate = `${colSql} LIKE ${quoteLiteral(pattern)}`;
      break;
    }
    default: {
      if (valueText === '') {
        throw new Error(`If condition: operator "${op}" needs a value.`);
      }
      const sqlOp = op === '!=' ? '<>' : op;
      predicate = `${colSql} ${sqlOp} ${quoteLiteral(valueText)}`;
      break;
    }
  }

  // Phase 3 — infer result type from the literals. If THEN and ELSE
  // literals share an inferred type, use it; mixed → String. Empty
  // ELSE means implicit NULL, which is type-agnostic.
  const thenType = inferTypeFromLiteral(thenValue);
  const hasElse  = elseValue !== null && elseValue !== '';
  const elseType = hasElse ? inferTypeFromLiteral(elseValue!) : thenType;
  const inferredType = thenType === elseType ? thenType : 'String';

  const thenSql = inferredType === 'String'
    ? quoteLiteral(thenValue)
    : litToTypedSql(thenValue, inferredType);
  const elseSql = hasElse
    ? (inferredType === 'String'
        ? quoteLiteral(elseValue!)
        : litToTypedSql(elseValue!, inferredType))
    : null;

  const elsePart = elseSql !== null ? ` ELSE ${elseSql}` : '';
  const expr = `CASE WHEN ${predicate} THEN ${thenSql}${elsePart} END`;
  return addColumnStep(inputRef, inputSchema, expr, output, inferredType);
};

// ──────────────────────────────────────────── Create null value

const compileCreateNullValue: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const cols = (state.params.columns as string[]) ?? [];
  const valuesRaw = requireString(state.params.values, 'Create null value: values');
  if (cols.length === 0) {
    throw new Error('Create null value: at least one column required');
  }
  cols.forEach((c) => requireColumn(inputSchema, c, 'Create null value'));

  let values: unknown[];
  try {
    values = JSON.parse(valuesRaw);
  } catch (e: any) {
    throw new Error(`Create null value: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Create null value: values must be a non-empty JSON array');
  }
  // Stringify everything for the IN list — Postgres will coerce via
  // `::text` against the column. Lets the user mix '"N/A"' and 0
  // sentinels in the same array.
  const inList = values.map((v) => quoteLiteral(String(v))).join(', ');

  const replacements: Record<string, { expr: string; newType: string }> = {};
  for (const c of cols) {
    const orig = requireColumn(inputSchema, c);
    replacements[c] = {
      expr: `CASE WHEN ${quoteIdent(c)}::text IN (${inList}) THEN NULL ELSE ${quoteIdent(c)} END`,
      newType: orig.type,
    };
  }
  return replaceColumnStep(inputRef, inputSchema, replacements);
};

// ──────────────────────────────────────────────────── Map values

const compileMapValues: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column       = requireString(state.params.column,    'Map values: column');
  const mappingsRaw  = requireString(state.params.mappings,  'Map values: mappings');
  const onError      = String(state.params.on_error ?? 'Keep original');
  const defaultValue = state.params.default_value != null
    ? String(state.params.default_value)
    : '';
  const output       = String(state.params.output ?? '{col}_mapped').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Map values');

  let mappings: Record<string, unknown>;
  try {
    mappings = JSON.parse(mappingsRaw);
  } catch (e: any) {
    throw new Error(`Map values: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
    throw new Error('Map values: mappings must be a JSON object {"old":"new", …}');
  }
  const entries = Object.entries(mappings);
  if (entries.length === 0) {
    throw new Error('Map values: at least one mapping required');
  }
  if (onError === 'Set to default' && defaultValue.trim() === '') {
    throw new Error(
      'Map values: "Set to default" requires a non-empty default value.',
    );
  }

  // Phase 3 — infer a uniform output type across non-null mapping
  // values (and the default literal when on_error is 'Set to default').
  // Falls back to String when the values are heterogeneous, when
  // on_error is 'Keep original' (which casts the input to text), or
  // when the inferred default doesn't match the mapping values.
  const valueTypes = entries
    .filter(([_, v]) => v !== null)
    .map(([_, v]) => inferTypeFromLiteral(String(v)));
  const firstValueType = valueTypes[0] ?? 'String';
  const allSame = valueTypes.every((t) => t === firstValueType);
  let outputType: string;
  if (onError === 'Keep original') {
    outputType = 'String';
  } else if (!allSame) {
    outputType = 'String';
  } else if (onError === 'Set to default') {
    outputType = inferTypeFromLiteral(defaultValue) === firstValueType
      ? firstValueType
      : 'String';
  } else {
    outputType = firstValueType;
  }

  const colRef = quoteIdent(column);
  const quoteValue = (v: unknown): string => {
    if (v === null) return 'NULL';
    const s = String(v);
    return outputType === 'String' ? quoteLiteral(s) : litToTypedSql(s, outputType);
  };
  const whens = entries
    .map(([k, v]) =>
      `WHEN ${colRef}::text = ${quoteLiteral(k)} THEN ${quoteValue(v)}`,
    )
    .join('\n         ');

  // Build the ELSE branch per mode.
  let elseClause: string;
  if (onError === 'Set to NULL') {
    elseClause = 'NULL';
  } else if (onError === 'Set to default') {
    elseClause = outputType === 'String'
      ? quoteLiteral(defaultValue)
      : litToTypedSql(defaultValue, outputType);
  } else {
    // Keep original (default).
    elseClause = `${colRef}::text`;
  }
  const expr = `CASE ${whens}\n         ELSE ${elseClause} END`;

  const step = addColumnStep(inputRef, inputSchema, expr, output, outputType);

  // T1.2 — when the unmapped branch is non-passthrough, register a
  // runtime fallback so the preview badge can count rows whose value
  // wasn't in the mappings table. Predicate: NOT IN (mapping keys)
  // AND col IS NOT NULL.
  if (onError === 'Set to NULL' || onError === 'Set to default') {
    const inList = entries.map(([k]) => quoteLiteral(k)).join(', ');
    return {
      ...step,
      runtimeFallbacks: [{
        column,
        failPredicate: `(${colRef}::text NOT IN (${inList}) AND ${colRef} IS NOT NULL)`,
      }],
    };
  }
  return step;
};

// ────────────────────────────────────────── Normalize column names

function normalizeName(name: string, strategy: string): string {
  const trimmed = name.trim();
  switch (strategy) {
    case 'snake_case':
      return trimmed
        // Insert _ between camel-case transitions before lowercasing.
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .toLowerCase()
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');
    case 'kebab-case':
      return trimmed
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .toLowerCase()
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    case 'camelCase': {
      const parts = trimmed.split(/[^a-zA-Z0-9]+/).filter(Boolean);
      if (parts.length === 0) return '';
      return (
        parts[0].toLowerCase() +
        parts.slice(1).map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join('')
      );
    }
    case 'lower': return trimmed.toLowerCase();
    case 'upper': return trimmed.toUpperCase();
    default:      return trimmed;
  }
}

const compileNormalizeColumnNames: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const strategy = String(state.params.strategy ?? 'snake_case');
  if (inputSchema.length === 0) {
    throw new Error('Normalize column names: input schema is empty');
  }

  const replacements: Record<string, { expr: string; newName: string; newType: string }> = {};
  // Track final names so we can detect collisions (e.g. `"User Name"`
  // and `"user_name"` both → `"user_name"`).
  const finalNames = new Map<string, string>();

  for (const c of inputSchema) {
    const newName = normalizeName(c.name, strategy);
    if (newName === '') {
      throw new Error(`Normalize column names: column "${c.name}" normalizes to an empty string`);
    }
    if (finalNames.has(newName)) {
      throw new Error(
        `Normalize column names: collision — "${c.name}" and "${finalNames.get(newName)}" both ` +
        `produce "${newName}". Rename one of them first.`,
      );
    }
    finalNames.set(newName, c.name);
    if (newName !== c.name) {
      replacements[c.name] = { expr: quoteIdent(c.name), newName, newType: c.type };
    }
  }

  // Empty replacements → all columns already match the strategy.
  // replaceColumnStep handles that as a passthrough.
  return replaceColumnStep(inputRef, inputSchema, replacements);
};

// ────────────────────────────────────────────── Parse JSON string

// Loose pre-validation for valid JSON shape: starts with { or [
// (objects / arrays), with optional whitespace. Excludes scalar JSON
// (`"text"`, `42`, `true`) — those are technically valid JSON but
// cast(text::jsonb) handles them fine so this regex only needs to
// catch the "obvious garbage" case (raw text that isn't JSON at all).
// Postgres regex `\s` matches whitespace, `[\{\[]` matches { or [.
const VALID_JSON_PREFIX_REGEX = '^\\s*[\\{\\[]';

const compileParseJsonString: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const column  = requireString(state.params.column, 'Parse JSON string: column');
  const onError = String(state.params.on_error ?? 'Abort');
  const output  = String(state.params.output ?? '{col}_parsed').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Parse JSON string');

  const colRef = quoteIdent(column);
  const lenient = onError === 'Set to NULL';

  // In lenient mode: gate the cast on a regex that catches obvious
  // non-JSON text. Genuinely-malformed JSON (`{broken,`) still throws
  // at runtime — the regex isn't a parser, just a fast filter for
  // the most common "raw text in a string column" case.
  const expr = lenient
    ? `CASE WHEN ${colRef} ~ ${quoteLiteral(VALID_JSON_PREFIX_REGEX)} THEN ${colRef}::jsonb ELSE NULL END`
    : `${colRef}::jsonb`;

  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Object');

  // T1.2 — count rows that hit the fallback in lenient mode.
  if (lenient) {
    return {
      ...step,
      runtimeFallbacks: [{
        column,
        failPredicate:
          `(NOT (${colRef} ~ ${quoteLiteral(VALID_JSON_PREFIX_REGEX)}) ` +
          `AND ${colRef} IS NOT NULL)`,
      }],
    };
  }
  return step;
};

// ── Q.DataPrep — Foundry parity additions ───────────────────────────

// Clean string — composable defaults that go beyond simple Trim:
// BTRIM (always when toggled) wraps the column; collapse-whitespace
// runs a regex; control-char removal runs another. We chain only the
// active steps to keep the SQL readable.
const compileCleanString: CompileFn = (state, inputRef, inputSchema) => {
  const column         = requireString(state.params.column, 'Clean string: column');
  const trim           = String(state.params.trim ?? 'Yes') === 'Yes';
  const collapse       = String(state.params.collapse_whitespace ?? 'Yes') === 'Yes';
  const removeControl  = String(state.params.remove_control_chars ?? 'No') === 'Yes';
  const output = String(state.params.output ?? '{col}_clean').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Clean string');

  let expr = `${quoteIdent(column)}::text`;
  if (removeControl) {
    // Strip C0 control chars (0x00-0x1f) and DEL (0x7f). The 'g' flag
    // is a Postgres regex modifier passed as the 4th arg.
    expr = `REGEXP_REPLACE(${expr}, '[[:cntrl:]]', '', 'g')`;
  }
  if (collapse) {
    // Any run of whitespace → single ASCII space. Runs after control-
    // char removal so stripped chars don't leave gaps.
    expr = `REGEXP_REPLACE(${expr}, '\\s+', ' ', 'g')`;
  }
  if (trim) {
    expr = `BTRIM(${expr})`;
  }
  return addColumnStep(inputRef, inputSchema, expr, output, 'String');
};

// Rename columns (multi) — projects every input col explicitly,
// renaming the ones in `mappings`. Throws on collision with a column
// that's not being renamed (would silently overwrite otherwise).
const compileRenameColumns: CompileFn = (state, inputRef, inputSchema) => {
  const mappingsRaw = requireString(state.params.mappings, 'Rename columns: mappings');

  let mappings: Record<string, unknown>;
  try {
    mappings = JSON.parse(mappingsRaw);
  } catch (e: any) {
    throw new Error(`Rename columns: invalid JSON — ${e?.message ?? 'parse error'}`);
  }
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
    throw new Error('Rename columns: mappings must be a JSON object');
  }
  const entries = Object.entries(mappings);
  if (entries.length === 0) {
    throw new Error('Rename columns: at least one mapping required');
  }

  // Validate every old name exists, every new is a non-empty string,
  // and no two new names clash (with each other or with a non-renamed
  // existing column).
  const renamed = new Map<string, string>();
  for (const [oldName, newName] of entries) {
    requireColumn(inputSchema, oldName, 'Rename columns source');
    if (typeof newName !== 'string' || newName.trim() === '') {
      throw new Error(`Rename columns: new name for "${oldName}" must be a non-empty string`);
    }
    renamed.set(oldName, newName);
  }
  // Build the prospective output schema names; throw if anything clashes.
  const seenNew = new Set<string>();
  for (const c of inputSchema) {
    const target = renamed.get(c.name) ?? c.name;
    if (seenNew.has(target)) {
      throw new Error(`Rename columns: name "${target}" appears twice after the rename`);
    }
    seenNew.add(target);
  }

  // Build replacements payload for replaceColumnStep — same column
  // expr, just a new name.
  const replacements: Record<string, { expr: string; newName?: string; newType: string }> = {};
  for (const [oldName, newName] of renamed) {
    const inputCol = requireColumn(inputSchema, oldName);
    replacements[oldName] = {
      expr: quoteIdent(oldName),
      newName,
      newType: inputCol.type,
    };
  }
  return replaceColumnStep(inputRef, inputSchema, replacements);
};

const VALID_NORMALIZE_FORMS = new Set(['NFC', 'NFD', 'NFKC', 'NFKD']);

const compileUnicodeNormalize: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Unicode normalize: column');
  const form   = String(state.params.form ?? 'NFC').toUpperCase();
  const output = String(state.params.output ?? '{col}_normalized').replace(/\{col\}/g, column);
  if (!VALID_NORMALIZE_FORMS.has(form)) {
    throw new Error(`Unicode normalize: unsupported form "${form}"`);
  }
  requireColumn(inputSchema, column, 'Unicode normalize');
  // Postgres 13+: normalize(text, form) — the form is a KEYWORD
  // (unquoted), not a string literal. The set of valid forms is
  // closed (NFC/NFD/NFKC/NFKD), so we can safely splice.
  return addColumnStep(
    inputRef, inputSchema,
    `NORMALIZE(${quoteIdent(column)}, ${form})`,
    output, 'String',
  );
};

// ────────────────────────────────────────────── Registry

export const DATA_PREPARATION_COMPILERS = {
  'Filter rows':            compileFilterRows,
  'Drop column':            compileDropColumn,
  'Rename column':          compileRenameColumn,
  'Add constant column':    compileAddConstantColumn,
  'Fill nulls':             compileFillNulls,
  'Drop duplicates':        compileDropDuplicates,
  'Coalesce':               compileCoalesce,
  'Order by':               compileOrderBy,
  'Limit':                  compileLimit,
  'Sample':                 compileSample,
  'If condition':           compileIfCondition,
  'Create null value':      compileCreateNullValue,
  'Map values':             compileMapValues,
  'Normalize column names': compileNormalizeColumnNames,
  'Parse JSON string':      compileParseJsonString,
  // Q.DataPrep — Foundry parity additions
  'Clean string':           compileCleanString,
  'Rename columns':         compileRenameColumns,
  'Unicode normalize':      compileUnicodeNormalize,
} as const;
