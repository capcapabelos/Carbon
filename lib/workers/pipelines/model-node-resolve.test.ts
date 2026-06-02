// lib/workers/pipelines/model-node-resolve.test.ts

import { describe, it, expect } from 'vitest';
import { resolveModelUpstreamDatasetId, type SpecNodeLite, type SpecEdgeLite } from './model-node-resolve';

describe('resolveModelUpstreamDatasetId', () => {
  const model: SpecNodeLite = { id: 'model-1', type: 'model', data: {} };

  it('resolves a dataset upstream from spec.nodes', () => {
    const nodes = [model, { id: 'ds-1', type: 'dataset', data: { datasetId: 'D1' } }];
    const edges: SpecEdgeLite[] = [{ source: 'ds-1', target: 'model-1' }];
    expect(resolveModelUpstreamDatasetId('model-1', nodes, edges)).toBe('D1');
  });

  it('resolves an upstream model via producedDatasetId (model→model)', () => {
    const nodes = [model, { id: 'model-0', type: 'model', data: { producedDatasetId: 'P0' } }];
    const edges: SpecEdgeLite[] = [{ source: 'model-0', target: 'model-1' }];
    expect(resolveModelUpstreamDatasetId('model-1', nodes, edges)).toBe('P0');
  });

  it('returns null when the model has no input edge', () => {
    expect(resolveModelUpstreamDatasetId('model-1', [model], [])).toBeNull();
  });

  it('delegates transform_path/join/split upstreams to the injected resolver', () => {
    const nodes = [model]; // artifact node NOT in spec.nodes
    const edges: SpecEdgeLite[] = [{ source: 'tp_abc', target: 'model-1', sourceHandle: 'unmatched' }];
    const seen: Array<[string, string | null | undefined]> = [];
    const out = resolveModelUpstreamDatasetId('model-1', nodes, edges, (id, handle) => {
      seen.push([id, handle]);
      return 'ARTIFACT_DS';
    });
    expect(out).toBe('ARTIFACT_DS');
    expect(seen).toEqual([['tp_abc', 'unmatched']]);
  });

  it('returns null when there is no artifact resolver and the source is not in spec.nodes', () => {
    const edges: SpecEdgeLite[] = [{ source: 'tp_abc', target: 'model-1' }];
    expect(resolveModelUpstreamDatasetId('model-1', [model], edges)).toBeNull();
  });
});
