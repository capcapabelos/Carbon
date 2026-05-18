// lib/pipelines/compilers/join.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pipeline Joins MVP — `compileJoin` SQL-shape tests.
//
// For each of the 6 join types we assert:
//   • the emitted SQL is the canonical shape for that type
//   • output schema columns + nullability match the type's contract
//   • `quoteIdent` escaping is applied at every column-name splice
//   • multi-condition predicates serialise with the right glue
//   • cross-only behaviours (LIMIT N+1 backstop, no predicate)
//
// `validateAndCompileJoin` is also covered — it runs the validator
// first and short-circuits with an empty `sql` when there are errors.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  compileJoin,
  validateAndCompileJoin,
  JOIN_LEFT_CTE,
  JOIN_RIGHT_CTE,
} from './join';
import { JOIN_SPEC_KIND, type JoinSpec, type JoinType } from '../joinSpec';
import type { SchemaColumn } from '../sqlCompiler';

// ── Fixtures ─────────────────────────────────────────────────────

const fleetSchema: SchemaColumn[] = [
  { name: 'vessel_id', type: 'String', nullable: false },
  { name: 'carrier',   type: 'String', nullable: false },
  { name: 'tonnage',   type: 'Long',   nullable: true  },
];

const voyagesSchema: SchemaColumn[] = [
  { name: 'vessel_id', type: 'String', nullable: false },
  { name: 'route',     type: 'String', nullable: false },
];

function makeSpec(overrides: Partial<JoinSpec> = {}): JoinSpec {
  return {
    kind: JOIN_SPEC_KIND,
    joinType: 'inner',
    matchMode: 'all',
    conditions: [{ leftCol: 'vessel_id', rightCol: 'vessel_id', op: 'eq' }],
    leftColumns: ['carrier'],
    rightColumns: ['route'],
    ...overrides,
  };
}

// ── Per-join-type SQL shape ──────────────────────────────────────

describe('compileJoin — SQL shape per type', () => {
  it('emits INNER JOIN with ON predicate', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'inner' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toBe(
      `SELECT\n` +
      `  L."carrier" AS "carrier",\n` +
      `  R."route" AS "route"\n` +
      `FROM ${JOIN_LEFT_CTE} L\n` +
      `INNER JOIN ${JOIN_RIGHT_CTE} R\n` +
      `  ON (L."vessel_id" = R."vessel_id")`,
    );
  });

  it('emits LEFT JOIN with ON predicate', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'left' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('LEFT JOIN');
    expect(out.sql).toContain('ON (L."vessel_id" = R."vessel_id")');
  });

  it('emits FULL OUTER JOIN with ON predicate', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'outer' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('FULL OUTER JOIN');
    expect(out.sql).toContain('ON (L."vessel_id" = R."vessel_id")');
  });

  it('emits CROSS JOIN with no predicate', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('CROSS JOIN');
    expect(out.sql).not.toContain(' ON ');
  });

  it('emits ANTI as NOT EXISTS sub-select', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'anti' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('WHERE NOT EXISTS (');
    expect(out.sql).toContain(`SELECT 1 FROM ${JOIN_RIGHT_CTE} R WHERE`);
    expect(out.sql).not.toContain('LEFT JOIN');
  });

  it('emits SEMI as EXISTS sub-select', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'semi' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('WHERE EXISTS (');
    expect(out.sql).toContain(`SELECT 1 FROM ${JOIN_RIGHT_CTE} R WHERE`);
    expect(out.sql).not.toContain('NOT EXISTS');
  });
});

// ── Output schema correctness ────────────────────────────────────

describe('compileJoin — output schema nullability', () => {
  it('left join forces right cols to nullable=true', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'left' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    const routeCol = out.outputSchema.find((c) => c.name === 'route')!;
    expect(routeCol.nullable).toBe(true);
  });

  it('outer join forces BOTH sides to nullable=true', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'outer' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    const carrierCol = out.outputSchema.find((c) => c.name === 'carrier')!;
    const routeCol = out.outputSchema.find((c) => c.name === 'route')!;
    expect(carrierCol.nullable).toBe(true);
    expect(routeCol.nullable).toBe(true);
  });

  it('inner join preserves source nullability (right cols NOT forced nullable)', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'inner' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    const routeCol = out.outputSchema.find((c) => c.name === 'route')!;
    // route is nullable=false in voyagesSchema → stays false in inner
    expect(routeCol.nullable).toBe(false);
  });

  it('anti / semi output only has left columns (right is filter only)', () => {
    for (const joinType of ['anti', 'semi'] as JoinType[]) {
      const out = compileJoin(
        makeSpec({ joinType }),
        { schema: fleetSchema },
        { schema: voyagesSchema },
      );
      const names = out.outputSchema.map((c) => c.name);
      expect(names).toEqual(['carrier']);
    }
  });

  it('cross join projects both sides without forcing nullability', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    const carrierCol = out.outputSchema.find((c) => c.name === 'carrier')!;
    const routeCol = out.outputSchema.find((c) => c.name === 'route')!;
    expect(carrierCol.nullable).toBe(false);
    expect(routeCol.nullable).toBe(false);
  });
});

// ── Multi-condition predicate ────────────────────────────────────

describe('compileJoin — multi-condition predicates', () => {
  const twoConditions = [
    { leftCol: 'vessel_id', rightCol: 'vessel_id', op: 'eq' as const },
    { leftCol: 'carrier',   rightCol: 'route',     op: 'eq' as const },
  ];

  it('joins multiple conditions with AND when matchMode=all', () => {
    const out = compileJoin(
      makeSpec({ matchMode: 'all', conditions: twoConditions }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('AND');
    expect(out.sql).not.toContain(' OR ');
    // Each predicate is individually parenthesised — required so
    // OR/AND precedence is unambiguous even with a single condition.
    expect(out.sql).toContain('(L."vessel_id" = R."vessel_id") AND (L."carrier" = R."route")');
  });

  it('joins multiple conditions with OR when matchMode=any', () => {
    const out = compileJoin(
      makeSpec({ matchMode: 'any', conditions: twoConditions }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('OR');
    expect(out.sql).toContain('(L."vessel_id" = R."vessel_id") OR (L."carrier" = R."route")');
  });
});

// ── Right prefix in projection ───────────────────────────────────

describe('compileJoin — right column prefix', () => {
  it('applies rightPrefix to right column aliases in the SELECT list', () => {
    const out = compileJoin(
      makeSpec({ rightPrefix: 'r_' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('R."route" AS "r_route"');
    // Output schema column is renamed too.
    const renamed = out.outputSchema.find((c) => c.name === 'r_route');
    expect(renamed).toBeDefined();
  });

  it('trims whitespace-only prefix (treats it as empty)', () => {
    const out = compileJoin(
      makeSpec({ rightPrefix: '   ' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('R."route" AS "route"');
  });
});

// ── quoteIdent escaping ──────────────────────────────────────────

describe('compileJoin — quoteIdent escaping', () => {
  it('escapes embedded double-quotes in column names', () => {
    // Postgres ident escaping doubles `"` inside a quoted ident.
    const weirdLeft: SchemaColumn[] = [
      { name: 'my"col', type: 'String', nullable: false },
    ];
    const weirdRight: SchemaColumn[] = [
      { name: 'right"col', type: 'String', nullable: false },
    ];
    const out = compileJoin(
      {
        kind: JOIN_SPEC_KIND,
        joinType: 'inner',
        matchMode: 'all',
        conditions: [{ leftCol: 'my"col', rightCol: 'right"col', op: 'eq' }],
        leftColumns: ['my"col'],
        rightColumns: ['right"col'],
      },
      { schema: weirdLeft },
      { schema: weirdRight },
    );
    // Each `"` in the name becomes `""` inside the quoted ident.
    expect(out.sql).toContain('L."my""col"');
    expect(out.sql).toContain('R."right""col"');
  });
});

// ── Cross join LIMIT backstop ────────────────────────────────────

describe('compileJoin — cross join LIMIT (N+1) backstop', () => {
  it('appends LIMIT (maxOutputRows + 1) when joinType=cross and option set', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
      { maxOutputRows: 100 },
    );
    expect(out.sql).toContain('LIMIT 101');
  });

  it('omits LIMIT when option is absent', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).not.toContain('LIMIT');
  });

  it('does NOT add LIMIT to non-cross joins even with maxOutputRows set', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'inner' }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
      { maxOutputRows: 100 },
    );
    expect(out.sql).not.toContain('LIMIT');
  });

  it('floors fractional cap (no SQL injection surface)', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
      { maxOutputRows: 99.7 },
    );
    expect(out.sql).toContain('LIMIT 100');
  });

  it('omits LIMIT when cap is non-positive', () => {
    const out = compileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
      { maxOutputRows: 0 },
    );
    expect(out.sql).not.toContain('LIMIT');
  });
});

// ── Defensive guards ─────────────────────────────────────────────

describe('compileJoin — defensive guards', () => {
  it('emits MISSING_PARAM and empty SQL when output has zero columns', () => {
    const out = compileJoin(
      makeSpec({ leftColumns: [], rightColumns: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toBe('');
    expect(out.problems.some((p) => p.code === 'MISSING_PARAM')).toBe(true);
  });

  it('emits JOIN_EMPTY_CONDITIONS on non-cross with empty conditions even after validator was bypassed', () => {
    // Direct compileJoin call — bypasses validateJoinSpec — should
    // still refuse to emit `ON ` with an empty predicate.
    const out = compileJoin(
      makeSpec({ joinType: 'inner', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toBe('');
    expect(out.problems.some((p) => p.code === 'JOIN_EMPTY_CONDITIONS')).toBe(true);
  });
});

// ── validateAndCompileJoin integration ───────────────────────────

describe('validateAndCompileJoin', () => {
  it('returns empty SQL when validator reports errors', () => {
    const out = validateAndCompileJoin(
      makeSpec({
        conditions: [{ leftCol: 'ghost', rightCol: 'vessel_id', op: 'eq' }],
      }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toBe('');
    expect(out.problems.some((p) => p.code === 'JOIN_COLUMN_NOT_FOUND')).toBe(true);
  });

  it('compiles when validator is clean', () => {
    const out = validateAndCompileJoin(
      makeSpec(),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql.length).toBeGreaterThan(0);
    expect(out.problems.filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('propagates validator warnings alongside the compiled SQL', () => {
    const out = validateAndCompileJoin(
      // Cross join with conditions present → warning, but compile
      // proceeds (conditions are silently ignored by the SQL).
      makeSpec({
        joinType: 'cross',
        conditions: [{ leftCol: 'vessel_id', rightCol: 'vessel_id', op: 'eq' }],
      }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
    );
    expect(out.sql).toContain('CROSS JOIN');
    expect(out.problems.some((p) => p.severity === 'warning' && p.code === 'INVALID_PARAM_VALUE')).toBe(true);
  });

  it('passes maxOutputRows through to the compiler', () => {
    const out = validateAndCompileJoin(
      makeSpec({ joinType: 'cross', conditions: [] }),
      { schema: fleetSchema },
      { schema: voyagesSchema },
      { maxOutputRows: 50 },
    );
    expect(out.sql).toContain('LIMIT 51');
  });
});

// ── CTE refs honour custom names ─────────────────────────────────

describe('compileJoin — CTE ref overrides', () => {
  it('uses caller-supplied ref names when provided', () => {
    const out = compileJoin(
      makeSpec(),
      { ref: '__custom_left__', schema: fleetSchema },
      { ref: '__custom_right__', schema: voyagesSchema },
    );
    expect(out.sql).toContain('FROM __custom_left__ L');
    expect(out.sql).toContain('JOIN __custom_right__ R');
    expect(out.sql).not.toContain(JOIN_LEFT_CTE);
    expect(out.sql).not.toContain(JOIN_RIGHT_CTE);
  });
});
