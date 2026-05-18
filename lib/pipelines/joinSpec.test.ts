// lib/pipelines/joinSpec.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pipeline Joins MVP — `validateJoinSpec` unit tests.
//
// The validator is the gate between the UI/API and the SQL compiler.
// Every code in `ProblemCode` that the validator can emit has at
// least one positive case (verify it fires when the precondition
// holds) and at least one negative case (verify it stays quiet when
// the spec is well-formed). Matrix coverage across the 6 join types
// makes sure the type-aware branches (anti/semi skip right-side
// projection checks, cross skips condition checks) hold.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  validateJoinSpec,
  isJoinSpec,
  JOIN_SPEC_KIND,
  JOIN_TYPES,
  type JoinSpec,
  type JoinType,
} from './joinSpec';
import type { SchemaColumn } from './sqlCompiler';

// ── Fixtures ─────────────────────────────────────────────────────

const fleetSchema: SchemaColumn[] = [
  { name: 'vessel_id', type: 'String', nullable: false },
  { name: 'carrier',   type: 'String', nullable: false },
  { name: 'tonnage',   type: 'Long',   nullable: true  },
];

const voyagesSchema: SchemaColumn[] = [
  { name: 'vessel_id', type: 'String', nullable: false },
  { name: 'route',     type: 'String', nullable: false },
  { name: 'days',      type: 'Integer', nullable: true },
];

/** Build a spec with overridable defaults — a well-formed inner join
 *  on `vessel_id` projecting one column from each side. Tests pass an
 *  override slice for the field they want to perturb. */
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

// ── Shape guard ──────────────────────────────────────────────────

describe('isJoinSpec()', () => {
  it('accepts a well-formed spec', () => {
    expect(isJoinSpec(makeSpec())).toBe(true);
  });

  it('rejects null / undefined / primitives', () => {
    expect(isJoinSpec(null)).toBe(false);
    expect(isJoinSpec(undefined)).toBe(false);
    expect(isJoinSpec('string')).toBe(false);
    expect(isJoinSpec(42)).toBe(false);
  });

  it('rejects when `kind` mismatches', () => {
    expect(isJoinSpec({ ...makeSpec(), kind: 'transform' })).toBe(false);
  });

  it('rejects unknown joinType', () => {
    expect(isJoinSpec({ ...makeSpec(), joinType: 'right' as JoinType })).toBe(false);
  });

  it('rejects bad matchMode', () => {
    expect(isJoinSpec({ ...makeSpec(), matchMode: 'maybe' as JoinSpec['matchMode'] })).toBe(false);
  });

  it('rejects when conditions/columns are not arrays', () => {
    expect(isJoinSpec({ ...makeSpec(), conditions: 'oops' as unknown as JoinSpec['conditions'] })).toBe(false);
    expect(isJoinSpec({ ...makeSpec(), leftColumns: null as unknown as string[] })).toBe(false);
  });
});

// ── JOIN_EMPTY_CONDITIONS ───────────────────────────────────────

describe('JOIN_EMPTY_CONDITIONS', () => {
  const nonCrossTypes: JoinType[] = ['inner', 'left', 'outer', 'anti', 'semi'];

  for (const joinType of nonCrossTypes) {
    it(`fires for ${joinType} with zero conditions`, () => {
      const { errors } = validateJoinSpec(
        makeSpec({ joinType, conditions: [] }),
        fleetSchema,
        voyagesSchema,
      );
      expect(errors.some((e) => e.code === 'JOIN_EMPTY_CONDITIONS')).toBe(true);
    });
  }

  it('does NOT fire for cross with zero conditions', () => {
    const { errors } = validateJoinSpec(
      makeSpec({ joinType: 'cross', conditions: [] }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) => e.code === 'JOIN_EMPTY_CONDITIONS')).toBe(false);
  });

  it('does NOT fire when conditions are present', () => {
    const { errors } = validateJoinSpec(makeSpec(), fleetSchema, voyagesSchema);
    expect(errors).toEqual([]);
  });
});

// ── Cross-join warning (INVALID_PARAM_VALUE) ────────────────────

describe('cross join with conditions emits a warning', () => {
  it('emits INVALID_PARAM_VALUE when joinType=cross has conditions', () => {
    const { warnings } = validateJoinSpec(
      makeSpec({ joinType: 'cross' /* keeps default condition */ }),
      fleetSchema,
      voyagesSchema,
    );
    expect(warnings.some((w) => w.code === 'INVALID_PARAM_VALUE')).toBe(true);
  });

  it('is silent for cross with no conditions', () => {
    const { warnings } = validateJoinSpec(
      makeSpec({ joinType: 'cross', conditions: [] }),
      fleetSchema,
      voyagesSchema,
    );
    expect(warnings).toEqual([]);
  });
});

// ── JOIN_COLUMN_NOT_FOUND ───────────────────────────────────────

describe('JOIN_COLUMN_NOT_FOUND', () => {
  it('fires on a condition referencing a missing left column', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        conditions: [{ leftCol: 'ghost', rightCol: 'vessel_id', op: 'eq' }],
      }),
      fleetSchema,
      voyagesSchema,
    );
    const cnf = errors.filter((e) => e.code === 'JOIN_COLUMN_NOT_FOUND');
    expect(cnf).toHaveLength(1);
    expect(cnf[0].context).toMatchObject({ side: 'left', column: 'ghost' });
  });

  it('fires on a condition referencing a missing right column', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        conditions: [{ leftCol: 'vessel_id', rightCol: 'phantom', op: 'eq' }],
      }),
      fleetSchema,
      voyagesSchema,
    );
    const cnf = errors.filter((e) => e.code === 'JOIN_COLUMN_NOT_FOUND');
    expect(cnf).toHaveLength(1);
    expect(cnf[0].context).toMatchObject({ side: 'right', column: 'phantom' });
  });

  it('fires on a projected left column that does not exist', () => {
    const { errors } = validateJoinSpec(
      makeSpec({ leftColumns: ['unknown_col'] }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) =>
      e.code === 'JOIN_COLUMN_NOT_FOUND'
      && (e.context as { role?: string })?.role === 'projection',
    )).toBe(true);
  });

  it('fires on a projected right column that does not exist (inner)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({ rightColumns: ['nope'] }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) =>
      e.code === 'JOIN_COLUMN_NOT_FOUND'
      && (e.context as { side?: string })?.side === 'right',
    )).toBe(true);
  });

  it('does NOT validate rightColumns for anti join (left-only output)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({ joinType: 'anti', rightColumns: ['nope'] }),
      fleetSchema,
      voyagesSchema,
    );
    // The bad right projection is not flagged — anti discards it
    // by definition.
    expect(errors.some((e) =>
      e.code === 'JOIN_COLUMN_NOT_FOUND'
      && (e.context as { side?: string })?.side === 'right'
      && (e.context as { role?: string })?.role === 'projection',
    )).toBe(false);
  });

  it('does NOT validate rightColumns for semi join (left-only output)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({ joinType: 'semi', rightColumns: ['nope'] }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) =>
      e.code === 'JOIN_COLUMN_NOT_FOUND'
      && (e.context as { side?: string })?.side === 'right'
      && (e.context as { role?: string })?.role === 'projection',
    )).toBe(false);
  });

  it('still validates condition columns for anti / semi (predicate runs against right side)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        joinType: 'anti',
        conditions: [{ leftCol: 'vessel_id', rightCol: 'phantom', op: 'eq' }],
      }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) =>
      e.code === 'JOIN_COLUMN_NOT_FOUND'
      && (e.context as { side?: string })?.side === 'right',
    )).toBe(true);
  });
});

// ── JOIN_TYPE_MISMATCH ──────────────────────────────────────────

describe('JOIN_TYPE_MISMATCH', () => {
  it('fires when paired columns belong to different compatGroups', () => {
    // tonnage (Long → numeric) joined to route (String → string).
    const { errors } = validateJoinSpec(
      makeSpec({
        conditions: [{ leftCol: 'tonnage', rightCol: 'route', op: 'eq' }],
      }),
      fleetSchema,
      voyagesSchema,
    );
    const m = errors.find((e) => e.code === 'JOIN_TYPE_MISMATCH');
    expect(m).toBeDefined();
    expect(m!.context).toMatchObject({
      leftColumn: 'tonnage',
      rightColumn: 'route',
      leftGroup: 'numeric',
      rightGroup: 'string',
    });
  });

  it('does NOT fire across the SAME compatGroup (Integer vs Long both numeric)', () => {
    // days (Integer) ↔ tonnage (Long) — both numeric compatGroup.
    const { errors } = validateJoinSpec(
      makeSpec({
        conditions: [{ leftCol: 'tonnage', rightCol: 'days', op: 'eq' }],
      }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) => e.code === 'JOIN_TYPE_MISMATCH')).toBe(false);
  });
});

// ── JOIN_OUTPUT_COLLISION ───────────────────────────────────────

describe('JOIN_OUTPUT_COLLISION', () => {
  it('fires when same column name projected from both sides without prefix', () => {
    // `vessel_id` is in both schemas, projected from both, no prefix.
    const { errors } = validateJoinSpec(
      makeSpec({
        leftColumns: ['vessel_id', 'carrier'],
        rightColumns: ['vessel_id', 'route'],
      }),
      fleetSchema,
      voyagesSchema,
    );
    const c = errors.find((e) => e.code === 'JOIN_OUTPUT_COLLISION');
    expect(c).toBeDefined();
    expect(c!.context).toMatchObject({ column: 'vessel_id' });
  });

  it('does NOT fire when right prefix disambiguates', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        leftColumns: ['vessel_id', 'carrier'],
        rightColumns: ['vessel_id', 'route'],
        rightPrefix: 'r_',
      }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) => e.code === 'JOIN_OUTPUT_COLLISION')).toBe(false);
  });

  it('still fires when prefix collides with an existing left column', () => {
    // Left has 'r_carrier' (synthetic — added for this test).
    const leftWithPrefixed: SchemaColumn[] = [
      ...fleetSchema,
      { name: 'r_route', type: 'String', nullable: true },
    ];
    const { errors } = validateJoinSpec(
      makeSpec({
        leftColumns: ['r_route', 'carrier'],
        rightColumns: ['route'],
        rightPrefix: 'r_',
      }),
      leftWithPrefixed,
      voyagesSchema,
    );
    // Right `route` + prefix `r_` produces output `r_route` — clashes
    // with the existing left `r_route`.
    expect(errors.some((e) => e.code === 'JOIN_OUTPUT_COLLISION')).toBe(true);
  });

  it('skips collision check for anti join (left-only output)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        joinType: 'anti',
        leftColumns: ['vessel_id', 'carrier'],
        rightColumns: ['vessel_id'],
      }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) => e.code === 'JOIN_OUTPUT_COLLISION')).toBe(false);
  });

  it('skips collision check for semi join (left-only output)', () => {
    const { errors } = validateJoinSpec(
      makeSpec({
        joinType: 'semi',
        leftColumns: ['vessel_id', 'carrier'],
        rightColumns: ['vessel_id'],
      }),
      fleetSchema,
      voyagesSchema,
    );
    expect(errors.some((e) => e.code === 'JOIN_OUTPUT_COLLISION')).toBe(false);
  });
});

// ── Cross-type matrix sanity ────────────────────────────────────

describe('all 6 join types accept a well-formed spec', () => {
  // Smoke test: every joinType in the enum produces zero errors on
  // a vanilla well-formed spec. Guards against regressions where a
  // new joinType is added but the validator's branching forgets it.
  for (const joinType of JOIN_TYPES) {
    it(`${joinType} validates clean on a well-formed spec`, () => {
      const spec = joinType === 'cross'
        ? makeSpec({ joinType, conditions: [] })
        : makeSpec({ joinType });
      const { errors } = validateJoinSpec(spec, fleetSchema, voyagesSchema);
      expect(errors).toEqual([]);
    });
  }
});
