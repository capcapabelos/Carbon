// lib/pipelines/problems.test.ts
import { describe, it, expect } from 'vitest';
import {
  problem,
  reportFromError,
  ProblemReportError,
  type ProblemReport,
} from './problems';

describe('problem()', () => {
  it('builds a ProblemReportError carrying the partial report', () => {
    const err = problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: 'X is required',
    });
    expect(err).toBeInstanceOf(ProblemReportError);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('X is required');
    expect(err.report.code).toBe('MISSING_PARAM');
    expect(err.report.severity).toBe('error');
    expect(err.report.dimension).toBe('param');
  });

  it('preserves optional actionable + context fields', () => {
    const err = problem({
      severity: 'warning',
      dimension: 'type-guard',
      code: 'TYPE_HOMOGENEITY',
      message: 'mixed types',
      actionable: 'Cast first',
      context: { columns: ['a', 'b'], groups: ['Numeric', 'String'] },
    });
    expect(err.report.actionable).toBe('Cast first');
    expect(err.report.context).toEqual({
      columns: ['a', 'b'],
      groups: ['Numeric', 'String'],
    });
  });

  it('sets the .name property to ProblemReportError for stack traces', () => {
    const err = problem({
      severity: 'error',
      dimension: 'compile',
      code: 'COMPILE_ERROR',
      message: 'boom',
    });
    expect(err.name).toBe('ProblemReportError');
  });
});

describe('reportFromError()', () => {
  it('preserves the structured report from a ProblemReportError', () => {
    const err = problem({
      severity: 'error',
      dimension: 'schema',
      code: 'COLUMN_NOT_FOUND',
      message: 'col "X" not found',
      context: { column: 'X' },
    });
    const rep: ProblemReport = reportFromError(err, 'w1');
    expect(rep.widgetId).toBe('w1');
    expect(rep.code).toBe('COLUMN_NOT_FOUND');
    expect(rep.context).toEqual({ column: 'X' });
    expect(rep.message).toBe('col "X" not found');
  });

  it('wraps a plain Error as COMPILE_ERROR with severity error', () => {
    const rep = reportFromError(new Error('boom'), 'w2');
    expect(rep.widgetId).toBe('w2');
    expect(rep.code).toBe('COMPILE_ERROR');
    expect(rep.severity).toBe('error');
    expect(rep.dimension).toBe('compile');
    expect(rep.message).toBe('boom');
  });

  it('wraps a non-Error string as COMPILE_ERROR', () => {
    const rep = reportFromError('plain string error', 'w3');
    expect(rep.code).toBe('COMPILE_ERROR');
    expect(rep.message).toBe('plain string error');
  });

  it('falls back to "Unknown compile error" for null', () => {
    const rep = reportFromError(null, 'w4');
    expect(rep.message).toBe('Unknown compile error');
    expect(rep.code).toBe('COMPILE_ERROR');
  });

  it('falls back to "Unknown compile error" for undefined', () => {
    const rep = reportFromError(undefined, 'w5');
    expect(rep.message).toBe('Unknown compile error');
  });

  it('attaches the supplied widgetId to a structured report', () => {
    const err = problem({
      severity: 'error',
      dimension: 'param',
      code: 'MISSING_PARAM',
      message: 'foo required',
    });
    const rep = reportFromError(err, 'widget-42');
    expect(rep.widgetId).toBe('widget-42');
  });
});
