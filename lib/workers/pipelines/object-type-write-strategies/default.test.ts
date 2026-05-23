// lib/workers/pipelines/object-type-write-strategies/default.test.ts
// ═══════════════════════════════════════════════════════════════════
// `default` mode + resolver tests. Until upstream transaction-type
// metadata lands, `default` is a permanent alias to `snapshot_replace`
// for object_types (same as the dataset side). The tests below pin
// that contract + cover the resolver's exhaustive switch, including
// the explicit-throw guard for `append_always` which the catalog
// filters out of the object_type submenu.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { apply as snapshotReplaceApply } from './snapshot-replace';
import { defaultStrategy } from './default';
import { resolveObjectTypeStrategy } from './index';

describe('default (object_type) strategy', () => {
  it('delegates its apply function to snapshot-replace', () => {
    expect(defaultStrategy.apply).toBe(snapshotReplaceApply);
  });

  it('resolveObjectTypeStrategy("default") returns the same strategy object', () => {
    expect(resolveObjectTypeStrategy('default')).toBe(defaultStrategy);
  });

  it('default + snapshot_replace share their apply() function', () => {
    // The strategy OBJECTS differ (one per file), but the actual
    // `apply` function is the same reference. This is the contract
    // that lets us swap the resolver later without renaming things.
    expect(resolveObjectTypeStrategy('default').apply)
      .toBe(resolveObjectTypeStrategy('snapshot_replace').apply);
  });
});

describe('resolveObjectTypeStrategy', () => {
  it('returns a callable strategy for every kind-supported mode', () => {
    const modes = ['default', 'snapshot_replace', 'append_new'] as const;
    for (const m of modes) {
      const strategy = resolveObjectTypeStrategy(m);
      expect(typeof strategy.apply).toBe('function');
    }
  });

  it('throws an explicit error for append_always (dataset-only mode)', () => {
    // The catalog's `availableFor` filters this out of the object_type
    // submenu and `resolveWriteMode(raw, "object_type")` downgrades
    // stored `append_always` to default. If we still end up here,
    // something bypassed both guards — better fail loud than corrupt.
    expect(() => resolveObjectTypeStrategy('append_always'))
      .toThrow(/append_always/);
    expect(() => resolveObjectTypeStrategy('append_always'))
      .toThrow(/UNIQUE constraint/);
  });

  it('throws an exhaustive-check error for an unknown mode', () => {
    expect(() => resolveObjectTypeStrategy('bogus_mode' as never))
      .toThrow(/Unknown write mode/);
  });
});
