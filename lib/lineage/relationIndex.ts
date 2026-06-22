// lib/lineage/relationIndex.ts
// ═══════════════════════════════════════════════════════════════════
// Relation index — the workspace-global lineage edge graph (data-connection
// lineage: credential → sync → dataset → object_type → link_type/action_type,
// plus exports + models). Extracted from app/api/data-lineage/route.ts so BOTH
// the canvas route (supabaseRLS) and the schedule engine worker (supabaseAdmin)
// build the SAME graph from one source of truth.
//
// This is NOT the pipeline transform DAG — there are no dataset→dataset edges.
// A dataset's intra-pipeline upstream is materialised by PIPELINE_DEPLOY, not
// expanded here. Edge direction: `from` = upstream parent, `to` = downstream
// child (matches ScheduleEdge.sourceId → targetId).
//
// `nodes` (G3) carries each node's type (+ model_type for models) so a caller
// without canvas state — the worker — can decide buildability server-side.
// ═══════════════════════════════════════════════════════════════════

import type { SupabaseClient } from '@supabase/supabase-js';

export interface RelationEdge { from: string; fromType: string; to: string; toType: string; rel: string }
export interface RelationNode { id: string; type: string; modelType?: string | null; name?: string | null }

export interface RelationIndex {
  edges: RelationEdge[];
  /** id → type (+ model_type). Buildable artifacts keyed by their canonical id
   *  (dataset → datasets.id; sync/export/model → project_files.id). */
  nodes: RelationNode[];
  datasetCredentials: { datasetId: string; credentialId: string | null }[];
  datasetObjectTypes: { datasetId: string; objectTypeId: string }[];
}

const PF_TYPES = ['dataset', 'object_type', 'object', 'link_type', 'training_run', 'trained_model', 'notebook', 'source', 'sync', 'graph', 'media_set', 'unstructured_dataset', 'table_export'];

/**
 * Build the universal relation index. The caller owns tenancy:
 *   • route path  → pass `supabaseRLS` (Clerk JWT scopes via RLS), no `workspaceId`.
 *   • worker path → pass `supabaseAdmin` (service-role, bypasses RLS) + `workspaceId`.
 *
 * In worker mode we scope the tables that BOTH carry a workspace_id AND feed a
 * buildable target's UPSTREAM walk (datasets, project_files, table_exports) and
 * SKIP the downstream-only tables (object_type_datasets, link_types, action_types,
 * graphs) — they are never on an upstream path, and skipping them is both
 * tenancy-safe (some lack workspace_id) and cheaper. The canvas needs them, so
 * the no-workspaceId path still fetches everything.
 */
export async function buildRelationIndex(db: SupabaseClient, opts?: { workspaceId?: string }): Promise<RelationIndex> {
  const wsId = opts?.workspaceId;
  const emptyRes = Promise.resolve({ data: [] as any[], error: null });
  const [dsRes, otdRes, ltRes, pfRes, atRes]: any[] = await Promise.all([
    wsId
      ? db.from('datasets').select('id, name, credential_id, sync_file_id, file_id').eq('workspace_id', wsId)
      : db.from('datasets').select('id, name, credential_id, sync_file_id, file_id'),
    wsId ? emptyRes : db.from('object_type_datasets').select('dataset_id, object_type_id'),
    wsId ? emptyRes : db.from('link_types').select('id, source_type_id, target_type_id').neq('status', 'archived'),
    wsId
      ? db.from('project_files').select('id, type, name, source_id, metadata, project_id, created_at').in('type', PF_TYPES).eq('trash_status', 'active').eq('workspace_id', wsId)
      : db.from('project_files').select('id, type, name, source_id, metadata, project_id, created_at').in('type', PF_TYPES).eq('trash_status', 'active'),
    wsId ? emptyRes : db.from('action_types').select('id, target_object_type_id, target_link_type_id').neq('status', 'archived'),
  ]);

  let graphsData: Array<{ file_id: string | null; credential_id: string | null }> = [];
  if (!wsId) {
    try {
      const { data, error } = await db.from('graphs').select('file_id, credential_id');
      if (!error && data) graphsData = data as any;
    } catch {
      graphsData = [];
    }
  }

  const edges: RelationEdge[] = [];

  // ── Camino Z: credential → sync → dataset, with the canonical-owner filter ──
  const syncFilesRaw = (pfRes.data || []).filter((pf: any) => pf.type === 'sync');
  const syncFiles = [...syncFilesRaw].sort((a: any, b: any) => {
    const at = (a.created_at as string) || '';
    const bt = (b.created_at as string) || '';
    return bt.localeCompare(at);
  });

  const datasetByCredAndName = new Map<string, string>();
  const canonicalOwnerByDatasetId = new Map<string, string>();
  for (const d of (dsRes.data || [])) {
    if (d.credential_id && d.name) datasetByCredAndName.set(`${d.credential_id}:${d.name}`, d.id);
    if ((d as any).sync_file_id) canonicalOwnerByDatasetId.set(d.id, (d as any).sync_file_id);
  }

  const claimedByCredAndDatasetId = new Set<string>();
  const datasetEdgeEmitted = new Set<string>();

  for (const sf of syncFiles) {
    const credentialId = sf.source_id || (sf.metadata as any)?.credentialId;
    if (!credentialId) continue;

    edges.push({ from: credentialId, fromType: 'credential', to: sf.id, toType: 'sync', rel: 'configures' });

    const selectedTables: unknown = (sf.metadata as any)?.selectedTables;
    if (Array.isArray(selectedTables)) {
      for (const tName of selectedTables) {
        if (typeof tName !== 'string') continue;
        const dsId = datasetByCredAndName.get(`${credentialId}:${tName}`);
        if (!dsId) continue;

        const declaredOwner = canonicalOwnerByDatasetId.get(dsId);
        if (declaredOwner) {
          if (declaredOwner !== sf.id) continue;
        } else {
          if (datasetEdgeEmitted.has(dsId)) continue;
        }

        edges.push({ from: sf.id, fromType: 'sync', to: dsId, toType: 'dataset', rel: 'produces' });
        datasetEdgeEmitted.add(dsId);
        claimedByCredAndDatasetId.add(`${credentialId}:${dsId}`);
      }
    }
  }

  // credential → dataset (legacy direct, only for datasets NOT claimed by a sync)
  for (const d of (dsRes.data || [])) {
    if (!d.credential_id) continue;
    if (claimedByCredAndDatasetId.has(`${d.credential_id}:${d.id}`)) continue;
    edges.push({ from: d.credential_id, fromType: 'credential', to: d.id, toType: 'dataset', rel: 'sources' });
  }

  // dataset → object_type
  for (const l of (otdRes.data || [])) {
    edges.push({ from: l.dataset_id, fromType: 'dataset', to: l.object_type_id, toType: 'object_type', rel: 'backs' });
  }
  // object_type → link_type (both sides)
  for (const lt of (ltRes.data || [])) {
    if (lt.source_type_id) edges.push({ from: lt.source_type_id, fromType: 'object_type', to: lt.id, toType: 'link_type', rel: 'links_to' });
    if (lt.target_type_id) edges.push({ from: lt.target_type_id, fromType: 'object_type', to: lt.id, toType: 'link_type', rel: 'links_to' });
  }
  // object_type / link_type → action_type
  for (const at of (atRes.data || [])) {
    if (at.target_object_type_id) edges.push({ from: at.target_object_type_id, fromType: 'object_type', to: at.id, toType: 'action_type', rel: 'performs' });
    if (at.target_link_type_id) edges.push({ from: at.target_link_type_id, fromType: 'link_type', to: at.id, toType: 'action_type', rel: 'performs' });
  }
  // project_files: connect source_id to the file record
  for (const pf of (pfRes.data || [])) {
    if (!pf.source_id) continue;
    if (pf.type === 'dataset') edges.push({ from: pf.source_id, fromType: 'dataset', to: pf.id, toType: 'file', rel: 'filed_as' });
    else if (pf.type === 'object_type') edges.push({ from: pf.source_id, fromType: 'object_type', to: pf.id, toType: 'file', rel: 'filed_as' });
    else if (pf.type === 'link_type') edges.push({ from: pf.source_id, fromType: 'link_type', to: pf.id, toType: 'file', rel: 'filed_as' });
  }
  // training_run → dataset (metadata.data_sources[]); trained_model → training_run
  for (const pf of (pfRes.data || [])) {
    if (pf.type === 'training_run') {
      const dataSources = (pf.metadata as any)?.data_sources as { id: string }[] | undefined;
      if (Array.isArray(dataSources)) {
        for (const ds of dataSources) {
          if (ds.id) edges.push({ from: ds.id, fromType: 'dataset', to: pf.id, toType: 'training_run', rel: 'feeds' });
        }
      }
    }
    if (pf.type === 'trained_model' && (pf.metadata as any)?.training_run_id) {
      edges.push({ from: (pf.metadata as any).training_run_id, fromType: 'training_run', to: pf.id, toType: 'trained_model', rel: 'produces' });
    }
  }
  // graph → credential
  const graphCredMap = new Map<string, string>();
  for (const g of graphsData) {
    if (g.file_id && g.credential_id) graphCredMap.set(g.file_id, g.credential_id);
  }
  for (const pf of (pfRes.data || [])) {
    if (pf.type === 'graph') {
      const credId = graphCredMap.get(pf.id);
      if (credId) edges.push({ from: credId, fromType: 'credential', to: pf.id, toType: 'graph', rel: 'feeds' });
    }
  }

  // table_export ← exported dataset / object_type (+ destination credential)
  let exportRows: Array<{ file_id: string; dataset_file_id: string | null; credential_id: string | null }> = [];
  try {
    const q = db.from('table_exports').select('file_id, dataset_file_id, credential_id').eq('state', 'active');
    const { data, error } = await (wsId ? q.eq('workspace_id', wsId) : q);
    if (!error && data) exportRows = data as any;
  } catch {
    exportRows = [];
  }
  const datasetIdByFileId = new Map<string, string>();
  for (const d of (dsRes.data || [])) {
    if ((d as any).file_id) datasetIdByFileId.set((d as any).file_id, d.id);
  }
  const objectTypeIdByFileId = new Map<string, string>();
  for (const pf of (pfRes.data || [])) {
    if (pf.type === 'object_type' && pf.source_id) objectTypeIdByFileId.set(pf.id, pf.source_id);
  }
  for (const ex of exportRows) {
    if (ex.dataset_file_id) {
      const dsId = datasetIdByFileId.get(ex.dataset_file_id);
      const otId = objectTypeIdByFileId.get(ex.dataset_file_id);
      if (dsId) edges.push({ from: dsId, fromType: 'dataset', to: ex.file_id, toType: 'table_export', rel: 'exports' });
      else if (otId) edges.push({ from: otId, fromType: 'object_type', to: ex.file_id, toType: 'table_export', rel: 'exports' });
    }
    if (ex.credential_id) {
      edges.push({ from: ex.credential_id, fromType: 'credential', to: ex.file_id, toType: 'table_export', rel: 'writes_to' });
    }
  }

  // ── Node table (G3) — authoritative per type so buildability is decidable ──
  // Buildable artifacts are keyed by the SAME canonical id the edges use:
  // dataset → datasets.id; sync/export/model/media_set/unstructured → project_files.id.
  const nodes: RelationNode[] = [];
  const seenNode = new Set<string>();
  const addNode = (id: string | null | undefined, type: string, modelType?: string | null, name?: string | null) => {
    if (!id || seenNode.has(id)) return;
    seenNode.add(id);
    nodes.push({ id, type, modelType: modelType ?? null, name: name ?? null });
  };
  for (const d of (dsRes.data || [])) {
    addNode(d.id, 'dataset', null, d.name);
    addNode(d.credential_id, 'credential');
  }
  for (const pf of (pfRes.data || [])) {
    if (pf.type === 'dataset') continue;                       // canonical node from datasets table
    if (pf.type === 'object_type') { addNode(pf.source_id, 'object_type', null, pf.name); continue; }
    if (pf.type === 'link_type') { addNode(pf.source_id || pf.id, 'link_type', null, pf.name); continue; }
    if (pf.type === 'training_run' || pf.type === 'trained_model') {
      addNode(pf.id, pf.type, (pf.metadata as any)?.model_type, pf.name);
      continue;
    }
    addNode(pf.id, pf.type, null, pf.name);                     // sync, table_export, media_set, unstructured_dataset, graph, …
  }
  for (const lt of (ltRes.data || [])) {
    addNode(lt.id, 'link_type');
    addNode(lt.source_type_id, 'object_type');
    addNode(lt.target_type_id, 'object_type');
  }
  for (const l of (otdRes.data || [])) addNode(l.object_type_id, 'object_type');
  for (const at of (atRes.data || [])) addNode(at.id, 'action_type');

  return {
    edges,
    nodes,
    datasetCredentials: (dsRes.data || [])
      .filter((d: any) => d.credential_id && !claimedByCredAndDatasetId.has(`${d.credential_id}:${d.id}`))
      .map((d: any) => ({ datasetId: d.id, credentialId: d.credential_id })),
    datasetObjectTypes: (otdRes.data || []).map((l: any) => ({ datasetId: l.dataset_id, objectTypeId: l.object_type_id })),
  };
}
