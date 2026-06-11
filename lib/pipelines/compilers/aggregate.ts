// lib/pipelines/compilers/aggregate.ts
// ═══════════════════════════════════════════════════════════════════
// Aggregate compilers.
//
// In scope: Aggregate (merged — accepts the new aggregationList shape
// AND legacy {fn,column,output} / {fn,columns,output} via
// `coerceAggregations`), Rollup, Top rows, Window, Unpivot.
//
// Pivot is intentionally not implemented — it requires runtime
// introspection of the distinct values of the pivot column before
// SQL can be emitted. Future work: add a `pivot_values` field, or a
// two-pass compile that runs a SELECT DISTINCT first.
// ═══════════════════════════════════════════════════════════════════

import { coerceAggregations, type AggregationItem } from '../transformSpecs';
import {
  aggExpression,
  applyOutputPattern,
  assertFnRequiredGroup,
  CompiledStep,
  CompileFn,
  directionSql,
  inferAggOutputType,
  nullsSql,
  problem,
  quoteIdent,
  quoteLiteral,
  requireColumn,
  requireNumber,
  requireString,
  validateOutputName,
  type SchemaColumn,
} from './_helpers';

// ─────────────────────────────────────────────── Aggregate (merged)
// Q.Aggregate Phase A — single compiler that handles BOTH the new
// `aggregations: AggregationItem[]` shape and the two legacy shapes
// via `coerceAggregations`. Percentile is supported; "Custom expression"
// was removed for security (raw SQL splice executed under service-role
// pool that bypasses RLS → cross-workspace exfiltration vector). The
// compiler rejects it explicitly so legacy widget_snapshot rows
// surface a clean ProblemReport instead of a silent fall-through.

const compileAggregate: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const groupBy = (state.params.group_by as string[]) ?? [];
  const items: AggregationItem[] = coerceAggregations(state.params);

  if (items.length === 0) {
    throw new Error('Aggregate: at least one aggregation is required');
  }
  const groupBySchema = groupBy.map((g) =>
    requireColumn(inputSchema, g, 'Aggregate group-by'),
  );

  const aggSelectParts: string[] = [];
  const aggOutputSchema: SchemaColumn[] = [];
  const seenAliases = new Set<string>();

  for (const it of items) {
    if (!it.fn) throw new Error('Aggregate: function is required');
    if (!it.alias || it.alias.trim() === '') {
      throw new Error('Aggregate: alias is required for every aggregation');
    }
    const alias = it.alias.trim();
    if (seenAliases.has(alias)) {
      throw new Error(`Aggregate: duplicate alias "${alias}"`);
    }
    seenAliases.add(alias);

    if (it.fn === 'Percentile') {
      if (!it.column) {
        throw new Error(`Aggregate: column is required for "${alias}"`);
      }
      const p = it.percentile;
      if (p == null || !Number.isFinite(p) || p < 0 || p > 100) {
        throw new Error(
          `Aggregate: percentile must be between 0 and 100 for "${alias}"`,
        );
      }
      requireColumn(inputSchema, it.column, 'Aggregate column');
      const fraction = p / 100;
      aggSelectParts.push(
        `PERCENTILE_CONT(${fraction}) WITHIN GROUP (ORDER BY ${quoteIdent(it.column)}) AS ${quoteIdent(alias)}`,
      );
      aggOutputSchema.push({ name: alias, type: 'Decimal', nullable: true });
      continue;
    }

    if (it.fn === 'Custom expression') {
      // Deprecated for security — see file header. Legacy snapshots
      // hit this branch and get a clean error instead of being
      // silently executed as raw SQL.
      throw new Error(
        `Aggregate: "Custom expression" is no longer supported (security). ` +
        `Recreate this aggregation "${alias}" using a built-in function ` +
        `(Sum / Avg / Count / Percentile / etc.) on a single column.`,
      );
    }

    if (!it.column) throw new Error(`Aggregate: column is required for "${alias}"`);
    const inputCol = requireColumn(inputSchema, it.column, 'Aggregate column');
    // Phase 3 — Sum/Avg/Stddev/Variance require Numeric inputs.
    // Throws FN_GROUP_MISMATCH at compile-time instead of an opaque
    // "function avg(text) does not exist" at runtime.
    assertFnRequiredGroup(it.fn, it.column, inputSchema, `Aggregate "${alias}"`);
    aggSelectParts.push(
      `${aggExpression(it.fn, quoteIdent(it.column))} AS ${quoteIdent(alias)}`,
    );
    aggOutputSchema.push({
      name: alias,
      type: inferAggOutputType(it.fn, inputCol.type),
      nullable: true,
    });
  }

  const select = [...groupBy.map((g) => quoteIdent(g)), ...aggSelectParts];
  const groupByClause = groupBy.length > 0
    ? `\n  GROUP BY ${groupBy.map((g) => quoteIdent(g)).join(', ')}`
    : '';
  const sql = `  SELECT ${select.join(', ')}\n  FROM ${inputRef}${groupByClause}`;

  return { sql, outputSchema: [...groupBySchema, ...aggOutputSchema] };
};

// `applyOutputPattern` and `requireString` are still used by other
// compilers in this file (Rollup) — keep the imports in scope.
void applyOutputPattern;
void requireString;

// ─────────────────────────────────────────────────────── Rollup

const compileRollup: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const groupBy = (state.params.group_by as string[]) ?? [];
  const fn      = requireString(state.params.fn, 'Rollup: function');
  const column  = requireString(state.params.column, 'Rollup: column');
  const pattern = String(state.params.output ?? '{col}_{fn}');

  if (groupBy.length === 0) {
    throw new Error('Rollup: at least one group-by column required');
  }
  const groupBySchema = groupBy.map((g) => requireColumn(inputSchema, g, 'Rollup group-by'));
  const inputCol = requireColumn(inputSchema, column, 'Rollup column');
  assertFnRequiredGroup(fn, column, inputSchema, 'Rollup');
  const alias = applyOutputPattern(pattern, column, fn);
  // Phase F4 — the output is GROUP BY cols + the aggregate alias; reject
  // an alias that collides with a group-by column (would emit two
  // same-named output columns → ambiguous downstream reference).
  validateOutputName(groupBySchema, alias, { label: 'Rollup output column name' });
  const aggExpr = aggExpression(fn, quoteIdent(column));

  const select = [
    ...groupBy.map((g) => quoteIdent(g)),
    `${aggExpr} AS ${quoteIdent(alias)}`,
  ];
  const groupCols = groupBy.map((g) => quoteIdent(g)).join(', ');
  const sql = `  SELECT ${select.join(', ')}\n  FROM ${inputRef}\n  GROUP BY ROLLUP(${groupCols})`;

  return {
    sql,
    // Group-by cols become nullable in a ROLLUP (the subtotal rows
    // emit NULL for the rolled-up dimensions).
    outputSchema: [
      ...groupBySchema.map((c) => ({ ...c, nullable: true })),
      { name: alias, type: inferAggOutputType(fn, inputCol.type), nullable: true },
    ],
  };
};

// ─────────────────────────────────────────────────────── Top rows

const compileTopRows: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const groupBy   = (state.params.group_by as string[]) ?? [];
  const orderBy   = requireString(state.params.order_by, 'Top rows: order_by');
  const direction = directionSql(state.params.direction);
  const nulls     = nullsSql(state.params.nulls);
  const n         = requireNumber(state.params.n, 'Top rows: N');
  if (n <= 0) throw new Error('Top rows: N must be positive');

  requireColumn(inputSchema, orderBy, 'Top rows order_by');

  if (groupBy.length === 0) {
    // Simple LIMIT — schema unchanged.
    const sql = `  SELECT *\n  FROM ${inputRef}\n  ORDER BY ${quoteIdent(orderBy)} ${direction}${nulls}\n  LIMIT ${Math.floor(n)}`;
    return { sql, outputSchema: inputSchema };
  }

  // Per-group top-N — wrap with ROW_NUMBER() and filter.
  groupBy.forEach((g) => requireColumn(inputSchema, g, 'Top rows group_by'));
  const partition = groupBy.map((g) => quoteIdent(g)).join(', ');
  const sqlClean =
    `  SELECT ${inputSchema.map((c) => quoteIdent(c.name)).join(', ')}\n` +
    `  FROM (\n` +
    `    SELECT ${inputRef}.*,\n` +
    `           ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY ${quoteIdent(orderBy)} ${direction}${nulls}) AS __rn\n` +
    `    FROM ${inputRef}\n` +
    `  ) __top\n` +
    `  WHERE __rn <= ${Math.floor(n)}`;
  return { sql: sqlClean, outputSchema: inputSchema };
};

// ─────────────────────────────────────────────────────── Window

const WINDOW_FN_MAP: Record<string, { sql: string; needsCol: boolean; outputType: string }> = {
  'Row number':  { sql: 'ROW_NUMBER',  needsCol: false, outputType: 'Long' },
  'Rank':        { sql: 'RANK',        needsCol: false, outputType: 'Long' },
  'Dense rank':  { sql: 'DENSE_RANK',  needsCol: false, outputType: 'Long' },
  'Lag':         { sql: 'LAG',         needsCol: true,  outputType: '' /* same as input */ },
  'Lead':        { sql: 'LEAD',        needsCol: true,  outputType: '' },
  'Sum':         { sql: 'SUM',         needsCol: true,  outputType: 'Decimal' },
  'Avg':         { sql: 'AVG',         needsCol: true,  outputType: 'Decimal' },
  'First value': { sql: 'FIRST_VALUE', needsCol: true,  outputType: '' },
  'Last value':  { sql: 'LAST_VALUE',  needsCol: true,  outputType: '' },
};

// Phase 3 — Window functions that require ORDER BY (otherwise PG
// throws "window function X requires an ORDER BY in WINDOW
// specification" at runtime). Sum/Avg are exempt — unordered
// aggregates are valid (full-partition aggregate).
const WINDOW_FNS_NEED_ORDER_BY = new Set([
  'Row number', 'Rank', 'Dense rank', 'Lag', 'Lead', 'First value', 'Last value',
]);

const compileWindow: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const fn          = requireString(state.params.fn, 'Window: function');
  const partitionBy = (state.params.partition_by as string[]) ?? [];
  const orderBy     = (state.params.order_by as string | null) ?? null;
  const column      = (state.params.column as string | null) ?? null;
  const output      = String(state.params.output ?? 'window_value').trim() || 'window_value';

  const meta = WINDOW_FN_MAP[fn];
  if (!meta) throw new Error(`Window: unsupported function "${fn}"`);

  // Phase 3 — fail fast when an order-dependent fn is missing ORDER BY.
  if (WINDOW_FNS_NEED_ORDER_BY.has(fn) && !orderBy) {
    throw problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: `Window: function "${fn}" requires an Order by column`,
      actionable: 'Pick a column for Order by — ranking and offset functions are undefined without one.',
      context: { fn },
    });
  }

  let argExpr = '';
  let outputType = meta.outputType;
  if (meta.needsCol) {
    if (!column) throw new Error(`Window: function "${fn}" requires a column`);
    const colSchema = requireColumn(inputSchema, column, 'Window column');
    if (!outputType) outputType = colSchema.type;
    argExpr = quoteIdent(column);
    // Phase 3 — Sum/Avg need Numeric (Lag/Lead/First/Last accept any).
    assertFnRequiredGroup(fn, column, inputSchema, 'Window');
  }

  partitionBy.forEach((g) => requireColumn(inputSchema, g, 'Window partition_by'));
  if (orderBy) requireColumn(inputSchema, orderBy, 'Window order_by');

  const partitionClause = partitionBy.length > 0
    ? `PARTITION BY ${partitionBy.map((g) => quoteIdent(g)).join(', ')}`
    : '';
  const orderClause = orderBy ? `ORDER BY ${quoteIdent(orderBy)}` : '';
  // Phase F4 — FIRST_VALUE / LAST_VALUE need an explicit full-partition
  // frame when ORDER BY is present. Postgres' default frame is
  // `RANGE UNBOUNDED PRECEDING AND CURRENT ROW`, so LAST_VALUE returns
  // the CURRENT row's value (the classic footgun), not the partition's
  // last. Without ORDER BY the default frame is already the whole
  // partition, so the frame is only needed alongside an order clause.
  const needsFullFrame = (meta.sql === 'LAST_VALUE' || meta.sql === 'FIRST_VALUE') && !!orderBy;
  const frameClause = needsFullFrame ? 'ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING' : '';
  const overInner = [partitionClause, orderClause, frameClause].filter(Boolean).join(' ');

  // Phase F4 — guard the output name against an input-column collision
  // (the spec documents validateOutputCollision as default-on for
  // 'output' fields; compileWindow previously skipped it, so naming the
  // result after an existing column produced ambiguous duplicate names).
  validateOutputName(inputSchema, output, { label: 'Window output column name' });

  const winExpr = `${meta.sql}(${argExpr}) OVER (${overInner})`;
  const sql = `  SELECT *, ${winExpr} AS ${quoteIdent(output)}\n  FROM ${inputRef}`;
  return {
    sql,
    outputSchema: [...inputSchema, { name: output, type: outputType || 'Decimal', nullable: true }],
  };
};

// ─────────────────────────────────────────────────────── Unpivot

const compileUnpivot: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const idCols      = (state.params.id_columns as string[]) ?? [];
  const unpivotCols = (state.params.unpivot_columns as string[]) ?? [];
  const nameCol     = String(state.params.name_column ?? 'variable').trim() || 'variable';
  const valueCol    = String(state.params.value_column ?? 'value').trim() || 'value';

  if (unpivotCols.length === 0) {
    throw new Error('Unpivot: at least one column to unpivot is required');
  }
  idCols.forEach((c) => requireColumn(inputSchema, c, 'Unpivot id_column'));
  unpivotCols.forEach((c) => requireColumn(inputSchema, c, 'Unpivot unpivot_column'));

  const idSelect = idCols.map((c) => `${inputRef}.${quoteIdent(c)}`);
  const tuples = unpivotCols
    .map((c) => `(${quoteLiteral(c)}, ${inputRef}.${quoteIdent(c)}::text)`)
    .join(',\n      ');
  const sql =
    `  SELECT ${[
      ...idSelect,
      `__u.name AS ${quoteIdent(nameCol)}`,
      `__u.val AS ${quoteIdent(valueCol)}`,
    ].join(', ')}\n` +
    `  FROM ${inputRef},\n` +
    `       LATERAL (VALUES\n      ${tuples}\n  ) AS __u(name, val)`;

  const outputSchema: SchemaColumn[] = [
    ...idCols.map((c) => requireColumn(inputSchema, c)),
    { name: nameCol,  type: 'String', nullable: false },
    { name: valueCol, type: 'String', nullable: true  },
  ];
  return { sql, outputSchema };
};

// ─────────────────────────────────────────────────────── Pivot
// Declarative pivot: user enumerates the pivot column values explicitly
// in `pivot_values`. Output schema is deterministic at compile time, so
// downstream transforms work cleanly. SQL idiom is the classic
// `SUM(CASE WHEN pivot = 'X' THEN value END) AS X` pattern.

const PIVOT_FN_MAP: Record<string, { sql: string; outputType: (inputType: string) => string }> = {
  Sum:   { sql: 'SUM',   outputType: () => 'Decimal' },
  Avg:   { sql: 'AVG',   outputType: () => 'Decimal' },
  Count: { sql: 'COUNT', outputType: () => 'Long' },
  Min:   { sql: 'MIN',   outputType: (t) => t },
  Max:   { sql: 'MAX',   outputType: (t) => t },
};

const PIVOT_VALUES_CAP = 50;

const compilePivot: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const indexCols   = (state.params.index as string[]) ?? [];
  const pivotCol    = requireString(state.params.pivot, 'Pivot: pivot column');
  const valueCol    = requireString(state.params.value, 'Pivot: value column');
  const valuesRaw   = requireString(state.params.pivot_values, 'Pivot: pivot_values');
  const fn          = String(state.params.fn ?? 'Sum');
  const prefix      = String(state.params.prefix ?? '');

  if (indexCols.length === 0) {
    throw new Error('Pivot: at least one row dimension is required');
  }
  const fnMeta = PIVOT_FN_MAP[fn];
  if (!fnMeta) {
    throw new Error(`Pivot: unsupported aggregation "${fn}". Allowed: ${Object.keys(PIVOT_FN_MAP).join(', ')}`);
  }
  indexCols.forEach((c) => requireColumn(inputSchema, c, 'Pivot index'));
  requireColumn(inputSchema, pivotCol, 'Pivot pivot');
  const valueColSchema = requireColumn(inputSchema, valueCol, 'Pivot value');
  // Phase 3 — Sum/Avg on Pivot need a Numeric value column.
  assertFnRequiredGroup(fn, valueCol, inputSchema, 'Pivot');

  // Parse + validate pivot_values.
  let parsed: unknown;
  try {
    parsed = JSON.parse(valuesRaw);
  } catch (e: any) {
    throw new Error(`Pivot: invalid JSON in pivot_values — ${e?.message ?? 'parse error'}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Pivot: pivot_values must be a non-empty JSON array');
  }
  if (parsed.length > PIVOT_VALUES_CAP) {
    throw new Error(`Pivot: pivot_values exceeds the cap of ${PIVOT_VALUES_CAP} (got ${parsed.length})`);
  }
  const seen = new Set<string>();
  const values: string[] = [];
  for (const v of parsed) {
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
      throw new Error('Pivot: every pivot_values entry must be a string, number, or boolean');
    }
    const sv = String(v);
    if (seen.has(sv)) {
      throw new Error(`Pivot: duplicate pivot value "${sv}"`);
    }
    seen.add(sv);
    values.push(sv);
  }

  // Build SELECT: index cols verbatim, then one CASE/agg per pivot value.
  // Collision guard: if a generated column name collides with one of the
  // index cols, force the user to set a prefix.
  const indexNames = new Set(indexCols);
  const indexSelect = indexCols.map((c) => quoteIdent(c));
  const pivotIdent = quoteIdent(pivotCol);
  const valueIdent = quoteIdent(valueCol);
  const aggSelectParts: string[] = [];
  const aggSchemaCols: SchemaColumn[] = [];
  const seenOutNames = new Set<string>();
  const outputType = fnMeta.outputType(valueColSchema.type);

  for (const v of values) {
    const outName = `${prefix}${v}`;
    if (indexNames.has(outName)) {
      throw new Error(`Pivot: output name "${outName}" collides with row dimension — set a prefix`);
    }
    if (seenOutNames.has(outName)) {
      throw new Error(`Pivot: output name "${outName}" collides with itself after prefix — adjust pivot_values`);
    }
    seenOutNames.add(outName);
    // CASE WHEN pivot = 'v' THEN value END — SUM/AVG/MIN/MAX ignore NULL,
    // COUNT counts non-NULL, so the implicit ELSE NULL is the right
    // semantics across all five fns.
    const caseExpr = `CASE WHEN ${pivotIdent} = ${quoteLiteral(v)} THEN ${valueIdent} END`;
    aggSelectParts.push(`${fnMeta.sql}(${caseExpr}) AS ${quoteIdent(outName)}`);
    aggSchemaCols.push({ name: outName, type: outputType, nullable: true });
  }

  const selectList = [...indexSelect, ...aggSelectParts];
  const groupByList = indexCols.map((c) => quoteIdent(c)).join(', ');
  const sql =
    `  SELECT ${selectList.join(', ')}\n` +
    `  FROM ${inputRef}\n` +
    `  GROUP BY ${groupByList}`;

  // Output schema: index cols (preserve types) + N pivoted value cols.
  const indexSchema = indexCols.map((c) => requireColumn(inputSchema, c));
  return {
    sql,
    outputSchema: [...indexSchema, ...aggSchemaCols],
  };
};

// ─────────────────────────────────────────────── Registry

export const AGGREGATE_COMPILERS = {
  'Aggregate':                    compileAggregate,
  // Legacy alias — pre-Q.Aggregate widgets persisted with this type
  // route through the merged compiler via `coerceAggregations`.
  'Aggregate multiple columns':   compileAggregate,
  'Pivot':                        compilePivot,
  'Unpivot':                      compileUnpivot,
  'Rollup':                       compileRollup,
  'Top rows':                     compileTopRows,
  'Window':                       compileWindow,
} as const;
