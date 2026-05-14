// lib/pipelines/splitSpec.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pipeline Splits MVP — `validateSplitSpec` + bridge helpers.
//
// Every problem code the validator can emit gets a positive case
// (fires when its precondition holds) and stays quiet on well-formed
// specs. Bridge helpers (`buildSplitSpec`, `specToConditions`,
// `matchModeToSpec`) get round-trip coverage so the UI ↔ wire format
// contract is lossless.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  isSplitSpec,
  validateSplitSpec,
  isFilled,
  buildSplitSpec,
  specToConditions,
  matchModeToSpec,
  SPLIT_SPEC_KIND,
  type SplitSpec,
  type SplitCondition,
} from './splitSpec';
import type { ConditionValue } from './conditionValue';
import type { SchemaColumn } from './sqlCompiler';

// ── Fixtures ─────────────────────────────────────────────────────

const schema: SchemaColumn[] = [
  { name: 'age',        type: 'Integer', nullable: false },
  { name: 'name',       type: 'String',  nullable: false },
  { name: 'is_active',  type: 'Boolean', nullable: false },
  { name: 'created_at', type: 'Timestamp', nullable: false },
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
      {
        left: colVal('age'),
        operatorId: 'eq',
        right: litVal('Integer', '18'),
      },
    ],
    ...overrides,
  };
}

// ── Shape guard ──────────────────────────────────────────────────

describe('isSplitSpec()', () => {
  it('accepts a well-formed spec', () => {
    expect(isSplitSpec(makeSpec())).toBe(true);
  });

  it('rejects null / undefined / primitives', () => {
    expect(isSplitSpec(null)).toBe(false);
    expect(isSplitSpec(undefined)).toBe(false);
    expect(isSplitSpec('split')).toBe(false);
    expect(isSplitSpec(42)).toBe(false);
  });

  it('rejects when `kind` mismatches', () => {
    expect(isSplitSpec({ ...makeSpec(), kind: 'join' })).toBe(false);
  });

  it('rejects unknown matchMode', () => {
    expect(isSplitSpec({ ...makeSpec(), matchMode: 'maybe' })).toBe(false);
  });

  it('rejects when conditions is not an array', () => {
    expect(isSplitSpec({ ...makeSpec(), conditions: null })).toBe(false);
    expect(isSplitSpec({ ...makeSpec(), conditions: 'oops' })).toBe(false);
  });
});

// ── isFilled helper ─────────────────────────────────────────────

describe('isFilled()', () => {
  it('returns false for null', () => {
    expect(isFilled(null)).toBe(false);
  });

  it('value: true for non-empty text', () => {
    expect(isFilled(litVal('String', 'hello'))).toBe(true);
  });

  it('value: false for empty text on non-Boolean', () => {
    expect(isFilled(litVal('String', ''))).toBe(false);
    expect(isFilled(litVal('Integer', ''))).toBe(false);
  });

  it('value: true for Boolean even when text is empty (auto-seeded false counts)', () => {
    expect(isFilled(litVal('Boolean', ''))).toBe(true);
    expect(isFilled(litVal('Boolean', 'true'))).toBe(true);
  });

  it('column: requires a non-empty name', () => {
    expect(isFilled(colVal(''))).toBe(false);
    expect(isFilled(colVal('age'))).toBe(true);
  });

  it('expression: requires a non-empty id', () => {
    expect(isFilled(exprVal('', {}))).toBe(false);
    expect(isFilled(exprVal('current_date', {}))).toBe(true);
  });
});

// ── SPLIT_EMPTY_CONDITIONS ──────────────────────────────────────

describe('SPLIT_EMPTY_CONDITIONS', () => {
  it('fires on zero conditions', () => {
    const { errors } = validateSplitSpec(
      makeSpec({ conditions: [] }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_EMPTY_CONDITIONS')).toBe(true);
  });

  it('stays quiet when conditions exist', () => {
    const { errors } = validateSplitSpec(makeSpec(), schema);
    expect(errors).toEqual([]);
  });
});

// ── SPLIT_INVALID_OPERATOR ──────────────────────────────────────

describe('SPLIT_INVALID_OPERATOR', () => {
  it('fires on unknown operatorId', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'soundalike', right: litVal('Integer', '0') },
        ],
      }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_INVALID_OPERATOR')).toBe(true);
  });

  it('does not fire on known operators', () => {
    for (const op of ['is_null', 'eq', 'neq', 'one_of', 'gt', 'gte', 'lt', 'lte']) {
      const isUnary = op === 'is_null' || op === 'is_not_null';
      const right =
        op === 'one_of'
          ? [litVal('Integer', '1'), litVal('Integer', '2')]
          : isUnary
          ? null
          : litVal('Integer', '0');
      const { errors } = validateSplitSpec(
        makeSpec({
          conditions: [{ left: colVal('age'), operatorId: op, right }],
        }),
        schema,
      );
      expect(errors.filter((e) => e.code === 'SPLIT_INVALID_OPERATOR')).toEqual([]);
    }
  });
});

// ── MISSING_PARAM (left / right / variadic slot) ────────────────

describe('MISSING_PARAM', () => {
  it('fires when left is null', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: null, operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      schema,
    );
    expect(
      errors.some(
        (e) =>
          e.code === 'MISSING_PARAM' &&
          (e.context as { side?: string } | undefined)?.side === 'left',
      ),
    ).toBe(true);
  });

  it('fires when right is null for a single-cardinality op', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'eq', right: null },
        ],
      }),
      schema,
    );
    expect(
      errors.some(
        (e) =>
          e.code === 'MISSING_PARAM' &&
          (e.context as { side?: string } | undefined)?.side === 'right',
      ),
    ).toBe(true);
  });

  it('does NOT fire for unary operators when right is null', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'is_null', right: null },
        ],
      }),
      schema,
    );
    expect(errors).toEqual([]);
  });

  it('fires when variadic op has empty list', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'one_of', right: [] },
        ],
      }),
      schema,
    );
    expect(
      errors.some(
        (e) =>
          e.code === 'MISSING_PARAM' &&
          (e.context as { operatorId?: string } | undefined)?.operatorId === 'one_of',
      ),
    ).toBe(true);
  });

  it('fires when a variadic slot is null', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          {
            left: colVal('age'),
            operatorId: 'one_of',
            right: [litVal('Integer', '1'), null, litVal('Integer', '3')],
          },
        ],
      }),
      schema,
    );
    expect(
      errors.some(
        (e) =>
          e.code === 'MISSING_PARAM' &&
          (e.context as { slot?: number } | undefined)?.slot === 1,
      ),
    ).toBe(true);
  });
});

// ── SPLIT_COLUMN_NOT_FOUND ──────────────────────────────────────

describe('SPLIT_COLUMN_NOT_FOUND', () => {
  it('fires when left column does not exist', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('not_a_column'), operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_COLUMN_NOT_FOUND')).toBe(true);
  });

  it('fires when right column does not exist', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'eq', right: colVal('ghost') },
        ],
      }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_COLUMN_NOT_FOUND')).toBe(true);
  });

  it('fires when a column nested inside an expression arg is missing', () => {
    // length(missing_col) — the expression itself is valid; the inner
    // column reference is what should trip the walker.
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          {
            left: exprVal('length', { string: colVal('missing_col') }),
            operatorId: 'eq',
            right: litVal('Integer', '0'),
          },
        ],
      }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_COLUMN_NOT_FOUND')).toBe(true);
  });

  it('stays quiet for an existing column', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          { left: colVal('age'), operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      schema,
    );
    expect(errors).toEqual([]);
  });
});

// ── SPLIT_INVALID_EXPRESSION ────────────────────────────────────

describe('SPLIT_INVALID_EXPRESSION', () => {
  it('fires for an unknown expressionId on left', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          {
            left: exprVal('not_a_real_expression', {}),
            operatorId: 'eq',
            right: litVal('Integer', '0'),
          },
        ],
      }),
      schema,
    );
    expect(errors.some((e) => e.code === 'SPLIT_INVALID_EXPRESSION')).toBe(true);
  });

  it('stays quiet for catalog expressions', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          {
            left: exprVal('current_date', {}),
            operatorId: 'eq',
            right: litVal('Date', '2026-01-01'),
          },
        ],
      }),
      schema,
    );
    expect(errors).toEqual([]);
  });
});

// ── Multi-condition aggregation ─────────────────────────────────

describe('multi-condition errors', () => {
  it('reports each condition independently with the index in context', () => {
    const { errors } = validateSplitSpec(
      makeSpec({
        conditions: [
          // index 0: missing left
          { left: null, operatorId: 'eq', right: litVal('Integer', '0') },
          // index 1: missing right
          { left: colVal('age'), operatorId: 'eq', right: null },
          // index 2: column not found
          { left: colVal('ghost'), operatorId: 'eq', right: litVal('Integer', '0') },
        ],
      }),
      schema,
    );
    const indices = errors
      .map((e) => (e.context as { conditionIndex?: number } | undefined)?.conditionIndex)
      .filter((i): i is number => typeof i === 'number');
    expect(new Set(indices)).toEqual(new Set([0, 1, 2]));
  });
});

// ── Bridge helpers — round-trip ─────────────────────────────────

describe('bridge helpers — round-trip', () => {
  it('buildSplitSpec → specToConditions is lossless', () => {
    const conditions: SplitCondition[] = [
      { left: colVal('age'), operatorId: 'gt', right: litVal('Integer', '30') },
      {
        left: colVal('name'),
        operatorId: 'one_of',
        right: [litVal('String', 'Alice'), litVal('String', 'Bob')],
      },
      { left: colVal('is_active'), operatorId: 'is_null', right: null },
    ];
    const spec = buildSplitSpec(conditions, 'any');
    expect(spec.kind).toBe(SPLIT_SPEC_KIND);
    expect(spec.matchMode).toBe('any');

    let i = 0;
    const ids = () => `id_${i++}`;
    const decoded = specToConditions(spec, ids);
    expect(decoded.matchMode).toBe('any condition');
    expect(decoded.conditions).toHaveLength(3);
    expect(decoded.conditions[0].left).toEqual(colVal('age'));
    expect(decoded.conditions[0].operatorId).toBe('gt');
    expect(decoded.conditions[1].right).toEqual([
      litVal('String', 'Alice'),
      litVal('String', 'Bob'),
    ]);
    expect(decoded.conditions[2].operatorId).toBe('is_null');
    // Each condition gets a fresh id from the generator — UI relies
    // on these as stable React keys.
    expect(decoded.conditions.map((c) => c.id)).toEqual(['id_0', 'id_1', 'id_2']);
  });

  it('matchModeToSpec maps UI labels to spec values', () => {
    expect(matchModeToSpec('all conditions')).toBe('all');
    expect(matchModeToSpec('any condition')).toBe('any');
  });
});
