// lib/workers/pipelines/checkpoint-ephemeral.test.ts
import { describe, it, expect } from 'vitest';
import {
  redirectedSource,
  partitionByRetention,
  type CheckpointRedirect,
  type EphemeralCheckpoint,
} from './checkpoint-ephemeral';

describe('redirectedSource', () => {
  const redirect: CheckpointRedirect = new Map([['structural-A', 'ephemeral-A']]);

  it('routes a snapshot read of a redirected source to the frozen snapshot', () => {
    expect(redirectedSource('structural-A', redirect, 'snapshot')).toBe('ephemeral-A');
  });

  it('leaves a snapshot read of a NON-redirected source untouched', () => {
    expect(redirectedSource('structural-B', redirect, 'snapshot')).toBe('structural-B');
  });

  it('NEVER redirects an incremental read — its delta window keys on the source txns', () => {
    expect(redirectedSource('structural-A', redirect, 'incremental')).toBe('structural-A');
  });

  it('is a no-op against an empty redirect map', () => {
    expect(redirectedSource('structural-A', new Map(), 'snapshot')).toBe('structural-A');
  });
});

describe('partitionByRetention', () => {
  const mk = (id: string, strategy: EphemeralCheckpoint['strategy']): EphemeralCheckpoint => ({
    nodeId: `n-${id}`, structuralId: `s-${id}`, ephemeralId: id, strategy,
  });

  it('splits memory (discarded) from disk (retained for resume)', () => {
    const { memory, disk } = partitionByRetention([
      mk('e1', 'memory'), mk('e2', 'disk'), mk('e3', 'memory'), mk('e4', 'disk'),
    ]);
    expect(memory.sort()).toEqual(['e1', 'e3']);
    expect(disk.sort()).toEqual(['e2', 'e4']);
  });

  it('handles the empty set', () => {
    expect(partitionByRetention([])).toEqual({ memory: [], disk: [] });
  });

  it('treats any non-memory strategy as disk-retained', () => {
    // `output` never reaches the transient writer, but the partition is
    // defensive: only an explicit 'memory' is build-scoped.
    const { memory, disk } = partitionByRetention([mk('e1', 'output' as EphemeralCheckpoint['strategy'])]);
    expect(memory).toEqual([]);
    expect(disk).toEqual(['e1']);
  });
});
