// lib/pipelines/modelInputCompiler.test.ts
//
// Pure-function tests for compileModelInputProjection. Pin down:
//  - column / value / expression mappings compile to signature-typed,
//    signature-named projections
//  - required-coverage, column-existence, and type-mismatch guards fire
//  - optional unmapped inputs are skipped silently

import { describe, expect, it } from 'vitest';
import { compileModelInputProjection, type SchemaColumn, type ModelSignatureInput } from './modelInputCompiler';
import type { ConditionValue } from './conditionValue';

const SCHEMA: SchemaColumn[] = [
  { name: 'age', type: 'Integer', nullable: false },
  { name: 'name', type: 'String', nullable: true },
  { name: 'meta', type: 'Object', nullable: true },
];

const INPUTS: ModelSignatureInput[] = [
  { name: 'age', type: 'long' },
  { name: 'label', type: 'string' },
];

describe('compileModelInputProjection', () => {
  it('compiles a column mapping into a signature-typed, signature-named projection', () => {
    const mappings: Record<string, ConditionValue> = {
      age: { kind: 'column', columnName: 'age' },
      label: { kind: 'column', columnName: 'name' },
    };
    const out = compileModelInputProjection(mappings, INPUTS, SCHEMA);
    expect(out.problems).toEqual([]);
    expect(out.compiledInputs).toHaveLength(2);
    const ageSql = out.compiledInputs.find((c) => c.name === 'age')!;
    expect(ageSql.baseType).toBe('Long');         // long → Long
    expect(ageSql.sql).toContain('AS "age"');
    expect(ageSql.sql).toContain('::bigint');       // Long → bigint
    const labelSql = out.compiledInputs.find((c) => c.name === 'label')!;
    expect(labelSql.sql).toContain('::text');       // string → String → text
    expect(labelSql.sql).toContain('AS "label"');
  });

  it('compiles a literal value mapping', () => {
    const mappings: Record<string, ConditionValue> = {
      age: { kind: 'value', baseType: 'Integer', value: '42' },
      label: { kind: 'value', baseType: 'String', value: 'x' },
    };
    const out = compileModelInputProjection(mappings, INPUTS, SCHEMA);
    expect(out.problems).toEqual([]);
    expect(out.compiledInputs.find((c) => c.name === 'age')!.sql).toContain('AS "age"');
  });

  it('flags a missing required input', () => {
    const out = compileModelInputProjection({ age: { kind: 'column', columnName: 'age' } }, INPUTS, SCHEMA);
    expect(out.problems).toEqual([
      { inputName: 'label', code: 'MISSING_REQUIRED', message: expect.stringContaining('label') },
    ]);
  });

  it('flags a column that is not in the upstream schema', () => {
    const mappings: Record<string, ConditionValue> = {
      age: { kind: 'column', columnName: 'nonexistent' },
      label: { kind: 'column', columnName: 'name' },
    };
    const out = compileModelInputProjection(mappings, INPUTS, SCHEMA);
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0]).toMatchObject({ inputName: 'age', code: 'COLUMN_NOT_FOUND' });
  });

  it('flags a type-incompatible column (Object → numeric input)', () => {
    const mappings: Record<string, ConditionValue> = {
      age: { kind: 'column', columnName: 'meta' }, // Object column → Long input
      label: { kind: 'column', columnName: 'name' },
    };
    const out = compileModelInputProjection(mappings, INPUTS, SCHEMA);
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0]).toMatchObject({ inputName: 'age', code: 'TYPE_MISMATCH' });
  });

  it('skips optional unmapped inputs without a problem', () => {
    const inputs: ModelSignatureInput[] = [
      { name: 'age', type: 'long' },
      { name: 'note', type: 'string', optional: true },
    ];
    const out = compileModelInputProjection({ age: { kind: 'column', columnName: 'age' } }, inputs, SCHEMA);
    expect(out.problems).toEqual([]);
    expect(out.compiledInputs).toHaveLength(1);
    expect(out.compiledInputs[0].name).toBe('age');
  });

  it('detects column refs nested inside an expression (cast)', () => {
    const mappings: Record<string, ConditionValue> = {
      age: { kind: 'expression', expressionId: 'cast', args: { value: { kind: 'column', columnName: 'ghost' }, target_type: 'Long' } },
      label: { kind: 'column', columnName: 'name' },
    };
    const out = compileModelInputProjection(mappings, INPUTS, SCHEMA);
    expect(out.problems.some((p) => p.code === 'COLUMN_NOT_FOUND' && p.inputName === 'age')).toBe(true);
  });
});
