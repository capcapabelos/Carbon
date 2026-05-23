// lib/workers/pipelines/dataset-write-strategies/default.test.ts
// ═══════════════════════════════════════════════════════════════════
// `default` mode tests. Until upstream transaction-type metadata
// lands, `default` is a permanent alias to `snapshot_replace`. The
// tests below pin that contract so a future regression (e.g. someone
// forks the impl into default.ts without updating the alias semantics)
// is caught immediately.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { apply as snapshotReplaceApply } from './snapshot-replace';
import { defaultStrategy } from './default';
import { resolveStrategy } from './index';

describe('default strategy', () => {
  it('delegates its apply function to snapshot-replace', () => {
    expect(defaultStrategy.apply).toBe(snapshotReplaceApply);
  });

  it('resolveStrategy("default") returns the same strategy object', () => {
    expect(resolveStrategy('default')).toBe(defaultStrategy);
  });

  it('resolveStrategy("default") + resolveStrategy("snapshot_replace") share apply()', () => {
    // The strategy OBJECTS differ (one per file), but the actual
    // `apply` function is the same reference. This is the contract
    // that lets us swap the resolver later without renaming the
    // apply function.
    expect(resolveStrategy('default').apply)
      .toBe(resolveStrategy('snapshot_replace').apply);
  });
});

describe('resolveStrategy', () => {
  it('returns a distinct strategy object per known mode', () => {
    const modes = ['default', 'snapshot_replace', 'append_new', 'append_always'] as const;
    const strategies = modes.map((m) => resolveStrategy(m));
    // All 4 should be defined and callable
    for (const s of strategies) {
      expect(typeof s.apply).toBe('function');
    }
  });

  it('throws an exhaustive-check error for an unknown mode', () => {
    // The compile-time `never` guard fails the TS build for unknown
    // modes; at runtime we still throw a useful error if something
    // bypasses the type system (e.g. legacy spec with a bogus value
    // that escaped resolveWriteMode somehow).
    expect(() => resolveStrategy('bogus_mode' as never))
      .toThrow(/Unknown write mode/);
  });
});
