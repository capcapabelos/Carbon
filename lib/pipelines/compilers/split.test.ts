// lib/pipelines/compilers/split.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pipeline Splits MVP — `compileSplit` SQL-shape tests.
//
// Coverage:
//   • Outer wrapping: matched/unmatched use `IS TRUE` / `IS NOT TRUE`
//     for an exhaustive partition over Postgres 3-valued logic.
//   • matchMode AND vs OR glue.
//   • All 9 operators (unary / single / variadic cardinalities, plus
//     adaptive comparison labels share the same SQL form).
//   • A representative slice of the expression catalog covering each
//     polymorphism shape (single arg, optional arg, variadic, enum,
//     zero-arg, nested expression args).
//   • Defensive: empty conditions produce empty SQL + a problem.
//   • `validateAndCompileSplit` short-circuits when the validator
//     records errors.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  compileSplit,
  validateAndCompileSplit,
  SPLIT_SOURCE_CTE,
} from './split';
import { SPLIT_SPEC_KIND, type SplitSpec } from '../splitSpec';
import type { ConditionValue } from '../conditionValue';
import type { SchemaColumn } from '../sqlCompiler';

// ── Fixtures ─────────────────────────────────────────────────────

const schema: SchemaColumn[] = [
  { name: 'age',        type: 'Integer',   nullable: false },
  { name: 'name',       type: 'String',    nullable: false },
  { name: 'is_active',  type: 'Boolean',   nullable: false },
  { name: 'created_at', type: 'Timestamp', nullable: false },
  { name: 'tags',       type: 'Array',     nullable: true  },
  { name: 'meta',       type: 'Object',    nullable: true  },
];

const colVal = (name: string): ConditionValue =>
  ({ kind: 'column', columnName: name });

const litVal = (baseType: string, value: string): ConditionValue =>
  ({ kind: 'value', baseType, value });

const exprVal = (id: string, args: Record<string, any>): ConditionValue =>
  ({ kind: 'expression', expressionId: id, args });

function makeSpec(overrides: Partial<SplitSpec> = {}): SplitSpec {
  return {
    kind: SPLIT_SPEC_KIND,
    matchMode: 'all',
    conditions: [
      { left: colVal('age'), operatorId: 'eq', right: litVal('Integer', '18') },
    ],
    ...overrides,
  };
}

// ── Outer SQL shape ──────────────────────────────────────────────

describe('compileSplit — outer SQL shape', () => {
  it('matched uses IS TRUE, unmatched uses IS NOT TRUE', () => {
    // Two paren layers in the WHERE clause: the inner pair comes
    // from `buildPredicate` wrapping each condition for AND/OR
    // precedence safety; the outer pair comes from the IS TRUE
    // wrap. Redundant for single-condition specs but uniform shape
    // keeps the compiler simple.
    const out = compileSplit(makeSpec(), { schema });
    expect(out.matchedSql).toBe(
      `SELECT * FROM ${SPLIT_SOURCE_CTE} WHERE (("age" = '18'::integer)) IS TRUE`,
    );
    expect(out.unmatchedSql).toBe(
      `SELECT * FROM ${SPLIT_SOURCE_CTE} WHERE (("age" = '18'::integer)) IS NOT TRUE`,
    );
  });

  it('outputSchema mirrors the input (Split partitions, never projects)', () => {
    const out = compileSplit(makeSpec(), { schema });
    expect(out.outputSchema).toBe(schema);
  });

  it('respects a custom source ref', () => {
    const out = compileSplit(makeSpec(), { ref: 'custom_src', schema });
    expect(out.matchedSql).toContain('FROM custom_src WHERE');
  });

  it('LIMIT clause when maxOutputRows is set (defensive backstop)', () => {
    const out = compileSplit(makeSpec(), { schema }, { maxOutputRows: 10 });
    // `+1` sentinel, mirrors the join compiler convention.
    expect(out.matchedSql).toMatch(/LIMIT 11$/);
    expect(out.unmatchedSql).toMatch(/LIMIT 11$/);
  });
});

// ── matchMode glue ───────────────────────────────────────────────

describe('compileSplit — matchMode glue', () => {
  const twoConditions: SplitSpec['conditions'] = [
    { left: colVal('age'), operatorId: 'gt', right: litVal('Integer', '18') },
    { left: colVal('is_active'), operatorId: 'eq', right: litVal('Boolean', 'true') },
  ];

  it("matchMode='all' uses AND", () => {
    const out = compileSplit(
      makeSpec({ matchMode: 'all', conditions: twoConditions }),
      { schema },
    );
    expect(out.matchedSql).toContain(
      `("age" > '18'::integer) AND ("is_active" = 'true'::boolean)`,
    );
  });

  it("matchMode='any' uses OR", () => {
    const out = compileSplit(
      makeSpec({ matchMode: 'any', conditions: twoConditions }),
      { schema },
    );
    expect(out.matchedSql).toContain(
      `("age" > '18'::integer) OR ("is_active" = 'true'::boolean)`,
    );
  });
});

// ── Operators ────────────────────────────────────────────────────

describe('compileSplit — operators', () => {
  function predicateOf(operatorId: string, right: ConditionValue | ConditionValue[]): string {
    const out = compileSplit(
      makeSpec({
        conditions: [{ left: colVal('age'), operatorId, right }],
      }),
      { schema },
    );
    // Strip the two paren layers (per-condition wrap + IS TRUE wrap)
    // plus the surrounding SELECT/WHERE/IS TRUE chrome.
    const m = /WHERE \(\((.+)\)\) IS TRUE$/.exec(out.matchedSql);
    if (!m) throw new Error(`unexpected SQL shape: ${out.matchedSql}`);
    return m[1];
  }

  it('is_null → IS NULL (unary, right ignored)', () => {
    expect(predicateOf('is_null', null)).toBe(`"age" IS NULL`);
  });

  it('is_not_null → IS NOT NULL (unary)', () => {
    expect(predicateOf('is_not_null', null)).toBe(`"age" IS NOT NULL`);
  });

  it('eq → =', () => {
    expect(predicateOf('eq', litVal('Integer', '5'))).toBe(`"age" = '5'::integer`);
  });

  it('neq → <>', () => {
    expect(predicateOf('neq', litVal('Integer', '5'))).toBe(`"age" <> '5'::integer`);
  });

  it('gt / gte / lt / lte → >, >=, <, <=', () => {
    expect(predicateOf('gt',  litVal('Integer', '5'))).toBe(`"age" > '5'::integer`);
    expect(predicateOf('gte', litVal('Integer', '5'))).toBe(`"age" >= '5'::integer`);
    expect(predicateOf('lt',  litVal('Integer', '5'))).toBe(`"age" < '5'::integer`);
    expect(predicateOf('lte', litVal('Integer', '5'))).toBe(`"age" <= '5'::integer`);
  });

  it('one_of → IN (...) with each value compiled', () => {
    expect(
      predicateOf('one_of', [
        litVal('Integer', '1'),
        litVal('Integer', '2'),
        litVal('Integer', '3'),
      ]),
    ).toBe(`"age" IN ('1'::integer, '2'::integer, '3'::integer)`);
  });

  it('column = column (no cast wrap) — used when both sides match types', () => {
    const out = compileSplit(
      makeSpec({
        conditions: [{ left: colVal('age'), operatorId: 'eq', right: colVal('age') }],
      }),
      { schema },
    );
    expect(out.matchedSql).toContain(`"age" = "age"`);
  });
});

// ── Expression compilers (representative slice) ─────────────────

describe('compileSplit — expression compilers', () => {
  function evalExpr(expr: ConditionValue): string {
    // Compare the expression result to a known value to extract the
    // expression's SQL fragment from the resulting predicate. Two
    // paren layers wrap the condition; the regex peels both.
    const out = compileSplit(
      makeSpec({
        conditions: [
          { left: expr, operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      { schema },
    );
    const m = /WHERE \(\((.+) = '0'::integer\)\) IS TRUE$/.exec(out.matchedSql);
    if (!m) throw new Error(`unexpected SQL shape: ${out.matchedSql}`);
    return m[1];
  }

  it('cast — uses target_type to pick the pg_type', () => {
    expect(
      evalExpr(exprVal('cast', { value: colVal('age'), target_type: 'String' })),
    ).toBe(`CAST("age" AS text)`);
    expect(
      evalExpr(exprVal('cast', { value: colVal('age'), target_type: 'Long' })),
    ).toBe(`CAST("age" AS bigint)`);
  });

  it('if — CASE WHEN with three nested arms', () => {
    expect(
      evalExpr(
        exprVal('if', {
          condition: colVal('is_active'),
          then: litVal('Integer', '1'),
          else: litVal('Integer', '0'),
        }),
      ),
    ).toBe(`CASE WHEN "is_active" THEN '1'::integer ELSE '0'::integer END`);
  });

  it('coalesce — variadic COALESCE', () => {
    expect(
      evalExpr(
        exprVal('coalesce', {
          values: [colVal('age'), litVal('Integer', '0')],
        }),
      ),
    ).toBe(`COALESCE("age", '0'::integer)`);
  });

  it('length / upper / lower — simple wrappers', () => {
    expect(evalExpr(exprVal('length', { string: colVal('name') }))).toBe(`LENGTH("name")`);
    expect(evalExpr(exprVal('upper',  { string: colVal('name') }))).toBe(`UPPER("name")`);
    expect(evalExpr(exprVal('lower',  { string: colVal('name') }))).toBe(`LOWER("name")`);
  });

  it('substring — optional length arg', () => {
    expect(
      evalExpr(
        exprVal('substring', {
          string: colVal('name'),
          start: litVal('Integer', '1'),
        }),
      ),
    ).toBe(`SUBSTRING("name" FROM '1'::integer)`);

    expect(
      evalExpr(
        exprVal('substring', {
          string: colVal('name'),
          start: litVal('Integer', '1'),
          length: litVal('Integer', '5'),
        }),
      ),
    ).toBe(`SUBSTRING("name" FROM '1'::integer FOR '5'::integer)`);
  });

  it('concat — variadic CONCAT', () => {
    expect(
      evalExpr(
        exprVal('concat', {
          values: [colVal('name'), litVal('String', '-suffix')],
        }),
      ),
    ).toBe(`CONCAT("name", '-suffix')`);
  });

  it('contains — POSITION > 0', () => {
    expect(
      evalExpr(
        exprVal('contains', {
          string: colVal('name'),
          search: litVal('String', 'foo'),
        }),
      ),
    ).toBe(`POSITION('foo' IN "name") > 0`);
  });

  it('regex_replace — REGEXP_REPLACE with global flag', () => {
    expect(
      evalExpr(
        exprVal('regex_replace', {
          string: colVal('name'),
          pattern: litVal('String', '\\d+'),
          replacement: litVal('String', '#'),
        }),
      ),
    ).toBe(`REGEXP_REPLACE("name", '\\d+', '#', 'g')`);
  });

  it('between — BETWEEN ... AND ...', () => {
    expect(
      evalExpr(
        exprVal('between', {
          value: colVal('age'),
          lower: litVal('Integer', '18'),
          upper: litVal('Integer', '65'),
        }),
      ),
    ).toBe(`("age" BETWEEN '18'::integer AND '65'::integer)`);
  });

  it('greatest / least — variadic', () => {
    expect(
      evalExpr(
        exprVal('greatest', {
          values: [colVal('age'), litVal('Integer', '21')],
        }),
      ),
    ).toBe(`GREATEST("age", '21'::integer)`);
    expect(
      evalExpr(
        exprVal('least', {
          values: [colVal('age'), litVal('Integer', '21')],
        }),
      ),
    ).toBe(`LEAST("age", '21'::integer)`);
  });

  it('current_timestamp / current_date — zero-arg', () => {
    expect(evalExpr(exprVal('current_timestamp', {}))).toBe('CURRENT_TIMESTAMP');
    expect(evalExpr(exprVal('current_date',      {}))).toBe('CURRENT_DATE');
  });

  it('date_part — EXTRACT(field FROM date) with enum-mapped field', () => {
    expect(
      evalExpr(
        exprVal('date_part', { date: colVal('created_at'), part: 'year' }),
      ),
    ).toBe(`EXTRACT(year FROM "created_at")`);
  });

  it('add_to_date — interval arithmetic with enum-mapped unit', () => {
    expect(
      evalExpr(
        exprVal('add_to_date', {
          date: colVal('created_at'),
          amount: litVal('Integer', '7'),
          unit: 'days',
        }),
      ),
    ).toBe(`("created_at" + (('7'::integer)::text || ' days')::interval)`);
  });

  it('array_contains — element = ANY(arr)', () => {
    expect(
      evalExpr(
        exprVal('array_contains', {
          array: colVal('tags'),
          element: litVal('String', 'red'),
        }),
      ),
    ).toBe(`('red' = ANY("tags"))`);
  });

  it('array_element — 0-indexed becomes 1-indexed in Postgres', () => {
    expect(
      evalExpr(
        exprVal('array_element', {
          array: colVal('tags'),
          index: litVal('Integer', '0'),
        }),
      ),
    ).toBe(`("tags")[('0'::integer) + 1]`);
  });

  it('array_length — COALESCE with 0 fallback', () => {
    expect(
      evalExpr(exprVal('array_length', { array: colVal('tags') })),
    ).toBe(`COALESCE(ARRAY_LENGTH("tags", 1), 0)`);
  });

  it('get_field — JSONB ->>', () => {
    expect(
      evalExpr(
        exprVal('get_field', {
          object: colVal('meta'),
          field: litVal('String', 'k'),
        }),
      ),
    ).toBe(`("meta" ->> 'k')`);
  });

  it('has_key — JSONB ?', () => {
    expect(
      evalExpr(
        exprVal('has_key', {
          object: colVal('meta'),
          key: litVal('String', 'k'),
        }),
      ),
    ).toBe(`(("meta") ? ('k'))`);
  });

  it('case — deferred, emits a problem instead of SQL', () => {
    const out = compileSplit(
      makeSpec({
        conditions: [
          {
            left: exprVal('case', { branches: [], else: litVal('Integer', '0') }),
            operatorId: 'eq',
            right: litVal('Integer', '0'),
          },
        ],
      }),
      { schema },
    );
    expect(out.matchedSql).toBe('');
    expect(out.problems.some((p) => p.code === 'SPLIT_INVALID_EXPRESSION')).toBe(true);
  });

  it('nested expression — cast(coalesce(age, 0), Long)', () => {
    expect(
      evalExpr(
        exprVal('cast', {
          value: exprVal('coalesce', {
            values: [colVal('age'), litVal('Integer', '0')],
          }),
          target_type: 'Long',
        }),
      ),
    ).toBe(`CAST(COALESCE("age", '0'::integer) AS bigint)`);
  });
});

// ── Defensive paths ─────────────────────────────────────────────

describe('compileSplit — defensive paths', () => {
  it('empty conditions → empty SQL + SPLIT_EMPTY_CONDITIONS', () => {
    const out = compileSplit(makeSpec({ conditions: [] }), { schema });
    expect(out.matchedSql).toBe('');
    expect(out.unmatchedSql).toBe('');
    expect(out.problems.some((p) => p.code === 'SPLIT_EMPTY_CONDITIONS')).toBe(true);
  });

  it('unknown operator throws → captured as problem', () => {
    const out = compileSplit(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'unknown_op', right: null },
        ],
      }),
      { schema },
    );
    expect(out.matchedSql).toBe('');
    expect(out.problems.some((p) => p.code === 'SPLIT_INVALID_OPERATOR')).toBe(true);
  });

  it('null left operand emits SQL NULL (defensive — validator should catch upstream)', () => {
    const out = compileSplit(
      makeSpec({
        conditions: [
          { left: null, operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      { schema },
    );
    // The validator would normally block this in validateAndCompileSplit.
    // compileSplit alone still produces syntactically valid SQL.
    expect(out.matchedSql).toContain(`WHERE ((NULL = '0'::integer)) IS TRUE`);
  });
});

// ── validateAndCompileSplit short-circuit ───────────────────────

describe('validateAndCompileSplit', () => {
  it('returns empty SQL + problems when the validator finds errors', () => {
    const out = validateAndCompileSplit(
      makeSpec({
        conditions: [
          { left: colVal('missing'), operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      { schema },
    );
    expect(out.matchedSql).toBe('');
    expect(out.unmatchedSql).toBe('');
    expect(out.problems.some((p) => p.code === 'SPLIT_COLUMN_NOT_FOUND')).toBe(true);
  });

  it('compiles cleanly when the validator passes', () => {
    const out = validateAndCompileSplit(makeSpec(), { schema });
    expect(out.matchedSql).toContain('IS TRUE');
    expect(out.unmatchedSql).toContain('IS NOT TRUE');
    expect(out.problems.filter((p) => p.severity === 'error')).toEqual([]);
  });
});
