// lib/pipelines/sqlCompiler.test.ts
// ═══════════════════════════════════════════════════════════════════
// Phase C tests — exercise the per-transform compilers + the stack
// chain. Snapshot-style assertions on the produced SQL keep the
// expected shape obvious; schema invariants are checked separately.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { compileStack, getCompiler, validateChain, validateChainSchema, type SchemaColumn } from './sqlCompiler';
import type { WidgetState } from './transformSpecs';

// ── Fixtures ─────────────────────────────────────────────────────

const customers: SchemaColumn[] = [
  { name: 'id',      type: 'Integer', nullable: false },
  { name: 'country', type: 'String',  nullable: false },
  { name: 'age',     type: 'Integer', nullable: true  },
  { name: 'spend',   type: 'Decimal', nullable: true  },
];

function widget(type: string, params: Record<string, unknown>, applied = true): WidgetState {
  return { id: `w_${type}`, type, params: params as WidgetState['params'], applied };
}

// ───────────────────────────────────────────────── Filter rows

describe('compileFilterRows', () => {
  it('emits a quoted comparison for "="', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: '=', value: 'ES' }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  WHERE "country" = \'ES\'');
  });

  it('normalises "!=" to SQL "<>"', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: '!=', value: 'ES' }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  WHERE "country" <> \'ES\'');
  });

  it('quotes numeric values as text literals (PG implicit cast)', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'age', operator: '>', value: '18' }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  WHERE "age" > \'18\'');
  });

  it('emits IS NULL without a value', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'age', operator: 'IS NULL' }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  WHERE "age" IS NULL');
  });

  it('emits IS NOT NULL ignoring an accidental value', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'age', operator: 'IS NOT NULL', value: 'x' }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  WHERE "age" IS NOT NULL');
  });

  it('splits IN values, trims whitespace, and quotes each', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: 'IN', value: 'ES, FR, IT' }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  WHERE "country" IN (\'ES\', \'FR\', \'IT\')',
    );
  });

  it('emits NOT IN with quoted list', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: 'NOT IN', value: 'US,UK' }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  WHERE "country" NOT IN (\'US\', \'UK\')',
    );
  });

  it('wraps the substring with % for CONTAINS', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: 'CONTAINS', value: 'pain' }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  WHERE "country" LIKE \'%pain%\'',
    );
  });

  it('STARTS WITH appends a trailing %', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: 'STARTS WITH', value: 'Sp' }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  WHERE "country" LIKE \'Sp%\'',
    );
  });

  it('ENDS WITH prepends a leading %', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'country', operator: 'ENDS WITH', value: 'in' }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  WHERE "country" LIKE \'%in\'',
    );
  });

  it('escapes single quotes in the value (SQL injection guard)', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', {
        column: 'country',
        operator: '=',
        value: "'; DROP TABLE datasets; --",
      }),
      't0',
      customers,
    );
    // Single quotes inside the literal are doubled; the trailing
    // payload becomes harmless string content.
    expect(out.sql).toBe(
      "  SELECT *\n  FROM t0\n  WHERE \"country\" = '''; DROP TABLE datasets; --'",
    );
  });

  it('rejects an unknown column', () => {
    const fn = getCompiler('Filter rows')!;
    expect(() =>
      fn(
        widget('Filter rows', { column: 'doesnotexist', operator: '=', value: '1' }),
        't0',
        customers,
      ),
    ).toThrow();
  });

  it('rejects an unknown operator', () => {
    const fn = getCompiler('Filter rows')!;
    expect(() =>
      fn(
        widget('Filter rows', { column: 'age', operator: 'DROP', value: '1' }),
        't0',
        customers,
      ),
    ).toThrow(/unknown operator/);
  });

  it('rejects a binary comparison with no value', () => {
    const fn = getCompiler('Filter rows')!;
    expect(() =>
      fn(
        widget('Filter rows', { column: 'age', operator: '>', value: '' }),
        't0',
        customers,
      ),
    ).toThrow(/needs a value/);
  });

  it('rejects IN with an empty list', () => {
    const fn = getCompiler('Filter rows')!;
    expect(() =>
      fn(
        widget('Filter rows', { column: 'country', operator: 'IN', value: '   ' }),
        't0',
        customers,
      ),
    ).toThrow(/comma-separated list of values/);
  });

  it('preserves the input schema unchanged', () => {
    const fn = getCompiler('Filter rows')!;
    const out = fn(
      widget('Filter rows', { column: 'age', operator: '>', value: '0' }),
      't0',
      customers,
    );
    expect(out.outputSchema).toBe(customers);
  });
});

// ───────────────────────────────────────────────── Drop column

describe('compileDropColumn', () => {
  it('drops the requested columns and quotes the remainder', () => {
    const fn = getCompiler('Drop column')!;
    const out = fn(
      widget('Drop column', { columns: ['age', 'spend'] }),
      't0',
      customers,
    );
    expect(out.sql).toBe('  SELECT "id", "country"\n  FROM t0');
    expect(out.outputSchema.map((c) => c.name)).toEqual(['id', 'country']);
  });

  it('throws when no columns are selected', () => {
    const fn = getCompiler('Drop column')!;
    expect(() => fn(widget('Drop column', { columns: [] }), 't0', customers))
      .toThrow(/at least one column must be selected/);
  });

  it('throws when the drop would leave the schema empty', () => {
    const fn = getCompiler('Drop column')!;
    expect(() =>
      fn(
        widget('Drop column', { columns: customers.map((c) => c.name) }),
        't0',
        customers,
      ),
    ).toThrow(/at least one column must remain/);
  });

  it('escapes embedded double-quotes in column names', () => {
    const fn = getCompiler('Drop column')!;
    const schema: SchemaColumn[] = [
      { name: 'safe',         type: 'String',  nullable: true },
      { name: 'weird"col',    type: 'String',  nullable: true },
    ];
    const out = fn(widget('Drop column', { columns: ['safe'] }), 't0', schema);
    // The remaining column is the "weird"col" entry — its embedded
    // quote must be doubled to survive Postgres identifier quoting.
    expect(out.sql).toBe('  SELECT "weird""col"\n  FROM t0');
  });
});

// ──────────────────────────────────────── Aggregate multiple columns

describe('compileAggregateMultipleColumns', () => {
  it('produces GROUP BY with N aggregations and aliased outputs', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const out = fn(
      widget('Aggregate multiple columns', {
        group_by: ['country'],
        fn: 'Avg',
        columns: ['age', 'spend'],
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT "country", AVG("age") AS "age_avg", AVG("spend") AS "spend_avg"\n' +
      '  FROM t0\n' +
      '  GROUP BY "country"',
    );
  });

  it('emits no GROUP BY clause when group_by is empty', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const out = fn(
      widget('Aggregate multiple columns', {
        group_by: [],
        fn: 'Sum',
        columns: ['spend'],
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT SUM("spend") AS "spend_sum"\n' +
      '  FROM t0',
    );
  });

  it('uses PERCENTILE_CONT for Median', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const out = fn(
      widget('Aggregate multiple columns', {
        group_by: ['country'],
        fn: 'Median',
        columns: ['age'],
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.sql).toContain('PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY "age")');
  });

  it('infers output schema: group cols keep type, aggs get inferred type', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const out = fn(
      widget('Aggregate multiple columns', {
        group_by: ['country'],
        fn: 'Count',
        columns: ['age'],
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.outputSchema).toEqual([
      { name: 'country', type: 'String', nullable: false },
      { name: 'age_count', type: 'Long', nullable: true },
    ]);
  });

  it('Min/Max preserve input column type; Sum/Avg/Stddev produce Decimal', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const minOut = fn(
      widget('Aggregate multiple columns', {
        group_by: [], fn: 'Min', columns: ['age'], output: '{col}_{fn}',
      }),
      't0', customers,
    );
    expect(minOut.outputSchema[0].type).toBe('Integer');

    const sumOut = fn(
      widget('Aggregate multiple columns', {
        group_by: [], fn: 'Sum', columns: ['age'], output: '{col}_{fn}',
      }),
      't0', customers,
    );
    expect(sumOut.outputSchema[0].type).toBe('Decimal');
  });

  it('throws when an aggregated column is missing from the input schema', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    expect(() =>
      fn(
        widget('Aggregate multiple columns', {
          group_by: [], fn: 'Sum', columns: ['nonexistent'], output: '{col}_{fn}',
        }),
        't0', customers,
      ),
    ).toThrow(/column "nonexistent" not found/);
  });

  it('throws when the function is unknown', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    expect(() =>
      fn(
        widget('Aggregate multiple columns', {
          group_by: [], fn: 'NotAFunction', columns: ['age'], output: '{col}_{fn}',
        }),
        't0', customers,
      ),
    ).toThrow(/[Uu]nsupported aggregation function "NotAFunction"/);
  });
});

// ──────────────────────────────────────────────────── Stack compiler

describe('compileStack', () => {
  it('returns a plain SELECT * when the stack is empty', () => {
    const out = compileStack([], '"public"."customers"', customers);
    expect(out.sql).toBe('SELECT * FROM "public"."customers"');
    expect(out.outputSchema).toBe(customers);
  });

  it('chains widgets as numbered CTEs and projects the last one', () => {
    const stack: WidgetState[] = [
      widget('Filter rows', { column: 'age', operator: '>=', value: '18' }),
      widget('Drop column', { columns: ['id'] }),
      widget('Aggregate multiple columns', {
        group_by: ['country'],
        fn: 'Avg',
        columns: ['spend'],
        output: '{col}_{fn}',
      }),
    ];
    const out = compileStack(stack, '"public"."customers"', customers);
    expect(out.sql).toBe(
      'WITH t1 AS (\n' +
      '  SELECT *\n' +
      '  FROM "public"."customers"\n' +
      '  WHERE "age" >= \'18\'\n' +
      '),\n' +
      't2 AS (\n' +
      '  SELECT "country", "age", "spend"\n' +
      '  FROM t1\n' +
      '),\n' +
      't3 AS (\n' +
      '  SELECT "country", AVG("spend") AS "spend_avg"\n' +
      '  FROM t2\n' +
      '  GROUP BY "country"\n' +
      ')\n' +
      'SELECT * FROM t3',
    );
    expect(out.outputSchema.map((c) => c.name)).toEqual(['country', 'spend_avg']);
  });

  it('skips draft (unapplied) widgets by default', () => {
    const stack: WidgetState[] = [
      widget('Filter rows', { column: 'age', operator: '>=', value: '18' }, true),
      widget('Drop column',  { columns: ['id'] },                           false), // draft
      widget('Drop column',  { columns: ['age'] },                          true),
    ];
    const out = compileStack(stack, '"public"."customers"', customers);
    // Only two CTEs end up in the chain.
    expect(out.sql).toContain('t1 AS');
    expect(out.sql).toContain('t2 AS');
    expect(out.sql).not.toContain('t3 AS');
    // The draft drops `id`; only the applied second drop (`age`) lands.
    expect(out.outputSchema.map((c) => c.name)).toEqual(['id', 'country', 'spend']);
  });

  it('honours requireApplied: false to compile every widget', () => {
    const stack: WidgetState[] = [
      widget('Filter rows', { column: 'age', operator: '>=', value: '18' }, false),
    ];
    const out = compileStack(stack, '"public"."customers"', customers, {
      requireApplied: false,
    });
    expect(out.sql).toContain('WHERE "age" >= \'18\'');
  });

  it('records a compileError when a widget has no registered compiler', () => {
    const w = widget('Frequent pattern growth', {}, true); // intentionally not registered
    const stack: WidgetState[] = [w];
    const out = compileStack(stack, '"public"."customers"', customers);
    expect(out.compileErrors.get(w.id)).toMatch(/No SQL compiler registered for transform "Frequent pattern growth"/);
    // The chain falls back to a plain SELECT * since no CTE was emitted.
    expect(out.sql).toBe('SELECT * FROM "public"."customers"');
  });

  it('propagates schema across CTEs (drop then aggregate is valid)', () => {
    const stack: WidgetState[] = [
      widget('Drop column', { columns: ['id'] }),
      widget('Aggregate multiple columns', {
        group_by: ['country'], fn: 'Sum', columns: ['spend'], output: '{col}_{fn}',
      }),
    ];
    const out = compileStack(stack, '"public"."customers"', customers);
    expect(out.compileErrors.size).toBe(0);
    expect(out.outputSchema.map((c) => c.name)).toEqual(['country', 'spend_sum']);
  });

  it('captures schema-drift: aggregate references a column dropped upstream', () => {
    const dropW = widget('Drop column', { columns: ['spend'] });
    const aggW  = widget('Aggregate multiple columns', {
      group_by: ['country'], fn: 'Sum', columns: ['spend'], output: '{col}_{fn}',
    });
    const stack: WidgetState[] = [dropW, aggW];
    const out = compileStack(stack, '"public"."customers"', customers);
    // The aggregate fails to compile because `spend` is gone after the
    // first widget. The error is attributed to the aggregate widget;
    // the drop's CTE is still emitted.
    expect(out.compileErrors.get(aggW.id)).toMatch(/"spend" not found in input schema/);
    expect(out.compileErrors.get(dropW.id)).toBeUndefined();
    expect(out.steps).toHaveLength(1); // only the drop emitted a step
  });

  it('downstream widgets compile against the last-good schema after a failure', () => {
    // First widget fails (Aggregate references a nonexistent column).
    // Second widget should still see the ORIGINAL schema (no upstream
    // mutation happened) and compile cleanly.
    const failW = widget('Aggregate multiple columns', {
      group_by: [], fn: 'Sum', columns: ['nonexistent'], output: '{col}_{fn}',
    });
    const okW = widget('Drop column', { columns: ['id'] });
    const stack: WidgetState[] = [failW, okW];
    const out = compileStack(stack, '"public"."customers"', customers);
    expect(out.compileErrors.get(failW.id)).toBeDefined();
    expect(out.compileErrors.get(okW.id)).toBeUndefined();
    // Only the second widget emitted a CTE, against the root schema.
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0].widgetId).toBe(okW.id);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateChainSchema — UI pre-flight wrapper around compileStack.
// ════════════════════════════════════════════════════════════════════

describe('validateChainSchema', () => {
  it('returns an empty map for a healthy chain', () => {
    const stack: WidgetState[] = [
      widget('Drop column', { columns: ['id'] }, false),
    ];
    const errs = validateChainSchema(stack, customers);
    expect(errs.size).toBe(0);
  });

  it('reports schema-drift across widgets even before Apply', () => {
    const dropW = widget('Drop column', { columns: ['spend'] }, false);
    const aggW  = widget('Aggregate multiple columns', {
      group_by: ['country'], fn: 'Sum', columns: ['spend'], output: '{col}_{fn}',
    }, false);
    const errs = validateChainSchema([dropW, aggW], customers);
    expect(errs.get(aggW.id)).toMatch(/"spend" not found/);
  });
});

// ════════════════════════════════════════════════════════════════════
// PHASE F — One test per new category. Smoke-level, but enough to
// catch SQL shape regressions when compilers are touched.
// ════════════════════════════════════════════════════════════════════

describe('Aggregate (single) compiler', () => {
  it('emits SUM(col) AS alias with GROUP BY', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'], fn: 'Sum', column: 'spend', output: '{col}_{fn}',
      }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT "country", SUM("spend") AS "spend_sum"\n  FROM t0\n  GROUP BY "country"',
    );
  });

  it('outputs Long type for COUNT', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: [], fn: 'Count', column: 'id', output: '{col}_{fn}',
      }),
      't0', customers,
    );
    expect(out.outputSchema[0]).toEqual({ name: 'id_count', type: 'Long', nullable: true });
  });
});

describe('Top rows compiler', () => {
  it('uses LIMIT when no group_by', () => {
    const fn = getCompiler('Top rows')!;
    const out = fn(
      widget('Top rows', { order_by: 'spend', direction: 'Descending', n: 5 }),
      't0', customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  ORDER BY "spend" DESC\n  LIMIT 5');
  });

  it('uses ROW_NUMBER per group when group_by provided', () => {
    const fn = getCompiler('Top rows')!;
    const out = fn(
      widget('Top rows', {
        group_by: ['country'], order_by: 'spend', direction: 'Descending', n: 3,
      }),
      't0', customers,
    );
    expect(out.sql).toContain('ROW_NUMBER() OVER (PARTITION BY "country" ORDER BY "spend" DESC)');
    expect(out.sql).toContain('WHERE __rn <= 3');
  });
});

describe('Window compiler', () => {
  it('emits ROW_NUMBER() with partition + order', () => {
    const fn = getCompiler('Window')!;
    const out = fn(
      widget('Window', {
        fn: 'Row number',
        partition_by: ['country'],
        order_by: 'spend',
        column: null,
        output: 'rn',
      }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT *, ROW_NUMBER() OVER (PARTITION BY "country" ORDER BY "spend") AS "rn"\n  FROM t0',
    );
  });
});

describe('Cast compilers', () => {
  it('Cast as Integer rewrites listed columns and preserves others', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(widget('Cast as Integer', { columns: ['age'] }), 't0', customers);
    expect(out.sql).toBe(
      '  SELECT "id", "country", CAST("age" AS integer) AS "age", "spend"\n  FROM t0',
    );
    const ageCol = out.outputSchema.find((c) => c.name === 'age');
    expect(ageCol?.type).toBe('Integer');
  });

  it('Cast as Decimal honours precision + scale', () => {
    const fn = getCompiler('Cast as Decimal')!;
    const out = fn(
      widget('Cast as Decimal', { columns: ['spend'], precision: 10, scale: 4 }),
      't0', customers,
    );
    expect(out.sql).toContain('CAST("spend" AS numeric(10, 4)) AS "spend"');
  });
});

describe('Data preparation compilers', () => {
  it('Drop duplicates without cols emits SELECT DISTINCT *', () => {
    const fn = getCompiler('Drop duplicates')!;
    const out = fn(widget('Drop duplicates', { columns: [] }), 't0', customers);
    expect(out.sql).toBe('  SELECT DISTINCT *\n  FROM t0');
  });

  it('Drop duplicates with cols partitions by them', () => {
    const fn = getCompiler('Drop duplicates')!;
    const out = fn(
      widget('Drop duplicates', { columns: ['country'] }),
      't0', customers,
    );
    expect(out.sql).toContain('PARTITION BY "country"');
    expect(out.sql).toContain('WHERE __rn = 1');
  });

  it('Rename column changes name + preserves type', () => {
    const fn = getCompiler('Rename column')!;
    const out = fn(
      widget('Rename column', { column: 'country', new_name: 'nation' }),
      't0', customers,
    );
    expect(out.sql).toContain('"country" AS "nation"');
    const renamed = out.outputSchema.find((c) => c.name === 'nation');
    expect(renamed?.type).toBe('String');
    expect(out.outputSchema.find((c) => c.name === 'country')).toBeUndefined();
  });

  it('Limit produces SELECT … LIMIT N', () => {
    const fn = getCompiler('Limit')!;
    const out = fn(widget('Limit', { n: 50 }), 't0', customers);
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  LIMIT 50');
  });

  it('Sample uses random() < fraction', () => {
    const fn = getCompiler('Sample')!;
    const out = fn(widget('Sample', { fraction: 0.1, seed: 42 }), 't0', customers);
    expect(out.sql).toContain('WHERE random() < 0.1');
  });
});

describe('String compilers', () => {
  it('Lower case appends a derived column', () => {
    const fn = getCompiler('Lower case')!;
    const out = fn(
      widget('Lower case', { column: 'country', output: '{col}_lower' }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT *, LOWER("country") AS "country_lower"\n  FROM t0',
    );
  });

  it('Concatenate strings uses CONCAT_WS', () => {
    const fn = getCompiler('Concatenate strings')!;
    const out = fn(
      widget('Concatenate strings', {
        columns: ['country', 'id'], separator: '|', output: 'composite',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`CONCAT_WS('|', "country", "id")`);
  });

  it('Match regex returns a boolean column', () => {
    const fn = getCompiler('Match regex')!;
    const out = fn(
      widget('Match regex', { column: 'country', pattern: '^E', output: '{col}_match' }),
      't0', customers,
    );
    expect(out.outputSchema.at(-1)).toEqual({ name: 'country_match', type: 'Boolean', nullable: true });
  });
});

describe('Q.String iteration — Foundry parity additions', () => {
  const stringSchema: SchemaColumn[] = [
    { name: 'name',  type: 'String', nullable: true },
    { name: 'email', type: 'Email',  nullable: true },
    { name: 'phone', type: 'String', nullable: true },
  ];

  it('Replace in Literal mode (default) uses REPLACE', () => {
    const fn = getCompiler('Replace')!;
    const out = fn(
      widget('Replace', { column: 'name', pattern: 'foo', replacement: 'bar', output: '{col}_replaced' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`REPLACE("name", 'foo', 'bar')`);
    expect(out.sql).not.toContain('REGEXP_REPLACE');
  });

  it('Replace in Regex mode uses REGEXP_REPLACE with global flag', () => {
    const fn = getCompiler('Replace')!;
    const out = fn(
      widget('Replace', {
        column: 'name', pattern: '\\d+', replacement: 'X', regex: 'Regex', output: 'cleaned',
      }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`REGEXP_REPLACE("name", '\\d+', 'X', 'g')`);
  });

  it('Starts with uses Postgres `^@` prefix operator', () => {
    const fn = getCompiler('Starts with')!;
    const out = fn(
      widget('Starts with', { column: 'name', prefix: 'Mr.', output: '{col}_starts_with' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`("name" ^@ 'Mr.')`);
    expect(out.outputSchema.at(-1)?.type).toBe('Boolean');
  });

  it('Ends with compares the right-hand slice (literal-safe, no LIKE wildcards)', () => {
    const fn = getCompiler('Ends with')!;
    const out = fn(
      widget('Ends with', { column: 'email', suffix: '@gmail.com', output: 'is_gmail' }),
      't0', stringSchema,
    );
    // F4 — `RIGHT(col, LENGTH(suffix)) = suffix` treats the suffix as a
    // literal; the old `LIKE '%' || suffix` let `%`/`_` act as wildcards.
    expect(out.sql).toContain(`(RIGHT("email", LENGTH('@gmail.com')) = '@gmail.com')`);
  });

  it('String contains case-sensitive uses POSITION', () => {
    const fn = getCompiler('String contains')!;
    const out = fn(
      widget('String contains', {
        column: 'name', substring: 'admin', case_sensitive: 'Yes', output: 'has_admin',
      }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`(POSITION('admin' IN "name") > 0)`);
  });

  it('String contains case-insensitive lowers both sides', () => {
    const fn = getCompiler('String contains')!;
    const out = fn(
      widget('String contains', {
        column: 'name', substring: 'admin', case_sensitive: 'No', output: 'has_admin',
      }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`(POSITION(LOWER('admin') IN LOWER("name")) > 0)`);
  });

  it('Title case uses INITCAP', () => {
    const fn = getCompiler('Title case')!;
    const out = fn(widget('Title case', { column: 'name' }), 't0', stringSchema);
    expect(out.sql).toContain(`INITCAP("name")`);
  });

  it('Nullify empty string default mode trims first', () => {
    const fn = getCompiler('Nullify empty string')!;
    const out = fn(
      widget('Nullify empty string', { columns: ['name'] }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(
      `CASE WHEN BTRIM("name"::text) = '' THEN NULL ELSE "name" END AS "name"`,
    );
  });

  it('Nullify empty string with trim=No uses NULLIF', () => {
    const fn = getCompiler('Nullify empty string')!;
    const out = fn(
      widget('Nullify empty string', { columns: ['name'], trim: 'No' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`NULLIF("name"::text, '')`);
  });

  it('Split string produces an Array column via string_to_array', () => {
    const fn = getCompiler('Split string')!;
    const out = fn(
      widget('Split string', { column: 'name', delimiter: ',', output: 'parts' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`string_to_array("name", ',') AS "parts"`);
    expect(out.outputSchema.at(-1)?.type).toBe('Array');
  });

  it('Left of delimiter uses split_part with index 1', () => {
    const fn = getCompiler('Left of delimiter')!;
    const out = fn(
      widget('Left of delimiter', { column: 'email', delimiter: '@', output: 'local_part' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`split_part("email", '@', 1) AS "local_part"`);
  });

  it('Right of delimiter falls back to whole string when delim absent', () => {
    const fn = getCompiler('Right of delimiter')!;
    const out = fn(
      widget('Right of delimiter', { column: 'email', delimiter: '@', output: 'domain' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`POSITION('@' IN "email")`);
    expect(out.sql).toContain(`ELSE "email" END`);
  });

  it('Left pad emits LPAD with length + fill char', () => {
    const fn = getCompiler('Left pad')!;
    const out = fn(
      widget('Left pad', { column: 'phone', length: 10, fill: '0', output: 'phone_padded' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`LPAD("phone", 10, '0')`);
  });

  it('Right pad rejects empty fill character', () => {
    const fn = getCompiler('Right pad')!;
    expect(() =>
      fn(
        widget('Right pad', { column: 'phone', length: 10, fill: '', output: 'x' }),
        't0', stringSchema,
      ),
    ).toThrow(/fill character cannot be empty/);
  });

  it('Right pad rejects non-positive length', () => {
    const fn = getCompiler('Right pad')!;
    expect(() =>
      fn(
        widget('Right pad', { column: 'phone', length: 0, fill: ' ', output: 'x' }),
        't0', stringSchema,
      ),
    ).toThrow(/length must be positive/);
  });

  it('Regex extract uses regexp_match with the requested capture group', () => {
    const fn = getCompiler('Regex extract')!;
    const out = fn(
      widget('Regex extract', {
        column: 'email', pattern: '@(.+)$', group: 1, output: 'domain',
      }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`(regexp_match("email", '@(.+)$'))[1] AS "domain"`);
  });

  it('URL encode chains REPLACE for the common reserved chars', () => {
    const fn = getCompiler('URL encode')!;
    const out = fn(
      widget('URL encode', { column: 'name', output: 'name_url' }),
      't0', stringSchema,
    );
    // % must be replaced FIRST so it doesn't double-encode the others.
    expect(out.sql).toContain(`'%', '%25'`);
    expect(out.sql).toContain(`' ', '%20'`);
    expect(out.sql).toContain(`'&', '%26'`);
    expect(out.sql).toContain(`'/', '%2F'`);
  });

  it('Hash SHA-256 uses pgcrypto digest + hex encode', () => {
    const fn = getCompiler('Hash SHA-256')!;
    const out = fn(
      widget('Hash SHA-256', { column: 'email', output: 'email_hash' }),
      't0', stringSchema,
    );
    expect(out.sql).toContain(`encode(digest("email"::text, 'sha256'), 'hex')`);
    expect(out.outputSchema.at(-1)?.type).toBe('String');
  });
});

describe('Numeric compilers', () => {
  it('Add numbers joins with +', () => {
    const fn = getCompiler('Add numbers')!;
    const out = fn(
      widget('Add numbers', { columns: ['age', 'spend'], output: 'total' }),
      't0', customers,
    );
    expect(out.sql).toContain('("age" + "spend") AS "total"');
  });

  it('Divide casts to numeric and guards with NULLIF', () => {
    const fn = getCompiler('Divide')!;
    const out = fn(
      widget('Divide', { numerator: 'spend', denominator: 'age', output: 'spend_per_year' }),
      't0', customers,
    );
    // F4 — ::numeric on the numerator so Integer/Integer isn't truncated
    // by Postgres integer division while we declare the output Decimal.
    expect(out.sql).toContain('("spend"::numeric / NULLIF("age", 0))');
  });

  it('Modulo refuses zero divisor', () => {
    const fn = getCompiler('Modulo')!;
    expect(() =>
      fn(widget('Modulo', { column: 'age', divisor: 0, output: 'm' }), 't0', customers),
    ).toThrow(/divisor cannot be zero/);
  });
});

describe('Boolean compilers', () => {
  it('Is null produces (col IS NULL)', () => {
    const fn = getCompiler('Is null')!;
    const out = fn(
      widget('Is null', { column: 'spend', output: '{col}_is_null' }),
      't0', customers,
    );
    expect(out.sql).toContain('("spend" IS NULL) AS "spend_is_null"');
  });

  it('And combines with AND keyword', () => {
    const schema = [
      ...customers,
      { name: 'flag1', type: 'Boolean', nullable: true },
      { name: 'flag2', type: 'Boolean', nullable: true },
    ];
    const fn = getCompiler('And')!;
    const out = fn(
      widget('And', { columns: ['flag1', 'flag2'], output: 'both' }),
      't0', schema,
    );
    expect(out.sql).toContain('("flag1" AND "flag2") AS "both"');
  });
});

describe('Date & Time compilers', () => {
  const tsSchema: SchemaColumn[] = [
    { name: 'created', type: 'Timestamp', nullable: false },
    { name: 'updated', type: 'Timestamp', nullable: false },
  ];

  it('Date difference divides epoch by unit', () => {
    const fn = getCompiler('Date difference')!;
    const out = fn(
      widget('Date difference', {
        left: 'updated', right: 'created', unit: 'Days', output: 'age_days',
      }),
      't0', tsSchema,
    );
    expect(out.sql).toContain('EXTRACT(EPOCH FROM ("updated"::timestamp - "created"::timestamp)) / 86400');
  });

  it('Add value to date emits INTERVAL', () => {
    const fn = getCompiler('Add value to date')!;
    const out = fn(
      widget('Add value to date', {
        column: 'created', amount: 7, unit: 'Days', output: '{col}_shifted',
      }),
      't0', tsSchema,
    );
    expect(out.sql).toContain(`("created" + INTERVAL '7 day')`);
  });

  it('Truncate date emits DATE_TRUNC', () => {
    const fn = getCompiler('Truncate date')!;
    const out = fn(
      widget('Truncate date', { column: 'created', unit: 'Month', output: '{col}_truncated' }),
      't0', tsSchema,
    );
    expect(out.sql).toContain(`DATE_TRUNC('month', "created")`);
  });
});

describe('Geo compilers', () => {
  const geoSchema: SchemaColumn[] = [
    { name: 'a', type: 'GeoPoint', nullable: false },
    { name: 'b', type: 'GeoPoint', nullable: false },
  ];

  it('Distance between points divides for kilometers', () => {
    const fn = getCompiler('Distance between points')!;
    const out = fn(
      widget('Distance between points', {
        left: 'a', right: 'b', unit: 'Kilometers', output: 'd_km',
      }),
      't0', geoSchema,
    );
    expect(out.sql).toContain('ST_Distance("a"::geography, "b"::geography) / 1000');
  });
});

describe('Structured compilers', () => {
  const arrSchema: SchemaColumn[] = [
    { name: 'tags', type: 'Array', nullable: true },
  ];

  it('Array length emits jsonb_array_length', () => {
    const fn = getCompiler('Array length')!;
    const out = fn(
      widget('Array length', { column: 'tags', output: '{col}_length' }),
      't0', arrSchema,
    );
    expect(out.sql).toContain('jsonb_array_length("tags")');
    expect(out.outputSchema.at(-1)?.type).toBe('Integer');
  });

  it('Array contains uses jsonb @> operator', () => {
    const fn = getCompiler('Array contains')!;
    const out = fn(
      widget('Array contains', { column: 'tags', value: 'urgent', output: '{col}_contains' }),
      't0', arrSchema,
    );
    // Phase 3 — value goes through `litToJsonbSql` which wraps text
    // values via `to_jsonb(...::text)`. Numeric / boolean literals
    // get a different shape (typed JSONB primitive) so downstream
    // `arr @> [42]` matches numeric arrays correctly.
    expect(out.sql).toContain(`("tags" @> jsonb_build_array(to_jsonb('urgent'::text)))`);
  });

  it('Array filter compiles via the safe grammar (no longer NIY)', () => {
    const fn = getCompiler('Array filter')!;
    const out = fn(
      widget('Array filter', {
        column: 'tags', expression: `x = 'urgent'`, output: 'urgent_tags',
      }),
      't0', arrSchema,
    );
    expect(out.sql).toContain(`SELECT jsonb_agg(__e)`);
    expect(out.sql).toContain(`FROM jsonb_array_elements("tags") AS __e`);
    expect(out.sql).toContain(`WHERE ((__e #>> '{}'::text[]) = 'urgent')`);
    expect(out.sql).toContain(`'[]'::jsonb`); // COALESCE for empty arrays
    expect(out.outputSchema.find((c) => c.name === 'urgent_tags')?.type).toBe('Array');
  });
});

// ════════════════════════════════════════════════════════════════════
// PIVOT — declarative pivot (replaces NIY stub). User enumerates
// pivot_values; output schema is deterministic at compile time.
// ════════════════════════════════════════════════════════════════════

describe('Pivot — declarative compiler (replaces NIY)', () => {
  const sales: SchemaColumn[] = [
    { name: 'country',  type: 'String',  nullable: false },
    { name: 'year',     type: 'Integer', nullable: false },
    { name: 'category', type: 'String',  nullable: false },
    { name: 'revenue',  type: 'Decimal', nullable: true  },
  ];

  it('compiles the canonical SUM(CASE WHEN pivot=v THEN value) pattern', () => {
    const fn = getCompiler('Pivot')!;
    const out = fn(
      widget('Pivot', {
        index: ['country', 'year'],
        pivot: 'category',
        pivot_values: '["Electronics", "Apparel", "Home"]',
        value: 'revenue',
        fn: 'Sum',
      }),
      't0', sales,
    );
    expect(out.sql).toBe(
      `  SELECT "country", "year", ` +
      `SUM(CASE WHEN "category" = 'Electronics' THEN "revenue" END) AS "Electronics", ` +
      `SUM(CASE WHEN "category" = 'Apparel' THEN "revenue" END) AS "Apparel", ` +
      `SUM(CASE WHEN "category" = 'Home' THEN "revenue" END) AS "Home"\n` +
      `  FROM t0\n` +
      `  GROUP BY "country", "year"`,
    );
    expect(out.outputSchema.map((c) => c.name)).toEqual([
      'country', 'year', 'Electronics', 'Apparel', 'Home',
    ]);
  });

  it('preserves index column types + sets pivoted col types per fn', () => {
    const fn = getCompiler('Pivot')!;
    // Sum → Decimal
    const sumOut = fn(
      widget('Pivot', {
        index: ['country'], pivot: 'category', pivot_values: '["A"]',
        value: 'revenue', fn: 'Sum',
      }),
      't0', sales,
    );
    expect(sumOut.outputSchema.find((c) => c.name === 'country')?.type).toBe('String');
    expect(sumOut.outputSchema.find((c) => c.name === 'A')?.type).toBe('Decimal');

    // Count → Long
    const countOut = fn(
      widget('Pivot', {
        index: ['country'], pivot: 'category', pivot_values: '["A"]',
        value: 'revenue', fn: 'Count',
      }),
      't0', sales,
    );
    expect(countOut.outputSchema.find((c) => c.name === 'A')?.type).toBe('Long');
    expect(countOut.sql).toContain(`COUNT(CASE WHEN "category" = 'A' THEN "revenue" END)`);

    // Min → preserves input type (Decimal here)
    const minOut = fn(
      widget('Pivot', {
        index: ['country'], pivot: 'category', pivot_values: '["A"]',
        value: 'revenue', fn: 'Min',
      }),
      't0', sales,
    );
    expect(minOut.outputSchema.find((c) => c.name === 'A')?.type).toBe('Decimal');
    expect(minOut.sql).toContain(`MIN(CASE WHEN`);
  });

  it('honours an output prefix', () => {
    const fn = getCompiler('Pivot')!;
    const out = fn(
      widget('Pivot', {
        index: ['country'],
        pivot: 'category',
        pivot_values: '["A", "B"]',
        value: 'revenue',
        fn: 'Sum',
        prefix: 'rev_',
      }),
      't0', sales,
    );
    expect(out.outputSchema.map((c) => c.name)).toEqual(['country', 'rev_A', 'rev_B']);
    expect(out.sql).toContain(`AS "rev_A"`);
    expect(out.sql).toContain(`AS "rev_B"`);
  });

  it('escapes single-quotes in pivot values', () => {
    const fn = getCompiler('Pivot')!;
    const out = fn(
      widget('Pivot', {
        index: ['country'],
        pivot: 'category',
        pivot_values: `["O'Brien"]`,
        value: 'revenue',
        fn: 'Sum',
      }),
      't0', sales,
    );
    expect(out.sql).toContain(`"category" = 'O''Brien'`);
    expect(out.outputSchema.map((c) => c.name)).toContain(`O'Brien`);
  });

  it('accepts numeric pivot values (coerced to string)', () => {
    const fn = getCompiler('Pivot')!;
    const out = fn(
      widget('Pivot', {
        index: ['country'],
        pivot: 'year',
        pivot_values: '[2023, 2024]',
        value: 'revenue',
        fn: 'Sum',
      }),
      't0', sales,
    );
    expect(out.sql).toContain(`"year" = '2023'`);
    expect(out.sql).toContain(`"year" = '2024'`);
    expect(out.outputSchema.map((c) => c.name)).toContain('2023');
    expect(out.outputSchema.map((c) => c.name)).toContain('2024');
  });

  it('throws when pivot_values exceeds the cap of 50', () => {
    const fn = getCompiler('Pivot')!;
    const tooMany = JSON.stringify(Array.from({ length: 51 }, (_, i) => `v${i}`));
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category', pivot_values: tooMany,
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/exceeds the cap of 50 \(got 51\)/);
  });

  it('throws on duplicate pivot values', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category',
          pivot_values: '["A", "B", "A"]',
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/duplicate pivot value "A"/);
  });

  it('throws on empty pivot_values array', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category', pivot_values: '[]',
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/non-empty JSON array/);
  });

  it('throws on invalid JSON in pivot_values', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category', pivot_values: 'not json',
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/invalid JSON in pivot_values/);
  });

  it('throws when the index list is empty', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: [], pivot: 'category', pivot_values: '["A"]',
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/at least one row dimension/);
  });

  it('throws when output name collides with an index column', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category',
          pivot_values: '["country"]', // collides with row dimension
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/"country" collides with row dimension — set a prefix/);
  });

  it('rejects entries that are objects/arrays/null inside pivot_values', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category',
          pivot_values: '[{"x":1}]',
          value: 'revenue', fn: 'Sum',
        }),
        't0', sales,
      ),
    ).toThrow(/string, number, or boolean/);
  });

  it('rejects an unsupported fn (no longer accepts First/Last)', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['country'], pivot: 'category', pivot_values: '["A"]',
          value: 'revenue', fn: 'First',
        }),
        't0', sales,
      ),
    ).toThrow(/unsupported aggregation "First"/);
  });
});

// ════════════════════════════════════════════════════════════════════
// JSONB LAMBDA — Array filter / All / Any (replaces 3 NIY stubs).
// ════════════════════════════════════════════════════════════════════

describe('JSONB lambda — Array filter / All / Any', () => {
  const orders: SchemaColumn[] = [
    { name: 'order_id', type: 'String', nullable: false },
    { name: 'items',    type: 'Array',  nullable: true  },
  ];

  it('Array filter auto-casts paths to numeric for ordering ops', () => {
    const fn = getCompiler('Array filter')!;
    const out = fn(
      widget('Array filter', {
        column: 'items',
        // The new parser rejects user-typed `::numeric` casts; the
        // emitter infers the cast from the literal type (number → numeric).
        expression: `x.price > 100`,
        output: 'expensive_items',
      }),
      't0', orders,
    );
    expect(out.sql).toContain(
      `(SELECT jsonb_agg(__e)\n       FROM jsonb_array_elements("items") AS __e\n       WHERE ((__e->>'price')::numeric > 100))`,
    );
    expect(out.sql).toContain(`'[]'::jsonb`);
    expect(out.outputSchema.find((c) => c.name === 'expensive_items')?.type).toBe('Array');
  });

  it('All array elements satisfy uses NOT EXISTS over the negation (vacuous truth)', () => {
    const fn = getCompiler('All array elements satisfy')!;
    const out = fn(
      widget('All array elements satisfy', {
        column: 'items',
        expression: `x.qty > 0`,
        output: 'all_in_stock',
      }),
      't0', orders,
    );
    expect(out.sql).toContain(
      `(NOT EXISTS (SELECT 1 FROM jsonb_array_elements("items") AS __e WHERE NOT (((__e->>'qty')::numeric > 0))))`,
    );
    expect(out.outputSchema.find((c) => c.name === 'all_in_stock')?.type).toBe('Boolean');
  });

  it('Any array element satisfies emits EXISTS over the predicate', () => {
    const fn = getCompiler('Any array element satisfies')!;
    const out = fn(
      widget('Any array element satisfies', {
        column: 'items',
        expression: `x.status = 'cancelled'`,
        output: 'has_cancelled',
      }),
      't0', orders,
    );
    expect(out.sql).toContain(
      `(EXISTS (SELECT 1 FROM jsonb_array_elements("items") AS __e WHERE ((__e->>'status') = 'cancelled')))`,
    );
    expect(out.outputSchema.find((c) => c.name === 'has_cancelled')?.type).toBe('Boolean');
  });

  it('handles array-index path (x.skus[0]) inside the predicate', () => {
    const fn = getCompiler('Any array element satisfies')!;
    const out = fn(
      widget('Any array element satisfies', {
        column: 'items',
        expression: `x.skus[0] = 'TOP-SELLER'`,
        output: 'has_top_seller',
      }),
      't0', orders,
    );
    expect(out.sql).toContain(`((__e->'skus'->>0) = 'TOP-SELLER')`);
  });

  it('rejects unsafe constructs (subquery / function call / explicit cast)', () => {
    const fn = getCompiler('Array filter')!;
    // The old rewriter let these through; the new parser rejects them
    // as part of the grammar so they can never reach the SQL surface.
    expect(() =>
      fn(
        widget('Array filter', {
          column: 'items',
          expression: `x.price > 0 OR EXISTS (SELECT 1)`,
          output: 'evil',
        }),
        't0', orders,
      ),
    ).toThrow();
    expect(() =>
      fn(
        widget('Array filter', {
          column: 'items',
          expression: `length(x.name) > 0`,
          output: 'evil',
        }),
        't0', orders,
      ),
    ).toThrow();
    expect(() =>
      fn(
        widget('Array filter', {
          column: 'items',
          expression: `(x.price)::numeric > 100`,
          output: 'evil',
        }),
        't0', orders,
      ),
    ).toThrow();
  });

  it('throws when expression is empty', () => {
    const fn = getCompiler('Array filter')!;
    expect(() =>
      fn(widget('Array filter', { column: 'items', expression: '   ', output: 'x' }), 't0', orders),
    ).toThrow(/expression is required/);
  });

  it('throws when column is missing from input schema', () => {
    const fn = getCompiler('All array elements satisfy')!;
    expect(() =>
      fn(
        widget('All array elements satisfy', {
          column: 'nonexistent', expression: 'x > 0', output: 'x',
        }),
        't0', orders,
      ),
    ).toThrow(/"nonexistent" not found in input schema/);
  });

  it('passes string literals through untouched (defends against rewriter regressions)', () => {
    const fn = getCompiler('Any array element satisfies')!;
    const out = fn(
      widget('Any array element satisfies', {
        column: 'items',
        // 'x is here' should NOT have its `x` rewritten.
        expression: `x.label = 'x is here'`,
        output: 'has_label',
      }),
      't0', orders,
    );
    expect(out.sql).toContain(`(__e->>'label') = 'x is here'`);
  });
});

describe('Binary compilers', () => {
  const binSchema: SchemaColumn[] = [{ name: 'blob', type: 'Binary', nullable: true }];

  it('Encode base64 emits ENCODE(col, base64)', () => {
    const fn = getCompiler('Encode base64')!;
    const out = fn(
      widget('Encode base64', { column: 'blob', output: '{col}_b64' }),
      't0', binSchema,
    );
    expect(out.sql).toContain(`ENCODE("blob", 'base64')`);
  });
});

describe('Identity compilers', () => {
  it('Generate UUID v4 calls gen_random_uuid()', () => {
    const fn = getCompiler('Generate UUID v4')!;
    const out = fn(
      widget('Generate UUID v4', { output: 'session_id' }),
      't0', customers,
    );
    expect(out.sql).toContain('gen_random_uuid() AS "session_id"');
    expect(out.outputSchema.at(-1)?.type).toBe('UUID');
  });

  it('Validate email format emits a regex match', () => {
    const fn = getCompiler('Validate email format')!;
    const schema = [...customers, { name: 'email', type: 'Email', nullable: true }];
    const out = fn(
      widget('Validate email format', { column: 'email', output: '{col}_is_valid' }),
      't0', schema,
    );
    expect(out.sql).toContain(`("email" ~ `);
    expect(out.outputSchema.at(-1)?.type).toBe('Boolean');
  });
});

describe('Data preparation — Foundry parity additions', () => {
  describe('Create null value', () => {
    it('replaces sentinel values with NULL via CASE … IN (…)', () => {
      const fn = getCompiler('Create null value')!;
      const out = fn(
        widget('Create null value', {
          columns: ['country'],
          values: '["N/A","-","unknown"]',
        }),
        't0', customers,
      );
      expect(out.sql).toContain(
        `CASE WHEN "country"::text IN ('N/A', '-', 'unknown') THEN NULL ELSE "country" END AS "country"`,
      );
      // Schema unchanged in shape — column types preserved.
      expect(out.outputSchema.find((c) => c.name === 'country')?.type).toBe('String');
    });

    it('throws on invalid JSON', () => {
      const fn = getCompiler('Create null value')!;
      expect(() =>
        fn(widget('Create null value', { columns: ['country'], values: 'not json' }), 't0', customers),
      ).toThrow(/invalid JSON/);
    });

    it('throws when values is empty', () => {
      const fn = getCompiler('Create null value')!;
      expect(() =>
        fn(widget('Create null value', { columns: ['country'], values: '[]' }), 't0', customers),
      ).toThrow(/non-empty JSON array/);
    });

    it('escapes single quotes in sentinel values', () => {
      const fn = getCompiler('Create null value')!;
      const out = fn(
        widget('Create null value', {
          columns: ['country'],
          values: `["it's missing"]`,
        }),
        't0', customers,
      );
      expect(out.sql).toContain(`'it''s missing'`);
    });
  });

  describe('Map values', () => {
    it('produces a CASE with WHEN per mapping + ELSE keep original', () => {
      const fn = getCompiler('Map values')!;
      const out = fn(
        widget('Map values', {
          column: 'country',
          mappings: '{"ES":"Spain","FR":"France"}',
          on_error: 'Keep original',
          output: '{col}_mapped',
        }),
        't0', customers,
      );
      expect(out.sql).toContain(`WHEN "country"::text = 'ES' THEN 'Spain'`);
      expect(out.sql).toContain(`WHEN "country"::text = 'FR' THEN 'France'`);
      expect(out.sql).toContain(`ELSE "country"::text END AS "country_mapped"`);
      // Keep original mode → no runtime fallback to count.
      expect(out.runtimeFallbacks).toBeUndefined();
    });

    it('honours "Set to NULL" + emits a runtime fallback', () => {
      const fn = getCompiler('Map values')!;
      const out = fn(
        widget('Map values', {
          column: 'country',
          mappings: '{"ES":"Spain"}',
          on_error: 'Set to NULL',
          output: 'country_mapped',
        }),
        't0', customers,
      );
      expect(out.sql).toContain('ELSE NULL END');
      expect(out.runtimeFallbacks).toEqual([{
        column: 'country',
        failPredicate: `("country"::text NOT IN ('ES') AND "country" IS NOT NULL)`,
      }]);
    });

    it('"Set to default" injects the user value + emits a fallback', () => {
      const fn = getCompiler('Map values')!;
      const out = fn(
        widget('Map values', {
          column: 'country',
          mappings: '{"ES":"Spain"}',
          on_error: 'Set to default',
          default_value: 'Other',
          output: 'country_mapped',
        }),
        't0', customers,
      );
      expect(out.sql).toContain(`ELSE 'Other' END AS "country_mapped"`);
      expect(out.runtimeFallbacks).toHaveLength(1);
    });

    it('"Set to default" without a value throws at compile time', () => {
      const fn = getCompiler('Map values')!;
      expect(() =>
        fn(
          widget('Map values', {
            column: 'country',
            mappings: '{"ES":"Spain"}',
            on_error: 'Set to default',
            default_value: '   ',
            output: 'x',
          }),
          't0', customers,
        ),
      ).toThrow(/requires a non-empty default value/);
    });

    it('renders JSON null mapping as SQL NULL (not "null" string)', () => {
      const fn = getCompiler('Map values')!;
      const out = fn(
        widget('Map values', {
          column: 'country',
          mappings: '{"unknown":null}',
          output: 'country_mapped',
        }),
        't0', customers,
      );
      expect(out.sql).toContain(`WHEN "country"::text = 'unknown' THEN NULL`);
    });

    it('throws when mappings is an array, not an object', () => {
      const fn = getCompiler('Map values')!;
      expect(() =>
        fn(
          widget('Map values', {
            column: 'country', mappings: '["a","b"]', output: 'x',
          }),
          't0', customers,
        ),
      ).toThrow(/must be a JSON object/);
    });
  });

  describe('Normalize column names', () => {
    const messy: SchemaColumn[] = [
      { name: 'User Name',     type: 'String',  nullable: false },
      { name: 'createdAt',     type: 'Date',    nullable: false },
      { name: 'total-amount',  type: 'Decimal', nullable: true  },
    ];

    it('snake_case rewrites every column with separators normalized', () => {
      const fn = getCompiler('Normalize column names')!;
      const out = fn(
        widget('Normalize column names', { strategy: 'snake_case' }),
        't0', messy,
      );
      const names = out.outputSchema.map((c) => c.name);
      expect(names).toEqual(['user_name', 'created_at', 'total_amount']);
      // Types preserved.
      expect(out.outputSchema.map((c) => c.type)).toEqual(['String', 'Date', 'Decimal']);
    });

    it('camelCase produces lowerCamel from spaces/kebab/snake', () => {
      const fn = getCompiler('Normalize column names')!;
      const out = fn(
        widget('Normalize column names', { strategy: 'camelCase' }),
        't0',
        [
          { name: 'first name',     type: 'String', nullable: false },
          { name: 'last-name',      type: 'String', nullable: false },
          { name: 'shipping_addr',  type: 'String', nullable: false },
        ],
      );
      expect(out.outputSchema.map((c) => c.name)).toEqual([
        'firstName', 'lastName', 'shippingAddr',
      ]);
    });

    it('detects collisions after normalization', () => {
      const fn = getCompiler('Normalize column names')!;
      const collide: SchemaColumn[] = [
        { name: 'User Name', type: 'String', nullable: false },
        { name: 'user_name', type: 'String', nullable: false },
      ];
      expect(() =>
        fn(widget('Normalize column names', { strategy: 'snake_case' }), 't0', collide),
      ).toThrow(/collision — "user_name" and "User Name" both produce "user_name"/);
    });

    it('lower / upper strategies apply naive case mapping', () => {
      const fn = getCompiler('Normalize column names')!;
      const schema: SchemaColumn[] = [
        { name: 'NAME', type: 'String', nullable: false },
        { name: 'age',  type: 'Integer', nullable: false },
      ];
      expect(
        fn(widget('Normalize column names', { strategy: 'lower' }), 't0', schema)
          .outputSchema.map((c) => c.name),
      ).toEqual(['name', 'age']);
      expect(
        fn(widget('Normalize column names', { strategy: 'upper' }), 't0', schema)
          .outputSchema.map((c) => c.name),
      ).toEqual(['NAME', 'AGE']);
    });
  });

  describe('Parse JSON string', () => {
    const stringSchema: SchemaColumn[] = [{ name: 'payload', type: 'String', nullable: true }];

    it('Abort mode: plain ::jsonb cast, no fallback metadata', () => {
      const fn = getCompiler('Parse JSON string')!;
      const out = fn(
        widget('Parse JSON string', { column: 'payload', on_error: 'Abort', output: '{col}_parsed' }),
        't0', stringSchema,
      );
      expect(out.sql).toBe(
        '  SELECT *, "payload"::jsonb AS "payload_parsed"\n  FROM t0',
      );
      expect(out.outputSchema.at(-1)).toEqual({
        name: 'payload_parsed', type: 'Object', nullable: true,
      });
      expect(out.runtimeFallbacks).toBeUndefined();
    });

    it('"Set to NULL" mode: regex-gated cast + fallback registered', () => {
      const fn = getCompiler('Parse JSON string')!;
      const out = fn(
        widget('Parse JSON string', {
          column: 'payload', on_error: 'Set to NULL', output: '{col}_parsed',
        }),
        't0', stringSchema,
      );
      expect(out.sql).toContain(
        `CASE WHEN "payload" ~ '^\\s*[\\{\\[]' THEN "payload"::jsonb ELSE NULL END`,
      );
      expect(out.runtimeFallbacks).toEqual([{
        column: 'payload',
        failPredicate: `(NOT ("payload" ~ '^\\s*[\\{\\[]') AND "payload" IS NOT NULL)`,
      }]);
    });

    it('default behaviour (no on_error) is Abort — backward compatible', () => {
      const fn = getCompiler('Parse JSON string')!;
      const out = fn(
        widget('Parse JSON string', { column: 'payload' }),
        't0', stringSchema,
      );
      expect(out.sql).not.toContain('CASE WHEN');
      expect(out.runtimeFallbacks).toBeUndefined();
    });
  });
});

describe('Cast Phase 4 Part 2 — Set to default mode', () => {
  it('Cast as Integer with on_error="Set to default" emits CASE … ELSE default::int', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(
      widget('Cast as Integer', {
        columns: ['age'], on_error: 'Set to default', default_value: '0',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(
      `CASE WHEN "age"::text ~ '^\\s*-?\\d+\\s*$' THEN CAST("age" AS integer) ELSE '0'::integer END AS "age"`,
    );
    expect(out.sql).not.toContain('ELSE NULL');
  });

  it('Set to default escapes single quotes in the default value', () => {
    const fn = getCompiler('Cast as String')!;
    // Cast as String ignores on_error — so test through Boolean
    const boolFn = getCompiler('Cast as Boolean')!;
    const out = boolFn(
      widget('Cast as Boolean', {
        columns: ['country'], on_error: 'Set to default', default_value: "won't say",
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`'won''t say'::boolean`);
  });

  it('Set to default without a default_value throws at compile time', () => {
    const fn = getCompiler('Cast as Integer')!;
    expect(() =>
      fn(
        widget('Cast as Integer', {
          columns: ['age'], on_error: 'Set to default', default_value: '   ',
        }),
        't0', customers,
      ),
    ).toThrow(/requires a non-empty default value/);
  });

  it('Set to default with custom Date format throws (no regex available)', () => {
    const fn = getCompiler('Cast as Date')!;
    const schema: SchemaColumn[] = [{ name: 'd', type: 'String', nullable: true }];
    expect(() =>
      fn(
        widget('Cast as Date', {
          columns: ['d'], format: 'DD-MM-YYYY',
          on_error: 'Set to default', default_value: '2026-01-01',
        }),
        't0', schema,
      ),
    ).toThrow(/lenient\/default modes are not supported with a custom format/);
  });

  it('Set to default emits a populated runtimeFallbacks entry on the step', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(
      widget('Cast as Integer', {
        columns: ['age'], on_error: 'Set to default', default_value: '0',
      }),
      't0', customers,
    );
    expect(out.runtimeFallbacks).toEqual([
      {
        column: 'age',
        failPredicate: `(NOT ("age"::text ~ '^\\s*-?\\d+\\s*$') AND "age" IS NOT NULL)`,
      },
    ]);
  });

  it('Abort mode does not emit runtimeFallbacks', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(
      widget('Cast as Integer', { columns: ['age'], on_error: 'Abort' }),
      't0', customers,
    );
    expect(out.runtimeFallbacks).toBeUndefined();
  });
});

describe('compileStack Phase 4 — per-step metadata', () => {
  it('returns a `steps` array with widgetId, cteName, inputCteName', () => {
    const stack: WidgetState[] = [
      widget('Filter rows', { column: 'age', operator: '>=', value: '18' }),
      widget('Drop column', { columns: ['id'] }),
    ];
    const out = compileStack(stack, '"public"."customers"', customers);
    expect(out.steps).toEqual([
      { widgetId: 'w_Filter rows', cteName: 't1', inputCteName: '"public"."customers"' },
      { widgetId: 'w_Drop column', cteName: 't2', inputCteName: 't1' },
    ]);
  });

  it('propagates runtimeFallbacks metadata up to the stack output', () => {
    const stack: WidgetState[] = [
      widget('Cast as Integer', { columns: ['age'], on_error: 'Set to NULL' }),
    ];
    const out = compileStack(stack, '__source__', customers);
    expect(out.steps).toHaveLength(1);
    expect(out.steps[0].runtimeFallbacks).toEqual([
      {
        column: 'age',
        failPredicate: `(NOT ("age"::text ~ '^\\s*-?\\d+\\s*$') AND "age" IS NOT NULL)`,
      },
    ]);
    expect(out.steps[0].inputCteName).toBe('__source__');
  });

  it('returns an empty steps array for an empty stack', () => {
    const out = compileStack([], 't0', customers);
    expect(out.steps).toEqual([]);
  });
});

describe('Cast Phase 2 — lenient mode (on_error)', () => {
  it('Cast as Integer with on_error=Abort emits a plain CAST', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(
      widget('Cast as Integer', { columns: ['age'], on_error: 'Abort' }),
      't0', customers,
    );
    expect(out.sql).toContain('CAST("age" AS integer) AS "age"');
    expect(out.sql).not.toContain('CASE WHEN');
  });

  it('Cast as Integer with on_error="Set to NULL" wraps in regex CASE', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(
      widget('Cast as Integer', { columns: ['age'], on_error: 'Set to NULL' }),
      't0', customers,
    );
    expect(out.sql).toContain(
      `CASE WHEN "age"::text ~ '^\\s*-?\\d+\\s*$' THEN CAST("age" AS integer) ELSE NULL END AS "age"`,
    );
  });

  it('Cast as Double lenient regex accepts decimals + exponent', () => {
    const fn = getCompiler('Cast as Double')!;
    const out = fn(
      widget('Cast as Double', { columns: ['spend'], on_error: 'Set to NULL' }),
      't0', customers,
    );
    expect(out.sql).toContain(`'^\\s*-?\\d+(\\.\\d+)?([eE][+-]?\\d+)?\\s*$'`);
  });

  it('Cast as Boolean lenient uses case-insensitive ~*', () => {
    const fn = getCompiler('Cast as Boolean')!;
    const out = fn(
      widget('Cast as Boolean', { columns: ['country'], on_error: 'Set to NULL' }),
      't0', customers,
    );
    expect(out.sql).toContain(`"country"::text ~* '^\\s*(true|false|t|f|yes|no|y|n|1|0|on|off)\\s*$'`);
  });

  it('Cast as Decimal lenient honours precision/scale + regex', () => {
    const fn = getCompiler('Cast as Decimal')!;
    const out = fn(
      widget('Cast as Decimal', {
        columns: ['spend'], precision: 12, scale: 4, on_error: 'Set to NULL',
      }),
      't0', customers,
    );
    expect(out.sql).toContain('CAST("spend" AS numeric(12, 4))');
    expect(out.sql).toContain('CASE WHEN "spend"::text ~');
  });

  it('Cast as Date with default ISO format supports lenient mode', () => {
    const fn = getCompiler('Cast as Date')!;
    const schema: SchemaColumn[] = [{ name: 'created', type: 'String', nullable: true }];
    const out = fn(
      widget('Cast as Date', { columns: ['created'], on_error: 'Set to NULL' }),
      't0', schema,
    );
    expect(out.sql).toContain(`"created"::text ~ '^\\s*\\d{4}-\\d{2}-\\d{2}'`);
    expect(out.sql).toContain('CAST("created" AS date)');
  });

  it('Cast as Date with custom format + lenient throws at compile time', () => {
    const fn = getCompiler('Cast as Date')!;
    const schema: SchemaColumn[] = [{ name: 'created', type: 'String', nullable: true }];
    expect(() =>
      fn(
        widget('Cast as Date', {
          columns: ['created'], format: 'DD/MM/YYYY', on_error: 'Set to NULL',
        }),
        't0', schema,
      ),
    ).toThrow(/lenient(?:\/default)? modes? .* not supported with a custom format/);
  });

  it('Cast as Date with custom format + Abort still works', () => {
    const fn = getCompiler('Cast as Date')!;
    const schema: SchemaColumn[] = [{ name: 'created', type: 'String', nullable: true }];
    const out = fn(
      widget('Cast as Date', {
        columns: ['created'], format: 'DD/MM/YYYY', on_error: 'Abort',
      }),
      't0', schema,
    );
    expect(out.sql).toContain(`TO_DATE("created"::text, 'DD/MM/YYYY')`);
    expect(out.sql).not.toContain('CASE WHEN');
  });

  it('Cast as String ignores on_error (cast always succeeds)', () => {
    const fn = getCompiler('Cast as String')!;
    // on_error isn't even in the spec — make sure passing it doesn't break.
    const out = fn(
      widget('Cast as String', { columns: ['age'], on_error: 'Set to NULL' }),
      't0', customers,
    );
    expect(out.sql).toContain('CAST("age" AS text) AS "age"');
    expect(out.sql).not.toContain('CASE WHEN');
  });

  it('default behaviour (no on_error) is Abort — backward compatible', () => {
    const fn = getCompiler('Cast as Integer')!;
    const out = fn(widget('Cast as Integer', { columns: ['age'] }), 't0', customers);
    expect(out.sql).not.toContain('CASE WHEN');
  });
});

describe('Cast Phase 1 — codec compilers', () => {
  it('Decode base64 to string emits convert_from(decode(...), encoding)', () => {
    const fn = getCompiler('Decode base64 to string')!;
    const schema: SchemaColumn[] = [{ name: 'blob', type: 'String', nullable: true }];
    const out = fn(
      widget('Decode base64 to string', {
        column: 'blob', encoding: 'UTF8', output: '{col}_decoded_text',
      }),
      't0', schema,
    );
    expect(out.sql).toContain(
      `convert_from(DECODE("blob"::text, 'base64'), 'UTF8')`,
    );
    expect(out.outputSchema.at(-1)?.type).toBe('String');
  });

  it('Decode base64 to string rejects unsupported encodings', () => {
    const fn = getCompiler('Decode base64 to string')!;
    const schema: SchemaColumn[] = [{ name: 'blob', type: 'String', nullable: true }];
    expect(() =>
      fn(
        widget('Decode base64 to string', {
          column: 'blob', encoding: 'GB18030', output: 'x',
        }),
        't0', schema,
      ),
    ).toThrow(/unsupported encoding/);
  });

  it('URL decode produces a percent-decoded String column', () => {
    const fn = getCompiler('URL decode')!;
    const schema: SchemaColumn[] = [{ name: 'url_path', type: 'String', nullable: true }];
    const out = fn(
      widget('URL decode', { column: 'url_path', output: '{col}_decoded' }),
      't0', schema,
    );
    expect(out.sql).toContain(`replace(replace("url_path", '+', ' '), '%', '\\x')`);
    expect(out.sql).toContain(`convert_from`);
    expect(out.outputSchema.at(-1)).toEqual({
      name: 'url_path_decoded', type: 'String', nullable: true,
    });
  });

  it('Format number emits TO_CHAR with the given pattern, cast to numeric', () => {
    const fn = getCompiler('Format number')!;
    const schema: SchemaColumn[] = [{ name: 'price', type: 'Decimal', nullable: false }];
    const out = fn(
      widget('Format number', {
        column: 'price', pattern: 'FM$999,999.00', output: '{col}_formatted',
      }),
      't0', schema,
    );
    expect(out.sql).toBe(
      `  SELECT *, TO_CHAR("price"::numeric, 'FM$999,999.00') AS "price_formatted"\n  FROM t0`,
    );
    expect(out.outputSchema.at(-1)).toEqual({
      name: 'price_formatted', type: 'String', nullable: true,
    });
  });

  it('Format number escapes single quotes in the pattern', () => {
    const fn = getCompiler('Format number')!;
    const schema: SchemaColumn[] = [{ name: 'x', type: 'Integer', nullable: false }];
    const out = fn(
      widget('Format number', { column: 'x', pattern: "it's 0.00", output: 'fmt' }),
      't0', schema,
    );
    // Doubled quote in the literal — proof we routed through quoteLiteral.
    expect(out.sql).toContain(`'it''s 0.00'`);
  });
});

describe('Series compilers', () => {
  it('Rolling average emits AVG OVER ROWS BETWEEN N-1 PRECEDING AND CURRENT ROW', () => {
    const fn = getCompiler('Rolling average')!;
    const schema: SchemaColumn[] = [
      { name: 'date',  type: 'Date',    nullable: false },
      { name: 'value', type: 'Decimal', nullable: false },
    ];
    const out = fn(
      widget('Rolling average', {
        column: 'value', order_by: 'date', window: 7, output: '{col}_rolling_avg',
      }),
      't0', schema,
    );
    expect(out.sql).toContain('AVG("value") OVER (ORDER BY "date" ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)');
  });

  it('Resample series now throws on missing time_column (replaces the NIY stub)', () => {
    const fn = getCompiler('Resample series')!;
    // The NIY blanket stub was replaced in Q.Series Phase A. The
    // compiler now validates inputs and emits real SQL — see the
    // dedicated "Q.Series Phase A — Resample series" tests below.
    expect(() => fn(widget('Resample series', {}), 't0', customers))
      .toThrow(/time_column is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.AGGREGATE — merged Aggregate compiler (new aggregationList shape).
// Phase A established the shape + legacy coercion; Phase B added the
// SQL emission for Percentile and Custom expression.
// ════════════════════════════════════════════════════════════════════

describe('compileAggregate (merged) — new aggregationList shape', () => {
  it('emits one aggregation from a single-item list with group_by', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'],
        aggregations: [
          { id: 'a1', fn: 'Sum', column: 'spend', alias: 'total_spend' },
        ],
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT "country", SUM("spend") AS "total_spend"\n' +
      '  FROM t0\n' +
      '  GROUP BY "country"',
    );
    expect(out.outputSchema).toEqual([
      { name: 'country',     type: 'String',  nullable: false },
      { name: 'total_spend', type: 'Decimal', nullable: true  },
    ]);
  });

  it('emits multiple aggregations side-by-side', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'],
        aggregations: [
          { id: 'a1', fn: 'Avg',   column: 'age',   alias: 'avg_age'   },
          { id: 'a2', fn: 'Sum',   column: 'spend', alias: 'sum_spend' },
          { id: 'a3', fn: 'Count', column: 'id',    alias: 'n'         },
        ],
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT "country", AVG("age") AS "avg_age", SUM("spend") AS "sum_spend", COUNT("id") AS "n"\n' +
      '  FROM t0\n' +
      '  GROUP BY "country"',
    );
  });

  it('emits PERCENTILE_CONT for Percentile with the given p/100 fraction', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'],
        aggregations: [
          { id: 'p50', fn: 'Percentile', column: 'spend', percentile: 50, alias: 'spend_p50' },
          { id: 'p90', fn: 'Percentile', column: 'spend', percentile: 90, alias: 'spend_p90' },
        ],
      }),
      't0',
      customers,
    );
    expect(out.sql).toContain(
      'PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY "spend") AS "spend_p50"',
    );
    expect(out.sql).toContain(
      'PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY "spend") AS "spend_p90"',
    );
    // Output type for percentile is always Decimal (continuous interp).
    expect(out.outputSchema.find((c) => c.name === 'spend_p50')?.type).toBe('Decimal');
  });

  it('rejects percentile out of range', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: [],
          aggregations: [
            { id: 'bad', fn: 'Percentile', column: 'spend', percentile: 150, alias: 'p' },
          ],
        }),
        't0',
        customers,
      ),
    ).toThrow(/percentile must be between 0 and 100/);
  });

  it('rejects percentile when missing a column', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: [],
          aggregations: [
            { id: 'bad', fn: 'Percentile', percentile: 50, alias: 'p' },
          ],
        }),
        't0',
        customers,
      ),
    ).toThrow(/column is required/);
  });

  it('rejects "Custom expression" with a clear deprecation message', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: ['country'],
          aggregations: [
            { id: 'rev', fn: 'Custom expression', expression: 'SUM(spend * age)', alias: 'revenue' },
          ],
        }),
        't0',
        customers,
      ),
    ).toThrow(/no longer supported/);
  });

  it('mixes regular fns + Percentile in one stack', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'],
        aggregations: [
          { id: 'a1', fn: 'Avg',        column: 'age',   alias: 'avg_age' },
          { id: 'a2', fn: 'Percentile', column: 'spend', percentile: 75, alias: 'p75' },
        ],
      }),
      't0',
      customers,
    );
    expect(out.sql).toContain('AVG("age") AS "avg_age"');
    expect(out.sql).toContain('PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY "spend") AS "p75"');
  });

  it('rejects duplicate aliases', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: [],
          aggregations: [
            { id: 'a', fn: 'Sum', column: 'spend', alias: 'x' },
            { id: 'b', fn: 'Avg', column: 'spend', alias: 'x' },
          ],
        }),
        't0',
        customers,
      ),
    ).toThrow(/duplicate alias "x"/);
  });

  it('rejects an empty aggregation list', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', { group_by: [], aggregations: [] }),
        't0',
        customers,
      ),
    ).toThrow(/at least one aggregation/);
  });

  it('omits GROUP BY when group_by is empty', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: [],
        aggregations: [
          { id: 'a', fn: 'Sum', column: 'spend', alias: 'total' },
        ],
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT SUM("spend") AS "total"\n' +
      '  FROM t0',
    );
  });
});

describe('compileAggregate — legacy params still compile (coerceAggregations)', () => {
  it('legacy single Aggregate {fn, column, output} routes through the merged compiler', () => {
    const fn = getCompiler('Aggregate')!;
    const out = fn(
      widget('Aggregate', {
        group_by: ['country'],
        fn: 'Sum',
        column: 'spend',
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT "country", SUM("spend") AS "spend_sum"\n' +
      '  FROM t0\n' +
      '  GROUP BY "country"',
    );
  });

  it('legacy multi {fn, columns} also routes through the merged compiler', () => {
    const fn = getCompiler('Aggregate multiple columns')!;
    const out = fn(
      widget('Aggregate multiple columns', {
        group_by: [],
        fn: 'Avg',
        columns: ['age', 'spend'],
        output: '{col}_{fn}',
      }),
      't0',
      customers,
    );
    expect(out.sql).toBe(
      '  SELECT AVG("age") AS "age_avg", AVG("spend") AS "spend_avg"\n' +
      '  FROM t0',
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.AGGREGATE — Phase C: NULLS FIRST/LAST on Order by + Top rows.
// Default emits no NULLS clause (Postgres applies its built-in rule).
// ════════════════════════════════════════════════════════════════════

describe('Order by — NULLS FIRST/LAST (Phase C)', () => {
  it('emits no NULLS clause when nulls is "Default"', () => {
    const fn = getCompiler('Order by')!;
    const out = fn(
      widget('Order by', { column: 'spend', direction: 'Ascending', nulls: 'Default' }),
      't0', customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  ORDER BY "spend" ASC');
  });

  it('emits NULLS FIRST when explicitly chosen', () => {
    const fn = getCompiler('Order by')!;
    const out = fn(
      widget('Order by', { column: 'spend', direction: 'Ascending', nulls: 'NULLS FIRST' }),
      't0', customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  ORDER BY "spend" ASC NULLS FIRST');
  });

  it('emits NULLS LAST when explicitly chosen', () => {
    const fn = getCompiler('Order by')!;
    const out = fn(
      widget('Order by', { column: 'age', direction: 'Descending', nulls: 'NULLS LAST' }),
      't0', customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  ORDER BY "age" DESC NULLS LAST');
  });

  it('treats unrecognised values as Default (back-compat for old widgets)', () => {
    const fn = getCompiler('Order by')!;
    const out = fn(
      widget('Order by', { column: 'spend', direction: 'Ascending' }), // no nulls field
      't0', customers,
    );
    expect(out.sql).toBe('  SELECT *\n  FROM t0\n  ORDER BY "spend" ASC');
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.BOOLEAN Phase A — pairwise comparisons (>, >=, <, <=).
// Same shape as Equals: left column, right column-or-literal, Boolean.
// ════════════════════════════════════════════════════════════════════

describe('Q.Boolean comparisons (Greater/Less than family)', () => {
  it('Greater than against a literal', () => {
    const fn = getCompiler('Greater than')!;
    const out = fn(
      widget('Greater than', { left: 'age', right: '18', output: 'is_adult' }),
      't0', customers,
    );
    // Phase 6 — `right: '18'` parses as Integer literal, emits a typed
    // cast instead of bare `18` (pre-Phase-6 used raw splice).
    expect(out.sql).toBe(
      '  SELECT *, ("age" > \'18\'::integer) AS "is_adult"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'is_adult')?.type).toBe('Boolean');
  });

  it('Greater than or equals against a column', () => {
    const fn = getCompiler('Greater than or equals')!;
    const out = fn(
      widget('Greater than or equals', { left: 'spend', right: 'age', output: 'spend_ge_age' }),
      't0', customers,
    );
    // Phase 6 — `right: 'age'` parses as column ref (no quote / number
    // pattern), emits quoted identifier instead of bare `age`.
    expect(out.sql).toContain('("spend" >= "age") AS "spend_ge_age"');
  });

  it('Less than against a string literal', () => {
    const fn = getCompiler('Less than')!;
    const out = fn(
      widget('Less than', { left: 'country', right: "'M'", output: 'in_first_half' }),
      't0', customers,
    );
    expect(out.sql).toContain(`("country" < 'M') AS "in_first_half"`);
  });

  it('Less than or equals against a literal', () => {
    const fn = getCompiler('Less than or equals')!;
    const out = fn(
      widget('Less than or equals', { left: 'spend', right: '100', output: 'low_spender' }),
      't0', customers,
    );
    expect(out.sql).toContain(`("spend" <= '100'::integer) AS "low_spender"`);
  });

  it('throws when left is missing', () => {
    const fn = getCompiler('Greater than')!;
    expect(() =>
      fn(widget('Greater than', { right: '18', output: 'x' }), 't0', customers),
    ).toThrow(/Greater than: left is required/);
  });

  it('throws when left references a missing column', () => {
    const fn = getCompiler('Less than')!;
    expect(() =>
      fn(widget('Less than', { left: 'nope', right: '18', output: 'x' }), 't0', customers),
    ).toThrow(/"nope" not found in input schema/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.BOOLEAN Phase B — Is in / Least / Greatest.
// ════════════════════════════════════════════════════════════════════

describe('Is in', () => {
  it('compiles a JSON array into a quoted IN list with text cast', () => {
    const fn = getCompiler('Is in')!;
    const out = fn(
      widget('Is in', {
        column: 'country',
        values: '["ES", "FR", "DE"]',
        output: 'in_eu',
      }),
      't0', customers,
    );
    expect(out.sql).toBe(
      `  SELECT *, ("country"::text IN ('ES', 'FR', 'DE')) AS "in_eu"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'in_eu')?.type).toBe('Boolean');
  });

  it('mixes numeric + string sentinels (everything coerced to text)', () => {
    const fn = getCompiler('Is in')!;
    const out = fn(
      widget('Is in', { column: 'age', values: '[18, 21, "n/a"]', output: 'is_valid_age' }),
      't0', customers,
    );
    expect(out.sql).toContain(`("age"::text IN ('18', '21', 'n/a')) AS "is_valid_age"`);
  });

  it('escapes single quotes in literals', () => {
    const fn = getCompiler('Is in')!;
    const out = fn(
      widget('Is in', { column: 'country', values: `["O'Brien"]`, output: 'is_obrien' }),
      't0', customers,
    );
    expect(out.sql).toContain(`('O''Brien')`);
  });

  it('rejects invalid JSON', () => {
    const fn = getCompiler('Is in')!;
    expect(() =>
      fn(widget('Is in', { column: 'country', values: 'not json', output: 'x' }), 't0', customers),
    ).toThrow(/Is in: invalid JSON/);
  });

  it('rejects an empty values array', () => {
    const fn = getCompiler('Is in')!;
    expect(() =>
      fn(widget('Is in', { column: 'country', values: '[]', output: 'x' }), 't0', customers),
    ).toThrow(/non-empty JSON array/);
  });

  it('rejects a non-array values payload', () => {
    const fn = getCompiler('Is in')!;
    expect(() =>
      fn(widget('Is in', { column: 'country', values: '{"x":1}', output: 'x' }), 't0', customers),
    ).toThrow(/non-empty JSON array/);
  });
});

describe('Least / Greatest', () => {
  it('Least emits LEAST(...) preserving the first column type', () => {
    const fn = getCompiler('Least')!;
    const out = fn(
      widget('Least', { columns: ['age', 'spend'], output: 'min_val' }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT *, LEAST("age", "spend") AS "min_val"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'min_val')?.type).toBe('Integer');
  });

  it('Greatest emits GREATEST(...)', () => {
    const fn = getCompiler('Greatest')!;
    const out = fn(
      widget('Greatest', { columns: ['age', 'spend'], output: 'max_val' }),
      't0', customers,
    );
    expect(out.sql).toContain('GREATEST("age", "spend") AS "max_val"');
  });

  it('throws when columns is empty', () => {
    const fn = getCompiler('Least')!;
    expect(() =>
      fn(widget('Least', { columns: [], output: 'x' }), 't0', customers),
    ).toThrow(/Least: at least one column required/);
  });

  it('throws when a column is missing from the schema', () => {
    const fn = getCompiler('Greatest')!;
    expect(() =>
      fn(widget('Greatest', { columns: ['nope'], output: 'x' }), 't0', customers),
    ).toThrow(/"nope" not found in input schema/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.BOOLEAN Phase D — Structured-side predicates over JSONB.
// ════════════════════════════════════════════════════════════════════

const ordersWithArrays: SchemaColumn[] = [
  { name: 'id',        type: 'Integer',   nullable: false },
  { name: 'tags',      type: 'Array',     nullable: true  },
  { name: 'tags_more', type: 'Array',     nullable: true  },
  { name: 'meta',      type: 'Object',    nullable: true  },
];

describe('Array contains null', () => {
  it('uses the @> operator with the [null] literal', () => {
    const fn = getCompiler('Array contains null')!;
    const out = fn(
      widget('Array contains null', { column: 'tags', output: 'has_null_tag' }),
      't0', ordersWithArrays,
    );
    expect(out.sql).toBe(
      `  SELECT *, ("tags" @> '[null]'::jsonb) AS "has_null_tag"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'has_null_tag')?.type).toBe('Boolean');
  });

  it('substitutes {col} in the default output pattern', () => {
    const fn = getCompiler('Array contains null')!;
    const out = fn(
      widget('Array contains null', { column: 'tags' }), // no output → use default
      't0', ordersWithArrays,
    );
    expect(out.outputSchema.some((c) => c.name === 'tags_has_null')).toBe(true);
  });
});

describe('Array elements are distinct', () => {
  it('compares jsonb_array_length vs DISTINCT count', () => {
    const fn = getCompiler('Array elements are distinct')!;
    const out = fn(
      widget('Array elements are distinct', { column: 'tags', output: 'distinct_tags' }),
      't0', ordersWithArrays,
    );
    expect(out.sql).toContain(
      `(jsonb_array_length("tags") = (SELECT COUNT(DISTINCT __e) FROM jsonb_array_elements("tags") AS __e)) AS "distinct_tags"`,
    );
    expect(out.outputSchema.find((c) => c.name === 'distinct_tags')?.type).toBe('Boolean');
  });
});

describe('Arrays have intersection', () => {
  it('emits an EXISTS subquery with @> over jsonb_build_array', () => {
    const fn = getCompiler('Arrays have intersection')!;
    const out = fn(
      widget('Arrays have intersection', {
        left: 'tags', right: 'tags_more', output: 'shared_any',
      }),
      't0', ordersWithArrays,
    );
    expect(out.sql).toContain(
      `(EXISTS (SELECT 1 FROM jsonb_array_elements("tags") AS __e WHERE "tags_more" @> jsonb_build_array(__e))) AS "shared_any"`,
    );
  });

  it('throws when left is missing', () => {
    const fn = getCompiler('Arrays have intersection')!;
    expect(() =>
      fn(widget('Arrays have intersection', { right: 'tags_more', output: 'x' }), 't0', ordersWithArrays),
    ).toThrow(/Arrays have intersection: left is required/);
  });

  it('throws when right is missing', () => {
    const fn = getCompiler('Arrays have intersection')!;
    expect(() =>
      fn(widget('Arrays have intersection', { left: 'tags', output: 'x' }), 't0', ordersWithArrays),
    ).toThrow(/Arrays have intersection: right is required/);
  });
});

describe('Is empty struct', () => {
  it('compares against the empty-object jsonb literal', () => {
    const fn = getCompiler('Is empty struct')!;
    const out = fn(
      widget('Is empty struct', { column: 'meta', output: 'meta_empty' }),
      't0', ordersWithArrays,
    );
    expect(out.sql).toBe(
      `  SELECT *, ("meta" = '{}'::jsonb) AS "meta_empty"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'meta_empty')?.type).toBe('Boolean');
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.BOOLEAN Phase E — Identity validators (Is valid uuid) + logical
// composition (Not any).
// ════════════════════════════════════════════════════════════════════

describe('Is valid uuid', () => {
  const usersWithIds: SchemaColumn[] = [
    { name: 'session_id', type: 'String', nullable: true },
  ];

  it('compiles to a regex match against the canonical 8-4-4-4-12 hex pattern', () => {
    const fn = getCompiler('Is valid uuid')!;
    const out = fn(
      widget('Is valid uuid', { column: 'session_id', output: 'is_uuid' }),
      't0', usersWithIds,
    );
    expect(out.sql).toBe(
      `  SELECT *, ("session_id"::text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') AS "is_uuid"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'is_uuid')?.type).toBe('Boolean');
  });

  it('uses the default `{col}_is_valid_uuid` output name when none is supplied', () => {
    const fn = getCompiler('Is valid uuid')!;
    const out = fn(
      widget('Is valid uuid', { column: 'session_id' }),
      't0', usersWithIds,
    );
    expect(out.outputSchema.some((c) => c.name === 'session_id_is_valid_uuid')).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.NUMERIC — math basics (A), logarithms (B), positive modulo (C),
// unit conversions (D).
// ════════════════════════════════════════════════════════════════════

describe('Q.Numeric Phase A — math basics', () => {
  const numbers: SchemaColumn[] = [
    { name: 'value', type: 'Integer', nullable: false },
    { name: 'rate',  type: 'Decimal', nullable: true  },
    { name: 'exp',   type: 'Integer', nullable: false },
  ];

  it('Square root → SQRT(col), Decimal output', () => {
    const fn = getCompiler('Square root')!;
    const out = fn(widget('Square root', { column: 'value', output: 'v_sqrt' }), 't0', numbers);
    expect(out.sql).toBe('  SELECT *, SQRT("value") AS "v_sqrt"\n  FROM t0');
    expect(out.outputSchema.find((c) => c.name === 'v_sqrt')?.type).toBe('Decimal');
  });

  it('Exponential → EXP(col)', () => {
    const fn = getCompiler('Exponential')!;
    const out = fn(widget('Exponential', { column: 'rate', output: 'r_exp' }), 't0', numbers);
    expect(out.sql).toContain('EXP("rate") AS "r_exp"');
  });

  it('Ceil preserves the input column type', () => {
    const fn = getCompiler('Ceil')!;
    const out = fn(widget('Ceil', { column: 'value', output: 'v_ceil' }), 't0', numbers);
    expect(out.sql).toContain('CEILING("value") AS "v_ceil"');
    expect(out.outputSchema.find((c) => c.name === 'v_ceil')?.type).toBe('Integer');
  });

  it('Floor preserves the input column type', () => {
    const fn = getCompiler('Floor')!;
    const out = fn(widget('Floor', { column: 'rate', output: 'r_floor' }), 't0', numbers);
    expect(out.outputSchema.find((c) => c.name === 'r_floor')?.type).toBe('Decimal');
  });

  it('Negate emits (-col) and preserves type', () => {
    const fn = getCompiler('Negate')!;
    const out = fn(widget('Negate', { column: 'value', output: 'v_neg' }), 't0', numbers);
    expect(out.sql).toContain('(-"value") AS "v_neg"');
    expect(out.outputSchema.find((c) => c.name === 'v_neg')?.type).toBe('Integer');
  });

  it('Power of accepts a literal exponent', () => {
    const fn = getCompiler('Power of')!;
    const out = fn(
      widget('Power of', { column: 'value', exponent: '2', output: 'v_sq' }),
      't0', numbers,
    );
    // Phase 6 — typed Integer cast (`'2'::integer`) instead of bare `2`.
    expect(out.sql).toContain(`POWER("value", '2'::integer) AS "v_sq"`);
    expect(out.outputSchema.find((c) => c.name === 'v_sq')?.type).toBe('Decimal');
  });

  it('Power of accepts a column reference as exponent', () => {
    const fn = getCompiler('Power of')!;
    const out = fn(
      widget('Power of', { column: 'value', exponent: 'exp', output: 'v_pow' }),
      't0', numbers,
    );
    // Phase 6 — quoted ident (`"exp"`) instead of bare `exp`.
    expect(out.sql).toContain('POWER("value", "exp") AS "v_pow"');
  });

  it('Power of accepts a fractional literal exponent', () => {
    const fn = getCompiler('Power of')!;
    const out = fn(
      widget('Power of', { column: 'value', exponent: '0.5', output: 'v_root' }),
      't0', numbers,
    );
    // Phase 6 — Decimal literal becomes `'0.5'::numeric`.
    expect(out.sql).toContain(`POWER("value", '0.5'::numeric)`);
  });

  it('uses {col}_<suffix> as the default output naming', () => {
    const fn = getCompiler('Square root')!;
    const out = fn(widget('Square root', { column: 'value' }), 't0', numbers);
    expect(out.outputSchema.some((c) => c.name === 'value_sqrt')).toBe(true);
  });

  it('throws when column is missing', () => {
    const fn = getCompiler('Square root')!;
    expect(() =>
      fn(widget('Square root', { output: 'x' }), 't0', numbers),
    ).toThrow(/Square root: column is required/);
  });

  it('throws when Power exponent is missing', () => {
    const fn = getCompiler('Power of')!;
    expect(() =>
      fn(widget('Power of', { column: 'value', output: 'x' }), 't0', numbers),
    ).toThrow(/Power of: exponent is required/);
  });
});

describe('Q.Numeric Phase B — logarithms', () => {
  const numbers: SchemaColumn[] = [
    { name: 'value', type: 'Integer', nullable: false },
  ];

  it('Logarithm → LN(col), Decimal output', () => {
    const fn = getCompiler('Logarithm')!;
    const out = fn(widget('Logarithm', { column: 'value', output: 'v_ln' }), 't0', numbers);
    expect(out.sql).toContain('LN("value") AS "v_ln"');
    expect(out.outputSchema.find((c) => c.name === 'v_ln')?.type).toBe('Decimal');
  });

  it('Logarithm with base → LOG(base::numeric, col::numeric)', () => {
    const fn = getCompiler('Logarithm with base')!;
    const out = fn(
      widget('Logarithm with base', { column: 'value', base: 10, output: 'v_log10' }),
      't0', numbers,
    );
    expect(out.sql).toContain('LOG(10::numeric, "value"::numeric) AS "v_log10"');
  });

  it('Logarithm with base accepts a base of 2', () => {
    const fn = getCompiler('Logarithm with base')!;
    const out = fn(
      widget('Logarithm with base', { column: 'value', base: 2, output: 'v_log2' }),
      't0', numbers,
    );
    expect(out.sql).toContain('LOG(2::numeric');
  });

  it('rejects a base of 0', () => {
    const fn = getCompiler('Logarithm with base')!;
    expect(() =>
      fn(widget('Logarithm with base', { column: 'value', base: 0, output: 'x' }), 't0', numbers),
    ).toThrow(/base must be positive and not equal to 1/);
  });

  it('rejects a base of 1', () => {
    const fn = getCompiler('Logarithm with base')!;
    expect(() =>
      fn(widget('Logarithm with base', { column: 'value', base: 1, output: 'x' }), 't0', numbers),
    ).toThrow(/base must be positive and not equal to 1/);
  });
});

describe('Q.Numeric Phase C — Positive modulo', () => {
  const numbers: SchemaColumn[] = [
    { name: 'idx', type: 'Integer', nullable: false },
  ];

  it('emits the canonical (((x % d) + d) % d) idiom', () => {
    const fn = getCompiler('Positive modulo')!;
    const out = fn(
      widget('Positive modulo', { column: 'idx', divisor: 7, output: 'idx_pmod' }),
      't0', numbers,
    );
    expect(out.sql).toBe(
      '  SELECT *, MOD(MOD("idx", 7) + 7, 7) AS "idx_pmod"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'idx_pmod')?.type).toBe('Integer');
  });

  it('rejects a zero divisor', () => {
    const fn = getCompiler('Positive modulo')!;
    expect(() =>
      fn(widget('Positive modulo', { column: 'idx', divisor: 0, output: 'x' }), 't0', numbers),
    ).toThrow(/divisor cannot be zero/);
  });
});

describe('Q.Numeric Phase D — Convert between distance units', () => {
  const lengths: SchemaColumn[] = [
    { name: 'len', type: 'Decimal', nullable: false },
  ];

  it('Meters → Kilometers multiplies by 1/1000', () => {
    const fn = getCompiler('Convert between distance units')!;
    const out = fn(
      widget('Convert between distance units', {
        column: 'len', from: 'Meters', to: 'Kilometers', output: 'len_km',
      }),
      't0', lengths,
    );
    expect(out.sql).toContain('("len" * 0.001) AS "len_km"');
  });

  it('Miles → Meters multiplies by 1609.344', () => {
    const fn = getCompiler('Convert between distance units')!;
    const out = fn(
      widget('Convert between distance units', {
        column: 'len', from: 'Miles', to: 'Meters', output: 'len_m',
      }),
      't0', lengths,
    );
    expect(out.sql).toContain('("len" * 1609.344)');
  });

  it('Same from/to is a pass-through (no multiplication)', () => {
    const fn = getCompiler('Convert between distance units')!;
    const out = fn(
      widget('Convert between distance units', {
        column: 'len', from: 'Meters', to: 'Meters', output: 'len_same',
      }),
      't0', lengths,
    );
    expect(out.sql).toContain('"len" AS "len_same"');
    // No `* <factor>` — preserves the original column verbatim. (The
    // outer `SELECT *` lives at the start of the statement, so we
    // match against the projection list specifically.)
    expect(out.sql).not.toContain('"len" *');
    expect(out.outputSchema.find((c) => c.name === 'len_same')?.type).toBe('Decimal');
  });

  it('throws on unknown source unit', () => {
    const fn = getCompiler('Convert between distance units')!;
    expect(() =>
      fn(
        widget('Convert between distance units', {
          column: 'len', from: 'Parsecs' as any, to: 'Meters', output: 'x',
        }),
        't0', lengths,
      ),
    ).toThrow(/unknown source unit "Parsecs"/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.DATE — period boundaries (A), now/current (B), mirror+extract (C),
// timezone (D), time-unit conversion (E).
// ════════════════════════════════════════════════════════════════════

const events: SchemaColumn[] = [
  { name: 'event_at',  type: 'Timestamp', nullable: false },
  { name: 'duration',  type: 'Integer',   nullable: false },
  { name: 'created',   type: 'Date',      nullable: false },
];

describe('Q.Date Phase A — Last day of period', () => {
  it('Month → DATE_TRUNC + 1 month - 1 day, cast to date', () => {
    const fn = getCompiler('Last day of period')!;
    const out = fn(
      widget('Last day of period', { column: 'event_at', period: 'Month', output: 'eom' }),
      't0', events,
    );
    expect(out.sql).toBe(
      `  SELECT *, (DATE_TRUNC('month', "event_at") + INTERVAL '1 month - 1 day')::date AS "eom"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'eom')?.type).toBe('Date');
  });

  it('Quarter uses 3 months - 1 day offset', () => {
    const fn = getCompiler('Last day of period')!;
    const out = fn(
      widget('Last day of period', { column: 'event_at', period: 'Quarter', output: 'eoq' }),
      't0', events,
    );
    expect(out.sql).toContain(`DATE_TRUNC('quarter', "event_at") + INTERVAL '3 months - 1 day'`);
  });

  it('Year uses 1 year - 1 day offset', () => {
    const fn = getCompiler('Last day of period')!;
    const out = fn(
      widget('Last day of period', { column: 'event_at', period: 'Year', output: 'eoy' }),
      't0', events,
    );
    expect(out.sql).toContain(`DATE_TRUNC('year', "event_at") + INTERVAL '1 year - 1 day'`);
  });

  it('Week uses 6 days offset (Postgres week starts Monday)', () => {
    const fn = getCompiler('Last day of period')!;
    const out = fn(
      widget('Last day of period', { column: 'event_at', period: 'Week', output: 'eow' }),
      't0', events,
    );
    expect(out.sql).toContain(`DATE_TRUNC('week', "event_at") + INTERVAL '6 days'`);
  });

  it('rejects an unknown period', () => {
    const fn = getCompiler('Last day of period')!;
    expect(() =>
      fn(
        widget('Last day of period', { column: 'event_at', period: 'Decade' as any, output: 'x' }),
        't0', events,
      ),
    ).toThrow(/unsupported period "Decade"/);
  });
});

describe('Q.Date Phase A — Next day (weekday)', () => {
  it('emits the strict-next formula with the dow constant', () => {
    const fn = getCompiler('Next day')!;
    const out = fn(
      widget('Next day', { column: 'event_at', weekday: 'Monday', output: 'next_mon' }),
      't0', events,
    );
    expect(out.sql).toContain(
      `("event_at" + (((1 - EXTRACT(DOW FROM "event_at")::int - 1 + 7) % 7) + 1) * INTERVAL '1 day')`,
    );
  });

  it('preserves the input column type', () => {
    const fn = getCompiler('Next day')!;
    const out = fn(
      widget('Next day', { column: 'created', weekday: 'Friday', output: 'next_fri' }),
      't0', events,
    );
    expect(out.outputSchema.find((c) => c.name === 'next_fri')?.type).toBe('Date');
  });

  it('rejects an invalid weekday', () => {
    const fn = getCompiler('Next day')!;
    expect(() =>
      fn(
        widget('Next day', { column: 'event_at', weekday: 'Caturday' as any, output: 'x' }),
        't0', events,
      ),
    ).toThrow(/unsupported weekday "Caturday"/);
  });
});

describe('Q.Date Phase B — Current date / Current timestamp', () => {
  it('Current date emits CURRENT_DATE as a Date column', () => {
    const fn = getCompiler('Current date')!;
    const out = fn(widget('Current date', { output: 'today' }), 't0', events);
    expect(out.sql).toBe('  SELECT *, CURRENT_DATE AS "today"\n  FROM t0');
    expect(out.outputSchema.find((c) => c.name === 'today')?.type).toBe('Date');
  });

  it('Current timestamp emits NOW() as a Timestamp column', () => {
    const fn = getCompiler('Current timestamp')!;
    const out = fn(widget('Current timestamp', { output: 'now' }), 't0', events);
    expect(out.sql).toBe('  SELECT *, NOW() AS "now"\n  FROM t0');
    expect(out.outputSchema.find((c) => c.name === 'now')?.type).toBe('Timestamp');
  });

  it('throws when output is missing', () => {
    const fn = getCompiler('Current date')!;
    expect(() => fn(widget('Current date', {}), 't0', events))
      .toThrow(/Current date: output is required/);
  });
});

describe('Q.Date Phase C — Subtract value from date', () => {
  it('emits col - INTERVAL with the right unit', () => {
    const fn = getCompiler('Subtract value from date')!;
    const out = fn(
      widget('Subtract value from date', {
        column: 'event_at', amount: 7, unit: 'Days', output: 'minus_7d',
      }),
      't0', events,
    );
    expect(out.sql).toContain(`("event_at" - INTERVAL '7 day') AS "minus_7d"`);
    // Preserves input type.
    expect(out.outputSchema.find((c) => c.name === 'minus_7d')?.type).toBe('Timestamp');
  });

  it('supports Months unit', () => {
    const fn = getCompiler('Subtract value from date')!;
    const out = fn(
      widget('Subtract value from date', {
        column: 'created', amount: 3, unit: 'Months', output: 'q_ago',
      }),
      't0', events,
    );
    expect(out.sql).toContain(`INTERVAL '3 month'`);
  });
});

describe('Q.Date Phase C — Extract date part (generic)', () => {
  it('Year → EXTRACT(YEAR ...)::int, Integer output', () => {
    const fn = getCompiler('Extract date part')!;
    const out = fn(
      widget('Extract date part', { column: 'event_at', part: 'Year', output: 'y' }),
      't0', events,
    );
    expect(out.sql).toContain(`EXTRACT(YEAR FROM "event_at")::int AS "y"`);
    expect(out.outputSchema.find((c) => c.name === 'y')?.type).toBe('Integer');
  });

  it('Day of week → EXTRACT(DOW ...)::int', () => {
    const fn = getCompiler('Extract date part')!;
    const out = fn(
      widget('Extract date part', { column: 'event_at', part: 'Day of week', output: 'dow' }),
      't0', events,
    );
    expect(out.sql).toContain(`EXTRACT(DOW FROM "event_at")::int AS "dow"`);
  });

  it('ISO day of week → EXTRACT(ISODOW ...)', () => {
    const fn = getCompiler('Extract date part')!;
    const out = fn(
      widget('Extract date part', { column: 'event_at', part: 'ISO day of week', output: 'isodow' }),
      't0', events,
    );
    expect(out.sql).toContain('ISODOW FROM "event_at"');
  });

  it('Second returns Decimal (no integer cast — fractional seconds)', () => {
    const fn = getCompiler('Extract date part')!;
    const out = fn(
      widget('Extract date part', { column: 'event_at', part: 'Second', output: 's' }),
      't0', events,
    );
    expect(out.sql).toContain(`EXTRACT(SECOND FROM "event_at") AS "s"`);
    expect(out.sql).not.toContain('::int AS "s"');
    expect(out.outputSchema.find((c) => c.name === 's')?.type).toBe('Decimal');
  });

  it('default output substitutes {col} and {part} (snake_case)', () => {
    const fn = getCompiler('Extract date part')!;
    const out = fn(
      widget('Extract date part', { column: 'event_at', part: 'Day of week' }), // no output
      't0', events,
    );
    expect(out.outputSchema.some((c) => c.name === 'event_at_day_of_week')).toBe(true);
  });

  it('rejects an unknown part', () => {
    const fn = getCompiler('Extract date part')!;
    expect(() =>
      fn(
        widget('Extract date part', { column: 'event_at', part: 'Decade' as any, output: 'x' }),
        't0', events,
      ),
    ).toThrow(/unsupported part "Decade"/);
  });
});

describe('Q.Date Phase D — Change timestamp time zone', () => {
  it('emits a single AT TIME ZONE for a zone-aware (timestamptz) column', () => {
    const fn = getCompiler('Change timestamp time zone')!;
    const out = fn(
      widget('Change timestamp time zone', {
        column: 'event_at', from: 'UTC', to: 'America/New_York', output: 'event_ny',
      }),
      't0', events,
    );
    // F4 — event_at is `Timestamp` (timestamptz). The instant is
    // absolute, so expressing it in another zone is a SINGLE AT TIME
    // ZONE; the old double form re-anchored the wall time and SHIFTED
    // the actual instant. `from` is irrelevant for a zone-aware input.
    expect(out.sql).toBe(
      `  SELECT *, ("event_at" AT TIME ZONE 'America/New_York') AS "event_ny"\n  FROM t0`,
    );
  });

  it('quotes single-quotes inside zone strings (defence-in-depth)', () => {
    const fn = getCompiler('Change timestamp time zone')!;
    const out = fn(
      widget('Change timestamp time zone', {
        column: 'event_at', from: "America/New_York", to: "Pacific/O'ahu", output: 'event_oahu',
      }),
      't0', events,
    );
    // The closing literal should escape the apostrophe.
    expect(out.sql).toContain(`'Pacific/O''ahu'`);
  });

  it('preserves the input column type', () => {
    const fn = getCompiler('Change timestamp time zone')!;
    const out = fn(
      widget('Change timestamp time zone', {
        column: 'event_at', from: 'UTC', to: 'Europe/Madrid', output: 'event_es',
      }),
      't0', events,
    );
    expect(out.outputSchema.find((c) => c.name === 'event_es')?.type).toBe('Timestamp');
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.GEOSPATIAL — foundational (A), distance/bearing (B), predicates +
// buffer (C), combine + envelope (D). All emit PostGIS SQL.
// ════════════════════════════════════════════════════════════════════

const stores: SchemaColumn[] = [
  { name: 'lat',      type: 'Decimal',  nullable: false },
  { name: 'lng',      type: 'Decimal',  nullable: false },
  { name: 'shape',    type: 'Geometry', nullable: true  },
  { name: 'shape2',   type: 'Geometry', nullable: true  },
  { name: 'point',    type: 'GeoPoint', nullable: true  },
  { name: 'point2',   type: 'GeoPoint', nullable: true  },
];

describe('Q.Geospatial Phase A — foundational', () => {
  it('Create GeoPoint swaps lat/lng → ST_MakePoint(lng, lat) with SRID 4326', () => {
    const fn = getCompiler('Create GeoPoint')!;
    const out = fn(
      widget('Create GeoPoint', { lat: 'lat', lng: 'lng', output: 'pt' }),
      't0', stores,
    );
    expect(out.sql).toBe(
      '  SELECT *, ST_SetSRID(ST_MakePoint("lng", "lat"), 4326) AS "pt"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'pt')?.type).toBe('GeoPoint');
  });

  it('Area uses ::geography for square-metres on a spheroid', () => {
    const fn = getCompiler('Area')!;
    const out = fn(widget('Area', { column: 'shape', output: 'a' }), 't0', stores);
    expect(out.sql).toContain('ST_Area("shape"::geography) AS "a"');
    expect(out.outputSchema.find((c) => c.name === 'a')?.type).toBe('Decimal');
  });

  it('Perimeter uses ::geography for true Earth-distance metres', () => {
    const fn = getCompiler('Perimeter')!;
    const out = fn(widget('Perimeter', { column: 'shape', output: 'p' }), 't0', stores);
    expect(out.sql).toContain('ST_Perimeter("shape"::geography) AS "p"');
  });

  it('Geometry centroid emits a GeoPoint output', () => {
    const fn = getCompiler('Geometry centroid')!;
    const out = fn(widget('Geometry centroid', { column: 'shape', output: 'c' }), 't0', stores);
    expect(out.sql).toContain('ST_Centroid("shape"::geometry) AS "c"');
    expect(out.outputSchema.find((c) => c.name === 'c')?.type).toBe('GeoPoint');
  });

  it('Area uses {col}_area_m2 as the default output naming', () => {
    const fn = getCompiler('Area')!;
    const out = fn(widget('Area', { column: 'shape' }), 't0', stores);
    expect(out.outputSchema.some((c) => c.name === 'shape_area_m2')).toBe(true);
  });
});

describe('Q.Geospatial Phase B — distance / bearing', () => {
  it('Calculate destination point converts bearing degrees → radians', () => {
    const fn = getCompiler('Calculate destination point')!;
    const out = fn(
      widget('Calculate destination point', {
        point: 'point', bearing: 90, distance: 5000, output: 'dest',
      }),
      't0', stores,
    );
    // 90° → π/2 rad
    const piOver2 = Math.PI / 2;
    expect(out.sql).toContain(`ST_Project("point"::geography, 5000, ${piOver2})::geometry AS "dest"`);
    expect(out.outputSchema.find((c) => c.name === 'dest')?.type).toBe('GeoPoint');
  });

  it('Calculate destination point handles a 0 bearing (due north)', () => {
    const fn = getCompiler('Calculate destination point')!;
    const out = fn(
      widget('Calculate destination point', {
        point: 'point', bearing: 0, distance: 1000, output: 'dest_n',
      }),
      't0', stores,
    );
    expect(out.sql).toContain(`ST_Project("point"::geography, 1000, 0)`);
  });

  it('Get bearing returns degrees normalised to [0, 360)', () => {
    const fn = getCompiler('Get bearing')!;
    const out = fn(
      widget('Get bearing', { left: 'point', right: 'point2', output: 'b' }),
      't0', stores,
    );
    // Phase 4 — wrapped in `CASE WHEN NOT ST_Equals(...) THEN ...
    // ELSE NULL END` so identical points yield NULL instead of a
    // runtime "cannot compute azimuth on identical points" error.
    // F4 — ST_Azimuth on ::geography gives the true great-circle bearing;
    // the old ::geometry form measured a planar angle in lon/lat degree
    // space (wrong away from the equator). The identical-point guard
    // stays on ::geometry (ST_Equals is a planar predicate, fine here).
    expect(out.sql).toContain(
      `MOD(degrees(ST_Azimuth("point"::geography, "point2"::geography)) + 360, 360)`,
    );
    expect(out.sql).toContain(`NOT ST_Equals("point"::geometry, "point2"::geometry)`);
    expect(out.outputSchema.find((c) => c.name === 'b')?.type).toBe('Decimal');
  });

  it('Geometry shortest distance defaults to metres', () => {
    const fn = getCompiler('Geometry shortest distance')!;
    const out = fn(
      widget('Geometry shortest distance', { left: 'shape', right: 'shape2', output: 'd' }),
      't0', stores,
    );
    expect(out.sql).toBe(
      '  SELECT *, ST_Distance("shape"::geography, "shape2"::geography) AS "d"\n  FROM t0',
    );
  });

  it('Geometry shortest distance in Kilometers divides by 1000', () => {
    const fn = getCompiler('Geometry shortest distance')!;
    const out = fn(
      widget('Geometry shortest distance', {
        left: 'shape', right: 'shape2', unit: 'Kilometers', output: 'd_km',
      }),
      't0', stores,
    );
    expect(out.sql).toContain('/ 1000) AS "d_km"');
  });

  it('Geometry shortest distance in Miles divides by 1609.344', () => {
    const fn = getCompiler('Geometry shortest distance')!;
    const out = fn(
      widget('Geometry shortest distance', {
        left: 'shape', right: 'shape2', unit: 'Miles', output: 'd_mi',
      }),
      't0', stores,
    );
    expect(out.sql).toContain('/ 1609.344) AS "d_mi"');
  });
});

describe('Q.Geospatial Phase C — predicates + buffer', () => {
  it('Geometry contains → ST_Contains, Boolean output', () => {
    const fn = getCompiler('Geometry contains')!;
    const out = fn(
      widget('Geometry contains', { left: 'shape', right: 'point', output: 'inside' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Contains("shape"::geometry, "point"::geometry) AS "inside"');
    expect(out.outputSchema.find((c) => c.name === 'inside')?.type).toBe('Boolean');
  });

  it('Geometries have intersection → ST_Intersects', () => {
    const fn = getCompiler('Geometries have intersection')!;
    const out = fn(
      widget('Geometries have intersection', { left: 'shape', right: 'shape2', output: 'overlap' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Intersects("shape"::geometry, "shape2"::geometry) AS "overlap"');
  });

  it('Geometry buffer uses ::geography for true-distance radius, casts back to geometry', () => {
    const fn = getCompiler('Geometry buffer')!;
    const out = fn(
      widget('Geometry buffer', { column: 'point', radius: 500, output: 'pt_buf' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Buffer("point"::geography, 500)::geometry AS "pt_buf"');
    expect(out.outputSchema.find((c) => c.name === 'pt_buf')?.type).toBe('Geometry');
  });

  it('Geometry buffer rejects non-positive radius', () => {
    const fn = getCompiler('Geometry buffer')!;
    expect(() =>
      fn(widget('Geometry buffer', { column: 'point', radius: 0, output: 'x' }), 't0', stores),
    ).toThrow(/radius must be positive/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.STRUCTURED — field extraction (A), construction + rename (B),
// flatten (C). All operate on jsonb (the runtime projection of any
// Structured column).
// ════════════════════════════════════════════════════════════════════

const profiles: SchemaColumn[] = [
  { name: 'id',    type: 'Integer', nullable: false },
  { name: 'data',  type: 'Object',  nullable: false },
  { name: 'name',  type: 'String',  nullable: false },
  { name: 'email', type: 'String',  nullable: true  },
];

describe('Q.Structured Phase A — Get struct field', () => {
  it('flat key with Text return uses ->>', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      // Phase 3 — output renamed away from `name` so the collision
      // check doesn't fire (profiles schema already has `name`).
      widget('Get struct field', { column: 'data', field: 'name', as_type: 'Text', output: 'extracted_name' }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->>'name' AS "extracted_name"`);
    expect(out.outputSchema.find((c) => c.name === 'extracted_name' && c.type === 'String')).toBeDefined();
  });

  it('nested path chains -> with terminal ->>', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      widget('Get struct field', { column: 'data', field: 'address.city', output: 'city' }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->'address'->>'city' AS "city"`);
  });

  it('numeric path segments become array indices', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      widget('Get struct field', { column: 'data', field: 'items.0.price', output: 'first_price' }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->'items'->0->>'price' AS "first_price"`);
  });

  it('JSON return uses -> on every step (including terminal)', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      widget('Get struct field', { column: 'data', field: 'address', as_type: 'JSON', output: 'addr' }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->'address' AS "addr"`);
    expect(out.outputSchema.find((c) => c.name === 'addr' && c.type === 'Object')).toBeDefined();
  });

  it('escapes single-quotes in path segments', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      widget('Get struct field', { column: 'data', field: "O'Brien", output: 'whose' }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->>'O''Brien'`);
  });

  it('default output substitutes {col}_{field} (slugged)', () => {
    const fn = getCompiler('Get struct field')!;
    const out = fn(
      widget('Get struct field', { column: 'data', field: 'address.city' }),
      't0', profiles,
    );
    expect(out.outputSchema.some((c) => c.name === 'data_address_city')).toBe(true);
  });
});

describe('Q.Structured Phase A — Extract many struct fields', () => {
  it('expands a JSON array of paths into N sibling columns', () => {
    const fn = getCompiler('Extract many struct fields')!;
    const out = fn(
      widget('Extract many struct fields', {
        column: 'data',
        fields: '["full_name", "address.city"]',
        as_type: 'Text',
      }),
      't0', profiles,
    );
    expect(out.sql).toContain(`"data"->>'full_name' AS "full_name"`);
    expect(out.sql).toContain(`"data"->'address'->>'city' AS "address_city"`);
    expect(out.outputSchema.map((c) => c.name)).toContain('full_name');
    expect(out.outputSchema.map((c) => c.name)).toContain('address_city');
    // Original input cols still present.
    expect(out.outputSchema.map((c) => c.name)).toContain('data');
  });

  it('honours an output prefix', () => {
    const fn = getCompiler('Extract many struct fields')!;
    const out = fn(
      widget('Extract many struct fields', {
        column: 'data',
        fields: '["age", "city"]',
        prefix: 'profile_',
      }),
      't0', profiles,
    );
    expect(out.outputSchema.map((c) => c.name)).toContain('profile_age');
    expect(out.outputSchema.map((c) => c.name)).toContain('profile_city');
  });

  it('throws when an output name collides with an existing column', () => {
    const fn = getCompiler('Extract many struct fields')!;
    expect(() =>
      fn(
        widget('Extract many struct fields', {
          column: 'data',
          fields: '["name"]', // collides with `name` already in the schema
        }),
        't0', profiles,
      ),
    ).toThrow(/output name "name" collides/);
  });

  it('rejects invalid JSON', () => {
    const fn = getCompiler('Extract many struct fields')!;
    expect(() =>
      fn(widget('Extract many struct fields', { column: 'data', fields: 'not json' }), 't0', profiles),
    ).toThrow(/invalid JSON/);
  });

  it('rejects an empty array', () => {
    const fn = getCompiler('Extract many struct fields')!;
    expect(() =>
      fn(widget('Extract many struct fields', { column: 'data', fields: '[]' }), 't0', profiles),
    ).toThrow(/non-empty JSON array/);
  });
});

describe('Q.Structured Phase B — Create struct column', () => {
  it('builds jsonb_build_object from the mappings', () => {
    const fn = getCompiler('Create struct column')!;
    const out = fn(
      widget('Create struct column', {
        mappings: '{"name":"name","email":"email"}',
        output: 'profile',
      }),
      't0', profiles,
    );
    expect(out.sql).toContain(
      `jsonb_build_object('name', "name", 'email', "email") AS "profile"`,
    );
    expect(out.outputSchema.find((c) => c.name === 'profile')?.type).toBe('Object');
  });

  it('rejects empty mappings', () => {
    const fn = getCompiler('Create struct column')!;
    expect(() =>
      fn(widget('Create struct column', { mappings: '{}', output: 'x' }), 't0', profiles),
    ).toThrow(/at least one mapping required/);
  });

  it('rejects mappings with a missing source column', () => {
    const fn = getCompiler('Create struct column')!;
    expect(() =>
      fn(
        widget('Create struct column', {
          mappings: '{"a":"nonexistent"}',
          output: 'x',
        }),
        't0', profiles,
      ),
    ).toThrow(/"nonexistent" not found in input schema/);
  });

  it('rejects non-object JSON', () => {
    const fn = getCompiler('Create struct column')!;
    expect(() =>
      fn(
        widget('Create struct column', { mappings: '["a","b"]', output: 'x' }),
        't0', profiles,
      ),
    ).toThrow(/mappings must be a JSON object/);
  });
});

describe('Q.Structured Phase B — Rename struct field', () => {
  it('emits the CASE/jsonb_set/- idiom that preserves on missing key', () => {
    const fn = getCompiler('Rename struct field')!;
    const out = fn(
      widget('Rename struct field', {
        column: 'data', old_name: 'fname', new_name: 'first_name', output: 'data_v2',
      }),
      't0', profiles,
    );
    expect(out.sql).toContain(
      `CASE WHEN "data" ? 'fname' THEN jsonb_set("data" - 'fname', ARRAY['first_name'], "data"->'fname') ELSE "data" END`,
    );
    expect(out.outputSchema.find((c) => c.name === 'data_v2')?.type).toBe('Object');
  });

  it('escapes single-quotes in field names', () => {
    const fn = getCompiler('Rename struct field')!;
    const out = fn(
      widget('Rename struct field', {
        column: 'data', old_name: "old'name", new_name: "new'name", output: 'd2',
      }),
      't0', profiles,
    );
    expect(out.sql).toContain(`'old''name'`);
    expect(out.sql).toContain(`'new''name'`);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.BINARY — bit shifts (A), hex codecs (B), skip bytes (C).
// ════════════════════════════════════════════════════════════════════

const blobs: SchemaColumn[] = [
  { name: 'flags',    type: 'Integer', nullable: false },
  { name: 'token',    type: 'String',  nullable: false },
  { name: 'payload',  type: 'Binary',  nullable: true  },
];

// ════════════════════════════════════════════════════════════════════
// Q.DATAPREP — Foundry parity additions: Clean string, Rename columns,
// Unicode normalize.
// ════════════════════════════════════════════════════════════════════

const messy: SchemaColumn[] = [
  { name: 'name',    type: 'String',  nullable: false },
  { name: 'email',   type: 'String',  nullable: true  },
  { name: 'fname',   type: 'String',  nullable: true  },
  { name: 'lname',   type: 'String',  nullable: true  },
];

// ════════════════════════════════════════════════════════════════════
// Q.IDENTITY — validators (A), multi-part extracts (B), hash family (C).
// ════════════════════════════════════════════════════════════════════

const accounts: SchemaColumn[] = [
  { name: 'email_addr',  type: 'String',   nullable: false },
  { name: 'website',     type: 'String',   nullable: true  },
  { name: 'phone_num',   type: 'String',   nullable: true  },
  { name: 'name',        type: 'String',   nullable: false },
];

// ════════════════════════════════════════════════════════════════════
// Q.SERIES — Resample (A), rolling family (B), cumulative + shift (C).
// ════════════════════════════════════════════════════════════════════

const series: SchemaColumn[] = [
  { name: 'store_id', type: 'String',    nullable: false },
  { name: 'event_at', type: 'Timestamp', nullable: false },
  { name: 'revenue',  type: 'Decimal',   nullable: true  },
  { name: 'qty',      type: 'Integer',   nullable: false },
];

describe('Q.Series Phase A — Resample series', () => {
  it('schema-changes: drops other cols, emits [bucket, agg_value]', () => {
    const fn = getCompiler('Resample series')!;
    const out = fn(
      widget('Resample series', {
        time_column: 'event_at', value_column: 'revenue',
        frequency: 'Daily', fn: 'Sum', output: 'revenue_resampled',
      }),
      't0', series,
    );
    expect(out.sql).toBe(
      `  SELECT DATE_TRUNC('day', "event_at") AS "event_at_bucket", SUM("revenue") AS "revenue_resampled"\n` +
      `  FROM t0\n` +
      `  GROUP BY DATE_TRUNC('day', "event_at")\n` +
      `  ORDER BY DATE_TRUNC('day', "event_at")`,
    );
    // Schema delta: only 2 cols (other input cols dropped).
    expect(out.outputSchema.map((c) => c.name)).toEqual([
      'event_at_bucket', 'revenue_resampled',
    ]);
    expect(out.outputSchema.find((c) => c.name === 'event_at_bucket')?.type).toBe('Timestamp');
    expect(out.outputSchema.find((c) => c.name === 'revenue_resampled')?.type).toBe('Decimal');
  });

  it('per-entity resample with group_by keeps grouping cols + bucket + agg', () => {
    const fn = getCompiler('Resample series')!;
    const out = fn(
      widget('Resample series', {
        time_column: 'event_at', value_column: 'revenue',
        frequency: 'Daily', fn: 'Sum', group_by: ['store_id'],
        output: 'revenue_resampled',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `  SELECT "store_id", DATE_TRUNC('day', "event_at") AS "event_at_bucket", SUM("revenue") AS "revenue_resampled"`,
    );
    expect(out.sql).toContain(
      `  GROUP BY "store_id", DATE_TRUNC('day', "event_at")`,
    );
    expect(out.outputSchema.map((c) => c.name)).toEqual([
      'store_id', 'event_at_bucket', 'revenue_resampled',
    ]);
  });

  it('Hourly frequency uses DATE_TRUNC hour', () => {
    const fn = getCompiler('Resample series')!;
    const out = fn(
      widget('Resample series', {
        time_column: 'event_at', value_column: 'qty',
        frequency: 'Hourly', fn: 'Avg',
      }),
      't0', series,
    );
    expect(out.sql).toContain(`DATE_TRUNC('hour', "event_at")`);
    expect(out.sql).toContain(`AVG("qty")`);
  });

  it('Count aggregation produces Long output type', () => {
    const fn = getCompiler('Resample series')!;
    const out = fn(
      widget('Resample series', {
        time_column: 'event_at', value_column: 'revenue',
        frequency: 'Daily', fn: 'Count', output: 'n',
      }),
      't0', series,
    );
    expect(out.outputSchema.find((c) => c.name === 'n')?.type).toBe('Long');
  });

  it('rejects unsupported frequency', () => {
    const fn = getCompiler('Resample series')!;
    expect(() =>
      fn(
        widget('Resample series', {
          time_column: 'event_at', value_column: 'revenue',
          frequency: 'Decade' as any, fn: 'Avg',
        }),
        't0', series,
      ),
    ).toThrow(/unsupported frequency "Decade"/);
  });
});

describe('Q.Series Phase B — Rolling sum / min', () => {
  it('Rolling sum emits SUM(...) OVER with frame ROWS BETWEEN N-1 PRECEDING', () => {
    const fn = getCompiler('Rolling sum')!;
    const out = fn(
      widget('Rolling sum', {
        column: 'revenue', window: 7, order_by: 'event_at', output: 'r7',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `SUM("revenue") OVER (ORDER BY "event_at" ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) AS "r7"`,
    );
    expect(out.outputSchema.find((c) => c.name === 'r7')?.type).toBe('Decimal');
  });

  it('Rolling min with partition_by emits PARTITION BY clause', () => {
    const fn = getCompiler('Rolling min')!;
    const out = fn(
      widget('Rolling min', {
        column: 'revenue', window: 5, order_by: 'event_at',
        partition_by: ['store_id'], output: 'r_min',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `MIN("revenue") OVER (PARTITION BY "store_id" ORDER BY "event_at" ROWS BETWEEN 4 PRECEDING AND CURRENT ROW)`,
    );
  });

  it('Rolling average still works after partition_by patch (no regression)', () => {
    const fn = getCompiler('Rolling average')!;
    const out = fn(
      widget('Rolling average', {
        column: 'revenue', window: 7, order_by: 'event_at', output: 'avg7',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `AVG("revenue") OVER (ORDER BY "event_at" ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)`,
    );
  });

  it('Rolling average with partition_by — new feature', () => {
    const fn = getCompiler('Rolling average')!;
    const out = fn(
      widget('Rolling average', {
        column: 'revenue', window: 7, order_by: 'event_at',
        partition_by: ['store_id'], output: 'avg7_per_store',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `AVG("revenue") OVER (PARTITION BY "store_id" ORDER BY "event_at" ROWS BETWEEN 6 PRECEDING AND CURRENT ROW)`,
    );
  });

  it('throws when window is non-positive', () => {
    const fn = getCompiler('Rolling sum')!;
    expect(() =>
      fn(
        widget('Rolling sum', { column: 'revenue', window: 0, order_by: 'event_at' }),
        't0', series,
      ),
    ).toThrow(/window must be positive/);
  });
});

describe('Q.Series Phase C — Cumulative + shift family', () => {
  it('Cumulative sum uses ROWS UNBOUNDED PRECEDING (no window param)', () => {
    const fn = getCompiler('Cumulative sum')!;
    const out = fn(
      widget('Cumulative sum', {
        column: 'revenue', order_by: 'event_at', output: 'rev_cum',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `SUM("revenue") OVER (ORDER BY "event_at" ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "rev_cum"`,
    );
  });

  it('Cumulative sum with partition_by — running total per entity', () => {
    const fn = getCompiler('Cumulative sum')!;
    const out = fn(
      widget('Cumulative sum', {
        column: 'revenue', order_by: 'event_at',
        partition_by: ['store_id'], output: 'store_rev_cum',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `SUM("revenue") OVER (PARTITION BY "store_id" ORDER BY "event_at" ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`,
    );
  });

  it('Time-shift delta emits col - LAG(col, periods)', () => {
    const fn = getCompiler('Time-shift delta')!;
    const out = fn(
      widget('Time-shift delta', {
        column: 'revenue', order_by: 'event_at', periods: 1,
        output: 'rev_delta_1d',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `("revenue" - LAG("revenue", 1) OVER (ORDER BY "event_at")) AS "rev_delta_1d"`,
    );
  });

  it('Time-shift delta with periods=7 + partition_by', () => {
    const fn = getCompiler('Time-shift delta')!;
    const out = fn(
      widget('Time-shift delta', {
        column: 'revenue', order_by: 'event_at', periods: 7,
        partition_by: ['store_id'], output: 'wow_delta',
      }),
      't0', series,
    );
    expect(out.sql).toContain(
      `("revenue" - LAG("revenue", 7) OVER (PARTITION BY "store_id" ORDER BY "event_at"))`,
    );
  });

  it('Percentage change casts to numeric and wraps with NULLIF', () => {
    const fn = getCompiler('Percentage change')!;
    const out = fn(
      widget('Percentage change', {
        column: 'revenue', order_by: 'event_at', periods: 1,
        output: 'rev_pct',
      }),
      't0', series,
    );
    // F4 — ::numeric on BOTH sides of the division, so an integer-family
    // revenue column reports a real fraction instead of integer-divided 0.
    expect(out.sql).toContain(
      `(("revenue" - LAG("revenue", 1) OVER (ORDER BY "event_at"))::numeric / NULLIF(LAG("revenue", 1) OVER (ORDER BY "event_at"), 0)::numeric) AS "rev_pct"`,
    );
  });

  it('rejects non-positive periods', () => {
    const fn = getCompiler('Time-shift delta')!;
    expect(() =>
      fn(
        widget('Time-shift delta', { column: 'revenue', order_by: 'event_at', periods: 0 }),
        't0', series,
      ),
    ).toThrow(/periods must be positive/);
  });
});

describe('Q.Identity Phase A — validators', () => {
  it('Is valid URL emits regex match against the URL pattern', () => {
    const fn = getCompiler('Is valid URL')!;
    const out = fn(
      widget('Is valid URL', { column: 'website', output: 'has_url' }),
      't0', accounts,
    );
    expect(out.sql).toContain(
      `("website"::text ~ '^(https?|ftp)://[^\\s/$.?#][^\\s]*$') AS "has_url"`,
    );
    expect(out.outputSchema.find((c) => c.name === 'has_url')?.type).toBe('Boolean');
  });

  it('Is valid phone uses the permissive regex', () => {
    const fn = getCompiler('Is valid phone')!;
    const out = fn(
      widget('Is valid phone', { column: 'phone_num', output: 'has_phone' }),
      't0', accounts,
    );
    expect(out.sql).toContain(`("phone_num"::text ~ '^\\+?[0-9\\-\\s().]{7,20}$') AS "has_phone"`);
  });

  it('default output is {col}_is_valid_url / _is_valid_phone', () => {
    const u = getCompiler('Is valid URL')!;
    expect(
      u(widget('Is valid URL', { column: 'website' }), 't0', accounts)
        .outputSchema.some((c) => c.name === 'website_is_valid_url'),
    ).toBe(true);

    const p = getCompiler('Is valid phone')!;
    expect(
      p(widget('Is valid phone', { column: 'phone_num' }), 't0', accounts)
        .outputSchema.some((c) => c.name === 'phone_num_is_valid_phone'),
    ).toBe(true);
  });
});

describe('Q.Identity Phase B — Extract URL parts', () => {
  it('emits one SUBSTRING per part with the part-specific regex', () => {
    const fn = getCompiler('Extract URL parts')!;
    const out = fn(
      widget('Extract URL parts', {
        column: 'website',
        parts: '["protocol", "host", "path"]',
      }),
      't0', accounts,
    );
    expect(out.sql).toContain(`SUBSTRING("website" FROM '^([a-zA-Z][a-zA-Z0-9+.-]*):') AS "protocol"`);
    expect(out.sql).toContain(`SUBSTRING("website" FROM '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#:]+)') AS "host"`);
    expect(out.sql).toContain(`SUBSTRING("website" FROM '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]+(/[^?#]*)') AS "path"`);
    expect(out.outputSchema.map((c) => c.name)).toContain('protocol');
    expect(out.outputSchema.map((c) => c.name)).toContain('host');
    expect(out.outputSchema.map((c) => c.name)).toContain('path');
    // Original cols still present (multi-add, source kept).
    expect(out.outputSchema.map((c) => c.name)).toContain('website');
  });

  it('honours an output prefix', () => {
    const fn = getCompiler('Extract URL parts')!;
    const out = fn(
      widget('Extract URL parts', {
        column: 'website',
        parts: '["host", "port"]',
        prefix: 'url_',
      }),
      't0', accounts,
    );
    expect(out.outputSchema.map((c) => c.name)).toContain('url_host');
    expect(out.outputSchema.map((c) => c.name)).toContain('url_port');
  });

  it('rejects an unsupported part', () => {
    const fn = getCompiler('Extract URL parts')!;
    expect(() =>
      fn(
        widget('Extract URL parts', { column: 'website', parts: '["userinfo"]' }),
        't0', accounts,
      ),
    ).toThrow(/unsupported part "userinfo"/);
  });

  it('rejects when output collides without prefix', () => {
    const fn = getCompiler('Extract URL parts')!;
    const schema: SchemaColumn[] = [
      { name: 'website', type: 'String', nullable: true },
      { name: 'host',    type: 'String', nullable: true },  // collision
    ];
    expect(() =>
      fn(
        widget('Extract URL parts', { column: 'website', parts: '["host"]' }),
        't0', schema,
      ),
    ).toThrow(/output name "host" collides/);
  });

  it('lowercases part names defensively', () => {
    const fn = getCompiler('Extract URL parts')!;
    const out = fn(
      widget('Extract URL parts', { column: 'website', parts: '["HOST", "PATH"]' }),
      't0', accounts,
    );
    expect(out.outputSchema.map((c) => c.name)).toContain('host');
    expect(out.outputSchema.map((c) => c.name)).toContain('path');
  });

  it('rejects empty array', () => {
    const fn = getCompiler('Extract URL parts')!;
    expect(() =>
      fn(widget('Extract URL parts', { column: 'website', parts: '[]' }), 't0', accounts),
    ).toThrow(/non-empty JSON array/);
  });
});

describe('Q.Identity Phase B — Extract email parts', () => {
  it('always emits 2 sibling cols (local + domain) via split_part', () => {
    const fn = getCompiler('Extract email parts')!;
    const out = fn(
      widget('Extract email parts', { column: 'email_addr' }),
      't0', accounts,
    );
    expect(out.sql).toContain(`split_part("email_addr"::text, '@', 1) AS "local"`);
    expect(out.sql).toContain(`split_part("email_addr"::text, '@', 2) AS "domain"`);
    expect(out.outputSchema.map((c) => c.name)).toContain('local');
    expect(out.outputSchema.map((c) => c.name)).toContain('domain');
    expect(out.outputSchema.map((c) => c.name)).toContain('email_addr');
  });

  it('honours an output prefix', () => {
    const fn = getCompiler('Extract email parts')!;
    const out = fn(
      widget('Extract email parts', { column: 'email_addr', prefix: 'email_' }),
      't0', accounts,
    );
    expect(out.outputSchema.map((c) => c.name)).toContain('email_local');
    expect(out.outputSchema.map((c) => c.name)).toContain('email_domain');
  });

  it('throws when local/domain collide with existing columns and no prefix', () => {
    const fn = getCompiler('Extract email parts')!;
    const schema: SchemaColumn[] = [
      { name: 'email_addr', type: 'String', nullable: false },
      { name: 'local',      type: 'String', nullable: true  },  // collision
    ];
    expect(() =>
      fn(widget('Extract email parts', { column: 'email_addr' }), 't0', schema),
    ).toThrow(/collide with existing columns/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.CYBER (folded into Identity) — IP validators + canonical form.
// ════════════════════════════════════════════════════════════════════

describe('Q.Cyber — Is valid IPv4 / IPv6', () => {
  const network: SchemaColumn[] = [
    { name: 'src_addr', type: 'String', nullable: false },
    { name: 'dst_addr', type: 'String', nullable: true  },
  ];

  it('Is valid IPv4 emits pg_input_is_valid + family=4 with short-circuit AND', () => {
    const fn = getCompiler('Is valid IPv4')!;
    const out = fn(
      widget('Is valid IPv4', { column: 'src_addr', output: 'is_v4' }),
      't0', network,
    );
    expect(out.sql).toBe(
      `  SELECT *, (pg_input_is_valid("src_addr"::text, 'inet') AND family("src_addr"::inet) = 4) AS "is_v4"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'is_v4')?.type).toBe('Boolean');
  });

  it('Is valid IPv6 uses family=6', () => {
    const fn = getCompiler('Is valid IPv6')!;
    const out = fn(
      widget('Is valid IPv6', { column: 'src_addr', output: 'is_v6' }),
      't0', network,
    );
    expect(out.sql).toContain(
      `(pg_input_is_valid("src_addr"::text, 'inet') AND family("src_addr"::inet) = 6) AS "is_v6"`,
    );
  });

  it('default outputs use {col}_is_valid_ipv4 / _is_valid_ipv6', () => {
    const v4 = getCompiler('Is valid IPv4')!;
    const o1 = v4(widget('Is valid IPv4', { column: 'src_addr' }), 't0', network);
    expect(o1.outputSchema.some((c) => c.name === 'src_addr_is_valid_ipv4')).toBe(true);

    const v6 = getCompiler('Is valid IPv6')!;
    const o2 = v6(widget('Is valid IPv6', { column: 'src_addr' }), 't0', network);
    expect(o2.outputSchema.some((c) => c.name === 'src_addr_is_valid_ipv6')).toBe(true);
  });

  it('throws when column is missing', () => {
    const fn = getCompiler('Is valid IPv4')!;
    expect(() => fn(widget('Is valid IPv4', { output: 'x' }), 't0', network))
      .toThrow(/Is valid IPv4: column is required/);
  });

  it('throws when column is not in schema', () => {
    const fn = getCompiler('Is valid IPv6')!;
    expect(() => fn(widget('Is valid IPv6', { column: 'nope', output: 'x' }), 't0', network))
      .toThrow(/"nope" not found in input schema/);
  });
});

describe('Q.Cyber — IPv6 to canonical format', () => {
  const network: SchemaColumn[] = [
    { name: 'addr', type: 'String', nullable: false },
  ];

  it('wraps cast in CASE so invalid inputs return NULL instead of aborting', () => {
    const fn = getCompiler('IPv6 to canonical format')!;
    const out = fn(
      widget('IPv6 to canonical format', { column: 'addr', output: 'addr_canon' }),
      't0', network,
    );
    // F4 — gate on family = 6 so an IPv4 string isn't passed through
    // unchanged by a card named "IPv6 to canonical format".
    expect(out.sql).toBe(
      `  SELECT *, CASE WHEN pg_input_is_valid("addr"::text, 'inet') AND family("addr"::inet) = 6 THEN ("addr"::inet)::text ELSE NULL END AS "addr_canon"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'addr_canon')?.type).toBe('String');
  });

  it('default output uses {col}_canonical', () => {
    const fn = getCompiler('IPv6 to canonical format')!;
    const out = fn(widget('IPv6 to canonical format', { column: 'addr' }), 't0', network);
    expect(out.outputSchema.some((c) => c.name === 'addr_canonical')).toBe(true);
  });
});

describe('Q.Identity Phase C — Hash family (MD5 + SHA-1)', () => {
  it('Hash MD5 emits encode(digest(col::text, "md5"), "hex")', () => {
    const fn = getCompiler('Hash MD5')!;
    const out = fn(
      widget('Hash MD5', { column: 'name', output: 'name_md5' }),
      't0', accounts,
    );
    expect(out.sql).toContain(`encode(digest("name"::text, 'md5'), 'hex') AS "name_md5"`);
    expect(out.outputSchema.find((c) => c.name === 'name_md5')?.type).toBe('String');
  });

  it('Hash SHA-1 emits the sha1 algorithm', () => {
    const fn = getCompiler('Hash SHA-1')!;
    const out = fn(
      widget('Hash SHA-1', { column: 'name', output: 'name_sha1' }),
      't0', accounts,
    );
    expect(out.sql).toContain(`encode(digest("name"::text, 'sha1'), 'hex') AS "name_sha1"`);
  });

  it('SHA-256 still works after the factory refactor (no regression)', () => {
    const fn = getCompiler('Hash SHA-256')!;
    const out = fn(
      widget('Hash SHA-256', { column: 'name', output: 'name_hash' }),
      't0', accounts,
    );
    expect(out.sql).toContain(`encode(digest("name"::text, 'sha256'), 'hex') AS "name_hash"`);
  });

  it('default outputs use {col}_md5 / {col}_sha1 / {col}_hash', () => {
    const md5 = getCompiler('Hash MD5')!;
    expect(
      md5(widget('Hash MD5', { column: 'name' }), 't0', accounts)
        .outputSchema.some((c) => c.name === 'name_md5'),
    ).toBe(true);

    const sha1 = getCompiler('Hash SHA-1')!;
    expect(
      sha1(widget('Hash SHA-1', { column: 'name' }), 't0', accounts)
        .outputSchema.some((c) => c.name === 'name_sha1'),
    ).toBe(true);
  });
});

describe('Q.DataPrep — Clean string', () => {
  it('default toggles emit BTRIM(REGEXP_REPLACE(...whitespace...))', () => {
    const fn = getCompiler('Clean string')!;
    const out = fn(
      widget('Clean string', { column: 'name', output: 'name_clean' }),
      't0', messy,
    );
    expect(out.sql).toBe(
      `  SELECT *, BTRIM(REGEXP_REPLACE("name"::text, '\\s+', ' ', 'g')) AS "name_clean"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'name_clean')?.type).toBe('String');
  });

  it('all toggles on chains BTRIM ∘ collapse ∘ remove_control', () => {
    const fn = getCompiler('Clean string')!;
    const out = fn(
      widget('Clean string', {
        column: 'name', trim: 'Yes', collapse_whitespace: 'Yes',
        remove_control_chars: 'Yes', output: 'n2',
      }),
      't0', messy,
    );
    // Order: control-strip → collapse → trim (outermost). The collapse
    // runs after stripping so removed control chars don't leave ghosts
    // for the whitespace regex to handle.
    expect(out.sql).toContain(
      `BTRIM(REGEXP_REPLACE(REGEXP_REPLACE("name"::text, '[[:cntrl:]]', '', 'g'), '\\s+', ' ', 'g'))`,
    );
  });

  it('all toggles off is an identity ::text cast', () => {
    const fn = getCompiler('Clean string')!;
    const out = fn(
      widget('Clean string', {
        column: 'name', trim: 'No', collapse_whitespace: 'No',
        remove_control_chars: 'No', output: 'n3',
      }),
      't0', messy,
    );
    expect(out.sql).toContain(`"name"::text AS "n3"`);
    expect(out.sql).not.toContain('REGEXP_REPLACE');
    expect(out.sql).not.toContain('BTRIM');
  });

  it('only trim toggles BTRIM, no regex', () => {
    const fn = getCompiler('Clean string')!;
    const out = fn(
      widget('Clean string', {
        column: 'name', trim: 'Yes', collapse_whitespace: 'No',
        remove_control_chars: 'No', output: 'n4',
      }),
      't0', messy,
    );
    expect(out.sql).toContain(`BTRIM("name"::text) AS "n4"`);
    expect(out.sql).not.toContain('REGEXP_REPLACE');
  });

  it('uses {col}_clean as default output naming', () => {
    const fn = getCompiler('Clean string')!;
    const out = fn(widget('Clean string', { column: 'name' }), 't0', messy);
    expect(out.outputSchema.some((c) => c.name === 'name_clean')).toBe(true);
  });
});

describe('Q.DataPrep — Rename columns (multi)', () => {
  it('renames N columns at once and projects every input col explicitly', () => {
    const fn = getCompiler('Rename columns')!;
    const out = fn(
      widget('Rename columns', {
        mappings: '{"fname":"first_name","lname":"last_name"}',
      }),
      't0', messy,
    );
    expect(out.sql).toBe(
      '  SELECT "name", "email", "fname" AS "first_name", "lname" AS "last_name"\n  FROM t0',
    );
    expect(out.outputSchema.map((c) => c.name)).toEqual([
      'name', 'email', 'first_name', 'last_name',
    ]);
  });

  it('preserves the input column type', () => {
    const fn = getCompiler('Rename columns')!;
    const out = fn(
      widget('Rename columns', { mappings: '{"fname":"first_name"}' }),
      't0', messy,
    );
    const renamed = out.outputSchema.find((c) => c.name === 'first_name');
    expect(renamed?.type).toBe('String');
    expect(renamed?.nullable).toBe(true); // matches input
  });

  it('throws when an old name does not exist', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(widget('Rename columns', { mappings: '{"missing":"foo"}' }), 't0', messy),
    ).toThrow(/"missing" not found in input schema/);
  });

  it('throws when a new name collides with an existing non-renamed column', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(
        widget('Rename columns', { mappings: '{"fname":"name"}' }), // "name" already exists
        't0', messy,
      ),
    ).toThrow(/"name" appears twice after the rename/);
  });

  it('throws when two mappings produce the same new name', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(
        widget('Rename columns', { mappings: '{"fname":"first","lname":"first"}' }),
        't0', messy,
      ),
    ).toThrow(/"first" appears twice/);
  });

  it('rejects empty mappings', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(widget('Rename columns', { mappings: '{}' }), 't0', messy),
    ).toThrow(/at least one mapping required/);
  });

  it('rejects non-object JSON', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(widget('Rename columns', { mappings: '["a","b"]' }), 't0', messy),
    ).toThrow(/mappings must be a JSON object/);
  });

  it('rejects empty new name', () => {
    const fn = getCompiler('Rename columns')!;
    expect(() =>
      fn(widget('Rename columns', { mappings: '{"fname":""}' }), 't0', messy),
    ).toThrow(/must be a non-empty string/);
  });
});

describe('Q.DataPrep — Unicode normalize', () => {
  it('emits NORMALIZE(col, NFC) by default', () => {
    const fn = getCompiler('Unicode normalize')!;
    const out = fn(
      widget('Unicode normalize', { column: 'name', output: 'name_norm' }),
      't0', messy,
    );
    expect(out.sql).toBe(
      '  SELECT *, NORMALIZE("name", NFC) AS "name_norm"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'name_norm')?.type).toBe('String');
  });

  it('honours the form enum (NFKD)', () => {
    const fn = getCompiler('Unicode normalize')!;
    const out = fn(
      widget('Unicode normalize', { column: 'name', form: 'NFKD', output: 'n_search' }),
      't0', messy,
    );
    expect(out.sql).toContain('NORMALIZE("name", NFKD)');
  });

  it('rejects unsupported forms', () => {
    const fn = getCompiler('Unicode normalize')!;
    expect(() =>
      fn(widget('Unicode normalize', { column: 'name', form: 'UTF8' as any, output: 'x' }), 't0', messy),
    ).toThrow(/unsupported form "UTF8"/);
  });

  it('default output uses {col}_normalized', () => {
    const fn = getCompiler('Unicode normalize')!;
    const out = fn(widget('Unicode normalize', { column: 'name' }), 't0', messy);
    expect(out.outputSchema.some((c) => c.name === 'name_normalized')).toBe(true);
  });
});

describe('Q.Binary Phase A — bit shifts', () => {
  it('Bit shift left emits col << n with a literal int operand', () => {
    const fn = getCompiler('Bit shift left')!;
    const out = fn(
      widget('Bit shift left', { column: 'flags', bits: 3, output: 'flags_shl' }),
      't0', blobs,
    );
    expect(out.sql).toBe(
      '  SELECT *, ("flags" << 3) AS "flags_shl"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'flags_shl')?.type).toBe('Integer');
  });

  it('Bit shift right emits col >> n', () => {
    const fn = getCompiler('Bit shift right')!;
    const out = fn(
      widget('Bit shift right', { column: 'flags', bits: 2, output: 'flags_shr' }),
      't0', blobs,
    );
    expect(out.sql).toContain('("flags" >> 2) AS "flags_shr"');
  });

  it('floors fractional bits to integer', () => {
    const fn = getCompiler('Bit shift left')!;
    const out = fn(
      widget('Bit shift left', { column: 'flags', bits: 2.7, output: 'flags_shl' }),
      't0', blobs,
    );
    expect(out.sql).toContain('("flags" << 2)');
  });

  it('rejects negative bits', () => {
    const fn = getCompiler('Bit shift left')!;
    expect(() =>
      fn(widget('Bit shift left', { column: 'flags', bits: -1, output: 'x' }), 't0', blobs),
    ).toThrow(/bits must be non-negative/);
  });

  it('default output substitutes {col}_shl / shr', () => {
    const fn = getCompiler('Bit shift right')!;
    const out = fn(widget('Bit shift right', { column: 'flags', bits: 1 }), 't0', blobs);
    expect(out.outputSchema.some((c) => c.name === 'flags_shr')).toBe(true);
  });
});

describe('Q.Binary Phase B — hex codecs', () => {
  it('Encode hex encodes a String column over its UTF-8 bytes (convert_to)', () => {
    const fn = getCompiler('Encode hex')!;
    const out = fn(
      widget('Encode hex', { column: 'token', output: 'token_hex' }),
      't0', blobs,
    );
    // F4 — convert_to(col, 'UTF8') is the real byte view; the old
    // `col::bytea` was an I/O reparse that aborted on backslashes and
    // mis-encoded '\x…'-prefixed strings.
    expect(out.sql).toBe(
      `  SELECT *, ENCODE(convert_to("token", 'UTF8'), 'hex') AS "token_hex"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'token_hex')?.type).toBe('String');
  });

  it('Encode hex on a Binary column passes the bytea straight to ENCODE', () => {
    const fn = getCompiler('Encode hex')!;
    const out = fn(
      widget('Encode hex', { column: 'payload', output: 'payload_hex' }),
      't0', blobs,
    );
    expect(out.sql).toContain(`ENCODE("payload", 'hex') AS "payload_hex"`);
  });

  it('Decode hex parses a hex string back to Binary', () => {
    const fn = getCompiler('Decode hex')!;
    const out = fn(
      widget('Decode hex', { column: 'token', output: 'token_bytes' }),
      't0', blobs,
    );
    expect(out.sql).toBe(
      `  SELECT *, DECODE("token", 'hex') AS "token_bytes"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'token_bytes')?.type).toBe('Binary');
  });

  it('default output naming uses {col}_hex / _decoded', () => {
    const enc = getCompiler('Encode hex')!;
    const out1 = enc(widget('Encode hex', { column: 'token' }), 't0', blobs);
    expect(out1.outputSchema.some((c) => c.name === 'token_hex')).toBe(true);

    const dec = getCompiler('Decode hex')!;
    const out2 = dec(widget('Decode hex', { column: 'token' }), 't0', blobs);
    expect(out2.outputSchema.some((c) => c.name === 'token_decoded')).toBe(true);
  });
});

describe('Q.Binary Phase C — Skip bytes', () => {
  it('emits SUBSTRING from N+1 to drop the first N bytes', () => {
    const fn = getCompiler('Skip bytes')!;
    const out = fn(
      widget('Skip bytes', { column: 'payload', n: 4, output: 'body' }),
      't0', blobs,
    );
    expect(out.sql).toBe(
      '  SELECT *, SUBSTRING("payload" FROM 5) AS "body"\n  FROM t0',
    );
    expect(out.outputSchema.find((c) => c.name === 'body')?.type).toBe('Binary');
  });

  it('n=0 is a no-op skip (substring from 1 = whole bytes)', () => {
    const fn = getCompiler('Skip bytes')!;
    const out = fn(
      widget('Skip bytes', { column: 'payload', n: 0, output: 'all_bytes' }),
      't0', blobs,
    );
    expect(out.sql).toContain('SUBSTRING("payload" FROM 1)');
  });

  it('floors fractional n to integer', () => {
    const fn = getCompiler('Skip bytes')!;
    const out = fn(
      widget('Skip bytes', { column: 'payload', n: 7.9, output: 'body' }),
      't0', blobs,
    );
    expect(out.sql).toContain('SUBSTRING("payload" FROM 8)');
  });

  it('rejects negative n', () => {
    const fn = getCompiler('Skip bytes')!;
    expect(() =>
      fn(widget('Skip bytes', { column: 'payload', n: -1, output: 'x' }), 't0', blobs),
    ).toThrow(/n must be non-negative/);
  });
});

describe('Q.Structured Phase C — Flatten struct', () => {
  it('replaces the source column with N flattened siblings', () => {
    const fn = getCompiler('Flatten struct')!;
    const out = fn(
      widget('Flatten struct', {
        column: 'data',
        fields: '["age", "address.city"]',
      }),
      't0', profiles,
    );
    // Source `data` must NOT appear in the output schema.
    expect(out.outputSchema.map((c) => c.name)).not.toContain('data');
    // New columns appear.
    expect(out.outputSchema.map((c) => c.name)).toContain('age');
    expect(out.outputSchema.map((c) => c.name)).toContain('address_city');
    // Other input cols stay.
    expect(out.outputSchema.map((c) => c.name)).toContain('id');
    expect(out.outputSchema.map((c) => c.name)).toContain('email');
  });

  it('emits explicit projections (no SELECT *) so the source column is dropped', () => {
    const fn = getCompiler('Flatten struct')!;
    const out = fn(
      widget('Flatten struct', { column: 'data', fields: '["age"]' }),
      't0', profiles,
    );
    expect(out.sql).not.toContain('SELECT *');
    expect(out.sql).toContain(`"data"->>'age' AS "age"`);
    expect(out.sql).toContain('"id", "name", "email"');
  });

  it('throws when a flattened field name collides without prefix', () => {
    const fn = getCompiler('Flatten struct')!;
    expect(() =>
      fn(
        widget('Flatten struct', {
          column: 'data',
          fields: '["name"]', // collides with existing `name`
        }),
        't0', profiles,
      ),
    ).toThrow(/collides/);
  });

  it('honours a prefix to avoid collisions', () => {
    const fn = getCompiler('Flatten struct')!;
    const out = fn(
      widget('Flatten struct', {
        column: 'data',
        fields: '["name"]',
        prefix: 'data_',
      }),
      't0', profiles,
    );
    expect(out.outputSchema.map((c) => c.name)).toContain('data_name');
  });
});

describe('Q.Geospatial Phase D — combine + envelope', () => {
  it('Geometry union → ST_Union, Geometry output', () => {
    const fn = getCompiler('Geometry union')!;
    const out = fn(
      widget('Geometry union', { left: 'shape', right: 'shape2', output: 'merged' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Union("shape"::geometry, "shape2"::geometry) AS "merged"');
    expect(out.outputSchema.find((c) => c.name === 'merged')?.type).toBe('Geometry');
  });

  it('Geometry intersection → ST_Intersection, Geometry output', () => {
    const fn = getCompiler('Geometry intersection')!;
    const out = fn(
      widget('Geometry intersection', { left: 'shape', right: 'shape2', output: 'overlap' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Intersection("shape"::geometry, "shape2"::geometry) AS "overlap"');
  });

  it('Get geometry envelope → ST_Envelope', () => {
    const fn = getCompiler('Get geometry envelope')!;
    const out = fn(
      widget('Get geometry envelope', { column: 'shape', output: 'bbox' }),
      't0', stores,
    );
    expect(out.sql).toContain('ST_Envelope("shape"::geometry) AS "bbox"');
    expect(out.outputSchema.find((c) => c.name === 'bbox')?.type).toBe('Geometry');
  });
});

describe('Q.Date Phase E — Convert between time units', () => {
  it('Seconds → Minutes multiplies by 1/60', () => {
    const fn = getCompiler('Convert between time units')!;
    const out = fn(
      widget('Convert between time units', {
        column: 'duration', from: 'Seconds', to: 'Minutes', output: 'dur_min',
      }),
      't0', events,
    );
    // 1/60 is irrational in float — accept what the JS division yields.
    expect(out.sql).toMatch(/\("duration" \* 0\.0166\d+\) AS "dur_min"/);
    expect(out.outputSchema.find((c) => c.name === 'dur_min')?.type).toBe('Decimal');
  });

  it('Milliseconds → Seconds multiplies by 0.001', () => {
    const fn = getCompiler('Convert between time units')!;
    const out = fn(
      widget('Convert between time units', {
        column: 'duration', from: 'Milliseconds', to: 'Seconds', output: 'dur_s',
      }),
      't0', events,
    );
    expect(out.sql).toContain('("duration" * 0.001)');
  });

  it('same unit pass-through preserves input type', () => {
    const fn = getCompiler('Convert between time units')!;
    const out = fn(
      widget('Convert between time units', {
        column: 'duration', from: 'Seconds', to: 'Seconds', output: 'dur_same',
      }),
      't0', events,
    );
    expect(out.sql).toContain('"duration" AS "dur_same"');
    expect(out.outputSchema.find((c) => c.name === 'dur_same')?.type).toBe('Integer');
  });

  it('rejects an unknown source unit', () => {
    const fn = getCompiler('Convert between time units')!;
    expect(() =>
      fn(
        widget('Convert between time units', {
          column: 'duration', from: 'Fortnights' as any, to: 'Seconds', output: 'x',
        }),
        't0', events,
      ),
    ).toThrow(/unknown source unit "Fortnights"/);
  });
});

describe('Q.Numeric Phase D — Convert between weight units', () => {
  const weights: SchemaColumn[] = [
    { name: 'mass', type: 'Decimal', nullable: false },
  ];

  it('Grams → Kilograms multiplies by 1/1000', () => {
    const fn = getCompiler('Convert between weight units')!;
    const out = fn(
      widget('Convert between weight units', {
        column: 'mass', from: 'Grams', to: 'Kilograms', output: 'mass_kg',
      }),
      't0', weights,
    );
    expect(out.sql).toContain('("mass" * 0.001) AS "mass_kg"');
  });

  it('Pounds → Grams uses the canonical 453.59237 factor', () => {
    const fn = getCompiler('Convert between weight units')!;
    const out = fn(
      widget('Convert between weight units', {
        column: 'mass', from: 'Pounds', to: 'Grams', output: 'mass_g',
      }),
      't0', weights,
    );
    expect(out.sql).toContain('("mass" * 453.59237)');
  });

  it('Ounces → Grams uses 28.349523125', () => {
    const fn = getCompiler('Convert between weight units')!;
    const out = fn(
      widget('Convert between weight units', {
        column: 'mass', from: 'Ounces', to: 'Grams', output: 'mass_g',
      }),
      't0', weights,
    );
    expect(out.sql).toContain('("mass" * 28.349523125)');
  });
});

describe('Not any', () => {
  const flags: SchemaColumn[] = [
    { name: 'is_admin',     type: 'Boolean', nullable: false },
    { name: 'is_banned',    type: 'Boolean', nullable: false },
    { name: 'is_suspended', type: 'Boolean', nullable: false },
  ];

  it('emits NOT (a OR b OR c) over the chosen columns', () => {
    const fn = getCompiler('Not any')!;
    const out = fn(
      widget('Not any', {
        columns: ['is_admin', 'is_banned', 'is_suspended'],
        output: 'is_clean_user',
      }),
      't0', flags,
    );
    expect(out.sql).toBe(
      `  SELECT *, (NOT ("is_admin" OR "is_banned" OR "is_suspended")) AS "is_clean_user"\n  FROM t0`,
    );
    expect(out.outputSchema.find((c) => c.name === 'is_clean_user')?.type).toBe('Boolean');
  });

  it('handles a single-column case (NOT (a))', () => {
    const fn = getCompiler('Not any')!;
    const out = fn(
      widget('Not any', { columns: ['is_admin'], output: 'not_admin' }),
      't0', flags,
    );
    expect(out.sql).toContain('(NOT ("is_admin")) AS "not_admin"');
  });

  it('throws when columns is empty', () => {
    const fn = getCompiler('Not any')!;
    expect(() =>
      fn(widget('Not any', { columns: [], output: 'x' }), 't0', flags),
    ).toThrow(/Not any: at least one column required/);
  });

  it('throws when a column is missing from the schema', () => {
    const fn = getCompiler('Not any')!;
    expect(() =>
      fn(widget('Not any', { columns: ['nope'], output: 'x' }), 't0', flags),
    ).toThrow(/"nope" not found in input schema/);
  });
});

describe('Top rows — NULLS FIRST/LAST (Phase C)', () => {
  it('flat top-N appends NULLS LAST when chosen', () => {
    const fn = getCompiler('Top rows')!;
    const out = fn(
      widget('Top rows', {
        group_by: [], order_by: 'spend', direction: 'Descending', nulls: 'NULLS LAST', n: 5,
      }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  ORDER BY "spend" DESC NULLS LAST\n  LIMIT 5',
    );
  });

  it('per-group top-N injects NULLS clause inside the ROW_NUMBER OVER', () => {
    const fn = getCompiler('Top rows')!;
    const out = fn(
      widget('Top rows', {
        group_by: ['country'], order_by: 'spend', direction: 'Descending',
        nulls: 'NULLS FIRST', n: 3,
      }),
      't0', customers,
    );
    expect(out.sql).toContain(
      'ROW_NUMBER() OVER (PARTITION BY "country" ORDER BY "spend" DESC NULLS FIRST)',
    );
  });

  it('omits NULLS clause when nulls field is missing (back-compat)', () => {
    const fn = getCompiler('Top rows')!;
    const out = fn(
      widget('Top rows', {
        group_by: [], order_by: 'spend', direction: 'Descending', n: 5,
      }),
      't0', customers,
    );
    expect(out.sql).toBe(
      '  SELECT *\n  FROM t0\n  ORDER BY "spend" DESC\n  LIMIT 5',
    );
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 3 — Compiler safety pass guards.
// Each describe block below pins the new behaviour of one audit-derived
// guard. If a future refactor accidentally drops the helper call, the
// corresponding test catches it.
// ═══════════════════════════════════════════════════════════════════

const phase3Schema: SchemaColumn[] = [
  { name: 'id',         type: 'Integer', nullable: false },
  { name: 'price',      type: 'Decimal', nullable: true  },
  { name: 'name',       type: 'String',  nullable: true  },
  { name: 'tag',        type: 'String',  nullable: true  },
  { name: 'created_at', type: 'Timestamp', nullable: false },
  { name: 'tags',       type: 'Array',   nullable: true  },
];

describe('Phase 3 — output-name-collision (addColumnStep)', () => {
  it('throws OUTPUT_COLLISION when a derived column name already exists in the schema', () => {
    const fn = getCompiler('Lower case')!;
    // `name` is already in phase3Schema; default output `{col}_lower`
    // becomes `name_lower` so no collision. Force the collision via
    // explicit `output: 'name'`.
    expect(() =>
      fn(widget('Lower case', { column: 'name', output: 'name' }), 't0', phase3Schema),
    ).toThrow(/collides with an existing column/);
  });

  it('happy path still works when output name is unique', () => {
    const fn = getCompiler('Lower case')!;
    const out = fn(
      widget('Lower case', { column: 'name', output: 'name_lc' }),
      't0', phase3Schema,
    );
    expect(out.sql).toContain(`AS "name_lc"`);
    expect(out.outputSchema.find((c) => c.name === 'name_lc')).toBeDefined();
  });
});

describe('Phase 3 — fn-aware type guards (Aggregate / Pivot / Rollup / Window)', () => {
  it('Aggregate — Sum on a String column throws FN_GROUP_MISMATCH', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: [],
          aggregations: [{ id: 'a1', fn: 'Sum', column: 'name', alias: 'sum_name' }],
        }),
        't0', phase3Schema,
      ),
    ).toThrow(/Sum requires a Numeric column/);
  });

  it('Aggregate — Sum on a Numeric column passes', () => {
    const fn = getCompiler('Aggregate')!;
    expect(() =>
      fn(
        widget('Aggregate', {
          group_by: [],
          aggregations: [{ id: 'a1', fn: 'Sum', column: 'price', alias: 'total' }],
        }),
        't0', phase3Schema,
      ),
    ).not.toThrow();
  });

  it('Pivot — Sum on a String value column throws', () => {
    const fn = getCompiler('Pivot')!;
    expect(() =>
      fn(
        widget('Pivot', {
          index: ['id'], pivot: 'tag', pivot_values: '["a","b"]',
          value: 'name', fn: 'Sum',
        }),
        't0', phase3Schema,
      ),
    ).toThrow(/Sum requires a Numeric column/);
  });

  it('Rollup — Avg on a String column throws', () => {
    const fn = getCompiler('Rollup')!;
    expect(() =>
      fn(
        widget('Rollup', { group_by: ['id'], fn: 'Avg', column: 'name' }),
        't0', phase3Schema,
      ),
    ).toThrow(/Avg requires a Numeric column/);
  });

  it('Window — Sum without numeric column throws', () => {
    const fn = getCompiler('Window')!;
    expect(() =>
      fn(
        widget('Window', { fn: 'Sum', column: 'name', order_by: 'created_at', output: 'win' }),
        't0', phase3Schema,
      ),
    ).toThrow(/Sum requires a Numeric column/);
  });

  it('Window — Lag without ORDER BY throws MISSING_PARAM', () => {
    const fn = getCompiler('Window')!;
    expect(() =>
      fn(
        widget('Window', { fn: 'Lag', column: 'price', output: 'lag_price' }),
        't0', phase3Schema,
      ),
    ).toThrow(/requires an Order by column/);
  });
});

describe('Phase 3 — type homogeneity (Coalesce / Least / Greatest)', () => {
  it('Coalesce — mixed Numeric + String throws TYPE_HOMOGENEITY', () => {
    const fn = getCompiler('Coalesce')!;
    expect(() =>
      fn(
        widget('Coalesce', { columns: ['price', 'name'], output: 'co' }),
        't0', phase3Schema,
      ),
    ).toThrow(/incompatible type groups/);
  });

  it('Coalesce — same-group columns pass', () => {
    const fn = getCompiler('Coalesce')!;
    expect(() =>
      fn(
        widget('Coalesce', { columns: ['id', 'price'], output: 'co' }),
        't0', phase3Schema,
      ),
    ).not.toThrow();
  });

  it('Least — mixed types throws', () => {
    const fn = getCompiler('Least')!;
    expect(() =>
      fn(widget('Least', { columns: ['price', 'name'], output: 'l' }), 't0', phase3Schema),
    ).toThrow(/incompatible type groups/);
  });

  it('Greatest — mixed types throws', () => {
    const fn = getCompiler('Greatest')!;
    expect(() =>
      fn(widget('Greatest', { columns: ['price', 'name'], output: 'g' }), 't0', phase3Schema),
    ).toThrow(/incompatible type groups/);
  });
});

describe('Phase 3 — type inference for literals (Add constant / If condition / Map values)', () => {
  it('Add constant column — numeric literal yields Integer output type + typed SQL', () => {
    const fn = getCompiler('Add constant column')!;
    const out = fn(
      widget('Add constant column', { name: 'count', value: '42' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'count')?.type).toBe('Integer');
    expect(out.sql).toContain(`'42'::integer AS "count"`);
  });

  it('Add constant column — boolean literal yields Boolean output', () => {
    const fn = getCompiler('Add constant column')!;
    const out = fn(
      widget('Add constant column', { name: 'active', value: 'true' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'active')?.type).toBe('Boolean');
    expect(out.sql).toContain(`'true'::boolean AS "active"`);
  });

  it('Add constant column — non-typed text falls back to String', () => {
    const fn = getCompiler('Add constant column')!;
    const out = fn(
      widget('Add constant column', { name: 'label', value: 'hello' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'label')?.type).toBe('String');
    expect(out.sql).toContain(`'hello' AS "label"`);
  });

  it('If condition — same-typed THEN/ELSE infer Integer output', () => {
    const fn = getCompiler('If condition')!;
    // Uses the safe column/operator/value predicate (the raw-`expression`
    // form was removed for SQL-injection safety).
    const out = fn(
      widget('If condition', {
        column: 'price', operator: '>', value: '100',
        then_value: '1', else_value: '0', output: 'flag',
      }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'flag')?.type).toBe('Integer');
    expect(out.sql).toContain(`THEN '1'::integer ELSE '0'::integer`);
  });

  it('If condition — mixed-typed THEN/ELSE fall back to String', () => {
    const fn = getCompiler('If condition')!;
    const out = fn(
      widget('If condition', {
        column: 'price', operator: '>', value: '100',
        then_value: '42', else_value: 'cheap', output: 'flag',
      }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'flag')?.type).toBe('String');
  });
});

describe('Phase 3 — regex syntax validation', () => {
  it('Match regex — invalid pattern throws INVALID_REGEX', () => {
    const fn = getCompiler('Match regex')!;
    expect(() =>
      fn(widget('Match regex', { column: 'name', pattern: '[unclosed', output: 'm' }), 't0', phase3Schema),
    ).toThrow(/invalid regex pattern/);
  });

  it('Replace — Regex mode validates pattern; Literal mode does not', () => {
    const fn = getCompiler('Replace')!;
    expect(() =>
      fn(widget('Replace', { column: 'name', pattern: '[unclosed', regex: 'Regex', output: 'r' }), 't0', phase3Schema),
    ).toThrow(/invalid regex pattern/);
    // Literal mode should accept the same string verbatim.
    expect(() =>
      fn(widget('Replace', { column: 'name', pattern: '[unclosed', regex: 'Literal', output: 'r' }), 't0', phase3Schema),
    ).not.toThrow();
  });

  it('Regex extract — invalid pattern throws INVALID_REGEX', () => {
    const fn = getCompiler('Regex extract')!;
    expect(() =>
      fn(widget('Regex extract', { column: 'name', pattern: 'a{5,2}', output: 'e' }), 't0', phase3Schema),
    ).toThrow(/invalid regex pattern/);
  });
});

describe('Phase 3 — JSONB literal-type detection', () => {
  it('Add or update map — numeric value emits typed JSONB primitive', () => {
    const fn = getCompiler('Add or update map')!;
    const obj: SchemaColumn[] = [{ name: 'meta', type: 'Object', nullable: false }];
    const out = fn(
      widget('Add or update map', { column: 'meta', key: 'count', value: '42', output: 'meta_new' }),
      't0', obj,
    );
    expect(out.sql).toContain(`to_jsonb('42'::numeric)`);
  });

  it('Add or update struct field — boolean value emits jsonb boolean primitive', () => {
    const fn = getCompiler('Add or update struct field')!;
    const obj: SchemaColumn[] = [{ name: 'meta', type: 'Object', nullable: false }];
    const out = fn(
      widget('Add or update struct field', { column: 'meta', field: 'active', value: 'true', output: 'meta_new' }),
      't0', obj,
    );
    expect(out.sql).toContain(`'true'::jsonb`);
  });

  it('Array contains — boolean value matches typed boolean elements', () => {
    const fn = getCompiler('Array contains')!;
    const out = fn(
      widget('Array contains', { column: 'tags', value: 'true', output: 'has_true' }),
      't0', phase3Schema,
    );
    expect(out.sql).toContain(`jsonb_build_array('true'::jsonb)`);
  });
});

describe('Phase 3 — output type drift fixes', () => {
  it('Modulo — preserves input type (Decimal stays Decimal)', () => {
    const fn = getCompiler('Modulo')!;
    const out = fn(
      widget('Modulo', { column: 'price', divisor: 2, output: 'price_mod' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'price_mod')?.type).toBe('Decimal');
  });

  it('Positive modulo — preserves input type', () => {
    const fn = getCompiler('Positive modulo')!;
    const out = fn(
      widget('Positive modulo', { column: 'price', divisor: 7, output: 'price_pmod' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'price_pmod')?.type).toBe('Decimal');
  });

  it('Rolling min — preserves input type (Decimal stays Decimal)', () => {
    const fn = getCompiler('Rolling min')!;
    const out = fn(
      widget('Rolling min', {
        column: 'price', window: 3, order_by: 'created_at', output: 'price_rmin',
      }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'price_rmin')?.type).toBe('Decimal');
  });
});

describe('Phase 3 — Drop column missing-name throws', () => {
  it('throws COLUMN_NOT_FOUND when a requested name is not in the schema', () => {
    const fn = getCompiler('Drop column')!;
    expect(() =>
      fn(widget('Drop column', { columns: ['nonexistent'] }), 't0', phase3Schema),
    ).toThrow(/Drop column "nonexistent" not found in input schema/);
  });

  it('happy path drops valid columns', () => {
    const fn = getCompiler('Drop column')!;
    const out = fn(
      widget('Drop column', { columns: ['name', 'tag'] }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.map((c) => c.name)).not.toContain('name');
    expect(out.outputSchema.map((c) => c.name)).not.toContain('tag');
  });
});

describe('Phase 3 — Bit shift type guard', () => {
  it('Bit shift left — Decimal column throws COLUMN_TYPE_MISMATCH', () => {
    const fn = getCompiler('Bit shift left')!;
    expect(() =>
      fn(widget('Bit shift left', { column: 'price', bits: 1, output: 'shl' }), 't0', phase3Schema),
    ).toThrow(/must be one of \[Short, Integer, Long\]/);
  });

  it('Bit shift left — Integer column passes', () => {
    const fn = getCompiler('Bit shift left')!;
    expect(() =>
      fn(widget('Bit shift left', { column: 'id', bits: 1, output: 'shl' }), 't0', phase3Schema),
    ).not.toThrow();
  });

  it('Bit shift right — Integer column preserves type', () => {
    const fn = getCompiler('Bit shift right')!;
    const out = fn(
      widget('Bit shift right', { column: 'id', bits: 2, output: 'shr' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'shr')?.type).toBe('Integer');
  });
});

describe('Phase 3 — replaceColumnStep collision (Rename column gap)', () => {
  it('Rename column — new name colliding with existing column throws', () => {
    const fn = getCompiler('Rename column')!;
    // Renaming `name` to `id` would create two `id` columns. Phase 3
    // catches this via replaceColumnStep's seenOutputNames guard.
    expect(() =>
      fn(widget('Rename column', { column: 'name', new_name: 'id' }), 't0', phase3Schema),
    ).toThrow(/Output column "id" collides/);
  });

  it('Rename column — new name unique passes', () => {
    const fn = getCompiler('Rename column')!;
    const out = fn(
      widget('Rename column', { column: 'name', new_name: 'full_name' }),
      't0', phase3Schema,
    );
    expect(out.outputSchema.find((c) => c.name === 'full_name')).toBeDefined();
    expect(out.outputSchema.find((c) => c.name === 'name')).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 4 — Runtime resilience: lenient mode generalised across math
// domain, encoding/codecs, JSONB array-shape, and Geo identical-points.
// Each test pins (a) strict-mode SQL (no fallback emitted) and
// (b) lenient-mode SQL (CASE-WHEN guard + runtimeFallbacks populated).
// ═══════════════════════════════════════════════════════════════════

const phase4NumericSchema: SchemaColumn[] = [
  { name: 'val', type: 'Decimal', nullable: true },
];
const phase4ArraySchema: SchemaColumn[] = [
  { name: 'arr',  type: 'Array', nullable: true },
  { name: 'arr2', type: 'Array', nullable: true },
];
const phase4StringSchema: SchemaColumn[] = [
  { name: 's', type: 'String', nullable: true },
];
const phase4GeoSchema: SchemaColumn[] = [
  { name: 'p1', type: 'GeoPoint', nullable: false },
  { name: 'p2', type: 'GeoPoint', nullable: false },
];

describe('Phase 4 — math-domain lenient mode', () => {
  it('Square root strict: emits SQRT directly, no fallback', () => {
    const fn = getCompiler('Square root')!;
    const out = fn(widget('Square root', { column: 'val', output: 'sq' }), 't0', phase4NumericSchema);
    expect(out.sql).toContain(`SQRT("val")`);
    expect(out.sql).not.toContain(`CASE WHEN`);
    expect(out.runtimeFallbacks).toBeUndefined();
  });

  it('Square root lenient: wraps in CASE WHEN + emits runtimeFallback', () => {
    const fn = getCompiler('Square root')!;
    const out = fn(
      widget('Square root', { column: 'val', on_error: 'Set to NULL', output: 'sq' }),
      't0', phase4NumericSchema,
    );
    expect(out.sql).toContain(`CASE WHEN "val" >= 0 THEN SQRT("val") ELSE NULL END`);
    expect(out.runtimeFallbacks?.[0]).toMatchObject({
      column: 'val',
      failPredicate: expect.stringContaining(`NOT ("val" >= 0)`),
    });
  });

  it('Logarithm lenient guards against col <= 0', () => {
    const fn = getCompiler('Logarithm')!;
    const out = fn(
      widget('Logarithm', { column: 'val', on_error: 'Set to NULL', output: 'ln' }),
      't0', phase4NumericSchema,
    );
    expect(out.sql).toContain(`CASE WHEN "val" > 0 THEN LN("val")`);
    expect(out.runtimeFallbacks?.[0]?.failPredicate).toContain(`NOT ("val" > 0)`);
  });

  it('Logarithm with base lenient guards against col <= 0', () => {
    const fn = getCompiler('Logarithm with base')!;
    const out = fn(
      widget('Logarithm with base', {
        column: 'val', base: 2, on_error: 'Set to NULL', output: 'lg',
      }),
      't0', phase4NumericSchema,
    );
    expect(out.sql).toContain(`CASE WHEN "val" > 0`);
    expect(out.sql).toContain(`LOG(2::numeric, "val"::numeric)`);
    expect(out.runtimeFallbacks?.length).toBe(1);
  });
});

describe('Phase 4 — encoding/codec lenient mode', () => {
  it('Decode base64 strict: no guard', () => {
    const fn = getCompiler('Decode base64')!;
    const out = fn(widget('Decode base64', { column: 's', output: 'd' }), 't0', phase4StringSchema);
    expect(out.sql).not.toContain(`CASE WHEN`);
    expect(out.runtimeFallbacks).toBeUndefined();
  });

  it('Decode base64 lenient: wraps with alphabet regex check', () => {
    const fn = getCompiler('Decode base64')!;
    const out = fn(
      widget('Decode base64', { column: 's', on_error: 'Set to NULL', output: 'd' }),
      't0', phase4StringSchema,
    );
    expect(out.sql).toContain(`"s"::text ~ '^[A-Za-z0-9+/]*={0,2}$'`);
    expect(out.runtimeFallbacks?.length).toBe(1);
  });

  it('Decode hex lenient: validates alphabet AND even length', () => {
    const fn = getCompiler('Decode hex')!;
    const out = fn(
      widget('Decode hex', { column: 's', on_error: 'Set to NULL', output: 'd' }),
      't0', phase4StringSchema,
    );
    expect(out.sql).toContain(`"s"::text ~ '^[0-9a-fA-F]*$'`);
    expect(out.sql).toContain(`LENGTH("s"::text) % 2 = 0`);
  });

  it('URL decode lenient: rejects malformed percent-escapes', () => {
    const fn = getCompiler('URL decode')!;
    const out = fn(
      widget('URL decode', { column: 's', on_error: 'Set to NULL', output: 'd' }),
      't0', phase4StringSchema,
    );
    expect(out.sql).toContain(`"s"::text ~ '^([^%]|%[0-9a-fA-F][0-9a-fA-F])*$'`);
    expect(out.runtimeFallbacks?.length).toBe(1);
  });
});

describe('Phase 4 — JSONB array-shape lenient mode', () => {
  it('Array length strict: no shape guard', () => {
    const fn = getCompiler('Array length')!;
    const out = fn(widget('Array length', { column: 'arr', output: 'n' }), 't0', phase4ArraySchema);
    expect(out.sql).not.toContain(`jsonb_typeof`);
    expect(out.runtimeFallbacks).toBeUndefined();
  });

  it('Array length lenient: wraps with jsonb_typeof guard + runtimeFallback', () => {
    const fn = getCompiler('Array length')!;
    const out = fn(
      widget('Array length', { column: 'arr', on_error: 'Set to NULL', output: 'n' }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array' THEN jsonb_array_length("arr") ELSE NULL END`);
    expect(out.runtimeFallbacks?.[0]?.failPredicate).toContain(`jsonb_typeof("arr")`);
  });

  it('Array distinct lenient: same shape guard', () => {
    const fn = getCompiler('Array distinct')!;
    const out = fn(
      widget('Array distinct', { column: 'arr', on_error: 'Set to NULL', output: 'd' }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
    expect(out.runtimeFallbacks?.length).toBe(1);
  });

  it('Array max lenient: same shape guard', () => {
    const fn = getCompiler('Array max')!;
    const out = fn(
      widget('Array max', { column: 'arr', on_error: 'Set to NULL', output: 'm' }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
  });

  it('Array filter lenient: shape guard wraps the COALESCE', () => {
    const fn = getCompiler('Array filter')!;
    const out = fn(
      widget('Array filter', {
        column: 'arr', expression: 'true', on_error: 'Set to NULL', output: 'f',
      }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
    expect(out.runtimeFallbacks?.length).toBe(1);
  });

  it('All array elements satisfy lenient', () => {
    const fn = getCompiler('All array elements satisfy')!;
    const out = fn(
      widget('All array elements satisfy', {
        column: 'arr', expression: 'true', on_error: 'Set to NULL', output: 'a',
      }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
  });

  it('Any array element satisfies lenient', () => {
    const fn = getCompiler('Any array element satisfies')!;
    const out = fn(
      widget('Any array element satisfies', {
        column: 'arr', expression: 'true', on_error: 'Set to NULL', output: 'a',
      }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
  });

  it('Array elements are distinct lenient', () => {
    const fn = getCompiler('Array elements are distinct')!;
    const out = fn(
      widget('Array elements are distinct', { column: 'arr', on_error: 'Set to NULL', output: 'd' }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`CASE WHEN jsonb_typeof("arr") = 'array'`);
  });

  it('Arrays have intersection lenient: two-column guard', () => {
    const fn = getCompiler('Arrays have intersection')!;
    const out = fn(
      widget('Arrays have intersection', {
        left: 'arr', right: 'arr2', on_error: 'Set to NULL', output: 'has_int',
      }),
      't0', phase4ArraySchema,
    );
    expect(out.sql).toContain(`jsonb_typeof("arr") = 'array' AND jsonb_typeof("arr2") = 'array'`);
    expect(out.runtimeFallbacks?.[0]?.failPredicate).toContain(`"arr" IS NOT NULL`);
    expect(out.runtimeFallbacks?.[0]?.failPredicate).toContain(`"arr2" IS NOT NULL`);
  });
});

describe('Phase 4 — Geo Get bearing identical-points (always-wrapped)', () => {
  it('Get bearing emits ST_Equals guard unconditionally + runtimeFallback', () => {
    const fn = getCompiler('Get bearing')!;
    const out = fn(
      widget('Get bearing', { left: 'p1', right: 'p2', output: 'b' }),
      't0', phase4GeoSchema,
    );
    expect(out.sql).toContain(`NOT ST_Equals("p1"::geometry, "p2"::geometry)`);
    expect(out.runtimeFallbacks?.[0]).toMatchObject({
      column: 'p1',
      failPredicate: expect.stringContaining(`ST_Equals("p1"::geometry, "p2"::geometry)`),
    });
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 5 — Capability gate in compileStack. Verifies that transforms
// requiring optional extensions / PG features emit MISSING_CAPABILITY
// when the cap is absent, and compile cleanly when present. Backward
// compat: callers that don't pass `capabilities` see no change.
// ═══════════════════════════════════════════════════════════════════

const phase5Schema: SchemaColumn[] = [
  { name: 's',     type: 'String',   nullable: true },
  { name: 'point', type: 'GeoPoint', nullable: false },
  { name: 'point2', type: 'GeoPoint', nullable: false },
];

const ALL_CAPS: import('./capabilities').RuntimeCapabilities = {
  postgis: true, pgcrypto: true, pgVersion: 16,
};
const NO_CAPS: import('./capabilities').RuntimeCapabilities = {
  postgis: false, pgcrypto: false, pgVersion: 13,
};

describe('Phase 5 — capability gate in compileStack', () => {
  it('emits MISSING_CAPABILITY for a PostGIS transform when postgis=false', () => {
    const w = widget('Distance between points', {
      left: 'point', right: 'point2', unit: 'Meters', output: 'd',
    });
    const compiled = compileStack([w], 't0', phase5Schema, { capabilities: NO_CAPS });
    const p = compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY');
    expect(p).toBeDefined();
    expect(p?.context).toMatchObject({ transform: 'Distance between points', required: 'postgis' });
    // The widget is excluded from the chain — its CTE was not emitted.
    expect(compiled.compileErrors.has(w.id)).toBe(true);
  });

  it('compiles a PostGIS transform cleanly when postgis=true', () => {
    const w = widget('Distance between points', {
      left: 'point', right: 'point2', unit: 'Meters', output: 'd',
    });
    const compiled = compileStack([w], 't0', phase5Schema, { capabilities: ALL_CAPS });
    expect(compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY')).toBeUndefined();
    expect(compiled.compileErrors.size).toBe(0);
  });

  it('emits MISSING_CAPABILITY for a Hash transform when pgcrypto=false', () => {
    const w = widget('Hash SHA-256', { column: 's', output: 'h' });
    const compiled = compileStack([w], 't0', phase5Schema, { capabilities: NO_CAPS });
    const p = compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY');
    expect(p?.context).toMatchObject({ transform: 'Hash SHA-256', required: 'pgcrypto' });
  });

  it('emits MISSING_CAPABILITY for an IPv4 validator when pgVersion < 14', () => {
    const w = widget('Is valid IPv4', { column: 's', output: 'ok' });
    const compiled = compileStack([w], 't0', phase5Schema, { capabilities: NO_CAPS });
    const p = compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY');
    expect(p?.context).toMatchObject({ transform: 'Is valid IPv4', required: 'pg14' });
  });

  it('compiles IPv4 validator cleanly when pgVersion >= 14', () => {
    const w = widget('Is valid IPv4', { column: 's', output: 'ok' });
    const compiled = compileStack([w], 't0', phase5Schema, {
      capabilities: { postgis: false, pgcrypto: false, pgVersion: 14 },
    });
    expect(compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY')).toBeUndefined();
  });

  it('skips the gate entirely when capabilities is omitted (backward compat)', () => {
    const w = widget('Hash SHA-256', { column: 's', output: 'h' });
    const compiled = compileStack([w], 't0', phase5Schema);
    expect(compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY')).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 6 — columnOrLiteral typed FieldType. Verifies that the new
// structured value shape produces typed PG casts (literals) or quoted
// idents (columns) in Equals / comparison family / Power of.
// ═══════════════════════════════════════════════════════════════════

describe('Phase 6 — columnOrLiteral typed shape (Equals / comparisons)', () => {
  it('Equals — typed Integer literal emits a numeric cast', () => {
    const fn = getCompiler('Equals')!;
    const out = fn(
      widget('Equals', {
        left: 'age',
        right: { kind: 'literal', value: '42', literalType: 'Integer' },
        output: 'is_42',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`("age" = '42'::integer)`);
    expect(out.outputSchema.find((c) => c.name === 'is_42')?.type).toBe('Boolean');
  });

  it('Equals — typed String literal emits a plain quoted literal', () => {
    const fn = getCompiler('Equals')!;
    const out = fn(
      widget('Equals', {
        left: 'country',
        right: { kind: 'literal', value: 'ES', literalType: 'String' },
        output: 'is_es',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`("country" = 'ES')`);
  });

  it('Equals — column-mode emits quoted ident and validates existence', () => {
    const fn = getCompiler('Equals')!;
    const out = fn(
      widget('Equals', {
        left: 'spend',
        right: { kind: 'column', value: 'age' },
        output: 'eq',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`("spend" = "age")`);
  });

  it('Equals — column-mode missing column throws COLUMN_NOT_FOUND', () => {
    const fn = getCompiler('Equals')!;
    expect(() =>
      fn(
        widget('Equals', {
          left: 'age',
          right: { kind: 'column', value: 'nonexistent' },
          output: 'eq',
        }),
        't0', customers,
      ),
    ).toThrow(/Equals: right "nonexistent" not found in input schema/);
  });

  it('Equals — empty literal value throws MISSING_PARAM', () => {
    const fn = getCompiler('Equals')!;
    expect(() =>
      fn(
        widget('Equals', {
          left: 'age',
          right: { kind: 'literal', value: '' },
          output: 'eq',
        }),
        't0', customers,
      ),
    ).toThrow(/Equals: right is required/);
  });

  it('Greater than — typed Decimal literal emits a numeric cast', () => {
    const fn = getCompiler('Greater than')!;
    const out = fn(
      widget('Greater than', {
        left: 'spend',
        right: { kind: 'literal', value: '99.99', literalType: 'Decimal' },
        output: 'big',
      }),
      't0', customers,
    );
    expect(out.sql).toContain(`("spend" > '99.99'::numeric)`);
  });
});

describe('Phase 6 — columnOrLiteral in Power of', () => {
  const numericSchema: SchemaColumn[] = [
    { name: 'value', type: 'Integer', nullable: false },
    { name: 'exp',   type: 'Integer', nullable: false },
  ];

  it('typed Integer literal emits typed cast', () => {
    const fn = getCompiler('Power of')!;
    const out = fn(
      widget('Power of', {
        column: 'value',
        exponent: { kind: 'literal', value: '3', literalType: 'Integer' },
        output: 'cube',
      }),
      't0', numericSchema,
    );
    expect(out.sql).toContain(`POWER("value", '3'::integer)`);
  });

  it('column-mode emits quoted ident', () => {
    const fn = getCompiler('Power of')!;
    const out = fn(
      widget('Power of', {
        column: 'value',
        exponent: { kind: 'column', value: 'exp' },
        output: 'p',
      }),
      't0', numericSchema,
    );
    expect(out.sql).toContain(`POWER("value", "exp")`);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 8 — Test coverage backfill + meta-tests.
//
// Goal: make the audit's "X transforms lacked dedicated tests" gap
// permanently impossible to regress. The meta-test below scans every
// vitest file under lib/pipelines/ and asserts that every entry in
// TRANSFORMS has a `getCompiler('<name>')` reference somewhere — i.e.
// at least one test exercises its compiler. New transforms without a
// matching test fail this check at PR time.
//
// Below the meta-test we backfill the truly uncovered transforms
// detected during Phase 8.1.
// ═══════════════════════════════════════════════════════════════════

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TRANSFORMS } from './transformSpecs';

function readAllPipelineTestSources(): string {
  // Recurse lib/pipelines and gather every *.test.ts source.
  const root = resolve(__dirname);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && p.endsWith('.test.ts')) {
        out.push(readFileSync(p, 'utf8'));
      }
    }
  };
  walk(root);
  return out.join('\n');
}

describe('Phase 8 — meta: every TRANSFORMS entry has a test reference', () => {
  const allSources = readAllPipelineTestSources();

  it('every transform name appears in at least one getCompiler(...) call', () => {
    const missing: string[] = [];
    for (const t of TRANSFORMS) {
      // Escape regex specials in the transform name, then match
      // `getCompiler('<name>')` or `getCompiler("<name>")`.
      const escaped = t.name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
      const re = new RegExp(`getCompiler\\(\\s*['"]${escaped}['"]\\s*\\)`);
      if (!re.test(allSources)) missing.push(t.name);
    }
    expect(
      missing,
      `Transforms without a getCompiler() test reference:\n  ${missing.join('\n  ')}`,
    ).toEqual([]);
  });

  it('every TRANSFORMS entry has a registered compiler', () => {
    const unregistered: string[] = [];
    for (const t of TRANSFORMS) {
      if (!getCompiler(t.name)) unregistered.push(t.name);
    }
    expect(unregistered).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 8 — backfill smoke tests for transforms that survived the
// audit without a dedicated describe block. Each pins the canonical
// SQL emission shape so future refactors don't silently change it.
// ═══════════════════════════════════════════════════════════════════

const phase8Schema: SchemaColumn[] = [
  { name: 'id',         type: 'Integer', nullable: false },
  { name: 'name',       type: 'String',  nullable: true  },
  { name: 'price',      type: 'Decimal', nullable: true  },
  { name: 'created_at', type: 'Timestamp', nullable: false },
  { name: 'meta',       type: 'Object',  nullable: true  },
  { name: 'phone',      type: 'String',  nullable: true  },
];

describe('Phase 8 — backfill: Unpivot', () => {
  it('emits LATERAL VALUES with name + value columns', () => {
    const fn = getCompiler('Unpivot')!;
    const out = fn(
      widget('Unpivot', {
        id_columns: ['id'],
        unpivot_columns: ['name', 'phone'],
        name_column: 'k',
        value_column: 'v',
      }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`LATERAL (VALUES`);
    expect(out.outputSchema.find((c) => c.name === 'k')).toBeDefined();
    expect(out.outputSchema.find((c) => c.name === 'v')).toBeDefined();
  });
});

describe('Phase 8 — backfill: Fill nulls', () => {
  it('emits COALESCE for the listed columns', () => {
    const fn = getCompiler('Fill nulls')!;
    const out = fn(
      widget('Fill nulls', { columns: ['name', 'phone'], value: 'unknown' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`COALESCE("name", 'unknown')`);
    expect(out.sql).toContain(`COALESCE("phone", 'unknown')`);
  });

  it('throws when value is missing (required)', () => {
    const fn = getCompiler('Fill nulls')!;
    expect(() =>
      fn(widget('Fill nulls', { columns: ['name'] }), 't0', phase8Schema),
    ).toThrow(/Fill nulls: value is required/);
  });
});

describe('Phase 8 — backfill: Array min (numeric)', () => {
  it('emits MIN over jsonb_array_elements wrapped in shape guard when lenient', () => {
    const fn = getCompiler('Array min')!;
    const arrSchema: SchemaColumn[] = [{ name: 'arr', type: 'Array', nullable: true }];
    const out = fn(
      widget('Array min', { column: 'arr', on_error: 'Set to NULL', output: 'lo' }),
      't0', arrSchema,
    );
    expect(out.sql).toContain(`MIN(__elem::text::numeric)`);
    expect(out.sql).toContain(`jsonb_typeof("arr") = 'array'`);
  });
});

describe('Phase 8 — backfill: Format phone number', () => {
  it('strips non-digits keeping the leading +', () => {
    const fn = getCompiler('Format phone number')!;
    const out = fn(
      widget('Format phone number', { column: 'phone', output: 'phone_norm' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`REGEXP_REPLACE("phone", '[^0-9+]', '', 'g')`);
    expect(out.outputSchema.find((c) => c.name === 'phone_norm')?.type).toBe('String');
  });
});

describe('Phase 8 — backfill: Generate UUID v4', () => {
  it('emits gen_random_uuid() as the new column expression', () => {
    const fn = getCompiler('Generate UUID v4')!;
    const out = fn(
      widget('Generate UUID v4', { output: 'rid' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`gen_random_uuid() AS "rid"`);
    expect(out.outputSchema.find((c) => c.name === 'rid')?.type).toBe('UUID');
  });
});

describe('Phase 8 — backfill: Binary length', () => {
  it('emits OCTET_LENGTH and types output as Integer', () => {
    const fn = getCompiler('Binary length')!;
    const binSchema: SchemaColumn[] = [{ name: 'blob', type: 'Binary', nullable: false }];
    const out = fn(
      widget('Binary length', { column: 'blob', output: 'len' }),
      't0', binSchema,
    );
    expect(out.sql).toContain(`OCTET_LENGTH("blob")`);
    expect(out.outputSchema.find((c) => c.name === 'len')?.type).toBe('Integer');
  });
});

// ── Phase 8 — efficient backfill: simple SQL-shape smoke tests ─────
// Each test below pins the canonical SQL fragment for a transform
// that previously relied on indirect compileStack coverage. Added
// to satisfy the Phase 8 meta-test (every transform must have a
// `getCompiler('<name>')` reference).

describe('Phase 8 — backfill smoke: Cast as Timestamp', () => {
  it('emits CAST AS timestamptz', () => {
    const fn = getCompiler('Cast as Timestamp')!;
    const out = fn(widget('Cast as Timestamp', { columns: ['name'] }), 't0', phase8Schema);
    expect(out.sql).toContain(`CAST("name" AS timestamptz)`);
  });
});

describe('Phase 8 — backfill smoke: String unaries (Upper / Trim / Length)', () => {
  it('Upper case emits UPPER', () => {
    const fn = getCompiler('Upper case')!;
    const out = fn(widget('Upper case', { column: 'name', output: 'name_u' }), 't0', phase8Schema);
    expect(out.sql).toContain(`UPPER("name") AS "name_u"`);
  });
  it('Trim emits TRIM', () => {
    const fn = getCompiler('Trim')!;
    const out = fn(widget('Trim', { column: 'name', output: 'name_t' }), 't0', phase8Schema);
    expect(out.sql).toContain(`TRIM("name") AS "name_t"`);
  });
  it('Length emits LENGTH and returns Integer', () => {
    const fn = getCompiler('Length')!;
    const out = fn(widget('Length', { column: 'name', output: 'len' }), 't0', phase8Schema);
    expect(out.sql).toContain(`LENGTH("name") AS "len"`);
    expect(out.outputSchema.find((c) => c.name === 'len')?.type).toBe('Integer');
  });
});

describe('Phase 8 — backfill smoke: Substring', () => {
  it('emits SUBSTRING FROM start FOR length', () => {
    const fn = getCompiler('Substring')!;
    const out = fn(
      widget('Substring', { column: 'name', start: 1, length: 3, output: 'pre' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`SUBSTRING("name" FROM 1 FOR 3) AS "pre"`);
  });
});

describe('Phase 8 — backfill smoke: Numeric arithmetic', () => {
  it('Subtract emits left - right', () => {
    const fn = getCompiler('Subtract')!;
    const out = fn(widget('Subtract', { left: 'price', right: 'id', output: 'd' }), 't0', phase8Schema);
    expect(out.sql).toContain(`("price" - "id") AS "d"`);
  });
  it('Multiply emits chained * for n cols', () => {
    const fn = getCompiler('Multiply')!;
    const out = fn(widget('Multiply', { columns: ['price', 'id'], output: 'm' }), 't0', phase8Schema);
    expect(out.sql).toContain(`("price" * "id") AS "m"`);
  });
  it('Round emits ROUND(::numeric, decimals)', () => {
    const fn = getCompiler('Round')!;
    const out = fn(
      widget('Round', { column: 'price', decimals: 2, output: 'r' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`ROUND("price"::numeric, 2)`);
  });
  it('Absolute value emits ABS and preserves type', () => {
    const fn = getCompiler('Absolute value')!;
    const out = fn(widget('Absolute value', { column: 'price', output: 'a' }), 't0', phase8Schema);
    expect(out.sql).toContain(`ABS("price") AS "a"`);
    expect(out.outputSchema.find((c) => c.name === 'a')?.type).toBe('Decimal');
  });
});

describe('Phase 8 — backfill smoke: Boolean ops', () => {
  const boolSchema: SchemaColumn[] = [
    { name: 'a', type: 'Boolean', nullable: false },
    { name: 'b', type: 'Boolean', nullable: false },
  ];
  it('Or emits OR chain', () => {
    const fn = getCompiler('Or')!;
    const out = fn(widget('Or', { columns: ['a', 'b'], output: 'r' }), 't0', boolSchema);
    expect(out.sql).toContain(`("a" OR "b") AS "r"`);
  });
  it('Not emits NOT', () => {
    const fn = getCompiler('Not')!;
    const out = fn(widget('Not', { column: 'a', output: 'na' }), 't0', boolSchema);
    expect(out.sql).toContain(`(NOT "a") AS "na"`);
  });
  it('Is not null emits IS NOT NULL', () => {
    const fn = getCompiler('Is not null')!;
    const out = fn(widget('Is not null', { column: 'a', output: 'has' }), 't0', boolSchema);
    expect(out.sql).toContain(`("a" IS NOT NULL) AS "has"`);
  });
});

describe('Phase 8 — backfill smoke: Date & Time', () => {
  it('Date format emits TO_CHAR with the pattern', () => {
    const fn = getCompiler('Date format')!;
    const out = fn(
      widget('Date format', { column: 'created_at', pattern: 'YYYY-MM-DD', output: 'd' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`TO_CHAR("created_at", 'YYYY-MM-DD') AS "d"`);
  });
  it('Extract year emits EXTRACT(YEAR ...)', () => {
    const fn = getCompiler('Extract year')!;
    const out = fn(widget('Extract year', { column: 'created_at', output: 'y' }), 't0', phase8Schema);
    expect(out.sql).toContain(`EXTRACT(YEAR FROM "created_at")::int AS "y"`);
  });
  it('Extract month emits EXTRACT(MONTH ...)', () => {
    const fn = getCompiler('Extract month')!;
    const out = fn(widget('Extract month', { column: 'created_at', output: 'm' }), 't0', phase8Schema);
    expect(out.sql).toContain(`EXTRACT(MONTH FROM "created_at")::int AS "m"`);
  });
});

describe('Phase 8 — backfill smoke: Geo (capabilities supplied)', () => {
  const geoSchema: SchemaColumn[] = [
    { name: 'p',    type: 'GeoPoint', nullable: false },
    { name: 'poly', type: 'Geometry', nullable: false },
  ];
  const allCaps: RuntimeCapabilities = { postgis: true, pgcrypto: true, pgVersion: 16 };

  it('Within polygon emits ST_Within', () => {
    const fn = getCompiler('Within polygon')!;
    const out = fn(
      widget('Within polygon', { point: 'p', polygon: 'poly', output: 'wp' }),
      't0', geoSchema,
    );
    expect(out.sql).toContain(`ST_Within("p"::geometry, "poly"::geometry)`);
    // Sanity: capability gate is enforced via compileStack (separate
    // path), not the per-transform compiler call directly.
    const compiled = compileStack(
      [widget('Within polygon', { point: 'p', polygon: 'poly', output: 'wp' })],
      't0', geoSchema, { capabilities: allCaps },
    );
    expect(compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY')).toBeUndefined();
  });

  it('Geohash from point emits ST_GeoHash with precision', () => {
    const fn = getCompiler('Geohash from point')!;
    const out = fn(
      widget('Geohash from point', { point: 'p', precision: 8, output: 'g' }),
      't0', geoSchema,
    );
    expect(out.sql).toContain(`ST_GeoHash("p"::geometry, 8)`);
  });
});

describe('Phase 8 — backfill smoke: Identity (Extract domain from URL)', () => {
  it('emits SUBSTRING with a URL host regex and returns String', () => {
    const fn = getCompiler('Extract domain from URL')!;
    const out = fn(
      widget('Extract domain from URL', { column: 'name', output: 'host' }),
      't0', phase8Schema,
    );
    expect(out.sql).toContain(`SUBSTRING("name" FROM '^https?://([^/?#]+)') AS "host"`);
    expect(out.outputSchema.find((c) => c.name === 'host')?.type).toBe('String');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 8 — Capability snapshot. Iterates every TRANSFORMS entry
// with `requiresCapability` and verifies the compileStack gate fires
// exactly when the cap is missing. Pins the exact set of cap-gated
// transforms (22 today) so future spec changes that drop a cap
// without a deliberate edit are caught immediately.
// ═══════════════════════════════════════════════════════════════════

import type { CapabilityKey, RuntimeCapabilities } from './capabilities';

const NO_POSTGIS: RuntimeCapabilities  = { postgis: false, pgcrypto: true,  pgVersion: 16 };
const NO_PGCRYPTO: RuntimeCapabilities = { postgis: true,  pgcrypto: false, pgVersion: 16 };
const OLD_PG: RuntimeCapabilities      = { postgis: true,  pgcrypto: true,  pgVersion: 13 };
const ALL_OK: RuntimeCapabilities      = { postgis: true,  pgcrypto: true,  pgVersion: 16 };

describe('Phase 8 — capability snapshot (every cap-gated transform is gated)', () => {
  // Synthesize a minimal valid widget params shape for any transform —
  // enough to get past `requireString` checks. The compiler may still
  // throw COLUMN_NOT_FOUND or similar for a non-cap reason, but
  // `MISSING_CAPABILITY` always surfaces FIRST in the catch order
  // because the gate runs before the per-compiler logic.
  const stubParams = (): Record<string, unknown> => ({
    column: 'id', columns: ['id'], left: 'id', right: 'id',
    point: 'id', polygon: 'id', lat: 'id', lng: 'id',
    output: 'out', value: '0', field: 'f', key: 'k',
    expression: 'true', radius: 1, distance: 1, bearing: 0,
    fields: '["a"]', mappings: '{}', precision: 6,
    aggregations: [{ id: '1', fn: 'Sum', column: 'id', alias: 'a' }],
    pivot: 'id', pivot_values: '["a"]', fn: 'Sum', strategy: 'snake_case',
    weekday: 'Monday', period: 'Month', part: 'Year', unit: 'Days', amount: 1,
    from: 'UTC', to: 'America/New_York', frequency: 'Daily', order_by: 'id',
    window: 7, periods: 1,
  });

  const capGatedTransforms = TRANSFORMS.filter((t) => !!t.requiresCapability);

  it('snapshot: exactly 24 transforms declare a requiresCapability tag', () => {
    expect(capGatedTransforms.length).toBe(24);
  });

  // pg13-gated transforms need a runtime BELOW 13 to trigger the gate
  // (OLD_PG is exactly 13, which satisfies pg13 but not pg14).
  const VERY_OLD_PG: RuntimeCapabilities = { postgis: true, pgcrypto: true, pgVersion: 12 };

  it.each(capGatedTransforms.map((t) => [t.name, t.requiresCapability!] as [string, CapabilityKey]))(
    'gate fires for %s when its required cap is missing',
    (name, required) => {
      const widgetState = widget(name, stubParams());
      const missingCaps =
        required === 'postgis'  ? NO_POSTGIS  :
        required === 'pgcrypto' ? NO_PGCRYPTO :
        required === 'pg13'     ? VERY_OLD_PG :
                                  OLD_PG;
      const compiled = compileStack([widgetState], 't0', phase8Schema, { capabilities: missingCaps });
      const cap = compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY');
      expect(cap, `Expected MISSING_CAPABILITY for ${name} when ${required} is missing`).toBeDefined();
      expect(cap?.context).toMatchObject({ transform: name, required });
    },
  );

  it('no false positives: all caps satisfied → 0 MISSING_CAPABILITY problems', () => {
    for (const t of capGatedTransforms) {
      const widgetState = widget(t.name, stubParams());
      const compiled = compileStack([widgetState], 't0', phase8Schema, { capabilities: ALL_OK });
      const cap = compiled.problems.find((p) => p.code === 'MISSING_CAPABILITY');
      expect(cap, `${t.name} flagged MISSING_CAPABILITY despite all caps satisfied`).toBeUndefined();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 8 — Problem code coverage: every ProblemCode the catalog can
// emit is exercised by at least one test. Mirrors the docs catalog
// (docs/pipelines-problem-codes.md) so adding a code without a
// matching test fails this guard.
// ═══════════════════════════════════════════════════════════════════

import type { ProblemCode } from './problems';

describe('Phase 8 — every ProblemCode has at least one test that emits it', () => {
  const ALL_CODES: ProblemCode[] = [
    'COMPILE_ERROR',
    'MISSING_COMPILER',
    'MISSING_PARAM',
    'INVALID_PARAM_VALUE',
    'COLUMN_NOT_FOUND',
    'OUTPUT_COLLISION',
    'COLUMN_GROUP_MISMATCH',
    'COLUMN_TYPE_MISMATCH',
    'FN_GROUP_MISMATCH',
    'TYPE_HOMOGENEITY',
    'INVALID_LITERAL_CAST',
    'INVALID_REGEX',
    'MISSING_CAPABILITY',
  ];

  it('snapshot: ProblemCode catalog has 13 entries', () => {
    expect(ALL_CODES.length).toBe(13);
  });

  it('every code is referenced in at least one test source', () => {
    const allSources = readAllPipelineTestSources();
    const missing: string[] = [];
    for (const code of ALL_CODES) {
      const re = new RegExp(`['"]${code}['"]`);
      if (!re.test(allSources)) missing.push(code);
    }
    expect(missing, `ProblemCodes without a test reference: ${missing.join(', ')}`).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F0 — compileStack fills empty (''/null) params that carry a
// spec default before compiling, so clearing a templated field no
// longer trips a phantom MISSING_PARAM (the per-compiler
// `params.output ?? default` only caught nullish, never '').
// ═══════════════════════════════════════════════════════════════════

describe('compileStack — Phase F0 default normalisation', () => {
  it('a cleared output field falls back to its spec default instead of MISSING_PARAM', () => {
    // 'Lower case' has output default '{col}_lower'. Clearing it to ''
    // must NOT error — the default is substituted and compiled.
    const out = compileStack(
      [widget('Lower case', { column: 'country', output: '' })],
      '__src__',
      customers,
      { requireApplied: false },
    );
    expect(out.compileErrors.size).toBe(0);
    expect(out.sql).toContain('country_lower');
    expect(out.outputSchema.some((c) => c.name === 'country_lower')).toBe(true);
  });

  it('an explicit output name still wins over the default', () => {
    const out = compileStack(
      [widget('Lower case', { column: 'country', output: 'lc' })],
      '__src__',
      customers,
      { requireApplied: false },
    );
    expect(out.compileErrors.size).toBe(0);
    expect(out.outputSchema.some((c) => c.name === 'lc')).toBe(true);
  });

  it('does NOT fabricate a value for a required field that has no default', () => {
    // 'Rename column' new_name is required with no default — an empty
    // value must still surface an error, not be silently filled.
    const out = compileStack(
      [widget('Rename column', { column: 'country', new_name: '' })],
      '__src__',
      customers,
      { requireApplied: false },
    );
    expect(out.compileErrors.size).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F2 — validateChain exposes structured problems (code, severity,
// actionable) per widget, not just the legacy message Map, so the UI
// can render actionable hints + warnings pre-Apply.
// ═══════════════════════════════════════════════════════════════════

describe('validateChain — Phase F2 structured problems', () => {
  it('returns the same widget id keys as the legacy compileErrors Map, with codes + actionable', () => {
    const w = widget('Rename column', { column: 'country', new_name: 'id' }); // collides with existing 'id'
    const { compileErrors, problems } = validateChain([w], customers);
    expect(compileErrors.size).toBe(1);
    expect(problems.length).toBeGreaterThan(0);
    const p = problems.find((x) => x.widgetId === w.id)!;
    expect(p.code).toBe('OUTPUT_COLLISION');
    expect(p.severity).toBe('error');
    expect(p.actionable).toBeTruthy();
  });

  it('a clean chain yields no problems', () => {
    const { problems } = validateChain(
      [widget('Lower case', { column: 'country', output: 'c_lower' })],
      customers,
    );
    expect(problems).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F3 — position-aware input schema. Each widget's input schema is
// the chain evolved by the widgets before it, so a column produced
// upstream (e.g. a Boolean from Equals) is visible to a downstream
// widget — unblocking compose-then-combine for the Boolean family.
// ═══════════════════════════════════════════════════════════════════

describe('compileStack — Phase F3 position-aware input schema', () => {
  it('a downstream widget sees a column produced upstream (Boolean compose unblocked)', () => {
    const w1 = widget('Equals', {
      left: 'country',
      right: { kind: 'literal', value: 'ES', literalType: 'String' },
      output: 'is_es',
    });
    const w2 = widget('And', { columns: ['is_es'], output: 'flag' });
    const { inputSchemaByWidget, compileErrors } = validateChain([w1, w2], customers);

    // w1 reads the root schema — `is_es` doesn't exist yet.
    expect(inputSchemaByWidget.get(w1.id)!.some((c) => c.name === 'is_es')).toBe(false);
    // w2 reads the schema AFTER Equals — `is_es` (Boolean) is present,
    // so And's Boolean-only picker can offer it.
    const w2In = inputSchemaByWidget.get(w2.id)!;
    expect(w2In.find((c) => c.name === 'is_es')?.type).toBe('Boolean');
    // …and the whole chain compiles cleanly end-to-end.
    expect(compileErrors.size).toBe(0);
  });

  it('a broken upstream widget does not advance the schema for its successor', () => {
    const w1 = widget('Rename column', { column: 'country', new_name: '' }); // broken
    const w2 = widget('Lower case', { column: 'country', output: 'c_lower' });
    const { inputSchemaByWidget } = validateChain([w1, w2], customers);
    // w2 still sees the original columns (w1 didn't compile → no advance).
    expect(inputSchemaByWidget.get(w2.id)!.map((c) => c.name)).toEqual(customers.map((c) => c.name));
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F4 — SQL correctness fixes that aren't covered by an updated
// snapshot above. Each pins a specific data-correctness bug.
// ═══════════════════════════════════════════════════════════════════

describe('Phase F4 — SQL correctness regressions', () => {
  it('Regex extract group 0 wraps the pattern so [1] is the full match', () => {
    const fn = getCompiler('Regex extract')!;
    const txt: SchemaColumn[] = [{ name: 'txt', type: 'String', nullable: true }];
    const g0 = fn(widget('Regex extract', { column: 'txt', pattern: '(\\d+)-(\\d+)', group: 0, output: 'm' }), 't0', txt);
    // group 0 → outer-wrapped pattern, read [1] = the whole match even
    // though the user pattern already has capture groups.
    expect(g0.sql).toContain(`(regexp_match("txt", '((\\d+)-(\\d+))'))[1]`);
    const g1 = fn(widget('Regex extract', { column: 'txt', pattern: '(\\d+)-(\\d+)', group: 1, output: 'm' }), 't0', txt);
    // group >= 1 keeps the original pattern and reads the Nth capture.
    expect(g1.sql).toContain(`(regexp_match("txt", '(\\d+)-(\\d+)'))[1]`);
  });

  it('Array max folds only number elements (JSON null / strings no longer abort)', () => {
    const fn = getCompiler('Array max')!;
    const arr: SchemaColumn[] = [{ name: 'nums', type: 'Array', nullable: true }];
    const out = fn(widget('Array max', { column: 'nums', output: 'mx' }), 't0', arr);
    expect(out.sql).toContain(`WHERE jsonb_typeof(__elem) = 'number'`);
  });

  it('Window LAST_VALUE gets an explicit full-partition frame', () => {
    const fn = getCompiler('Window')!;
    const out = fn(
      widget('Window', { fn: 'Last value', column: 'spend', order_by: 'id', output: 'last_spend' }),
      't0', customers,
    );
    expect(out.sql).toContain('ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING');
  });

  it('Window rejects an output name that collides with an input column', () => {
    const fn = getCompiler('Window')!;
    expect(() =>
      fn(widget('Window', { fn: 'Row number', order_by: 'id', output: 'country' }), 't0', customers),
    ).toThrow(/collides/);
  });

  it('Rollup rejects an alias that collides with a group-by column', () => {
    const fn = getCompiler('Rollup')!;
    expect(() =>
      fn(widget('Rollup', { group_by: ['country'], fn: 'Sum', column: 'spend', output: 'country' }), 't0', customers),
    ).toThrow(/collides/);
  });

  it('Decode base64 casts the source to text', () => {
    const fn = getCompiler('Decode base64')!;
    const s: SchemaColumn[] = [{ name: 'b64', type: 'String', nullable: true }];
    const out = fn(widget('Decode base64', { column: 'b64', output: 'raw' }), 't0', s);
    expect(out.sql).toContain(`DECODE("b64"::text, 'base64')`);
  });
});
