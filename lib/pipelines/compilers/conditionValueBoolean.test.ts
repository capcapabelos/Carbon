// lib/pipelines/compilers/conditionValueBoolean.test.ts
// ═══════════════════════════════════════════════════════════════════
// Covers the boolean-predicate emitters added to EXPRESSION_COMPILERS
// so row-level data expectations (and Split) can compile any boolean
// expression the PipelineConditionInput can author.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { compileConditionValue, type CompileCtx } from './split';
import type { ConditionValue, ExpressionArg } from '../conditionValue';
import type { SchemaColumn } from './_helpers';

const SCHEMA: SchemaColumn[] = [
  { name: 'amount', type: 'Double', nullable: true },
  { name: 'region', type: 'String', nullable: true },
];
const ctx: CompileCtx = { sourceRef: '__s', schema: SCHEMA };

const col = (columnName: string): ConditionValue => ({ kind: 'column', columnName });
const val = (baseType: string, value: string): ConditionValue => ({ kind: 'value', baseType, value });
const expr = (expressionId: string, args: Record<string, ExpressionArg>): ConditionValue =>
  ({ kind: 'expression', expressionId, args });

const c = (v: ConditionValue) => compileConditionValue(v, ctx);

describe('boolean expression compilers', () => {
  it('comparisons emit the right SQL operator', () => {
    expect(c(expr('greater_than', { a: col('amount'), b: val('Double', '0') }))).toContain('"amount" >');
    expect(c(expr('greater_than_or_equal', { a: col('amount'), b: val('Double', '0') }))).toContain('>=');
    expect(c(expr('less_than', { a: col('amount'), b: val('Double', '0') }))).toContain('"amount" <');
    expect(c(expr('less_than_or_equal', { a: col('amount'), b: val('Double', '0') }))).toContain('<=');
  });

  it('equals respects null_safe', () => {
    expect(c(expr('equals', { a: col('region'), b: val('String', 'x'), null_safe: true })))
      .toContain('IS NOT DISTINCT FROM');
    expect(c(expr('equals', { a: col('region'), b: val('String', 'x'), null_safe: false })))
      .toMatch(/=(?!.*DISTINCT)/);
    expect(c(expr('not_equals', { a: col('region'), b: val('String', 'x'), null_safe: true })))
      .toContain('IS DISTINCT FROM');
  });

  it('and / or / not compose nested predicates', () => {
    const gt = expr('greater_than', { a: col('amount'), b: val('Double', '0') });
    const nn = expr('is_not_null', { value: col('region') });
    expect(c(expr('and', { conditions: [gt, nn] }))).toContain(' AND ');
    expect(c(expr('or', { conditions: [gt, nn] }))).toContain(' OR ');
    expect(c(expr('not', { condition: gt }))).toContain('NOT (');
    // empty variadic → identity element, not a syntax error
    expect(c(expr('and', { conditions: [] }))).toBe('TRUE');
    expect(c(expr('or', { conditions: [] }))).toBe('FALSE');
  });

  it('is_null / is_not_null honour treat_empty_as_null', () => {
    expect(c(expr('is_null', { value: col('region') }))).toContain('IS NULL');
    expect(c(expr('is_null', { value: col('region'), treat_empty_as_null: true }))).toContain("= ''");
    expect(c(expr('is_not_null', { value: col('region') }))).toContain('IS NOT NULL');
    expect(c(expr('is_not_null', { value: col('region'), treat_empty_as_null: true }))).toContain("<> ''");
  });

  it('is_in emits an IN list (FALSE when empty)', () => {
    expect(c(expr('is_in', { value: col('region'), options: [val('String', 'a'), val('String', 'b')] })))
      .toContain(' IN (');
    expect(c(expr('is_in', { value: col('region'), options: [] }))).toBe('FALSE');
  });

  it('starts_with / ends_with emit + honour ignore_case', () => {
    expect(c(expr('starts_with', { string: col('region'), prefix: val('String', 'EU') })))
      .toContain('starts_with(');
    expect(c(expr('starts_with', { string: col('region'), prefix: val('String', 'eu'), ignore_case: true })))
      .toContain('lower(');
    expect(c(expr('ends_with', { string: col('region'), suffix: val('String', '_x') })))
      .toContain('RIGHT(');
  });
});
