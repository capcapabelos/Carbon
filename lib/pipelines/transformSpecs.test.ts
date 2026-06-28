// lib/pipelines/transformSpecs.test.ts
// ═══════════════════════════════════════════════════════════════════
// Phase C.5 — type compatibility pre-flight tests.
//
// `fieldError` (and downstream `isParamsValid` / `getFieldErrors`)
// gain an optional third argument: the input dataset's columns. When
// supplied, they catch column references whose base-type group isn't
// in the field's `acceptsGroups`, so the user gets an inline red
// error before Apply rather than a runtime SQL failure...
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  coerceAggregations,
  defaultParams,
  evalFieldPredicate,
  fieldError,
  getColumnCanonicalType,
  getFieldErrors,
  isFieldRequired,
  isFieldVisible,
  isParamsValid,
  getTransformSpec,
  normalizeEnumOptions,
  parseColumnOrLiteral,
  parseKeyValueList,
  parseValueList,
  serializeKeyValueList,
  serializeValueList,
  type AggregationItem,
  type ColumnLike,
  type ColumnOrLiteralValue,
  type FieldSpec,
} from './transformSpecs';

const customers: ColumnLike[] = [
  { name: 'id',         type: 'Integer' },  // Numeric
  { name: 'country',    type: 'String'  },  // String
  { name: 'is_active',  type: 'Boolean' },  // Boolean
  { name: 'spend',      type: 'Decimal' },  // Numeric
  { name: 'created',    type: 'Date'    },  // Date & Time
];

describe('fieldError — Phase C.5 type compatibility', () => {
  it('flags a Boolean column on a field that accepts only String/Numeric', () => {
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
      acceptsGroups: ['String', 'Numeric'],
    };
    const err = fieldError(field, ['is_active'], customers);
    expect(err).toMatch(/"is_active" is Boolean — incompatible/);
    expect(err).toContain('Accepts: String, Numeric');
  });

  it('returns null when the column is in acceptsGroups', () => {
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
      acceptsGroups: ['String', 'Numeric'],
    };
    expect(fieldError(field, ['country'], customers)).toBeNull();
    expect(fieldError(field, ['spend'],   customers)).toBeNull();
  });

  it('catches the FIRST incompatible column when several are picked', () => {
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
      acceptsGroups: ['Numeric'],
    };
    const err = fieldError(field, ['spend', 'is_active', 'country'], customers);
    expect(err).toMatch(/"is_active" is Boolean/);
  });

  it('skips compat check when columns are not supplied (back-compat)', () => {
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
      acceptsGroups: ['Numeric'],
    };
    expect(fieldError(field, ['is_active'])).toBeNull();
  });

  it('skips compat check when the field has no acceptsGroups', () => {
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
    };
    expect(fieldError(field, ['is_active'], customers)).toBeNull();
  });

  it('classifies unknown column types via the normalizeDbType fallback', () => {
    // `normalizeDbType` is deliberately lossy: any input that doesn't
    // match a known pattern lands on `String`. This makes the picker +
    // compat check consistent — there is no "unknown group" state at
    // runtime. An opaque type behaves like a String column.
    const field: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'columns', required: true,
      acceptsGroups: ['Numeric'],
    };
    const opaque: ColumnLike[] = [{ name: 'mystery', type: 'TotallyMadeUpType' }];
    const err = fieldError(field, ['mystery'], opaque);
    expect(err).toMatch(/"mystery" is String — incompatible/);
  });

  it('handles single-column fields too (type: column)', () => {
    const field: FieldSpec = {
      id: 'col', label: 'Col', type: 'column', required: true,
      acceptsGroups: ['Date & Time'],
    };
    expect(fieldError(field, 'created', customers)).toBeNull();
    expect(fieldError(field, 'country', customers)).toMatch(/"country" is String — incompatible/);
  });

  it('still produces "Pick a column" when value is empty (required wins)', () => {
    const field: FieldSpec = {
      id: 'col', label: 'Col', type: 'column', required: true,
      acceptsGroups: ['Numeric'],
    };
    expect(fieldError(field, null, customers)).toBe('Pick a column');
  });
});

describe('isParamsValid + getFieldErrors — propagate columns', () => {
  it('isParamsValid returns false when a picked column is incompatible', () => {
    const spec = getTransformSpec('Cast as Integer')!;
    const params = { columns: ['is_active'] }; // Boolean → Integer is impossible
    expect(isParamsValid(spec, params)).toBe(true);              // no schema → can't tell
    expect(isParamsValid(spec, params, customers)).toBe(false);  // schema → flagged
  });

  it('getFieldErrors surfaces compat error per field id', () => {
    const spec = getTransformSpec('Cast as Decimal')!;
    const params = { columns: ['is_active', 'created'], precision: 18, scale: 2 };
    const errs = getFieldErrors(spec, params, customers);
    expect(errs.columns).toMatch(/"is_active" is Boolean/);
  });

  it('Cast as String accepts every column group (no compat error possible)', () => {
    const spec = getTransformSpec('Cast as String')!;
    const params = { columns: ['is_active', 'created', 'spend'] };
    expect(isParamsValid(spec, params, customers)).toBe(true);
    expect(getFieldErrors(spec, params, customers)).toEqual({});
  });

  it('Cast as Date rejects a Boolean source', () => {
    const spec = getTransformSpec('Cast as Date')!;
    const params = { columns: ['is_active'] };
    const errs = getFieldErrors(spec, params, customers);
    expect(errs.columns).toMatch(/incompatible/);
    // Date accepts only String + Date & Time per the catalog.
    expect(errs.columns).toContain('Accepts: String, Date & Time');
  });
});

// ════════════════════════════════════════════════════════════════════
// Q.AGGREGATE — Phase E: spec-level tests for the new aggregationList
// FieldType + the legacy migration helper.
// ════════════════════════════════════════════════════════════════════

const aggField: FieldSpec = {
  id: 'aggregations', label: 'Aggregations', type: 'aggregationList', required: true,
};

describe('fieldError — aggregationList validation', () => {
  it('flags an empty list as missing when required', () => {
    expect(fieldError(aggField, [])).toBe('Add at least one aggregation');
    expect(fieldError(aggField, null)).toBe('Add at least one aggregation');
  });

  it('accepts a valid single-item list', () => {
    const items: AggregationItem[] = [
      { id: 'a1', fn: 'Sum', column: 'spend', alias: 'total' },
    ];
    expect(fieldError(aggField, items)).toBeNull();
  });

  it('rejects entries with an unknown function', () => {
    const items: AggregationItem[] = [
      { id: 'bad', fn: 'NotAFn' as any, column: 'spend', alias: 'x' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#1: choose a function/);
  });

  it('rejects entries with an empty alias', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'spend', alias: '   ' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#1: alias is required/);
  });

  it('flags duplicate aliases', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'spend', alias: 'x' },
      { id: 'b', fn: 'Avg', column: 'spend', alias: 'x' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#2: alias "x" is duplicated/);
  });

  it('rejects legacy "Custom expression" via the function-list guard', () => {
    // "Custom expression" was removed from AGGREGATION_FUNCTIONS for
    // security (raw SQL splice + service-role pool = cross-workspace
    // exfiltration). The function-list guard rejects it now; the
    // compiler also throws a clean deprecation error if a legacy
    // widget_snapshot row still carries it.
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Custom expression', expression: 'SUM(price * qty)', alias: 'rev' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#1: choose a function/);
  });

  it('rejects Percentile when percentile is missing or out of range', () => {
    const a: AggregationItem[] = [
      { id: 'a', fn: 'Percentile', column: 'spend', alias: 'p' },
    ];
    expect(fieldError(aggField, a)).toMatch(/#1: percentile must be between 0 and 100/);

    const b: AggregationItem[] = [
      { id: 'b', fn: 'Percentile', column: 'spend', percentile: 150, alias: 'p' },
    ];
    expect(fieldError(aggField, b)).toMatch(/percentile must be between 0 and 100/);
  });

  it('rejects Percentile without a column', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Percentile', percentile: 50, alias: 'p' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#1: pick a column/);
  });

  it('rejects regular fns without a column', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', alias: 'total' },
    ];
    expect(fieldError(aggField, items)).toMatch(/#1: pick a column/);
  });

  it('catches column type incompatibility when columns are supplied', () => {
    const fieldWithCompat: FieldSpec = {
      ...aggField,
      acceptsGroups: ['Numeric'],
    };
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'is_active', alias: 'x' },
    ];
    const err = fieldError(fieldWithCompat, items, customers);
    expect(err).toMatch(/#1:.*"is_active" is Boolean — incompatible/);
  });

  it('reports the FIRST failing item when multiple are bad', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'spend', alias: 'good' },
      { id: 'b', fn: 'Sum', column: 'spend', alias: '' }, // bad
      { id: 'c', fn: 'Sum', column: 'spend', alias: 'also_bad', }, // would be fine
    ];
    const err = fieldError(aggField, items);
    expect(err).toMatch(/#2:/);
  });
});

describe('coerceAggregations — legacy params migration', () => {
  it('returns the new-shape list as-is when present', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'spend', alias: 'total' },
    ];
    expect(coerceAggregations({ aggregations: items })).toEqual(items);
  });

  it('migrates legacy single Aggregate {fn, column, output}', () => {
    const out = coerceAggregations({
      fn: 'Sum',
      column: 'spend',
      output: '{col}_{fn}',
      group_by: ['country'],
    });
    expect(out).toEqual([
      { id: 'legacy_0', fn: 'Sum', column: 'spend', alias: 'spend_sum' },
    ]);
  });

  it('migrates legacy multi {fn, columns, output}', () => {
    const out = coerceAggregations({
      fn: 'Avg',
      columns: ['age', 'spend'],
      output: '{col}_{fn}',
    });
    expect(out).toEqual([
      { id: 'legacy_0', fn: 'Avg', column: 'age',   alias: 'age_avg'   },
      { id: 'legacy_1', fn: 'Avg', column: 'spend', alias: 'spend_avg' },
    ]);
  });

  it('falls back to {col}_{fn} when output pattern is missing', () => {
    const out = coerceAggregations({ fn: 'Sum', column: 'spend' });
    expect(out[0].alias).toBe('spend_sum');
  });

  it('honours custom output patterns', () => {
    const out = coerceAggregations({
      fn: 'Sum',
      column: 'spend',
      output: 'custom_{col}_total',
    });
    expect(out[0].alias).toBe('custom_spend_total');
  });

  it('returns [] when nothing recognisable is present', () => {
    expect(coerceAggregations({})).toEqual([]);
    expect(coerceAggregations({ group_by: ['country'] })).toEqual([]);
  });

  it('prefers new shape even when legacy keys are also present', () => {
    const items: AggregationItem[] = [
      { id: 'a', fn: 'Sum', column: 'spend', alias: 'total' },
    ];
    const out = coerceAggregations({
      aggregations: items,
      // Legacy keys hanging around — should be ignored.
      fn: 'Avg', column: 'age', output: '{col}_{fn}',
    });
    expect(out).toEqual(items);
  });
});

describe('Aggregate spec — defaultParams + isParamsValid integration', () => {
  it('defaultParams initialises aggregations to []', () => {
    const spec = getTransformSpec('Aggregate')!;
    const params = defaultParams(spec);
    expect(params).toEqual({ group_by: [], aggregations: [] });
  });

  it('isParamsValid is false for a freshly-defaulted Aggregate (empty list)', () => {
    const spec = getTransformSpec('Aggregate')!;
    expect(isParamsValid(spec, defaultParams(spec))).toBe(false);
  });

  it('isParamsValid is true once a complete aggregation is added', () => {
    const spec = getTransformSpec('Aggregate')!;
    const params = {
      ...defaultParams(spec),
      aggregations: [
        { id: 'a', fn: 'Sum', column: 'spend', alias: 'total' },
      ] as AggregationItem[],
    };
    expect(isParamsValid(spec, params)).toBe(true);
  });

  it('Aggregate multiple columns is no longer in the catalog', () => {
    expect(getTransformSpec('Aggregate multiple columns')).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase 6 — parseColumnOrLiteral parser. Covers the new typed shape
// (passes through), legacy raw-string heuristics (back-compat with
// pre-Phase-6 widgets), and edge cases (empty, null, non-string).
// ═══════════════════════════════════════════════════════════════════

describe('parseColumnOrLiteral — typed shape pass-through', () => {
  it('returns the value unchanged when it is already a ColumnOrLiteralValue', () => {
    const v: ColumnOrLiteralValue = {
      kind: 'literal', value: '42', literalType: 'Integer',
    };
    expect(parseColumnOrLiteral(v)).toBe(v);
  });

  it('preserves a column-mode value', () => {
    const v: ColumnOrLiteralValue = { kind: 'column', value: 'country' };
    expect(parseColumnOrLiteral(v)).toEqual(v);
  });
});

describe('parseColumnOrLiteral — legacy raw-string heuristics', () => {
  it('treats single-quoted strings as String literals (pre-Phase-6 convention)', () => {
    expect(parseColumnOrLiteral("'ES'")).toEqual({
      kind: 'literal', value: 'ES', literalType: 'String',
    });
  });

  it('unescapes embedded doubled single-quotes', () => {
    expect(parseColumnOrLiteral("'O''Reilly'")).toEqual({
      kind: 'literal', value: "O'Reilly", literalType: 'String',
    });
  });

  it('treats true/false (case-insensitive) as Boolean literals', () => {
    expect(parseColumnOrLiteral('true')).toEqual({
      kind: 'literal', value: 'true', literalType: 'Boolean',
    });
    expect(parseColumnOrLiteral('FALSE')).toEqual({
      kind: 'literal', value: 'false', literalType: 'Boolean',
    });
  });

  it('treats whole numbers as Integer literals', () => {
    expect(parseColumnOrLiteral('42')).toEqual({
      kind: 'literal', value: '42', literalType: 'Integer',
    });
    expect(parseColumnOrLiteral('-5')).toEqual({
      kind: 'literal', value: '-5', literalType: 'Integer',
    });
  });

  it('treats fractional / scientific numbers as Decimal literals', () => {
    expect(parseColumnOrLiteral('3.14')).toEqual({
      kind: 'literal', value: '3.14', literalType: 'Decimal',
    });
    expect(parseColumnOrLiteral('1.5e10')).toEqual({
      kind: 'literal', value: '1.5e10', literalType: 'Decimal',
    });
  });

  it('treats ISO YYYY-MM-DD as Date literals', () => {
    expect(parseColumnOrLiteral('2026-01-15')).toEqual({
      kind: 'literal', value: '2026-01-15', literalType: 'Date',
    });
  });

  it('falls through to column reference for bare identifiers', () => {
    expect(parseColumnOrLiteral('country')).toEqual({
      kind: 'column', value: 'country',
    });
    expect(parseColumnOrLiteral('user_age')).toEqual({
      kind: 'column', value: 'user_age',
    });
  });

  it('trims surrounding whitespace from raw strings', () => {
    expect(parseColumnOrLiteral('  age  ')).toEqual({
      kind: 'column', value: 'age',
    });
  });
});

describe('parseColumnOrLiteral — edge cases', () => {
  it('returns an empty literal for null / undefined', () => {
    expect(parseColumnOrLiteral(null)).toEqual({ kind: 'literal', value: '' });
    expect(parseColumnOrLiteral(undefined)).toEqual({ kind: 'literal', value: '' });
  });

  it('returns an empty literal for empty string', () => {
    expect(parseColumnOrLiteral('')).toEqual({ kind: 'literal', value: '' });
    expect(parseColumnOrLiteral('   ')).toEqual({ kind: 'literal', value: '' });
  });

  it('coerces non-string non-object values via String()', () => {
    expect(parseColumnOrLiteral(42)).toEqual({ kind: 'literal', value: '42' });
  });
});

describe('fieldError — Phase 6 columnOrLiteral required check', () => {
  const field: FieldSpec = {
    id: 'right', label: 'Right', type: 'columnOrLiteral', required: true,
  };
  it('flags an empty literal as missing', () => {
    const err = fieldError(field, { kind: 'literal', value: '' });
    expect(err).toBe('Required');
  });

  it('flags an empty column ref with the picker-style message', () => {
    const err = fieldError(field, { kind: 'column', value: '' });
    expect(err).toBe('Pick a column');
  });

  it('passes when the literal has a value', () => {
    expect(fieldError(field, { kind: 'literal', value: '42' })).toBeNull();
  });

  it('passes for a populated column ref (no acceptsGroups → no compat check)', () => {
    expect(fieldError(field, { kind: 'column', value: 'id' })).toBeNull();
  });

  it('flags a column ref against acceptsGroups mismatch', () => {
    const fieldNum: FieldSpec = {
      id: 'exp', label: 'Exponent', type: 'columnOrLiteral',
      required: true, acceptsGroups: ['Numeric'],
    };
    const err = fieldError(fieldNum, { kind: 'column', value: 'country' }, customers);
    expect(err).toContain('Numeric');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F0 — the field contract: numeric domains, conditional
// requiredness / visibility, acceptsTypes, and the structured-enum +
// predicate helpers. These lock in the vocabulary the per-category
// phases build on.
// ═══════════════════════════════════════════════════════════════════

describe('fieldError — Phase F0 numeric domain', () => {
  const intField: FieldSpec = {
    id: 'n', label: 'N', type: 'number', required: true, integer: true, min: 1,
  };

  it('rejects a non-integer when integer:true', () => {
    expect(fieldError(intField, 2.5)).toBe('Must be a whole number');
  });

  it('rejects a value below min', () => {
    expect(fieldError(intField, 0)).toBe('Must be at least 1');
  });

  it('accepts a value at the boundary', () => {
    expect(fieldError(intField, 1)).toBeNull();
  });

  it('rejects a value above max', () => {
    const f: FieldSpec = { id: 'p', label: 'P', type: 'number', max: 100 };
    expect(fieldError(f, 150)).toBe('Must be at most 100');
  });

  it('coerces a stringified number before range-checking (persisted / AI params)', () => {
    expect(fieldError(intField, '0' as unknown as number)).toBe('Must be at least 1');
  });

  it('required-empty wins over domain checks', () => {
    expect(fieldError(intField, null)).toBe('Enter a number');
  });
});

describe('fieldError — Phase F0 conditional requiredness (requiredWhen)', () => {
  // Models Cast's default_value: required only when on_error is
  // "Set to default".
  const field: FieldSpec = {
    id: 'default_value', label: 'Default', type: 'text',
    requiredWhen: { field: 'on_error', equals: 'Set to default' },
  };

  it('is required when the predicate matches', () => {
    expect(fieldError(field, '', undefined, { on_error: 'Set to default' })).toBe('Required');
  });

  it('is optional when the predicate does not match', () => {
    expect(fieldError(field, '', undefined, { on_error: 'Abort' })).toBeNull();
  });

  it('falls back to optional when params are not supplied (legacy callers)', () => {
    expect(fieldError(field, '')).toBeNull();
  });

  it('drives the real Cast as Integer spec end-to-end', () => {
    const spec = getTransformSpec('Cast as Integer')!;
    const base = { columns: ['country'] };
    // Abort mode → default_value irrelevant, params valid.
    expect(isParamsValid(spec, { ...base, on_error: 'Abort' }, customers)).toBe(true);
    // Set to default + empty default_value → invalid.
    expect(isParamsValid(spec, { ...base, on_error: 'Set to default', default_value: '' }, customers)).toBe(false);
    // Set to default + a value → valid again.
    expect(isParamsValid(spec, { ...base, on_error: 'Set to default', default_value: '0' }, customers)).toBe(true);
  });
});

describe('fieldError — Phase F0 conditional visibility (visibleWhen)', () => {
  const field: FieldSpec = {
    id: 'default_value', label: 'Default', type: 'text', required: true,
    visibleWhen: { field: 'on_error', equals: 'Set to default' },
  };

  it('a hidden field is exempt from validation even when required+empty', () => {
    expect(fieldError(field, '', undefined, { on_error: 'Abort' })).toBeNull();
  });

  it('a visible required field still validates', () => {
    expect(fieldError(field, '', undefined, { on_error: 'Set to default' })).toBe('Required');
  });
});

describe('fieldError — Phase F0 acceptsTypes (sub-group precision)', () => {
  // Models Bit shift: Numeric group, but integer-family only.
  const field: FieldSpec = {
    id: 'column', label: 'Column', type: 'column', required: true,
    acceptsGroups: ['Numeric'], acceptsTypes: ['Short', 'Integer', 'Long'],
  };

  it('accepts an integer-family column', () => {
    expect(fieldError(field, 'id', customers)).toBeNull();
  });

  it('rejects a Decimal column the group would have allowed', () => {
    const err = fieldError(field, 'spend', customers);
    expect(err).toMatch(/"spend" is Decimal — incompatible/);
    expect(err).toContain('Accepts: Short, Integer, Long');
  });

  it('resolves raw db-type aliases before matching (int8 → Long)', () => {
    const raw: ColumnLike[] = [{ name: 'big', type: 'int8' }];
    expect(fieldError(field, 'big', raw)).toBeNull();
  });
});

describe('Phase F0 helpers — predicates, visibility, options, canonical type', () => {
  it('evalFieldPredicate handles equals / in / notIn', () => {
    expect(evalFieldPredicate({ field: 'm', equals: 'x' }, { m: 'x' })).toBe(true);
    expect(evalFieldPredicate({ field: 'm', equals: 'x' }, { m: 'y' })).toBe(false);
    expect(evalFieldPredicate({ field: 'm', in: ['a', 'b'] }, { m: 'b' })).toBe(true);
    expect(evalFieldPredicate({ field: 'm', notIn: ['a'] }, { m: 'a' })).toBe(false);
  });

  it('isFieldRequired layers requiredWhen on top of static required', () => {
    const f: FieldSpec = { id: 'x', label: 'X', type: 'text', requiredWhen: { field: 'm', equals: 'on' } };
    expect(isFieldRequired(f, { m: 'on' })).toBe(true);
    expect(isFieldRequired(f, { m: 'off' })).toBe(false);
    expect(isFieldRequired({ id: 'y', label: 'Y', type: 'text', required: true })).toBe(true);
  });

  it('isFieldVisible defaults to visible without a predicate or params', () => {
    const f: FieldSpec = { id: 'x', label: 'X', type: 'text', visibleWhen: { field: 'm', equals: 'on' } };
    expect(isFieldVisible(f, { m: 'on' })).toBe(true);
    expect(isFieldVisible(f, { m: 'off' })).toBe(false);
    expect(isFieldVisible(f)).toBe(true); // no params → assume visible
    expect(isFieldVisible({ id: 'y', label: 'Y', type: 'text' }, {})).toBe(true);
  });

  it('normalizeEnumOptions widens bare strings and passes EnumOptions through', () => {
    const f: FieldSpec = {
      id: 'e', label: 'E', type: 'enum',
      options: ['Abort', { value: 'null', label: 'Set to NULL', description: 'Replace bad rows' }],
    };
    expect(normalizeEnumOptions(f)).toEqual([
      { value: 'Abort', label: 'Abort' },
      { value: 'null', label: 'Set to NULL', description: 'Replace bad rows' },
    ]);
  });

  it('getColumnCanonicalType resolves aliases and leaves opaque types verbatim', () => {
    expect(getColumnCanonicalType('int8')).toBe('Long');
    expect(getColumnCanonicalType('Integer')).toBe('Integer');
    expect(getColumnCanonicalType('WeirdType')).toBe('WeirdType');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F1 — production field types. The five new controls PRESERVE
// the persisted value shape of the fields they replace, so these tests
// pin both the parsers (back-compat with old JSON snapshots) and the
// validation wired into fieldError.
// ═══════════════════════════════════════════════════════════════════

describe('Phase F1 — valueList parser', () => {
  it('parses a JSON scalar-array string into display strings', () => {
    expect(parseValueList('["ES","FR",42,true]')).toEqual(['ES', 'FR', '42', 'true']);
  });
  it('empty string → empty list', () => {
    expect(parseValueList('')).toEqual([]);
    expect(parseValueList('[]')).toEqual([]);
  });
  it('tolerates a real array (legacy / AI)', () => {
    expect(parseValueList(['a', 1])).toEqual(['a', '1']);
  });
  it('returns null for malformed JSON or a non-array', () => {
    expect(parseValueList('[broken')).toBeNull();
    expect(parseValueList('{"a":1}')).toBeNull();
    expect(parseValueList('["ok", {"nested":1}]')).toBeNull(); // non-scalar member
  });
  it('serializeValueList round-trips', () => {
    expect(serializeValueList(['ES', 'FR'])).toBe('["ES","FR"]');
  });
});

describe('Phase F1 — keyValueList parser', () => {
  it('parses a JSON object string into ordered rows', () => {
    expect(parseKeyValueList('{"M":"Male","F":"Female"}')).toEqual([['M', 'Male'], ['F', 'Female']]);
  });
  it('empty string → empty rows', () => {
    expect(parseKeyValueList('')).toEqual([]);
    expect(parseKeyValueList('{}')).toEqual([]);
  });
  it('returns null for malformed JSON or a non-object', () => {
    expect(parseKeyValueList('{broken')).toBeNull();
    expect(parseKeyValueList('["a","b"]')).toBeNull();
  });
  it('serializeKeyValueList drops blank keys and last-wins on dups', () => {
    expect(serializeKeyValueList([['a', '1'], ['', 'x'], ['a', '2']])).toBe('{"a":"2"}');
  });
});

describe('Phase F1 — fieldError for the new list types', () => {
  it('valueList: required + empty fails, populated passes, malformed flagged', () => {
    const f: FieldSpec = { id: 'values', label: 'Values', type: 'valueList', required: true };
    expect(fieldError(f, '[]')).toBe('Add at least one value');
    expect(fieldError(f, '["ES"]')).toBeNull();
    expect(fieldError(f, '[broken')).toBe('Invalid list');
  });
  it('valueList: malformed non-empty flagged even when optional', () => {
    const f: FieldSpec = { id: 'values', label: 'Values', type: 'valueList' };
    expect(fieldError(f, '[broken')).toBe('Invalid list');
    expect(fieldError(f, '[]')).toBeNull();
  });
  it('keyValueList: required empty fails, populated passes, malformed flagged', () => {
    const f: FieldSpec = { id: 'm', label: 'Mappings', type: 'keyValueList', required: true };
    expect(fieldError(f, '{}')).toBe('Add at least one mapping');
    expect(fieldError(f, '{"M":"Male"}')).toBeNull();
    expect(fieldError(f, '{broken')).toBe('Invalid mapping');
  });
  it('orderedColumns: behaves like columns (required + compat)', () => {
    const f: FieldSpec = {
      id: 'columns', label: 'Columns', type: 'orderedColumns', required: true,
      acceptsGroups: ['Numeric'],
    };
    expect(fieldError(f, [])).toBe('Pick at least one column');
    expect(fieldError(f, ['spend'], customers)).toBeNull();
    expect(fieldError(f, ['country'], customers)).toMatch(/"country" is String — incompatible/);
  });
  it('outputName: required-empty behaves like text', () => {
    const f: FieldSpec = { id: 'output', label: 'Output', type: 'outputName', required: true };
    expect(fieldError(f, '')).toBe('Required');
    expect(fieldError(f, 'result')).toBeNull();
  });
});

describe('Phase F1 — defaultParams for the new types', () => {
  it('seeds the right empty shape per type', () => {
    const spec = {
      name: 'X', fields: [
        { id: 'a', label: 'A', type: 'valueList' as const },
        { id: 'b', label: 'B', type: 'keyValueList' as const },
        { id: 'c', label: 'C', type: 'orderedColumns' as const },
        { id: 'd', label: 'D', type: 'outputName' as const },
        { id: 'e', label: 'E', type: 'toggle' as const, default: 'No' },
      ],
    };
    expect(defaultParams(spec)).toEqual({ a: '[]', b: '{}', c: [], d: '', e: 'No' });
  });
});

describe('Phase F1 — pilot catalog wiring uses the new types', () => {
  it('Is in uses valueList for its values', () => {
    const f = getTransformSpec('Is in')!.fields.find((x) => x.id === 'values');
    expect(f?.type).toBe('valueList');
  });
  it('Map values uses keyValueList + conditional default_value', () => {
    const spec = getTransformSpec('Map values')!;
    expect(spec.fields.find((x) => x.id === 'mappings')?.type).toBe('keyValueList');
    expect(spec.fields.find((x) => x.id === 'default_value')?.requiredWhen)
      .toEqual({ field: 'on_error', equals: 'Set to default' });
  });
  it('Coalesce uses orderedColumns + outputName', () => {
    const spec = getTransformSpec('Coalesce')!;
    expect(spec.fields.find((x) => x.id === 'columns')?.type).toBe('orderedColumns');
    expect(spec.fields.find((x) => x.id === 'output')?.type).toBe('outputName');
  });
  it('Clean string toggles still default to the same string values', () => {
    const spec = getTransformSpec('Clean string')!;
    const trim = spec.fields.find((x) => x.id === 'trim');
    expect(trim?.type).toBe('toggle');
    expect(defaultParams(spec).trim).toBe('Yes');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F2 — fieldError mirrors the compiler's format validation
// (regex / array-predicate) inline, attributed to the field, with the
// parser's caret-position message.
// ═══════════════════════════════════════════════════════════════════

describe('Phase F2 — fieldError format: regex', () => {
  const f: FieldSpec = { id: 'pattern', label: 'Pattern', type: 'text', required: true, format: 'regex' };
  it('passes a valid pattern', () => {
    expect(fieldError(f, '^[a-z]+$')).toBeNull();
  });
  it('flags an invalid pattern with the JS error', () => {
    const err = fieldError(f, '[unclosed');
    expect(err).toMatch(/^Invalid regex —/);
  });
  it('empty still owned by the required check', () => {
    expect(fieldError(f, '')).toBe('Required');
  });
  it('real Match regex spec carries format: regex', () => {
    expect(getTransformSpec('Match regex')!.fields.find((x) => x.id === 'pattern')?.format).toBe('regex');
  });
});

describe('Phase F2 — fieldError format: arrayPredicate', () => {
  const f: FieldSpec = { id: 'expression', label: 'Predicate', type: 'expression', required: true, format: 'arrayPredicate' };
  it('passes a valid predicate', () => {
    expect(fieldError(f, 'x.price > 100')).toBeNull();
  });
  it('flags a malformed predicate with a caret column', () => {
    const err = fieldError(f, 'x.price >');
    expect(err).toMatch(/Array predicate:/);
    expect(err).toMatch(/column \d+/);
  });
  it('real Array filter spec carries format: arrayPredicate', () => {
    expect(getTransformSpec('Array filter')!.fields.find((x) => x.id === 'expression')?.format).toBe('arrayPredicate');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Phase F5 — picker copy, recategorisation, and capability gates.
// ═══════════════════════════════════════════════════════════════════

describe('Phase F5 — picker categorisation + capability gates', () => {
  it('Current date / Current timestamp surface under Date & Time (pickerGroups)', () => {
    expect(getTransformSpec('Current date')!.pickerGroups).toEqual(['Date & Time']);
    expect(getTransformSpec('Current timestamp')!.pickerGroups).toEqual(['Date & Time']);
  });

  it('Convert between time units shows under both Numeric and Date & Time', () => {
    expect(getTransformSpec('Convert between time units')!.pickerGroups).toEqual(['Numeric', 'Date & Time']);
  });

  it('PG13-only transforms are capability-gated', () => {
    expect(getTransformSpec('Unicode normalize')!.requiresCapability).toBe('pg13');
    expect(getTransformSpec('Generate UUID v4')!.requiresCapability).toBe('pg13');
  });

  it('popular transforms carry a one-line description for the picker', () => {
    for (const t of getPopularNames()) {
      expect(getTransformSpec(t)?.description, `${t} should have a description`).toBeTruthy();
    }
  });
});

function getPopularNames(): string[] {
  return ['Aggregate', 'Filter rows', 'Coalesce', 'Limit', 'Round', 'Equals', 'Is null', 'Date difference'];
}
