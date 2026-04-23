// app/api/data-lineage/route.ts — v2.0 (workspace migration)
// ═══════════════════════════════════════════════════════════════════
// Data Lineage Resolution API
//
// Resolves the full data lineage DAG for an object type or object.
// Returns nodes (artifacts) and edges (connections) flowing from
// credentials (leftmost) through datasets to object types (rightmost).
//
// GET ?objectTypeId=X  → lineage for an object type
// GET ?objectId=X      → lineage for a specific object.
// GET ?scope=relation_index    → global edge map for the canvas
// GET ?scope=by_dataset&datasetId=…  → reverse lookup
//
// v2.0 notes:
//   - Auth via requirePermission('view') — userId/workspaceId come from
//     the Clerk JWT. `?userId=` query param is gone.
//   - All reads go through supabaseRLS; Postgres RLS is the tenancy
//     boundary (no more `.eq('user_id', userId)` / `.eq('created_by', …)`
//     sprinkled throughout — the workspace JWT filters rows for us).
//   - `link_types.user_id` was renamed to `created_by` in migration
//     20260421; since RLS covers it we drop the filter entirely.
//   - Read-only analytics: supabaseAdmin is no longer needed.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ── Types ──

interface LineageNode {
  id: string;
  type: 'credential' | 'dataset' | 'sync' | 'mapping' | 'object_type' | 'link_type';
  name: string;
  metadata: Record<string, any>;
  depth: number;
}

interface LineageEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: 'sources' | 'backs' | 'maps_to' | 'links_to' | 'syncs';
  metadata?: Record<string, any>;
}

// ── GET handler ──

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(request.url);
  const objectTypeId = searchParams.get('objectTypeId');
  const objectId = searchParams.get('objectId');
  const scope = searchParams.get('scope');

  try {
    // ── Global relation index: ALL relationships between ALL artifact types for this workspace ──
    if (scope === 'relation_index') {
      const [dsRes, otdRes, ltRes, pfRes, atRes] = await Promise.all([
        // credential ↔ dataset — `sync_file_id` is the canonical owner
        // pointer used by the sync→dataset edge dedup below.
        supabaseRLS.from('datasets').select('id, name, credential_id, sync_file_id'),
        // dataset ↔ object_type
        supabaseRLS.from('object_type_datasets').select('dataset_id, object_type_id'),
        // object_type ↔ link_type (RLS scopes to workspace; no created_by filter needed)
        supabaseRLS.from('link_types').select('id, source_type_id, target_type_id').neq('status', 'archived'),
        // project_files: include 'source' + 'sync' so Camino Z files become first-class lineage citizens
        supabaseRLS.from('project_files').select('id, type, source_id, metadata, project_id, created_at')
          .in('type', ['dataset', 'object_type', 'object', 'link_type', 'training_run', 'trained_model', 'notebook', 'source', 'sync', 'graph'])
          .eq('trash_status', 'active'),
        // action_types ↔ (object_type|link_type). Archived rows are excluded —
        // same convention as link_types above. Only the FK targets are needed
        // to wire the edges; metadata is hydrated on-demand by expandArtifact.
        supabaseRLS.from('action_types').select('id, target_object_type_id, target_link_type_id').neq('status', 'archived'),
      ]);

      // graphs satellite table: credential_id lives here, linked via file_id.
      // Separate query so a missing/empty table doesn't break the core edges.
      // Supabase query thenables aren't real Promises (no .catch), so we
      // await + try/catch to fall back to an empty result on error.
      let graphsData: Array<{ file_id: string | null; credential_id: string | null }> = [];
      try {
        const { data, error } = await supabaseRLS
          .from('graphs')
          .select('file_id, credential_id');
        if (!error && data) graphsData = data as any;
      } catch {
        graphsData = [];
      }

      // Build universal edge list: [{ from: id, fromType, to: id, toType, relation }]
      const edges: { from: string; fromType: string; to: string; toType: string; rel: string }[] = [];

      // ─────────────────────────────────────────────────────────────
      // CAMINO Z: build the credential → sync → dataset chain.
      //
      // For each `sync` file in project_files:
      //   • emit credential → sync         (sync.source_id is the credential id)
      //   • for each tableName in metadata.selectedTables, find the matching
      //     dataset (by credential_id + dataset name) and emit sync → dataset
      //     ONLY when this sync is the canonical owner of the dataset.
      //   • mark each (credential_id, dataset.id) pair as "claimed by sync"
      //     so we don't ALSO emit a direct credential → dataset edge below.
      //
      // ── Canonical owner rule (the rebirth-safety contract) ──
      // `datasets.sync_file_id` is the single source of truth for "which
      // sync currently produces this dataset". Each rebirth updates this
      // column to point at the freshly-created sync. Stale syncs from
      // earlier reconnections / replaced configs remain in project_files
      // (so the user can still inspect them as standalone artifacts) but
      // they MUST NOT have a downstream edge to the dataset they no longer
      // produce — otherwise the lineage canvas shows N stale syncs all
      // converging on the same dataset.
      //
      // Two-tier filter:
      //   1. If `dataset.sync_file_id` is set, only that sync wins. All
      //      other syncs that happen to match by (credential, name) are
      //      filtered out — they're stale.
      //   2. If `dataset.sync_file_id` IS NULL (legacy ingestion), the
      //      latest sync (by created_at desc) wins. We dedupe per dataset
      //      so the lineage never shows multiple parents for one dataset.
      //
      // Datasets without ANY matching sync keep their direct credential
      // → dataset edge — backwards compat preserved.
      // ─────────────────────────────────────────────────────────────
      const syncFilesRaw = (pfRes.data || []).filter(pf => pf.type === 'sync');

      // Sort newest-first so the legacy fallback in the loop below picks
      // the most recent sync deterministically when no canonical owner
      // is declared on the dataset.
      const syncFiles = [...syncFilesRaw].sort((a: any, b: any) => {
        const at = (a.created_at as string) || '';
        const bt = (b.created_at as string) || '';
        return bt.localeCompare(at);
      });

      // (credential_id, datasetName) → datasetId — for fast sync→dataset lookups
      const datasetByCredAndName = new Map<string, string>();
      // dataset_id → canonical owning sync_file_id (datasets.sync_file_id)
      const canonicalOwnerByDatasetId = new Map<string, string>();
      for (const d of (dsRes.data || [])) {
        if (d.credential_id && d.name) {
          datasetByCredAndName.set(`${d.credential_id}:${d.name}`, d.id);
        }
        if ((d as any).sync_file_id) {
          canonicalOwnerByDatasetId.set(d.id, (d as any).sync_file_id);
        }
      }

      // (credential_id, dataset_id) — datasets handled by a sync file. Direct
      // credential → dataset edges are skipped for these to avoid emitting
      // two parallel paths to the same dataset.
      const claimedByCredAndDatasetId = new Set<string>();
      // dataset_id → already has a sync→dataset edge in `edges`. Used by
      // the legacy fallback (datasets without sync_file_id) to keep the
      // edge count at exactly one per dataset.
      const datasetEdgeEmitted = new Set<string>();

      for (const sf of syncFiles) {
        const credentialId = sf.source_id || (sf.metadata as any)?.credentialId;
        if (!credentialId) continue;

        // credential → sync (always — every sync gets its credential edge,
        // even if it's no longer the canonical owner of any dataset)
        edges.push({
          from: credentialId,
          fromType: 'credential',
          to: sf.id,
          toType: 'sync',
          rel: 'configures',
        });

        // sync → dataset (one per selectedTable that resolves AND passes
        // the canonical-owner / dedupe filter)
        const selectedTables: unknown = (sf.metadata as any)?.selectedTables;
        if (Array.isArray(selectedTables)) {
          for (const tName of selectedTables) {
            if (typeof tName !== 'string') continue;
            const dsId = datasetByCredAndName.get(`${credentialId}:${tName}`);
            if (!dsId) continue;

            // ★ Canonical-owner filter — the rebirth-safety contract.
            const declaredOwner = canonicalOwnerByDatasetId.get(dsId);
            if (declaredOwner) {
              // Tier 1: dataset declares an owner. Only that sync wins.
              if (declaredOwner !== sf.id) continue;
            } else {
              // Tier 2: legacy dataset without owner. First sync (already
              // sorted newest-first) wins; subsequent ones are stale.
              if (datasetEdgeEmitted.has(dsId)) continue;
            }

            edges.push({
              from: sf.id,
              fromType: 'sync',
              to: dsId,
              toType: 'dataset',
              rel: 'produces',
            });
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
      // object_type → link_type (both source and target sides)
      for (const lt of (ltRes.data || [])) {
        if (lt.source_type_id) edges.push({ from: lt.source_type_id, fromType: 'object_type', to: lt.id, toType: 'link_type', rel: 'links_to' });
        if (lt.target_type_id) edges.push({ from: lt.target_type_id, fromType: 'object_type', to: lt.id, toType: 'link_type', rel: 'links_to' });
      }
      // object_type / link_type → action_type (declarative operation wrapper).
      // action_types.target_object_type_id and target_link_type_id are the
      // canonical parent pointers; at most one is set per row (DB CHECK).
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
      // training_run → dataset: metadata.data_sources[] holds the dataset IDs
      // trained_model → training_run: metadata.training_run_id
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
      // graph → credential: credential_id lives in the `graphs` satellite table,
      // linked via file_id → project_files.id. Build a lookup and emit edges.
      const graphCredMap = new Map<string, string>(); // file_id → credential_id
      for (const g of graphsData) {
        if (g.file_id && g.credential_id) graphCredMap.set(g.file_id, g.credential_id);
      }
      for (const pf of (pfRes.data || [])) {
        if (pf.type === 'graph') {
          const credId = graphCredMap.get(pf.id);
          if (credId) {
            edges.push({ from: credId, fromType: 'credential', to: pf.id, toType: 'graph', rel: 'feeds' });
          }
        }
      }

      // Return as backward-compatible + new universal format
      return NextResponse.json({
        // Legacy keys: only include credential → dataset pairs that are NOT
        // claimed by a sync, so the legacy reader (if any) sees a coherent
        // post-Camino-Z view.
        datasetCredentials: (dsRes.data || [])
          .filter(d => d.credential_id && !claimedByCredAndDatasetId.has(`${d.credential_id}:${d.id}`))
          .map(d => ({ datasetId: d.id, credentialId: d.credential_id })),
        datasetObjectTypes: (otdRes.data || []).map(l => ({ datasetId: l.dataset_id, objectTypeId: l.object_type_id })),
        edges,
      });
    }

    // ── Reverse lookup: which object types are backed by a given dataset? ──
    if (scope === 'by_dataset') {
      const datasetId = searchParams.get('datasetId');
      if (!datasetId) return NextResponse.json({ error: 'datasetId required' }, { status: 400 });

      const { data: links } = await supabaseRLS
        .from('object_type_datasets')
        .select('object_type_id, key_column, dataset_name, source_service')
        .eq('dataset_id', datasetId);

      if (!links || links.length === 0) return NextResponse.json({ objectTypes: [] });

      const otIds = links.map(l => l.object_type_id);
      const { data: ots } = await supabaseRLS
        .from('object_types')
        .select('id, name, color, icon, status')
        .in('id', otIds)
        .neq('status', 'archived');

      return NextResponse.json({
        objectTypes: (ots || []).map(ot => ({
          id: ot.id, name: ot.name, color: ot.color, icon: ot.icon,
        })),
      });
    }

    // If objectId is given, resolve its object type first
    let resolvedTypeId = objectTypeId;
    let focusedObjectMeta: Record<string, any> | null = null;

    if (objectId && !objectTypeId) {
      const { data: obj } = await supabaseRLS
        .from('objects')
        .select('id, name, primary_key, object_type_id, source_dataset_ids, dataset_row_id, created_by')
        .eq('id', objectId)
        .single();

      if (!obj) return NextResponse.json({ error: 'Object not found' }, { status: 404 });
      resolvedTypeId = obj.object_type_id;
      focusedObjectMeta = {
        objectId: obj.id,
        objectName: obj.name,
        primaryKey: obj.primary_key,
        sourceDatasetIds: obj.source_dataset_ids || [],
        datasetRowId: obj.dataset_row_id,
        createdBy: obj.created_by,
      };
    }

    if (!resolvedTypeId) {
      return NextResponse.json({ error: 'objectTypeId or objectId required' }, { status: 400 });
    }

    const nodes: LineageNode[] = [];
    const edges: LineageEdge[] = [];
    const seenNodes = new Set<string>();

    const addNode = (node: LineageNode) => {
      if (!seenNodes.has(node.id)) {
        seenNodes.add(node.id);
        nodes.push(node);
      }
    };

    // ── 1. Fetch the object type ──

    const { data: objectType, error: otErr } = await supabaseRLS
      .from('object_types')
      .select('id, name, plural_name, color, icon, primary_key_column, title_column, status, source_service, user_id')
      .eq('id', resolvedTypeId)
      .maybeSingle();

    if (otErr) {
      console.error('[Lineage] OT query error:', otErr);
      return NextResponse.json({ nodes: [], edges: [], error: otErr.message });
    }

    if (!objectType) {
      console.warn('[Lineage] OT not found:', resolvedTypeId, 'userId:', userId);
      return NextResponse.json({ nodes: [], edges: [], error: 'Object type not found' });
    }

    addNode({
      id: `ot-${objectType.id}`,
      type: 'object_type',
      name: objectType.name,
      depth: 0,
      metadata: {
        objectTypeId: objectType.id,
        color: objectType.color,
        icon: objectType.icon,
        objectCount: 0,
        primaryKeyColumn: objectType.primary_key_column,
        titleColumn: objectType.title_column,
        sourceService: objectType.source_service,
      },
    });

    // ── 2. Fetch backing datasets ──

    const { data: backingDatasets } = await supabaseRLS
      .from('object_type_datasets')
      .select('dataset_id, key_column, dataset_name, source_service')
      .eq('object_type_id', resolvedTypeId);

    const datasetIds = (backingDatasets || []).map(d => d.dataset_id).filter(Boolean);

    // Fetch full dataset info
    const datasetsMap = new Map<string, any>();
    if (datasetIds.length > 0) {
      const { data: datasets } = await supabaseRLS
        .from('datasets')
        .select('id, name, display_name, service, credential_id, row_count, column_count, size_bytes, last_sync_at, schema, file_id, project_id')
        .in('id', datasetIds);

      for (const ds of (datasets || [])) {
        datasetsMap.set(ds.id, ds);
      }
    }

    // ── 3. Fetch properties to build mapping nodes ──

    const { data: properties } = await supabaseRLS
      .from('object_type_properties')
      .select('id, column_name, display_name, data_type, source_dataset_id, role')
      .eq('object_type_id', resolvedTypeId)
      .order('sort_order');

    // Group properties by source_dataset_id
    const propsByDataset = new Map<string, any[]>();
    for (const prop of (properties || [])) {
      const dsId = prop.source_dataset_id || '_unmapped';
      if (!propsByDataset.has(dsId)) propsByDataset.set(dsId, []);
      propsByDataset.get(dsId)!.push(prop);
    }

    // ── 4. Build dataset + mapping nodes ──

    const credentialIds = new Set<string>();

    for (const bd of (backingDatasets || [])) {
      const ds = datasetsMap.get(bd.dataset_id);
      const dsName = ds?.display_name || ds?.name || bd.dataset_name || 'Dataset';
      const dsId = bd.dataset_id;

      // Dataset node
      addNode({
        id: `ds-${dsId}`,
        type: 'dataset',
        name: dsName,
        depth: 2,
        metadata: {
          datasetId: dsId,
          service: ds?.service || bd.source_service || '',
          rowCount: ds?.row_count || 0,
          columnCount: ds?.column_count || 0,
          sizeBytes: ds?.size_bytes || 0,
          lastSyncAt: ds?.last_sync_at || null,
          keyColumn: bd.key_column,
        },
      });

      // Mapping node (properties from this dataset)
      const mappedProps = propsByDataset.get(dsId) || [];
      if (mappedProps.length > 0) {
        const mappingId = `map-${dsId}`;
        addNode({
          id: mappingId,
          type: 'mapping',
          name: `${mappedProps.length} properties`,
          depth: 1,
          metadata: {
            datasetId: dsId,
            propertyCount: mappedProps.length,
            properties: mappedProps.map((p: any) => ({
              columnName: p.column_name,
              displayName: p.display_name,
              dataType: p.data_type,
              role: p.role,
            })),
          },
        });

        // Edge: dataset → mapping
        edges.push({
          id: `e-ds-map-${dsId}`,
          sourceId: `ds-${dsId}`,
          targetId: mappingId,
          type: 'maps_to',
          metadata: { propertyCount: mappedProps.length },
        });

        // Edge: mapping → object type
        edges.push({
          id: `e-map-ot-${dsId}`,
          sourceId: mappingId,
          targetId: `ot-${objectType.id}`,
          type: 'backs',
        });
      } else {
        // No mapped properties yet — direct edge dataset → object type
        edges.push({
          id: `e-ds-ot-${dsId}`,
          sourceId: `ds-${dsId}`,
          targetId: `ot-${objectType.id}`,
          type: 'backs',
          metadata: { keyColumn: bd.key_column },
        });
      }

      // Collect credential IDs
      if (ds?.credential_id) {
        credentialIds.add(ds.credential_id);
      }
    }

    // ── 5. Fetch recent sync transactions per dataset ──

    if (datasetIds.length > 0) {
      const { data: transactions } = await supabaseRLS
        .from('dataset_transactions')
        .select('id, dataset_id, type, status, row_count, created_at, committed_at, metadata')
        .in('dataset_id', datasetIds)
        .eq('status', 'committed')
        .order('created_at', { ascending: false })
        .limit(datasetIds.length * 3); // latest 3 per dataset

      // Group by dataset, keep latest per dataset
      const latestTxnByDs = new Map<string, any>();
      for (const txn of (transactions || [])) {
        if (!latestTxnByDs.has(txn.dataset_id)) {
          latestTxnByDs.set(txn.dataset_id, txn);
        }
      }

      for (const [dsId, txn] of Array.from(latestTxnByDs.entries())) {
        const syncId = `sync-${txn.id}`;
        addNode({
          id: syncId,
          type: 'sync',
          name: txn.type === 'SNAPSHOT' ? 'Full sync' : txn.type === 'UPDATE' ? 'Incremental sync' : txn.type === 'APPEND' ? 'Append' : txn.type,
          depth: 3,
          metadata: {
            transactionId: txn.id,
            syncType: txn.type,
            status: txn.status,
            rowCount: txn.row_count,
            syncedAt: txn.committed_at || txn.created_at,
            transactionMetadata: txn.metadata,
          },
        });

        // Edge: sync → dataset
        edges.push({
          id: `e-sync-ds-${txn.id}`,
          sourceId: syncId,
          targetId: `ds-${dsId}`,
          type: 'syncs',
          metadata: { rowCount: txn.row_count },
        });
      }
    }

    // ── 6. Fetch credentials ──

    if (credentialIds.size > 0) {
      const { data: credentials } = await supabaseRLS
        .from('user_credentials')
        .select('id, service_type, credential_type, created_at, metadata')
        .in('id', Array.from(credentialIds));

      for (const cred of (credentials || [])) {
        const credNodeId = `cred-${cred.id}`;
        addNode({
          id: credNodeId,
          type: 'credential',
          name: cred.service_type,
          depth: 4,
          metadata: {
            credentialId: cred.id,
            serviceType: cred.service_type,
            credentialType: cred.credential_type,
            createdAt: cred.created_at,
            syncSchedule: (cred.metadata as any)?.sync_schedule || null,
          },
        });

        // Edge: credential → each dataset that uses it
        for (const [dsId, ds] of Array.from(datasetsMap.entries())) {
          if (ds.credential_id === cred.id) {
            edges.push({
              id: `e-cred-ds-${cred.id}-${dsId}`,
              sourceId: credNodeId,
              targetId: `ds-${dsId}`,
              type: 'sources',
            });
          }
        }
      }
    }

    // ── 7. Fetch link types involving this object type ──
    // RLS scopes to workspace; no created_by filter needed. (link_types.user_id
    // was renamed to created_by in migration 20260421.)

    const { data: linkTypes } = await supabaseRLS
      .from('link_types')
      .select(`
        id, name, display_name, cardinality, foreign_key_column, metadata, status,
        source_type_id, target_type_id,
        source_type:object_types!link_types_source_type_id_fkey(id, name, color, icon),
        target_type:object_types!link_types_target_type_id_fkey(id, name, color, icon)
      `)
      .neq('status', 'archived')
      .or(`source_type_id.eq.${resolvedTypeId},target_type_id.eq.${resolvedTypeId}`);

    for (const lt of (linkTypes || [])) {
      // Skip reverse link types (those whose metadata.reverse_link_id exists)
      if ((lt.metadata as any)?.reverse_link_id && lt.source_type_id !== resolvedTypeId) continue;

      const ltNodeId = `lt-${lt.id}`;
      const otherTypeId = lt.source_type_id === resolvedTypeId ? lt.target_type_id : lt.source_type_id;
      const otherType: any = lt.source_type_id === resolvedTypeId ? lt.target_type : lt.source_type;

      addNode({
        id: ltNodeId,
        type: 'link_type',
        name: lt.display_name || lt.name,
        depth: 0,
        metadata: {
          linkTypeId: lt.id,
          cardinality: lt.cardinality,
          foreignKeyColumn: lt.foreign_key_column,
          joinMethod: (lt.metadata as any)?.join_method || 'fk',
        },
      });

      // Add the other object type as a node
      if (otherType && !seenNodes.has(`ot-${otherTypeId}`)) {
        addNode({
          id: `ot-${otherTypeId}`,
          type: 'object_type',
          name: otherType.name,
          depth: 0,
          metadata: {
            objectTypeId: otherTypeId,
            color: otherType.color,
            icon: otherType.icon,
          },
        });
      }

      // Edge: object type → link type → other object type
      edges.push({
        id: `e-ot-lt-${lt.id}`,
        sourceId: `ot-${resolvedTypeId}`,
        targetId: ltNodeId,
        type: 'links_to',
      });
      edges.push({
        id: `e-lt-ot-${lt.id}`,
        sourceId: ltNodeId,
        targetId: `ot-${otherTypeId}`,
        type: 'links_to',
      });
    }

    // ── 8. If per-object lineage, add object-specific metadata ──

    const response: Record<string, any> = { nodes, edges };
    if (focusedObjectMeta) {
      response.focusedObject = focusedObjectMeta;
    }

    return NextResponse.json(response);

  } catch (err: any) {
    console.error('[Lineage API] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
