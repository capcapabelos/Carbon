import { describe, it, expect } from 'vitest';
import { scopeDownstreamOfModels, topoOrder } from './model-downstream-reapply';

type Node = { key: string; sources: string[]; outputs: string[] };

describe('scopeDownstreamOfModels', () => {
  it('includes only artifacts transitively fed by a model output', () => {
    const t1: Node = { key: 't1', sources: ['M'], outputs: ['O1'] };
    const t2: Node = { key: 't2', sources: ['O1'], outputs: ['O2'] };
    const unrelated: Node = { key: 'x', sources: ['D'], outputs: ['OX'] };
    const scoped = scopeDownstreamOfModels([t1, t2, unrelated], ['M']);
    expect(scoped.map((a) => a.key).sort()).toEqual(['t1', 't2']);
  });

  it('includes a join when either side is a model output', () => {
    const j: Node = { key: 'j', sources: ['M', 'D'], outputs: ['OJ'] };
    expect(scopeDownstreamOfModels([j], ['M']).map((a) => a.key)).toEqual(['j']);
  });

  it('follows a split (both branch outputs become fresh)', () => {
    const split: Node = { key: 'split:M', sources: ['M'], outputs: ['matched', 'unmatched'] };
    const down: Node = { key: 't', sources: ['unmatched'], outputs: ['OD'] };
    const scoped = scopeDownstreamOfModels([split, down], ['M']);
    expect(scoped.map((a) => a.key).sort()).toEqual(['split:M', 't']);
  });

  it('excludes artifacts with no model-derived source', () => {
    const x: Node = { key: 'x', sources: ['D1', 'D2'], outputs: ['OX'] };
    expect(scopeDownstreamOfModels([x], ['M'])).toEqual([]);
  });
});

describe('topoOrder', () => {
  it('orders a producer before its consumer regardless of input order', () => {
    const t1: Node = { key: 't1', sources: ['M'], outputs: ['O1'] };
    const t2: Node = { key: 't2', sources: ['O1'], outputs: ['O2'] };
    expect(topoOrder([t2, t1]).map((a) => a.key)).toEqual(['t1', 't2']);
  });

  it('does not gate on sources produced outside the scoped set', () => {
    // 'D' is a plain dataset (no in-scope producer) → t is immediately ready.
    const t: Node = { key: 't', sources: ['M', 'D'], outputs: ['O'] };
    expect(topoOrder([t]).map((a) => a.key)).toEqual(['t']);
  });

  it('emits a deep chain in dependency order', () => {
    const a: Node = { key: 'a', sources: ['M'], outputs: ['OA'] };
    const b: Node = { key: 'b', sources: ['OA'], outputs: ['OB'] };
    const c: Node = { key: 'c', sources: ['OB'], outputs: ['OC'] };
    const order = topoOrder([c, a, b]).map((n) => n.key);
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('c'));
  });
});
