// lib/workers/pipelines/dataset-output-materialiser.pk.test.ts
// ═══════════════════════════════════════════════════════════════════
// Unifies the produced dataset's PK marker with the write-mode merge
// key. These cover the two pure helpers that decide:
//   1. resolveEffectivePrimaryKeys — pick > upstream-PK fallback > none
//   2. reconcileOutputPrimaryKey   — stamp isPrimaryKey on exactly the
//      merge-key columns, clearing any drifted upstream flag.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  resolveEffectivePrimaryKeys,
  reconcileOutputPrimaryKey,
} from './dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

const col = (name: string, isPrimaryKey?: boolean): SchemaColumn => ({
  name, type: 'String', nullable: true, ...(isPrimaryKey ? { isPrimaryKey } : {}),
});

describe('resolveEffectivePrimaryKeys', () => {
  it("uses the user's explicit pick when present", () => {
    expect(resolveEffectivePrimaryKeys(['sku'], ['id'], true)).toEqual(['sku']);
  });

  it('falls back to the upstream PK for PK-requiring modes when no pick', () => {
    expect(resolveEffectivePrimaryKeys([], ['id'], true)).toEqual(['id']);
  });

  it('resolves to empty for non-PK modes (strategy ignores the key)', () => {
    expect(resolveEffectivePrimaryKeys([], ['id'], false)).toEqual([]);
  });

  it('still prefers an explicit pick even for non-PK modes', () => {
    // The pick wins regardless; non-PK strategies just won't use it.
    expect(resolveEffectivePrimaryKeys(['a'], ['id'], false)).toEqual(['a']);
  });

  it('carries composite upstream keys through the fallback', () => {
    expect(resolveEffectivePrimaryKeys([], ['org', 'sku'], true)).toEqual(['org', 'sku']);
  });
});

describe('reconcileOutputPrimaryKey', () => {
  it('stamps isPrimaryKey on exactly the merge-key columns', () => {
    const schema = [col('id'), col('sku'), col('qty')];
    const out = reconcileOutputPrimaryKey(schema, ['sku']);
    expect(out.map((c) => [c.name, !!c.isPrimaryKey])).toEqual([
      ['id', false], ['sku', true], ['qty', false],
    ]);
  });

  it('clears a drifted upstream PK flag when the user picked another column', () => {
    // Upstream said `id`, user merges on `sku` → produced PK must be sku only.
    const schema = [col('id', true), col('sku'), col('qty')];
    const out = reconcileOutputPrimaryKey(schema, ['sku']);
    expect(out.find((c) => c.name === 'id')!.isPrimaryKey).toBe(false);
    expect(out.find((c) => c.name === 'sku')!.isPrimaryKey).toBe(true);
  });

  it('marks every column of a composite merge key', () => {
    const schema = [col('org'), col('sku'), col('qty')];
    const out = reconcileOutputPrimaryKey(schema, ['org', 'sku']);
    expect(out.filter((c) => c.isPrimaryKey).map((c) => c.name)).toEqual(['org', 'sku']);
  });

  it('does not mutate the input array', () => {
    const schema = [col('id', true), col('sku')];
    reconcileOutputPrimaryKey(schema, ['sku']);
    expect(schema[0].isPrimaryKey).toBe(true); // original untouched
  });
});
