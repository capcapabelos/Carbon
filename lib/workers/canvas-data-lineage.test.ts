// ═══════════════════════════════════════════════════════════════════
// lib/workers/canvas-data-lineage.test.ts — Fase 8.2
//
// Cubre buildStepOutputs con:
//   · shape básica (orden, indexing por nodeId)
//   · size cap — FIFO drop cuando se excede
//   · truncation fallback cuando una sola entrada excede el cap
//   · safeClone — outputs con circular refs
//   · edge cases (map vacío, scalar outputs, null values)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  buildStepOutputs,
  DEFAULT_MAX_STEP_OUTPUTS_BYTES,
  STEP_OUTPUTS_KEY,
  TRUNCATION_MARKER,
} from './canvas-data-lineage';

describe('buildStepOutputs — shape', () => {
  it('returns empty payload for empty map', () => {
    const r = buildStepOutputs(new Map());
    expect(r.payload).toEqual({});
    expect(r.truncated).toBe(false);
    expect(r.droppedNodeIds).toEqual([]);
  });

  it('indexes by nodeId preserving insertion order', () => {
    const map = new Map<string, any>();
    map.set('node-A', [{ x: 1 }]);
    map.set('node-B', [{ x: 2 }]);
    map.set('node-C', [{ x: 3 }]);

    const r = buildStepOutputs(map);
    expect(Object.keys(r.payload)).toEqual(['node-A', 'node-B', 'node-C']);
    expect(r.payload['node-A'].output).toEqual([{ x: 1 }]);
    expect(r.payload['node-B'].truncated).toBe(false);
    expect(r.truncated).toBe(false);
  });

  it('preserves scalar outputs (not just arrays)', () => {
    const map = new Map<string, any>();
    map.set('n1', 42);
    map.set('n2', 'hello');
    map.set('n3', null);

    const r = buildStepOutputs(map);
    expect(r.payload['n1'].output).toBe(42);
    expect(r.payload['n2'].output).toBe('hello');
    expect(r.payload['n3'].output).toBeNull();
  });

  it('reports totalBytes accurately', () => {
    const map = new Map<string, any>();
    map.set('n', { foo: 'bar' });
    const r = buildStepOutputs(map);
    expect(r.totalBytes).toBe(JSON.stringify(r.payload).length);
  });
});

describe('buildStepOutputs — size cap (FIFO drop)', () => {
  it('drops oldest entries when over budget', () => {
    // Payload intencional: 3 entradas, cap tal que solo caben 2
    const big = 'x'.repeat(1000);
    const map = new Map<string, any>();
    map.set('old-1', big);
    map.set('mid-2', big);
    map.set('new-3', big);

    const r = buildStepOutputs(map, { maxBytes: 2500 });
    expect(r.truncated).toBe(true);
    expect(r.droppedNodeIds).toContain('old-1');
    expect(r.payload['old-1']).toBeUndefined();
    // The newest must survive
    expect(r.payload['new-3']).toBeDefined();
  });

  it('preserves at least the last entry even under extreme pressure', () => {
    const huge = 'x'.repeat(500_000);
    const map = new Map<string, any>();
    map.set('a', huge);
    map.set('b', huge);
    map.set('latest', huge);

    const r = buildStepOutputs(map, { maxBytes: 100 });
    // At least one entry remains (the latest), possibly truncated with marker
    expect(Object.keys(r.payload).length).toBeGreaterThanOrEqual(1);
    expect(r.payload['latest']).toBeDefined();
    expect(r.truncated).toBe(true);
  });

  it('truncates a single over-cap entry with marker', () => {
    const huge = 'x'.repeat(500_000);
    const map = new Map<string, any>();
    map.set('only-node', huge);

    const r = buildStepOutputs(map, { maxBytes: 100 });
    expect(r.truncated).toBe(true);
    expect(r.payload['only-node'].truncated).toBe(true);
    expect(r.payload['only-node'].output).toHaveProperty(TRUNCATION_MARKER, true);
  });

  it('does not truncate when payload fits exactly under cap', () => {
    const map = new Map<string, any>();
    map.set('n', { a: 1 });
    const r = buildStepOutputs(map, { maxBytes: DEFAULT_MAX_STEP_OUTPUTS_BYTES });
    expect(r.truncated).toBe(false);
    expect(r.droppedNodeIds).toEqual([]);
  });
});

describe('buildStepOutputs — safeClone defense', () => {
  it('clones outputs deeply so downstream mutation cannot leak', () => {
    const map = new Map<string, any>();
    const original = { nested: { value: 1 } };
    map.set('n', original);

    const r = buildStepOutputs(map);
    (r.payload['n'].output as any).nested.value = 999;
    expect(original.nested.value).toBe(1);
  });

  it('replaces circular refs with truncation marker (does not throw)', () => {
    const circular: any = { a: 1 };
    circular.self = circular;
    const map = new Map<string, any>();
    map.set('c', circular);

    const r = buildStepOutputs(map);
    expect(r.payload['c'].output).toHaveProperty(TRUNCATION_MARKER, true);
  });
});

describe('constants', () => {
  it('STEP_OUTPUTS_KEY is the reserved param key', () => {
    expect(STEP_OUTPUTS_KEY).toBe('__stepOutputs');
  });

  it('DEFAULT_MAX_STEP_OUTPUTS_BYTES is 256KB', () => {
    expect(DEFAULT_MAX_STEP_OUTPUTS_BYTES).toBe(256 * 1024);
  });
});
