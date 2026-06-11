// lib/pipelines/compilers/series.ts
// ═══════════════════════════════════════════════════════════════════
// Time series transforms.
//
// Two families:
//   - Resample series — schema-changing GROUP BY DATE_TRUNC bucketing.
//   - Window functions (Rolling/Cumulative/Time-shift/Pct change) —
//     row-preserving, factoryable around `OVER (...)`.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  CompileFn,
  CompiledStep,
  quoteIdent,
  requireColumn,
  requireNumber,
  requireString,
} from './_helpers';

// ── Q.Series Phase A — Resample series (schema-changing) ────────────
// Bucket the rows via DATE_TRUNC on `time_column`, aggregate
// `value_column` with `fn`. Optional `group_by` partitions the
// resample per entity (e.g. revenue per store per day).

const FREQUENCY_TO_TRUNC: Record<string, string> = {
  Hourly:    'hour',
  Daily:     'day',
  Weekly:    'week',
  Monthly:   'month',
  Quarterly: 'quarter',
  Yearly:    'year',
};

const RESAMPLE_FN: Record<string, string> = {
  Sum:   'SUM',
  Avg:   'AVG',
  Min:   'MIN',
  Max:   'MAX',
  Count: 'COUNT',
};

const compileResampleSeries: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const timeCol  = requireString(state.params.time_column,  'Resample series: time_column');
  const valueCol = requireString(state.params.value_column, 'Resample series: value_column');
  const frequency = String(state.params.frequency ?? 'Daily');
  const fn        = String(state.params.fn ?? 'Avg');
  const groupBy   = (state.params.group_by as string[]) ?? [];
  const truncUnit = FREQUENCY_TO_TRUNC[frequency];
  const sqlFn     = RESAMPLE_FN[fn];
  if (!truncUnit) throw new Error(`Resample series: unsupported frequency "${frequency}"`);
  if (!sqlFn) throw new Error(`Resample series: unsupported aggregation "${fn}"`);
  requireColumn(inputSchema, timeCol,  'Resample series time_column');
  requireColumn(inputSchema, valueCol, 'Resample series value_column');
  groupBy.forEach((c) => requireColumn(inputSchema, c, 'Resample series group_by'));

  const bucketName = `${timeCol}_bucket`;
  const valueOutputName = String(state.params.output ?? '{col}_resampled').replace(/\{col\}/g, valueCol);
  const aggExpr = sqlFn === 'COUNT'
    ? `COUNT(${quoteIdent(valueCol)})`
    : `${sqlFn}(${quoteIdent(valueCol)})`;
  const truncExpr = `DATE_TRUNC('${truncUnit}', ${quoteIdent(timeCol)})`;

  // Build SELECT + GROUP BY. group_by cols come first, then bucket,
  // then aggregated value. Schema-changing op — other cols are
  // dropped (no semantic meaning after a per-bucket aggregation).
  const groupBySelect = groupBy.map((c) => quoteIdent(c));
  const selectList = [
    ...groupBySelect,
    `${truncExpr} AS ${quoteIdent(bucketName)}`,
    `${aggExpr} AS ${quoteIdent(valueOutputName)}`,
  ];
  const groupByList = [...groupBySelect, truncExpr];
  const sql =
    `  SELECT ${selectList.join(', ')}\n` +
    `  FROM ${inputRef}\n` +
    `  GROUP BY ${groupByList.join(', ')}\n` +
    `  ORDER BY ${groupByList.join(', ')}`;

  // Output schema: keep group_by cols (look up types), then the
  // bucket (Timestamp), then the aggregated value (Decimal — except
  // COUNT which is Long).
  const groupBySchema = groupBy.map((c) => requireColumn(inputSchema, c));
  const valueType = sqlFn === 'COUNT' ? 'Long' : 'Decimal';
  return {
    sql,
    outputSchema: [
      ...groupBySchema,
      { name: bucketName,      type: 'Timestamp', nullable: false },
      { name: valueOutputName, type: valueType,   nullable: true  },
    ],
  };
};

// ── Q.Series Phase B+C — window function factory ────────────────────
// All the row-preserving series ops follow the same shape:
//   <expr> OVER ([PARTITION BY ...] ORDER BY <order_by> [<frame>])
// The factory captures column / order_by / partition_by handling and
// asks the caller for the aggregate expression and frame clause.

interface WindowOpts {
  label: string;
  defaultSuffix: string;
  /** Returns the SQL expression that goes inside `OVER (...)`. The
   *  factory provides the quoted column, frame, and partition. */
  buildAggExpr: (quotedCol: string) => string;
  /** ROWS BETWEEN ... clause (or empty). */
  frameClause: (window?: number) => string;
  /** Whether the window includes a `window` size param. */
  needsWindow: boolean;
  /** Output column type — string for type-erasing aggregates (Sum/
   *  Avg → Decimal) or a function of the input column's type for
   *  type-preserving ones (Min/Max → input type). Phase 3 — Rolling
   *  min was incorrectly hardcoded to Decimal. */
  outputType: string | ((inputType: string) => string);
}

function windowFunctionCompiler(opts: WindowOpts): CompileFn {
  return (state, inputRef, inputSchema) => {
    const column      = requireString(state.params.column,   `${opts.label}: column`);
    const orderBy     = requireString(state.params.order_by, `${opts.label}: order_by`);
    const partitionBy = (state.params.partition_by as string[]) ?? [];
    const output      = String(state.params.output ?? `{col}_${opts.defaultSuffix}`).replace(/\{col\}/g, column);
    const inputCol = requireColumn(inputSchema, column, opts.label);
    requireColumn(inputSchema, orderBy, `${opts.label} order_by`);
    partitionBy.forEach((c) => requireColumn(inputSchema, c, `${opts.label} partition_by`));

    let window: number | undefined;
    if (opts.needsWindow) {
      window = requireNumber(state.params.window, `${opts.label}: window`);
      if (window <= 0) throw new Error(`${opts.label}: window must be positive`);
    }
    const partitionClause = partitionBy.length > 0
      ? `PARTITION BY ${partitionBy.map((c) => quoteIdent(c)).join(', ')} `
      : '';
    const frameClause = opts.frameClause(window);
    const aggExpr = opts.buildAggExpr(quoteIdent(column));
    const expr =
      `${aggExpr} OVER (${partitionClause}` +
      `ORDER BY ${quoteIdent(orderBy)}` +
      (frameClause ? ` ${frameClause}` : '') +
      `)`;
    const outputType = typeof opts.outputType === 'function'
      ? opts.outputType(inputCol.type)
      : opts.outputType;
    return addColumnStep(inputRef, inputSchema, expr, output, outputType);
  };
}

const rollingFrame = (w?: number) =>
  `ROWS BETWEEN ${Math.floor(w!) - 1} PRECEDING AND CURRENT ROW`;

const compileRollingAverage = windowFunctionCompiler({
  label: 'Rolling average', defaultSuffix: 'rolling_avg',
  buildAggExpr: (col) => `AVG(${col})`,
  frameClause: rollingFrame, needsWindow: true, outputType: 'Decimal',
});

const compileRollingSum = windowFunctionCompiler({
  label: 'Rolling sum', defaultSuffix: 'rolling_sum',
  buildAggExpr: (col) => `SUM(${col})`,
  frameClause: rollingFrame, needsWindow: true, outputType: 'Decimal',
});

const compileRollingMin = windowFunctionCompiler({
  label: 'Rolling min', defaultSuffix: 'rolling_min',
  buildAggExpr: (col) => `MIN(${col})`,
  // Phase 3 — preserve input type. MIN(integer) → integer in PG.
  frameClause: rollingFrame, needsWindow: true, outputType: (t) => t,
});

// Cumulative — UNBOUNDED PRECEDING window frame, no `window` field.
const compileCumulativeSum = windowFunctionCompiler({
  label: 'Cumulative sum', defaultSuffix: 'cum',
  buildAggExpr: (col) => `SUM(${col})`,
  frameClause: () => 'ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW',
  needsWindow: false, outputType: 'Decimal',
});

// Time-shift delta + Percentage change use LAG, not a frame. They
// don't fit the factory cleanly because they need `periods` and a
// custom expression that references LAG twice (for pct change). Keep
// inline.

const compileTimeShiftDelta: CompileFn = (state, inputRef, inputSchema) => {
  const column      = requireString(state.params.column,   'Time-shift delta: column');
  const orderBy     = requireString(state.params.order_by, 'Time-shift delta: order_by');
  const periods     = requireNumber(state.params.periods,  'Time-shift delta: periods');
  const partitionBy = (state.params.partition_by as string[]) ?? [];
  const output      = String(state.params.output ?? '{col}_delta').replace(/\{col\}/g, column);
  if (periods <= 0) throw new Error('Time-shift delta: periods must be positive');
  requireColumn(inputSchema, column,  'Time-shift delta');
  requireColumn(inputSchema, orderBy, 'Time-shift delta order_by');
  partitionBy.forEach((c) => requireColumn(inputSchema, c, 'Time-shift delta partition_by'));

  const partitionClause = partitionBy.length > 0
    ? `PARTITION BY ${partitionBy.map((c) => quoteIdent(c)).join(', ')} `
    : '';
  const lagExpr =
    `LAG(${quoteIdent(column)}, ${Math.floor(periods)}) OVER (${partitionClause}ORDER BY ${quoteIdent(orderBy)})`;
  const expr = `(${quoteIdent(column)} - ${lagExpr})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
};

const compilePercentageChange: CompileFn = (state, inputRef, inputSchema) => {
  const column      = requireString(state.params.column,   'Percentage change: column');
  const orderBy     = requireString(state.params.order_by, 'Percentage change: order_by');
  const periods     = requireNumber(state.params.periods,  'Percentage change: periods');
  const partitionBy = (state.params.partition_by as string[]) ?? [];
  const output      = String(state.params.output ?? '{col}_pct_change').replace(/\{col\}/g, column);
  if (periods <= 0) throw new Error('Percentage change: periods must be positive');
  requireColumn(inputSchema, column,  'Percentage change');
  requireColumn(inputSchema, orderBy, 'Percentage change order_by');
  partitionBy.forEach((c) => requireColumn(inputSchema, c, 'Percentage change partition_by'));

  const partitionClause = partitionBy.length > 0
    ? `PARTITION BY ${partitionBy.map((c) => quoteIdent(c)).join(', ')} `
    : '';
  const lagExpr =
    `LAG(${quoteIdent(column)}, ${Math.floor(periods)}) OVER (${partitionClause}ORDER BY ${quoteIdent(orderBy)})`;
  // Phase F4 — cast to numeric BEFORE dividing. For integer-family
  // columns (counts, quantities — the common series input) plain
  // `(cur - lag) / lag` is Postgres integer division: a 10% change
  // truncates to 0. The ::numeric cast makes the declared 'Decimal'
  // output true. NULLIF still guards a zero base (→ NULL).
  const expr =
    `((${quoteIdent(column)} - ${lagExpr})::numeric / NULLIF(${lagExpr}, 0)::numeric)`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
};

export const SERIES_COMPILERS = {
  'Resample series':    compileResampleSeries,
  'Rolling average':    compileRollingAverage,
  // Q.Series — Phase B
  'Rolling sum':        compileRollingSum,
  'Rolling min':        compileRollingMin,
  // Q.Series — Phase C
  'Cumulative sum':     compileCumulativeSum,
  'Time-shift delta':   compileTimeShiftDelta,
  'Percentage change':  compilePercentageChange,
} as const;
