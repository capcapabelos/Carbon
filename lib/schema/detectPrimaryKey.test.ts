// lib/schema/detectPrimaryKey.test.ts
// ═══════════════════════════════════════════════════════════════════
// Covers the PK heuristic + the two reconciliation helpers used at the
// dataset-writer schema chokepoint. carryOverPrimaryKey is the key
// addition: it preserves an introspected PK across the row-inference
// sync paths (initial_load schemaless / incremental_poll) so those
// writes never wipe an established key.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  detectPrimaryKeyIndex,
  ensurePrimaryKey,
  carryOverPrimaryKey,
} from './detectPrimaryKey';

// Local fixture shape — optional type + isPrimaryKey so the generic
// helpers' T carries isPrimaryKey through to the asserted results.
type Col = { name: string; type?: string; isPrimaryKey?: boolean };

describe('detectPrimaryKeyIndex', () => {
  it('prefers an already-flagged column over heuristics', () => {
    const cols: Col[] = [{ name: 'id' }, { name: 'sku', isPrimaryKey: true }];
    expect(detectPrimaryKeyIndex(cols)).toBe(1);
  });
  it('falls back to exact id, then <x>_id, then synonyms', () => {
    expect(detectPrimaryKeyIndex([{ name: 'name' }, { name: 'id' }])).toBe(1);
    // both end in _id → shortest name wins: order_id (8) < customer_id (11)
    expect(detectPrimaryKeyIndex([{ name: 'customer_id' }, { name: 'order_id' }])).toBe(1);
    expect(detectPrimaryKeyIndex([{ name: 'name' }, { name: 'uuid' }])).toBe(1);
  });
  it('returns -1 when nothing matches', () => {
    expect(detectPrimaryKeyIndex([{ name: 'a' }, { name: 'b' }])).toBe(-1);
  });
});

describe('ensurePrimaryKey', () => {
  it('stamps the heuristic pick when no PK present', () => {
    const input: Col[] = [{ name: 'name', type: 'String' }, { name: 'id', type: 'Integer' }];
    const out = ensurePrimaryKey(input);
    expect(out[1].isPrimaryKey).toBe(true);
    expect(out[0].isPrimaryKey).toBeUndefined();
  });
  it('is a verbatim no-op when a PK already exists', () => {
    const input: Col[] = [{ name: 'sku', type: 'String', isPrimaryKey: true }, { name: 'qty', type: 'Integer' }];
    expect(ensurePrimaryKey(input)).toBe(input); // same reference
  });
  it('returns the input reference when no candidate emerges', () => {
    const input: Col[] = [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }];
    expect(ensurePrimaryKey(input)).toBe(input);
  });
});

describe('carryOverPrimaryKey', () => {
  const inferred: Col[] = [
    { name: 'sku', type: 'String' },
    { name: 'qty', type: 'Integer' },
  ];

  it('copies an introspected PK from the existing schema by column name', () => {
    const existing: Col[] = [
      { name: 'sku', type: 'String', isPrimaryKey: true },
      { name: 'qty', type: 'Integer' },
    ];
    const out = carryOverPrimaryKey(inferred, existing);
    expect(out[0].isPrimaryKey).toBe(true);
    expect(out[1].isPrimaryKey).toBeUndefined();
  });

  it('preserves composite keys (every existing PK column)', () => {
    const cols: Col[] = [{ name: 'org' }, { name: 'sku' }, { name: 'qty' }];
    const existing: Col[] = [
      { name: 'org', isPrimaryKey: true },
      { name: 'sku', isPrimaryKey: true },
      { name: 'qty' },
    ];
    const out = carryOverPrimaryKey(cols, existing);
    expect(out.filter((c) => c.isPrimaryKey).map((c) => c.name)).toEqual(['org', 'sku']);
  });

  it('does NOT clobber a PK already present on the incoming columns', () => {
    const withPk: Col[] = [{ name: 'sku', isPrimaryKey: true }, { name: 'qty' }];
    const existing: Col[] = [{ name: 'qty', isPrimaryKey: true }];
    expect(carryOverPrimaryKey(withPk, existing)).toBe(withPk); // untouched reference
  });

  it('is a no-op when the existing schema has no PK (caller then heuristics)', () => {
    const existing: Col[] = [{ name: 'sku' }, { name: 'qty' }];
    expect(carryOverPrimaryKey(inferred, existing)).toBe(inferred);
  });

  it('is a no-op on null / empty existing schema', () => {
    expect(carryOverPrimaryKey(inferred, null)).toBe(inferred);
    expect(carryOverPrimaryKey(inferred, [])).toBe(inferred);
  });

  it('chains with ensurePrimaryKey: preserve introspected, else heuristic', () => {
    // existing introspected PK on a non-heuristic column → preserved (no clobber)
    const a = ensurePrimaryKey(carryOverPrimaryKey(
      [{ name: 'sku', type: 'String' }, { name: 'id', type: 'Integer' }] as Col[],
      [{ name: 'sku', isPrimaryKey: true }],
    ));
    expect(a.find((c) => c.isPrimaryKey)?.name).toBe('sku'); // NOT 'id'

    // no existing PK → heuristic picks 'id'
    const b = ensurePrimaryKey(carryOverPrimaryKey(
      [{ name: 'name', type: 'String' }, { name: 'id', type: 'Integer' }] as Col[],
      [{ name: 'name' }, { name: 'id' }],
    ));
    expect(b.find((c) => c.isPrimaryKey)?.name).toBe('id');
  });
});
