import { describe, it, expect } from 'vitest';
import { buildRelationIndex } from './relationIndex';

// Minimal Supabase-client mock: every query chain (.select/.neq/.in/.eq) is a
// thenable resolving to the table's canned rows.
function mockDb(tables: Record<string, any[]>) {
  const make = (table: string) => {
    const result = { data: tables[table] ?? [], error: null };
    const builder: any = {
      select: () => builder,
      neq: () => builder,
      in: () => builder,
      eq: () => builder,
      then: (onF: any, onR: any) => Promise.resolve(result).then(onF, onR),
    };
    return builder;
  };
  return { from: (t: string) => make(t) } as any;
}

const FIXTURE = {
  datasets: [
    { id: 'D1', name: 'orders', credential_id: 'C1', sync_file_id: 'S1', file_id: 'FD1' },
  ],
  project_files: [
    { id: 'S1', type: 'sync', source_id: 'C1', metadata: { selectedTables: ['orders'] }, created_at: '2026-01-01' },
    { id: 'TE1', type: 'table_export', source_id: null, metadata: {} },
    { id: 'TRpf', type: 'training_run', source_id: null, metadata: { model_type: 'classical', data_sources: [{ id: 'D1' }] } },
    { id: 'TMpf', type: 'trained_model', source_id: null, metadata: { model_type: 'classical', training_run_id: 'TRpf' } },
    { id: 'OTpf', type: 'object_type', source_id: 'OT1', metadata: {} },
  ],
  object_type_datasets: [{ dataset_id: 'D1', object_type_id: 'OT1' }],
  link_types: [],
  action_types: [],
  graphs: [],
  table_exports: [{ file_id: 'TE1', dataset_file_id: 'FD1', credential_id: 'CX' }],
};

describe('buildRelationIndex', () => {
  it('builds the data-connection edges (no dataset→dataset transforms)', async () => {
    const { edges } = await buildRelationIndex(mockDb(FIXTURE));
    const has = (from: string, to: string) => edges.some(e => e.from === from && e.to === to);
    expect(has('C1', 'S1')).toBe(true);   // credential → sync
    expect(has('S1', 'D1')).toBe(true);   // sync → dataset (canonical owner)
    expect(has('D1', 'OT1')).toBe(true);  // dataset → object_type
    expect(has('D1', 'TE1')).toBe(true);  // dataset → table_export
    expect(has('CX', 'TE1')).toBe(true);  // destination credential → export
    expect(has('D1', 'TRpf')).toBe(true); // dataset → training_run
    expect(has('TRpf', 'TMpf')).toBe(true); // training_run → trained_model
    // No direct credential→dataset edge: D1 is claimed by sync S1.
    expect(has('C1', 'D1')).toBe(false);
  });

  it('builds the node table (G3) keyed by canonical id, with model_type', async () => {
    const { nodes } = await buildRelationIndex(mockDb(FIXTURE));
    const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
    expect(byId.D1).toMatchObject({ type: 'dataset' });          // datasets.id
    expect(byId.S1).toMatchObject({ type: 'sync' });             // project_files.id
    expect(byId.TE1).toMatchObject({ type: 'table_export' });
    expect(byId.TRpf).toMatchObject({ type: 'training_run', modelType: 'classical' });
    expect(byId.TMpf).toMatchObject({ type: 'trained_model', modelType: 'classical' });
    expect(byId.OT1).toMatchObject({ type: 'object_type' });     // pf.source_id, not pf.id
    expect(byId.C1).toMatchObject({ type: 'credential' });
    // The object_type's project_files id is NOT a buildable node (it's the
    // canonical object_types.id that matters), so OTpf is absent.
    expect(byId.OTpf).toBeUndefined();
  });

  it('feeds resolveBuildSet — a table_export target resolves its upstream', async () => {
    const { edges, nodes } = await buildRelationIndex(mockDb(FIXTURE));
    const { resolveBuildSet } = await import('@/lib/schedules/buildSet');
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }],
      edges: edges.map(e => ({ sourceId: e.from, targetId: e.to })),
      nodes,
    });
    // The sync is the dataset's ingestion mechanism, not a build artifact → contracted.
    expect(plan.ordered.map(n => n.id)).toEqual(['D1', 'TE1']);
    expect(plan.missingTargets).toEqual([]);
    expect(plan.nonBuildableTargets).toEqual([]);
  });

  it('off-graph detection — the backing dataset (genuine build resource) is the one flagged', async () => {
    const { edges, nodes } = await buildRelationIndex(mockDb(FIXTURE));
    const { resolveBuildSet } = await import('@/lib/schedules/buildSet');
    const plan = resolveBuildSet({
      buildType: 'selected',
      targets: [{ id: 'TE1', type: 'table_export' }],
      edges: edges.map(e => ({ sourceId: e.from, targetId: e.to })),
      nodes,
    });
    // Only the table_export target is expanded on the canvas. Its backing DATASET
    // (D1) is the genuine off-graph build resource; the sync (S1) is NOT flagged —
    // it's an ingestion mechanism, not a build artifact. Matches "1 relevant resource".
    const onCanvas = new Set(['TE1']);
    const missing = plan.ordered.filter(n => !onCanvas.has(n.id)).map(n => n.id);
    expect(missing).toEqual(['D1']);
    // The node table carries names so the "Add" can label the spawned node.
    expect(nodes.find(n => n.id === 'D1')?.name).toBe('orders');
  });
});
