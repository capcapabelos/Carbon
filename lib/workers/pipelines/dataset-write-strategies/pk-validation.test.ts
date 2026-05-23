// lib/workers/pipelines/dataset-write-strategies/pk-validation.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pre-flight PK validator tests. The function is pure: input is
// (pkColumns: string[], outputSchema: SchemaColumn[], outputName:
// string), output is either the resolved SchemaColumn[] or a
// `WriteModeConfigError` throw. We exercise both the success path
// and each failure code.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { validatePkColumns } from './pk-validation';
import { WriteModeConfigError } from './errors';

const col = (name: string, type: string): SchemaColumn => ({ name, type, nullable: true });

describe('validatePkColumns', () => {
  const schema: SchemaColumn[] = [
    col('id',     'Integer'),
    col('email',  'String'),
    col('region', 'String'),
  ];

  it('returns the resolved SchemaColumn[] in the user-picked order', () => {
    const result = validatePkColumns(['email', 'id'], schema, 'orders');
    expect(result.map((c) => c.name)).toEqual(['email', 'id']);
    expect(result.map((c) => c.type)).toEqual(['String', 'Integer']);
  });

  it('handles single PK column', () => {
    const result = validatePkColumns(['id'], schema, 'orders');
    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe('id');
  });

  it('throws WriteModeConfigError with code=missing_primary_keys when list is empty', () => {
    let caught: unknown;
    try { validatePkColumns([], schema, 'orders'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WriteModeConfigError);
    expect((caught as WriteModeConfigError).code).toBe('missing_primary_keys');
    expect((caught as WriteModeConfigError).message).toContain('orders');
    expect((caught as WriteModeConfigError).message)
      .toContain('requires at least one primary key column');
  });

  it('throws WriteModeConfigError with code=pk_column_not_in_projection when a PK is missing', () => {
    let caught: unknown;
    try { validatePkColumns(['id', 'ghost'], schema, 'orders'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WriteModeConfigError);
    expect((caught as WriteModeConfigError).code).toBe('pk_column_not_in_projection');
    expect((caught as WriteModeConfigError).columns).toEqual(['ghost']);
    expect((caught as WriteModeConfigError).message).toContain('"ghost"');
    expect((caught as WriteModeConfigError).message).toContain('orders');
  });

  it('lists every missing PK column in the error.columns array', () => {
    let caught: unknown;
    try { validatePkColumns(['a', 'b', 'c'], schema, 'orders'); }
    catch (e) { caught = e; }
    expect((caught as WriteModeConfigError).columns).toEqual(['a', 'b', 'c']);
  });

  it('singularizes / pluralizes "column" in the error message', () => {
    const single = (() => {
      try { validatePkColumns(['a'], schema, 'orders'); }
      catch (e) { return (e as Error).message; }
    })();
    const multi = (() => {
      try { validatePkColumns(['a', 'b'], schema, 'orders'); }
      catch (e) { return (e as Error).message; }
    })();
    expect(single).toContain('primary key column ');
    expect(single).not.toContain('primary key columns ');
    expect(multi).toContain('primary key columns ');
  });

  it('prefixes the output name on every error', () => {
    const empty = (() => {
      try { validatePkColumns([], schema, 'my output'); }
      catch (e) { return (e as Error).message; }
    })();
    const missing = (() => {
      try { validatePkColumns(['nope'], schema, 'my output'); }
      catch (e) { return (e as Error).message; }
    })();
    expect(empty).toMatch(/^Output "my output":/);
    expect(missing).toMatch(/^Output "my output":/);
  });
});

describe('WriteModeConfigError', () => {
  it('preserves code, columns and message', () => {
    const err = new WriteModeConfigError(
      'pk_column_not_in_projection',
      'oops',
      ['foo', 'bar'],
    );
    expect(err.code).toBe('pk_column_not_in_projection');
    expect(err.columns).toEqual(['foo', 'bar']);
    expect(err.message).toBe('oops');
    expect(err.name).toBe('WriteModeConfigError');
  });

  it('defaults columns to empty array', () => {
    const err = new WriteModeConfigError('missing_primary_keys', 'oops');
    expect(err.columns).toEqual([]);
  });

  it('is catchable as an Error', () => {
    const err = new WriteModeConfigError('missing_primary_keys', 'oops');
    expect(err).toBeInstanceOf(Error);
  });
});
