// lib/workers/pipelines/dataset-write-strategies/default.test.ts
// ═══════════════════════════════════════════════════════════════════
// `default` mode tests. Until upstream transaction-type metadata
// lands, `default` is a permanent alias to `snapshot_replace`. The
// tests below pin that contract so a future regression (e.g. someone
// forks the impl into default.ts without updating the alias semantics)
// is caught immediately.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { computeReplaceSql as snapshotReplaceCompute } from './snapshot-replace';
import { defaultStrategy } from './default';
import { resolveStrategy } from './index';

describe('default strategy', () => {
  it('delegates its compute to snapshot-replace', () => {
    expect(defaultStrategy.computeReplaceSql).toBe(snapshotReplaceCompute);
  });

  it('inherits snapshot-replace\'s native re-deploy semantics (merge by PK)', () => {
    expect(defaultStrategy.nativeReplayMode).toBe('upsert');
  });

  it('resolveStrategy("default") returns the same strategy object', () => {
    expect(resolveStrategy('default')).toBe(defaultStrategy);
  });

  it('resolveStrategy("default") + resolveStrategy("snapshot_replace") share the compute', () => {
    // The strategy OBJECTS differ (one per file), but the actual compute
    // function is the same reference. This is the contract that lets us swap
    // the resolver later without renaming anything.
    expect(resolveStrategy('default').computeReplaceSql)
      .toBe(resolveStrategy('snapshot_replace').computeReplaceSql);
  });
});

describe('resolveStrategy', () => {
  it('returns a strategy with a compute for every known mode', () => {
    const modes = ['default', 'snapshot_replace', 'append_new', 'append_always'] as const;
    for (const s of modes.map((m) => resolveStrategy(m))) {
      // A strategy without a compute makes the materialiser fail loud, so every
      // shipped mode must carry one.
      expect(typeof s.computeReplaceSql).toBe('function');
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
