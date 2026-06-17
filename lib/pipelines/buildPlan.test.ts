// lib/pipelines/buildPlan.test.ts
import { describe, it, expect } from 'vitest';
import { planBuild, type PlanNode, type PlanEdge } from './buildPlan';

// Helpers to keep the fixtures terse.
const tp = (id: string, name = id): PlanNode => ({ id: `transform_path_${id}`, type: 'transform_path', data: { name } });
const model = (id: string, name = id): PlanNode => ({ id, type: 'model', data: { modelName: name, producedDatasetId: `ds_${id}` } });
const out = (outputId: string): PlanNode => ({ id: `out_${outputId}`, type: 'pipeline_output', data: { outputId } });
const ds = (id: string): PlanNode => ({ id, type: 'dataset', data: { table: id } });
const edge = (source: string, target: string): PlanEdge => ({ source, target });

describe('planBuild', () => {
  it('returns an empty plan when no checkpoints are declared', () => {
    const plan = planBuild({
      nodes: [ds('d'), tp('a'), out('o1')],
      edges: [edge('d', 'transform_path_a'), edge('transform_path_a', 'out_o1')],
      selectedOutputIds: ['o1'],
      checkpointNodeIds: [],
      strategies: {},
    });
    expect(plan.checkpointJobs).toEqual([]);
    expect(plan.shared).toEqual([]);
  });

  it('groups a shared checkpoint across the outputs that read it', () => {
    // d → A(ckpt) → { out1, out2 } — A is shared by both outputs.
    const plan = planBuild({
      nodes: [ds('d'), tp('a', 'Tier'), out('o1'), out('o2')],
      edges: [
        edge('d', 'transform_path_a'),
        edge('transform_path_a', 'out_o1'),
        edge('transform_path_a', 'out_o2'),
      ],
      selectedOutputIds: ['o1', 'o2'],
      checkpointNodeIds: ['transform_path_a'],
      strategies: { transform_path_a: 'output' },
    });
    expect(plan.checkpointJobs).toHaveLength(1);
    const job = plan.checkpointJobs[0];
    expect(job.nodeId).toBe('transform_path_a');
    expect(job.label).toBe('Tier');
    expect(job.strategy).toBe('output');
    expect(job.sharedBy.sort()).toEqual(['o1', 'o2']);
    expect(plan.shared.map((j) => j.nodeId)).toEqual(['transform_path_a']);
    expect(plan.grouping.o1).toEqual(['transform_path_a']);
  });

  it('topologically orders chained checkpoints (upstream before downstream)', () => {
    // d → A(ckpt) → B(ckpt) → out
    const plan = planBuild({
      nodes: [ds('d'), tp('a'), tp('b'), out('o1')],
      edges: [
        edge('d', 'transform_path_a'),
        edge('transform_path_a', 'transform_path_b'),
        edge('transform_path_b', 'out_o1'),
      ],
      selectedOutputIds: ['o1'],
      checkpointNodeIds: ['transform_path_b', 'transform_path_a'],
      strategies: {},
    });
    expect(plan.checkpointJobs.map((j) => j.nodeId)).toEqual([
      'transform_path_a',
      'transform_path_b',
    ]);
    // Both upstream of the single output → both shared by it, neither shared
    // by ≥2 outputs.
    expect(plan.shared).toEqual([]);
    expect(plan.cyclic).toBe(false);
  });

  it('ignores stale ids and non-checkpointable kinds', () => {
    const plan = planBuild({
      nodes: [ds('d'), tp('a'), out('o1')],
      edges: [edge('d', 'transform_path_a'), edge('transform_path_a', 'out_o1')],
      selectedOutputIds: ['o1'],
      // 'd' is a dataset (not checkpointable); 'ghost' doesn't exist.
      checkpointNodeIds: ['d', 'ghost', 'transform_path_a'],
      strategies: {},
    });
    expect(plan.checkpointJobs.map((j) => j.nodeId)).toEqual(['transform_path_a']);
  });

  it('defaults a configured-checkpoint with no strategy to disk; resolves model dataset', () => {
    const plan = planBuild({
      nodes: [ds('d'), model('m', 'Churn'), out('o1')],
      edges: [edge('d', 'm'), edge('m', 'out_o1')],
      selectedOutputIds: ['o1'],
      checkpointNodeIds: ['m'],
      strategies: {},
    });
    expect(plan.checkpointJobs).toHaveLength(1);
    expect(plan.checkpointJobs[0].strategy).toBe('disk');
    expect(plan.checkpointJobs[0].kind).toBe('model');
    expect(plan.checkpointJobs[0].datasetId).toBe('ds_m');
  });

  it('only counts checkpoints upstream of a SELECTED output', () => {
    // A feeds out1 only; out2 is selected but has no checkpoint upstream.
    const plan = planBuild({
      nodes: [ds('d'), tp('a'), out('o1'), ds('e'), out('o2')],
      edges: [
        edge('d', 'transform_path_a'),
        edge('transform_path_a', 'out_o1'),
        edge('e', 'out_o2'),
      ],
      selectedOutputIds: ['o2'], // o1 NOT selected
      checkpointNodeIds: ['transform_path_a'],
      strategies: {},
    });
    expect(plan.checkpointJobs).toEqual([]);
    expect(plan.grouping.o2).toEqual([]);
  });
});
