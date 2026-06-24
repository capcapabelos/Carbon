import { describe, it, expect } from 'vitest';
import { resolveBuildSet, type LineageNodeRef } from './buildSet';
import type { ScheduleEdge } from './types';

// relation_index-shaped fixture (sourceId = upstream → targetId = downstream):
//
//   C1(cred) → S1(sync) → D1(dataset) → OT1(object_type)
//                              D1 → TE1(table_export)
//   C1(cred) → D2(dataset)                       [legacy direct]
//   D3(dataset) → TR1(training_run) → TM1(trained_model)
//
// No dataset→dataset edges — relation_index never emits them (intra-pipeline
// upstream is the deploy worker's job, not the resolver's).
const EDGES: ScheduleEdge[] = [
  { sourceId: 'C1', targetId: 'S1' },
  { sourceId: 'S1', targetId: 'D1' },
  { sourceId: 'D1', targetId: 'OT1' },
  { sourceId: 'D1', targetId: 'TE1' },
  { sourceId: 'C1', targetId: 'D2' },
  { sourceId: 'D3', targetId: 'TR1' },
  { sourceId: 'TR1', targetId: 'TM1' },
];

const NODES: LineageNodeRef[] = [
  { id: 'C1', type: 'credential' },                       // not buildable (connector)
  { id: 'S1', type: 'sync' },                             // ingestion mechanism — NOT a build target (trigger-only)
  { id: 'D1', type: 'dataset' },                          // buildable
  { id: 'D2', type: 'dataset' },
  { id: 'D3', type: 'dataset' },
  { id: 'OT1', type: 'object_type' },                     // trigger-only (not buildable)
  { id: 'TE1', type: 'table_export' },                    // buildable
  { id: 'TR1', type: 'training_run', modelType: 'classical' },
  { id: 'TM1', type: 'trained_model', modelType: 'classical' },
];

const ids = (p: { ordered: { id: string }[] }) => p.ordered.map(n => n.id);

describe('resolveBuildSet — Full (selected)', () => {
  it('walks artifact-level upstream, contracts credential + sync, topo-orders', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }],
      edges: EDGES,
      nodes: NODES,
    });
    // The sync is an ingestion mechanism, not a build artifact → contracted away
    // like the credential. Build set = the backing dataset + the export.
    expect(ids(plan)).toEqual(['D1', 'TE1']); // dependency-first
    expect(plan.missingTargets).toEqual([]);
    expect(plan.nonBuildableTargets).toEqual([]);

    const byId = Object.fromEntries(plan.ordered.map(n => [n.id, n]));
    expect(byId.TE1.parents).toEqual(['D1']);
    expect(byId.D1.parents).toEqual([]);       // sync S1 + credential C1 contracted away
    expect(byId.TE1.isTarget).toBe(true);
    expect(byId.D1.isTarget).toBe(false);
  });

  it('excluded prunes the node AND its upstream subtree', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }],
      excluded: [{ id: 'D1', type: 'dataset' }],
      edges: EDGES,
      nodes: NODES,
    });
    expect(ids(plan)).toEqual(['TE1']); // D1 + its parent S1 are gone
  });

  it('builds a classical model and its upstream training data', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TM1', type: 'trained_model' }],
      edges: EDGES,
      nodes: NODES,
    });
    expect(ids(plan)).toEqual(['D3', 'TR1', 'TM1']);
    expect(plan.nonBuildableTargets).toEqual([]);
  });
});

describe('resolveBuildSet — Connecting', () => {
  it('treats inputs as a lower boundary (excluded), building between input and target', () => {
    const plan = resolveBuildSet({
      buildType: 'connecting',
      targets: [{ id: 'TE1', type: 'table_export' }],
      inputs: [{ id: 'S1', type: 'sync' }],
      edges: EDGES,
      nodes: NODES,
    });
    // S1 is the boundary (excluded); build D1 (between) + TE1 (target). Not S1.
    expect(ids(plan)).toEqual(['D1', 'TE1']);
  });

  it('builds only the target when the input is its direct parent (nothing between)', () => {
    const plan = resolveBuildSet({
      buildType: 'connecting',
      targets: [{ id: 'TE1', type: 'table_export' }],
      inputs: [{ id: 'D1', type: 'dataset' }], // D1 is TE1's direct parent
      edges: EDGES,
      nodes: NODES,
    });
    // D1 is the boundary (excluded); nothing lies between D1 and TE1 → only TE1.
    expect(ids(plan)).toEqual(['TE1']);
    expect(plan.ordered[0].parents).toEqual([]); // D1 contracted away as a boundary
  });

  it('inputs are ignored in a Full build', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }],
      inputs: [{ id: 'D2', type: 'dataset' }], // present but Full ignores them
      edges: EDGES,
      nodes: NODES,
    });
    expect(ids(plan)).toEqual(['D1', 'TE1']);
  });
});

describe('resolveBuildSet — target validation', () => {
  it('flags a target absent from the lineage graph', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'GHOST', type: 'dataset' }],
      edges: EDGES,
      nodes: NODES,
    });
    expect(plan.missingTargets).toEqual(['GHOST']);
    expect(ids(plan)).toEqual([]);
  });

  it('flags a target whose type cannot be built (object_type)', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'OT1', type: 'object_type' }],
      edges: EDGES,
      nodes: NODES,
    });
    expect(plan.nonBuildableTargets).toEqual(['OT1']);
  });

  it('flags a non-classical model target as non-buildable', () => {
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TM1', type: 'trained_model' }],
      edges: EDGES,
      nodes: NODES.map(n => (n.id === 'TM1' ? { ...n, modelType: 'llm' } : n)),
    });
    expect(plan.nonBuildableTargets).toEqual(['TM1']);
  });

  it('diamond upstream is built once, in dependency order', () => {
    // D1 feeds BOTH TE1 and OT1; target both downstream-ish nodes that share D1.
    // (OT1 non-buildable, so it only contributes its upstream.)
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }, { id: 'D1', type: 'dataset' }],
      edges: EDGES,
      nodes: NODES,
    });
    // D1 appears once; TE1 after D1 (sync contracted away).
    expect(ids(plan)).toEqual(['D1', 'TE1']);
    expect(plan.ordered.filter(n => n.id === 'D1')).toHaveLength(1);
  });
});
