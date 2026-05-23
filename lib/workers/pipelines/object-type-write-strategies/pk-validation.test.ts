// lib/workers/pipelines/object-type-write-strategies/pk-validation.test.ts
// ═══════════════════════════════════════════════════════════════════
// Pure-function tests for the object_type PK validators. Both
// `validateObjectTypePkColumn` (column-exists check + single-PK
// enforcement) and `validatePkColumnUnchanged` (append_new re-deploy
// guard) are deterministic over their inputs, so we exercise them
// without any DB stand-in.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import {
  validateObjectTypePkColumn,
  validatePkColumnUnchanged,
} from './pk-validation';
import { WriteModeConfigError } from '../dataset-write-strategies/errors';

const col = (name: string, type: string): SchemaColumn => ({ name, type, nullable: true });

describe('validateObjectTypePkColumn', () => {
  const schema: SchemaColumn[] = [
    col('id',     'Integer'),
    col('email',  'String'),
    col('region', 'String'),
  ];

  it('returns null when the user picked no PK (heuristic fallback signal)', () => {
    expect(validateObjectTypePkColumn([], schema, 'orders')).toBeNull();
  });

  it('returns the resolved SchemaColumn for a single valid pick', () => {
    const result = validateObjectTypePkColumn(['email'], schema, 'orders');
    expect(result).not.toBeNull();
    expect(result!.name).toBe('email');
    expect(result!.type).toBe('String');
  });

  it('throws WriteModeConfigError code=pk_column_not_in_projection for unknown column', () => {
    let caught: unknown;
    try { validateObjectTypePkColumn(['ghost'], schema, 'orders'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WriteModeConfigError);
    expect((caught as WriteModeConfigError).code).toBe('pk_column_not_in_projection');
    expect((caught as WriteModeConfigError).columns).toEqual(['ghost']);
    expect((caught as WriteModeConfigError).message).toContain('"ghost"');
    expect((caught as WriteModeConfigError).message).toContain('orders');
  });

  it('rejects multi-column PK picks even if all columns are valid', () => {
    // object_types.primary_key_column is a single TEXT field — the UI
    // enforces max=1, but a malformed spec smuggling in 2 columns
    // must fail loudly rather than silently keep the first.
    let caught: unknown;
    try { validateObjectTypePkColumn(['id', 'email'], schema, 'orders'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WriteModeConfigError);
    expect((caught as WriteModeConfigError).code).toBe('pk_column_not_in_projection');
    expect((caught as WriteModeConfigError).message).toContain('single primary key');
    // Surplus picks (everything past index 0) are surfaced as the error columns
    expect((caught as WriteModeConfigError).columns).toEqual(['email']);
  });

  it('prefixes the output name on missing-column errors', () => {
    let caught: unknown;
    try { validateObjectTypePkColumn(['nope'], schema, 'my output'); }
    catch (e) { caught = e; }
    expect((caught as Error).message).toMatch(/^Output "my output":/);
  });
});

describe('validatePkColumnUnchanged', () => {
  it('is a no-op when previousPkColumn is null (first deploy)', () => {
    expect(() => validatePkColumnUnchanged('email', null, 'orders')).not.toThrow();
  });

  it('is a no-op when new === previous (matching)', () => {
    expect(() => validatePkColumnUnchanged('id', 'id', 'orders')).not.toThrow();
  });

  it('throws WriteModeConfigError code=primary_key_column_changed on mismatch', () => {
    let caught: unknown;
    try { validatePkColumnUnchanged('email', 'id', 'orders'); }
    catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(WriteModeConfigError);
    expect((caught as WriteModeConfigError).code).toBe('primary_key_column_changed');
  });

  it('error message lists both the previous and the new PK column', () => {
    let caught: unknown;
    try { validatePkColumnUnchanged('email', 'id', 'orders'); }
    catch (e) { caught = e; }
    const msg = (caught as Error).message;
    expect(msg).toContain('"id"');     // previous
    expect(msg).toContain('"email"');  // new
  });

  it('error message tells the user how to recover (revert or switch mode)', () => {
    let caught: unknown;
    try { validatePkColumnUnchanged('email', 'id', 'orders'); }
    catch (e) { caught = e; }
    const msg = (caught as Error).message;
    expect(msg.toLowerCase()).toContain('snapshot replace');
  });

  it('error.columns carries the new PK for the deploy panel to highlight', () => {
    let caught: unknown;
    try { validatePkColumnUnchanged('email', 'id', 'orders'); }
    catch (e) { caught = e; }
    expect((caught as WriteModeConfigError).columns).toEqual(['email']);
  });

  it('prefixes the output name on the error message', () => {
    let caught: unknown;
    try { validatePkColumnUnchanged('email', 'id', 'my output'); }
    catch (e) { caught = e; }
    expect((caught as Error).message).toMatch(/^Output "my output":/);
  });
});
