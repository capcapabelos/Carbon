// lib/pipelines/compilers/_helpers.test.ts
// Phase 1 — exhaustive coverage for the 7 audit-derived helpers.

import { describe, it, expect } from 'vitest';
import {
  validateOutputName,
  inferTypeFromLiteral,
  assertHomogeneousGroup,
  validateRegexSyntax,
  assertColumnGroup,
  assertColumnType,
  assertFnRequiredGroup,
  buildColumnOrLiteralExpr,
  litToTypedSql,
  ProblemReportError,
  type SchemaColumn,
} from './_helpers';

const SCHEMA: SchemaColumn[] = [
  { name: 'id',         type: 'Integer',   nullable: false },
  { name: 'price',      type: 'Decimal',   nullable: true  },
  { name: 'name',       type: 'String',    nullable: true  },
  { name: 'created_at', type: 'Timestamp', nullable: false },
  { name: 'opaque',     type: 'WeirdType', nullable: true  }, // unknown group
];

// Tiny helper — unwrap a thrown ProblemReportError so test assertions
// can read `.report.code` without extra ceremony in every case.
function expectReport(fn: () => unknown): {
  code: string;
  message: string;
  context?: Record<string, unknown>;
  actionable?: string;
} {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof ProblemReportError)) {
      throw new Error(`Expected ProblemReportError, got ${(e as Error)?.constructor?.name}`);
    }
    return {
      code: e.report.code,
      message: e.report.message,
      context: e.report.context,
      actionable: e.report.actionable,
    };
  }
  throw new Error('Expected fn to throw, but it returned normally');
}

// ── 1. validateOutputName ──────────────────────────────────────────

describe('validateOutputName()', () => {
  it('passes when the name is unique in the schema', () => {
    expect(() => validateOutputName(SCHEMA, 'fresh_col')).not.toThrow();
  });

  it('throws OUTPUT_COLLISION when the name already exists', () => {
    const r = expectReport(() => validateOutputName(SCHEMA, 'name'));
    expect(r.code).toBe('OUTPUT_COLLISION');
    expect(r.message).toContain('"name"');
    expect(r.context).toMatchObject({ name: 'name' });
  });

  it('throws MISSING_PARAM when the name is empty', () => {
    expect(expectReport(() => validateOutputName(SCHEMA, '')).code)
      .toBe('MISSING_PARAM');
    expect(expectReport(() => validateOutputName(SCHEMA, '   ')).code)
      .toBe('MISSING_PARAM');
  });

  it('skips the collision check when allowReplace is true', () => {
    expect(() =>
      validateOutputName(SCHEMA, 'name', { allowReplace: true }),
    ).not.toThrow();
  });

  it('uses the provided label in error messages', () => {
    const r = expectReport(() =>
      validateOutputName(SCHEMA, '', { label: 'Bucket name' }),
    );
    expect(r.message).toContain('Bucket name');
  });
});

// ── 2. inferTypeFromLiteral ────────────────────────────────────────

describe('inferTypeFromLiteral()', () => {
  it('infers Integer for whole signed numbers', () => {
    expect(inferTypeFromLiteral('42')).toBe('Integer');
    expect(inferTypeFromLiteral('-5')).toBe('Integer');
    expect(inferTypeFromLiteral('0')).toBe('Integer');
  });

  it('infers Decimal for fractional or scientific numbers', () => {
    expect(inferTypeFromLiteral('3.14')).toBe('Decimal');
    expect(inferTypeFromLiteral('1.5e10')).toBe('Decimal');
    expect(inferTypeFromLiteral('-0.001')).toBe('Decimal');
  });

  it('infers Decimal for integer literals exceeding JS safe range', () => {
    // 2^53 + 1 — outside Number.isSafeInteger
    expect(inferTypeFromLiteral('9007199254740993')).toBe('Decimal');
  });

  it('infers Boolean for true/false (case-insensitive)', () => {
    expect(inferTypeFromLiteral('true')).toBe('Boolean');
    expect(inferTypeFromLiteral('FALSE')).toBe('Boolean');
    expect(inferTypeFromLiteral('True')).toBe('Boolean');
  });

  it('infers Date for ISO YYYY-MM-DD', () => {
    expect(inferTypeFromLiteral('2026-01-15')).toBe('Date');
    expect(inferTypeFromLiteral('1999-12-31')).toBe('Date');
  });

  it('infers Timestamp for ISO YYYY-MM-DDTHH:MM and YYYY-MM-DD HH:MM', () => {
    expect(inferTypeFromLiteral('2026-01-15T10:30:00')).toBe('Timestamp');
    expect(inferTypeFromLiteral('2026-01-15 10:30:00')).toBe('Timestamp');
    expect(inferTypeFromLiteral('2026-01-15T10:30:00Z')).toBe('Timestamp');
  });

  it('falls back to String for arbitrary text and empty string', () => {
    expect(inferTypeFromLiteral('hello')).toBe('String');
    expect(inferTypeFromLiteral('')).toBe('String');
    expect(inferTypeFromLiteral('not a date')).toBe('String');
    expect(inferTypeFromLiteral('  spaces  ')).toBe('String');
  });

  // Phase 8 — exhaustive property-style table covering every branch
  // of inferTypeFromLiteral with edge cases. Catches regressions from
  // accidental regex changes.
  it.each([
    // Booleans (case-insensitive)
    ['true',          'Boolean'],
    ['false',         'Boolean'],
    ['True',          'Boolean'],
    ['TRUE',          'Boolean'],
    ['FALSE',         'Boolean'],
    // Integers (signed)
    ['0',             'Integer'],
    ['1',             'Integer'],
    ['-1',            'Integer'],
    ['42',            'Integer'],
    ['1234567890',    'Integer'],
    // Big integers exceeding JS safe range fall to Decimal
    ['9007199254740993', 'Decimal'],
    // Decimals (fractional + scientific)
    ['0.0',           'Decimal'],
    ['3.14',          'Decimal'],
    ['-0.5',          'Decimal'],
    ['1e10',          'Decimal'],
    ['1.5e-3',        'Decimal'],
    ['1.5E+10',       'Decimal'],
    // Timestamp (T separator + space separator)
    ['2026-01-15T10:30:00',     'Timestamp'],
    ['2026-01-15T10:30:00Z',    'Timestamp'],
    ['2026-01-15T10:30:00+00:00', 'Timestamp'],
    ['2026-01-15 10:30:00',     'Timestamp'],
    // Date (no time)
    ['2026-01-15',    'Date'],
    ['1970-01-01',    'Date'],
    ['9999-12-31',    'Date'],
    // String fallback
    ['',              'String'],
    ['hello',         'String'],
    ['user_id',       'String'],
    ['true love',     'String'], // boolean-like prefix but not full match
    ['42 things',     'String'], // number-like prefix but not full match
    ['2026-01',       'String'], // partial date
    ['2026/01/15',    'String'], // wrong separator
    ['e10',           'String'], // exponent without mantissa
    ['1e',            'String'], // dangling exponent
  ] as const)(
    'inferTypeFromLiteral(%j) → %s',
    (input, expected) => {
      expect(inferTypeFromLiteral(input)).toBe(expected);
    },
  );
});

// ── 3. assertHomogeneousGroup ──────────────────────────────────────

describe('assertHomogeneousGroup()', () => {
  it('returns the shared group when all columns match', () => {
    expect(
      assertHomogeneousGroup(['id', 'price'], SCHEMA, 'Coalesce'),
    ).toBe('Numeric');
  });

  it('throws TYPE_HOMOGENEITY for mixed groups', () => {
    const r = expectReport(() =>
      assertHomogeneousGroup(['id', 'name'], SCHEMA, 'Coalesce'),
    );
    expect(r.code).toBe('TYPE_HOMOGENEITY');
    expect(r.message).toContain('Coalesce');
    expect(r.context).toMatchObject({ columns: ['id', 'name'] });
  });

  it('returns empty string for empty input (caller-validated)', () => {
    expect(assertHomogeneousGroup([], SCHEMA, 'Coalesce')).toBe('');
  });

  it('ignores opaque (unknown-group) types instead of throwing', () => {
    expect(
      assertHomogeneousGroup(['id', 'opaque'], SCHEMA, 'Coalesce'),
    ).toBe('Numeric');
  });

  it('handles columns missing from the schema gracefully (treats as Unknown)', () => {
    expect(
      assertHomogeneousGroup(['id', 'nonexistent'], SCHEMA, 'Coalesce'),
    ).toBe('Numeric');
  });
});

// ── 4. validateRegexSyntax ─────────────────────────────────────────

describe('validateRegexSyntax()', () => {
  it('passes for a simple valid pattern', () => {
    expect(() =>
      validateRegexSyntax('^[a-z]+$', 'Match regex'),
    ).not.toThrow();
  });

  it('passes for capture groups', () => {
    expect(() =>
      validateRegexSyntax('^(\\d{4})-(\\d{2})-(\\d{2})$', 'Regex extract'),
    ).not.toThrow();
  });

  it('throws INVALID_REGEX for an unclosed character class', () => {
    const r = expectReport(() => validateRegexSyntax('[unclosed', 'Match regex'));
    expect(r.code).toBe('INVALID_REGEX');
    expect(r.message).toContain('Match regex');
  });

  it('throws INVALID_REGEX for invalid quantifier', () => {
    const r = expectReport(() => validateRegexSyntax('a{5,2}', 'Match regex'));
    expect(r.code).toBe('INVALID_REGEX');
  });

  it('skips validation for empty pattern (caller handles required)', () => {
    expect(() => validateRegexSyntax('', 'Match regex')).not.toThrow();
  });
});

// ── 5. assertColumnGroup ───────────────────────────────────────────

describe('assertColumnGroup()', () => {
  it('passes when the column belongs to the required group', () => {
    expect(() =>
      assertColumnGroup('id', SCHEMA, 'Numeric', 'Round'),
    ).not.toThrow();
  });

  it('throws COLUMN_GROUP_MISMATCH for the wrong group', () => {
    const r = expectReport(() =>
      assertColumnGroup('name', SCHEMA, 'Numeric', 'Round'),
    );
    expect(r.code).toBe('COLUMN_GROUP_MISMATCH');
    expect(r.message).toContain('Round');
    expect(r.message).toContain('Numeric');
    expect(r.context).toMatchObject({
      column: 'name',
      expectedGroup: 'Numeric',
      actualGroup: 'String',
    });
  });

  it('throws COLUMN_NOT_FOUND when the column is missing', () => {
    const r = expectReport(() =>
      assertColumnGroup('missing', SCHEMA, 'Numeric', 'Round'),
    );
    expect(r.code).toBe('COLUMN_NOT_FOUND');
  });

  it('passes for an opaque (unknown-group) column instead of throwing', () => {
    expect(() =>
      assertColumnGroup('opaque', SCHEMA, 'Numeric', 'Round'),
    ).not.toThrow();
  });
});

// ── 5b. assertColumnType ───────────────────────────────────────────

describe('assertColumnType()', () => {
  it('passes when the column type is in the allowed list', () => {
    expect(() =>
      assertColumnType('id', SCHEMA, ['Short', 'Integer', 'Long'], 'Bit shift'),
    ).not.toThrow();
  });

  it('throws COLUMN_TYPE_MISMATCH when the type is excluded', () => {
    const r = expectReport(() =>
      assertColumnType('price', SCHEMA, ['Short', 'Integer', 'Long'], 'Bit shift'),
    );
    expect(r.code).toBe('COLUMN_TYPE_MISMATCH');
    expect(r.message).toContain('Bit shift');
    expect(r.message).toContain('Decimal');
    expect(r.context).toMatchObject({
      column: 'price',
      expectedTypes: ['Short', 'Integer', 'Long'],
      actualType: 'Decimal',
    });
  });

  it('throws COLUMN_NOT_FOUND when the column is missing', () => {
    const r = expectReport(() =>
      assertColumnType('missing', SCHEMA, ['Integer'], 'Bit shift'),
    );
    expect(r.code).toBe('COLUMN_NOT_FOUND');
  });

  it('passes for an opaque (unknown-base-type) column instead of throwing', () => {
    expect(() =>
      assertColumnType('opaque', SCHEMA, ['Integer'], 'Bit shift'),
    ).not.toThrow();
  });

  it('returns the column entry on success', () => {
    const col = assertColumnType('id', SCHEMA, ['Integer'], 'Bit shift');
    expect(col).toEqual({ name: 'id', type: 'Integer', nullable: false });
  });
});

// ── 6. assertFnRequiredGroup ───────────────────────────────────────

describe('assertFnRequiredGroup()', () => {
  it('passes for Sum on a numeric column', () => {
    expect(() =>
      assertFnRequiredGroup('Sum', 'price', SCHEMA, 'Aggregate'),
    ).not.toThrow();
  });

  it('throws FN_GROUP_MISMATCH for Sum on a string column', () => {
    const r = expectReport(() =>
      assertFnRequiredGroup('Sum', 'name', SCHEMA, 'Aggregate'),
    );
    expect(r.code).toBe('FN_GROUP_MISMATCH');
    expect(r.message).toContain('Sum');
    expect(r.context).toMatchObject({
      fn: 'Sum',
      column: 'name',
      expectedGroup: 'Numeric',
      actualGroup: 'String',
    });
  });

  it('throws FN_GROUP_MISMATCH for Avg / Stddev / Variance / Median on non-numeric', () => {
    for (const fn of ['Avg', 'Stddev', 'Variance', 'Median', 'Percentile']) {
      const r = expectReport(() =>
        assertFnRequiredGroup(fn, 'name', SCHEMA, 'Aggregate'),
      );
      expect(r.code).toBe('FN_GROUP_MISMATCH');
    }
  });

  it('passes for type-agnostic fns (Min/Max/Count/First/Last) regardless of column', () => {
    for (const fn of ['Min', 'Max', 'Count', 'First', 'Last']) {
      expect(() =>
        assertFnRequiredGroup(fn, 'name', SCHEMA, 'Aggregate'),
      ).not.toThrow();
    }
  });

  it('no-ops on missing columns (handled by requireColumn elsewhere)', () => {
    expect(() =>
      assertFnRequiredGroup('Sum', 'missing', SCHEMA, 'Aggregate'),
    ).not.toThrow();
  });

  it('no-ops on opaque-group columns to avoid false positives', () => {
    expect(() =>
      assertFnRequiredGroup('Sum', 'opaque', SCHEMA, 'Aggregate'),
    ).not.toThrow();
  });
});

// ── 7. litToTypedSql ───────────────────────────────────────────────

describe('litToTypedSql()', () => {
  it('emits a numeric cast for valid integer literal', () => {
    expect(litToTypedSql('42', 'Integer')).toBe(`'42'::integer`);
  });

  it('emits a numeric cast for valid decimal literal', () => {
    expect(litToTypedSql('3.14', 'Decimal')).toBe(`'3.14'::numeric`);
    expect(litToTypedSql('1.5e10', 'Double')).toBe(`'1.5e10'::double precision`);
  });

  it('throws INVALID_LITERAL_CAST when the literal is non-numeric', () => {
    const r = expectReport(() => litToTypedSql('abc', 'Integer'));
    expect(r.code).toBe('INVALID_LITERAL_CAST');
    expect(r.message).toContain('Integer');
  });

  it('emits a boolean cast for valid Boolean literal', () => {
    expect(litToTypedSql('true', 'Boolean')).toBe(`'true'::boolean`);
    expect(litToTypedSql('false', 'Boolean')).toBe(`'false'::boolean`);
    expect(litToTypedSql('yes', 'Boolean')).toBe(`'yes'::boolean`);
    expect(litToTypedSql('1', 'Boolean')).toBe(`'1'::boolean`);
  });

  it('throws INVALID_LITERAL_CAST for non-boolean text targeting Boolean', () => {
    const r = expectReport(() => litToTypedSql('maybe', 'Boolean'));
    expect(r.code).toBe('INVALID_LITERAL_CAST');
  });

  it('emits a typed cast for Date / Timestamp targets (validation deferred to PG)', () => {
    expect(litToTypedSql('2026-01-15', 'Date')).toBe(`'2026-01-15'::date`);
    expect(litToTypedSql('2026-01-15 10:30:00', 'Timestamp'))
      .toBe(`'2026-01-15 10:30:00'::timestamptz`);
  });

  it('falls back to plain text quoting for String targets', () => {
    expect(litToTypedSql('hello', 'String')).toBe(`'hello'`);
    expect(litToTypedSql("o'reilly", 'String')).toBe(`'o''reilly'`);
  });

  it('falls back to plain text quoting for unrecognized target types', () => {
    expect(litToTypedSql('whatever', 'OpaqueType')).toBe(`'whatever'`);
  });
});

// ── Phase 6 — buildColumnOrLiteralExpr ─────────────────────────────

describe('buildColumnOrLiteralExpr()', () => {
  it('emits a quoted ident for column-mode and validates existence', () => {
    const r = buildColumnOrLiteralExpr(
      { kind: 'column', value: 'id' }, SCHEMA, 'Equals: right',
    );
    expect(r.sql).toBe(`"id"`);
    expect(r.ref.kind).toBe('column');
    expect(r.columnSchema?.type).toBe('Integer');
  });

  it('throws COLUMN_NOT_FOUND when the column is missing', () => {
    expectReport(() =>
      buildColumnOrLiteralExpr(
        { kind: 'column', value: 'missing' }, SCHEMA, 'Equals: right',
      ),
    );
  });

  it('emits a typed cast for Integer literal', () => {
    const r = buildColumnOrLiteralExpr(
      { kind: 'literal', value: '42', literalType: 'Integer' }, SCHEMA, 'Equals: right',
    );
    expect(r.sql).toBe(`'42'::integer`);
  });

  it('emits a typed cast for Boolean literal', () => {
    const r = buildColumnOrLiteralExpr(
      { kind: 'literal', value: 'true', literalType: 'Boolean' }, SCHEMA, 'Equals: right',
    );
    expect(r.sql).toBe(`'true'::boolean`);
  });

  it('emits plain text quoting for String literal', () => {
    const r = buildColumnOrLiteralExpr(
      { kind: 'literal', value: 'hello', literalType: 'String' }, SCHEMA, 'Equals: right',
    );
    expect(r.sql).toBe(`'hello'`);
  });

  it('throws MISSING_PARAM for empty literal', () => {
    const r = expectReport(() =>
      buildColumnOrLiteralExpr({ kind: 'literal', value: '' }, SCHEMA, 'Equals: right'),
    );
    expect(r.code).toBe('MISSING_PARAM');
  });

  it('accepts a legacy raw-string and parses it via parseColumnOrLiteral', () => {
    // Pre-Phase-6 persistence: `'42'` as a raw string literal value.
    const r = buildColumnOrLiteralExpr('42', SCHEMA, 'Equals: right');
    expect(r.sql).toBe(`'42'::integer`);
    expect(r.ref.kind).toBe('literal');
    expect(r.ref.literalType).toBe('Integer');
  });

  it('parses a legacy raw-string column ref', () => {
    const r = buildColumnOrLiteralExpr('id', SCHEMA, 'Equals: right');
    expect(r.sql).toBe(`"id"`);
    expect(r.ref.kind).toBe('column');
  });
});
