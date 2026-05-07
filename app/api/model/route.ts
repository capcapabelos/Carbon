// app/api/model/route.ts — v4.0 (workspace migration)
//
// v4.0: Clerk Organizations + RLS (Phase 1.3)
//   - Replaces `?userId=` / body.userId with `requirePermission('view'|'write')`
//     driven by the Clerk session JWT.
//   - Tenant-scoped tables (object_types, link_types, objects, net, and the
//     cascade children object_type_properties / object_type_actions /
//     object_type_datasets / object_extractions) are now read/written via
//     `supabaseRLS`. Row visibility is enforced by Postgres RLS — app-level
//     `.eq('user_id', userId)` / `.eq('created_by', userId)` filters are gone.
//   - INSERTs on direct-tenant tables set `workspace_id` (+ `created_by` for
//     object_types & link_types). For objects we keep `user_id` as a legacy
//     field + add `workspace_id`.
//   - `supabaseAdmin` is retained only for cross-tenant FK resolution helpers
//     (resolveDatasetId → datasets / project_files lookups that may span
//     workspaces and already carry their own tenancy constraints) and for
//     the `net` table cleanup where RLS policies are still being validated.
//
// REQUIRED MIGRATION (run once in Supabase SQL editor):
//   ALTER TABLE object_type_properties ADD COLUMN IF NOT EXISTS description TEXT DEFAULT NULL;
//
// v3.6: Property description field + PK/title decoupled from property.role
// v3.5: Incremental Neo4j sync + Property CRUD
// v3.3: Neo4j-aware deletes
//

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { syncDatasetToObjects } from '@/app/api/model/objects/sync';
import { setSyncStatus, patchSyncStatus } from '@/app/api/model/objects/sync-status';
import { enrichDatasetsWithOrphanFlag } from '@/lib/datasets/orphan-rebirth';
import {
  registerSchemaDependency,
  unregisterSchemaDependency,
} from '@/lib/datasets/schemaDependencies';
import { refreshObjectTypeDependencies } from '@/lib/datasets/refreshObjectTypeDependencies';
import { refreshLinkTypeDependencies } from '@/lib/datasets/refreshLinkTypeDependencies';

// ─── Background dataset → objects sync ──────────────────────────────
//
// Fire-and-forget wrapper that runs syncDatasetToObjects without blocking
// the HTTP response. Progress and final result are persisted to Redis
// (see sync-status.ts) so the UI can poll for status.
//
// IMPORTANT: This relies on the Node process staying alive after the
// response is sent — works on long-running Node servers (and on Vercel
// when wrapped in `waitUntil`, which the caller may opt into). For
// massive datasets you'd promote this to a BullMQ job; the streaming
// `syncDatasetToObjects` is queue-friendly out of the box.
function runSyncBackground(args: {
  objectTypeId: string;
  userId: string;
  datasetId: string;
  keyColumn?: string | null;
}): void {
  const startedAt = new Date().toISOString();
  // Mark as queued immediately so the first poll returns something.
  void setSyncStatus(args.objectTypeId, {
    state: 'queued',
    startedAt,
    updatedAt: startedAt,
    datasetId: args.datasetId,
  });

  void (async () => {
    try {
      await patchSyncStatus(args.objectTypeId, { state: 'running' });
      const result = await syncDatasetToObjects({
        ...args,
        onProgress: async (progress) => {
          await patchSyncStatus(args.objectTypeId, { progress });
        },
      });
      if (result.errors.length > 0) {
        console.error(`[Model API] Sync errors for object type ${args.objectTypeId}:`, result.errors);
      } else {
        console.log(`[Model API] Sync done for object type ${args.objectTypeId}: created=${result.created}, updated=${result.updated}, matched=${result.matched}, skipped=${result.skipped}`);
      }
      await patchSyncStatus(args.objectTypeId, {
        state: result.errors.length > 0 ? 'error' : 'done',
        finishedAt: new Date().toISOString(),
        result,
        error: result.errors[0],
      });
    } catch (err: any) {
      console.error(`[Model API] Sync crashed for object type ${args.objectTypeId}:`, err);
      await patchSyncStatus(args.objectTypeId, {
        state: 'error',
        finishedAt: new Date().toISOString(),
        error: err?.message || 'Unknown sync error',
      });
    }
  })();
}

const DEFAULT_ACTIONS = ['create', 'modify', 'delete'];

// ============================================================================
// RESOLVE dataset_id
// ----------------------------------------------------------------------------
// Uses supabaseAdmin on purpose: this helper accepts either a datasets.id, a
// project_files.id, or something embedded in project_files.metadata. It runs
// cross-key lookups where the incoming ID may not itself be scoped to the
// current workspace (FK resolution, not data exposure). The subsequent write
// into `object_types` / `object_type_datasets` goes through the workspace-
// aware path which is what enforces tenancy.
// ============================================================================

async function resolveDatasetId(rawId: string | null | undefined): Promise<string | null> {
  if (!rawId) return null;

  const { data: directDs } = await supabaseAdmin.from('datasets').select('id').eq('id', rawId).maybeSingle();
  if (directDs) return directDs.id;

  const { data: pf } = await supabaseAdmin.from('project_files').select('id, name, source_id, metadata').eq('id', rawId).maybeSingle();
  if (pf) {
    const meta = pf.metadata as Record<string, any> | null;
    const embeddedId = meta?.datasetId || meta?.dataset_id;
    if (embeddedId) { const { data: ds } = await supabaseAdmin.from('datasets').select('id').eq('id', embeddedId).maybeSingle(); if (ds) return ds.id; }
    if (meta?.dataset_name) { const { data: ds } = await supabaseAdmin.from('datasets').select('id').eq('name', meta.dataset_name).limit(1).maybeSingle(); if (ds) return ds.id; }
    const { data: ds3 } = await supabaseAdmin.from('datasets').select('id').eq('name', pf.name).limit(1).maybeSingle();
    if (ds3) return ds3.id;
    if (pf.source_id) {
      const { data: ds4 } = await supabaseAdmin.from('datasets').select('id').eq('id', pf.source_id).maybeSingle(); if (ds4) return ds4.id;
      const { data: ds5 } = await supabaseAdmin.from('datasets').select('id').eq('credential_id', pf.source_id).eq('name', pf.name).limit(1).maybeSingle(); if (ds5) return ds5.id;
    }
  }

  const { data: dsByFile } = await supabaseAdmin.from('datasets').select('id').eq('file_id', rawId).limit(1).maybeSingle();
  if (dsByFile) return dsByFile.id;

  console.warn(`[Model API] Could not resolve dataset_id: ${rawId} — setting null`);
  return null;
}

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const sp = request.nextUrl.searchParams;
  const projectId = sp.get('projectId');
  const objectTypeId = sp.get('objectTypeId');
  const resource = sp.get('resource');
  const scope = sp.get('scope');
  const includeArchived = sp.get('includeArchived') === 'true';

  try {
    if (scope === 'counts') {
      // RLS on object_types / link_types + cascade through object_types on the
      // cascade children handles the tenant filter automatically.
      const [otRes, propRes, linkRes, actionRes] = await Promise.all([
        supabaseRLS.from('object_types').select('*', { count: 'exact', head: true }).neq('status', 'archived'),
        supabaseRLS.from('object_type_properties').select('id, object_types!inner(status)', { count: 'exact', head: true }).neq('object_types.status', 'archived'),
        supabaseRLS.from('link_types').select('*', { count: 'exact', head: true }),
        supabaseRLS.from('object_type_actions').select('id, object_types!inner(status)', { count: 'exact', head: true }).neq('object_types.status', 'archived'),
      ]);
      return NextResponse.json({ object_types: otRes.count || 0, properties: propRes.count || 0, link_types: linkRes.count || 0, action_types: actionRes.count || 0 });
    }

    if (scope === 'all_properties') {
      const { data, error } = await supabaseRLS.from('object_type_properties').select(`id, column_name, display_name, data_type, role, enabled, searchable, sort_order, object_type_id, object_types!inner (name, color, status)`).neq('object_types.status', 'archived').order('sort_order', { ascending: true });
      if (error) throw error;
      const properties = (data || []).map((p: any) => ({ id: p.id, object_type_id: p.object_type_id, object_type_name: p.object_types?.name || '', object_type_color: p.object_types?.color || '#2d72d2', column_name: p.column_name, display_name: p.display_name, data_type: p.data_type, role: p.role, enabled: p.enabled, searchable: p.searchable, sort_order: p.sort_order }));
      return NextResponse.json({ properties });
    }

    if (scope === 'link_type_by_id') {
      const linkTypeId = sp.get('linkTypeId');
      if (!linkTypeId) return NextResponse.json({ error: 'linkTypeId required' }, { status: 400 });
      const { data, error } = await supabaseRLS.from('link_types').select('id, metadata').eq('id', linkTypeId).single();
      if (error) return NextResponse.json({ error: error.message }, { status: 404 });
      return NextResponse.json({ linkType: data });
    }

    if (scope === 'all_link_types') {
      const { data, error } = await supabaseRLS.from('link_types').select(`id, name, display_name, description, cardinality, foreign_key_column, metadata, source_type_id, target_type_id, created_at, source_type:object_types!link_types_source_type_id_fkey (name, color, icon), target_type:object_types!link_types_target_type_id_fkey (name, color, icon)`).order('created_at', { ascending: false });
      if (error) throw error;
      const linkTypes = [];
      for (const lt of data || []) {
        const { count } = await supabaseRLS.from('object_links').select('*', { count: 'exact', head: true }).eq('link_type_id', lt.id);
        linkTypes.push({ id: lt.id, name: lt.name, display_name: lt.display_name, description: lt.description || '', cardinality: lt.cardinality, foreign_key_column: lt.foreign_key_column || null, metadata: lt.metadata || {}, source_type_id: lt.source_type_id, target_type_id: lt.target_type_id, source_type_name: (lt as any).source_type?.name || '', target_type_name: (lt as any).target_type?.name || '', source_type_color: (lt as any).source_type?.color || '#2d72d2', target_type_color: (lt as any).target_type?.color || '#2d72d2', source_type_icon: (lt as any).source_type?.icon || 'cube', target_type_icon: (lt as any).target_type?.icon || 'cube', link_count: count || 0, created_at: lt.created_at });
      }
      return NextResponse.json({ linkTypes });
    }

    // Analyze FK uniqueness to infer cardinality
    if (scope === 'analyze_fk') {
      const fkObjectTypeId = sp.get('objectTypeId');
      const fkColumn = sp.get('fkColumn');
      if (!fkObjectTypeId || !fkColumn) return NextResponse.json({ error: 'objectTypeId and fkColumn required' }, { status: 400 });

      // Count total objects and distinct FK values using resolved view.
      // objects_resolved inherits RLS from objects → tenant-filtered.
      const { data: objects, error: objErr } = await supabaseRLS
        .from('objects_resolved').select('id, properties')
        .eq('object_type_id', fkObjectTypeId).neq('status', 'archived')
        .limit(500);

      if (objErr || !objects || objects.length === 0) {
        // No data available — can't determine, return unknown
        return NextResponse.json({ totalRows: 0, distinctValues: 0, isUnique: null, suggested: 'many' });
      }

      const values = objects.map(o => {
        const props = (o as any).properties || {};
        return props[fkColumn] ?? null;
      }).filter(v => v !== null && v !== undefined && v !== '');

      const totalRows = values.length;
      const distinctValues = new Set(values).size;
      const isUnique = totalRows > 0 && distinctValues === totalRows;

      return NextResponse.json({
        totalRows,
        distinctValues,
        isUnique,
        suggested: isUnique ? 'one' : 'many',
      });
    }

    if (scope === 'all_action_types') {
      const { data, error } = await supabaseRLS.from('object_type_actions').select(`id, action_type, enabled, permissions, created_at, object_type_id, object_types!inner (name, color, status)`).neq('object_types.status', 'archived').order('created_at', { ascending: true });
      if (error) throw error;
      const actionTypes = (data || []).map((a: any) => ({ id: a.id, object_type_id: a.object_type_id, object_type_name: a.object_types?.name || '', object_type_color: a.object_types?.color || '#2d72d2', action_type: a.action_type, enabled: a.enabled, permissions: a.permissions, created_at: a.created_at }));
      return NextResponse.json({ actionTypes });
    }

    if (objectTypeId) {
      const { data: objectType, error: otErr } = await supabaseRLS.from('object_types').select('*').eq('id', objectTypeId).single();
      if (otErr || !objectType) return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
      const [propsRes, actionsRes, linksRes, datasetsRes] = await Promise.all([
        supabaseRLS.from('object_type_properties').select('*').eq('object_type_id', objectTypeId).order('sort_order', { ascending: true }),
        supabaseRLS.from('object_type_actions').select('*').eq('object_type_id', objectTypeId),
        supabaseRLS.from('link_types').select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color, icon), target_type:object_types!link_types_target_type_id_fkey(id, name, color, icon)').or(`source_type_id.eq.${objectTypeId},target_type_id.eq.${objectTypeId}`),
        supabaseRLS.from('object_type_datasets').select('*').eq('object_type_id', objectTypeId).order('priority', { ascending: true }),
      ]);

      // Enrich linked datasets with their orphan status using the canonical
      // read-time enricher (lib/datasets/orphan-rebirth.ts). The join table
      // (object_type_datasets) doesn't carry the dataset's lifecycle state,
      // so we look up the underlying `datasets` rows for both the linked
      // datasets and the object type's primary source dataset, run them
      // through the enricher in a single batch, and then mirror the
      // resulting `status` back onto the join-table rows for the frontend.
      const linkedDatasets = datasetsRes.data || [];
      const datasetIdSet = new Set<string>();
      for (const d of linkedDatasets) {
        if (d.dataset_id) datasetIdSet.add(d.dataset_id);
      }
      if ((objectType as any).dataset_id) {
        datasetIdSet.add((objectType as any).dataset_id);
      }

      let datasetsEnriched = linkedDatasets;
      let objectTypeEnriched: any = objectType;

      if (datasetIdSet.size > 0) {
        // Fetch status + credential_id so the enricher can run its dead-
        // credential fallback. Without credential_id the fallback would
        // never kick in and we'd be back to the original silent-failure mode.
        const { data: statusRows } = await supabaseRLS
          .from('datasets')
          .select('id, status, credential_id')
          .in('id', Array.from(datasetIdSet));

        // Single canonical enrichment pass — the same code path the rest
        // of the app uses, so divergence is impossible.
        const enriched = await enrichDatasetsWithOrphanFlag(userId, statusRows || []);
        const statusMap = new Map<string, string | null>(
          enriched.map((r: any) => [r.id, r.status]),
        );

        datasetsEnriched = linkedDatasets.map((d: any) => ({
          ...d,
          dataset_status: statusMap.get(d.dataset_id) ?? null,
        }));
        if ((objectType as any).dataset_id) {
          objectTypeEnriched = {
            ...objectType,
            source_dataset_status: statusMap.get((objectType as any).dataset_id) ?? null,
          };
        }
      }

      return NextResponse.json({ objectType: objectTypeEnriched, properties: propsRes.data || [], actions: actionsRes.data || [], links: linksRes.data || [], datasets: datasetsEnriched });
    }

    if (resource === 'link_types' && projectId) {
      const { data, error } = await supabaseRLS.from('link_types').select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color), target_type:object_types!link_types_target_type_id_fkey(id, name, color)').eq('project_id', projectId).eq('status', 'active').order('created_at', { ascending: false });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ linkTypes: data || [] });
    }

    let query = supabaseRLS.from('object_types').select('*').order('created_at', { ascending: false });
    if (!includeArchived) query = query.neq('status', 'archived');
    if (projectId) query = query.eq('project_id', projectId);
    const { data: otRows, error: otErr } = await query;
    if (otErr) return NextResponse.json({ error: otErr.message }, { status: 500 });

    const objectTypes = [];
    for (const ot of otRows || []) {
      const [propRes, linkRes, objRes] = await Promise.all([
        supabaseRLS.from('object_type_properties').select('*', { count: 'exact', head: true }).eq('object_type_id', ot.id),
        supabaseRLS.from('link_types').select('*', { count: 'exact', head: true }).or(`source_type_id.eq.${ot.id},target_type_id.eq.${ot.id}`),
        supabaseRLS.from('objects').select('*', { count: 'exact', head: true }).eq('object_type_id', ot.id).eq('status', 'active'),
      ]);
      objectTypes.push({ ...ot, property_count: propRes.count || 0, link_count: linkRes.count || 0, object_count: objRes.count || 0 });
    }
    return NextResponse.json({ objectTypes });

  } catch (err: any) {
    console.error('[Model API] GET error:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// POST
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const { action } = body;
  if (action === 'batch_create') return handleBatchCreate(body, userId, workspaceId);
  if (action === 'create_link') return handleCreateLink(body, userId, workspaceId);
  if (action === 'reinstantiate_links') return handleReinstantiateLinks(body);
  return handleCreateObjectType(body, userId, workspaceId);
}

async function createDefaultActions(objectTypeId: string) {
  // object_type_actions cascades tenancy via object_types RLS — no workspace_id
  // column on this table, RLS on object_type_id visibility is what scopes it.
  const rows = DEFAULT_ACTIONS.map(actionType => ({ object_type_id: objectTypeId, action_type: actionType, enabled: true, permissions: {} }));
  const { error } = await supabaseRLS.from('object_type_actions').insert(rows);
  if (error) { for (const row of rows) { await supabaseRLS.from('object_type_actions').upsert(row, { onConflict: 'object_type_id,action_type', ignoreDuplicates: true }); } }
}

// ─── Schema dependency tracking (Phase 3) ─────────────────────────
//
// Whenever an object type is created / its properties change / its
// dataset bindings change, we declare which dataset columns it reads
// in `schema_dependencies`. The Phase 3 impact panel uses this to
// answer "if I change dataset X's schema, what object types break?".
//
// One row per (object_type, dataset) — a multi-dataset object_type
// gets one row per binding. Re-runs are idempotent (upsert on the
// unique constraint).
//
// Canonical refresh moved to lib/datasets/refreshObjectTypeDependencies
// so /api/object-type-properties/[id]/rebind can hit the same path.
// Imported above; no local copy needed.

async function handleCreateObjectType(body: any, userId: string, workspaceId: string) {
  const { projectId, name, pluralName, description, color, icon, sourceId, sourceService, datasetId, datasetName, primaryKeyColumn, titleColumn, properties, actions, saveLocation } = body;
  if (!name?.trim()) return NextResponse.json({ error: 'name required' }, { status: 400 });

  const resolvedDatasetId = await resolveDatasetId(datasetId);

  const { data: objectType, error: otErr } = await supabaseRLS.from('object_types').insert({
    workspace_id: workspaceId, created_by: userId,
    project_id: projectId || saveLocation?.projectId || null,
    name: name.trim(), plural_name: pluralName || `${name.trim()}s`,
    description: description || '', icon: icon || 'cube', color: color || '#2d72d2',
    source_id: sourceId || null, source_service: sourceService || null,
    dataset_id: resolvedDatasetId, dataset_name: datasetName || null,
    primary_key_column: primaryKeyColumn || null, title_column: titleColumn || null,
    status: 'active',
  }).select().single();

  if (otErr) { console.error('[Model API] Create object type error:', otErr); return NextResponse.json({ error: otErr.message }, { status: 500 }); }

  if (properties && properties.length > 0) {
    const propRows = properties.map((p: any, idx: number) => ({
      object_type_id: objectType.id, column_name: p.columnName || p.column_name, display_name: p.displayName || p.display_name,
      data_type: p.dataType || p.data_type || 'Text', raw_type: p.rawType || p.raw_type || null, role: p.role || null,
      enabled: p.enabled !== false, searchable: p.searchable !== false, sort_order: idx,
      source: 'dataset', source_dataset_id: resolvedDatasetId || null,
    }));
    const { error: propErr } = await supabaseRLS.from('object_type_properties').insert(propRows);
    if (propErr) console.error('[Model API] Insert properties error:', propErr);
  }

  // Insert into object_type_datasets (N:M) + kick off background sync to
  // populate `objects` from dataset rows. There is no DB trigger that does
  // this — the PATCH/PUT flow (Datasources tab) already calls runSyncBackground
  // explicitly, and the POST flow must do the same or instances never appear.
  let sync: { status: string } | null = null;
  if (resolvedDatasetId) {
    const { error: otdErr } = await supabaseRLS.from('object_type_datasets').upsert({
      object_type_id: objectType.id, dataset_id: resolvedDatasetId,
      role: 'primary', key_column: primaryKeyColumn || null,
      dataset_name: datasetName || null, source_service: sourceService || null, priority: 0,
    }, { onConflict: 'object_type_id,dataset_id' });
    if (otdErr) console.error('[Model API] object_type_datasets upsert error:', otdErr);

    if (primaryKeyColumn) {
      runSyncBackground({
        objectTypeId: objectType.id, userId, datasetId: resolvedDatasetId,
        keyColumn: primaryKeyColumn,
      });
      sync = { status: 'queued' };
      console.log(`[Model API] Dataset sync queued for new object type ${objectType.id}`);
    }
  }

  await createDefaultActions(objectType.id);

  // Phase 3: declare which columns this object type reads from the
  // backing dataset(s). After object_type_datasets / properties are
  // in place, the helper reads the canonical state and upserts.
  await refreshObjectTypeDependencies(objectType.id, workspaceId);

  if (actions && actions.length > 0) {
    for (const action of actions) {
      await supabaseRLS.from('object_type_actions').update({ enabled: action.enabled !== false, name: action.name || undefined, description: action.description || undefined }).eq('object_type_id', objectType.id).eq('action_type', action.type || action.action_type);
    }
  }

  if (body.saveLocation?.projectId) {
    await supabaseRLS.from('project_files').insert({
      workspace_id: workspaceId, created_by: userId,
      project_id: body.saveLocation.projectId, parent_id: body.saveLocation.folderId || null,
      name: name.trim(), type: 'object_type', url: '', source_id: objectType.id,
      metadata: { object_type_id: objectType.id, objectTypeId: objectType.id, icon: icon || 'cube', color: color || '#2d72d2', sourceService, datasetName },
    });
  }

  const { data: fullOT } = await supabaseRLS.from('object_types').select('*').eq('id', objectType.id).single();
  const { data: fullProps } = await supabaseRLS.from('object_type_properties').select('*').eq('object_type_id', objectType.id).order('sort_order');
  const { data: fullActions } = await supabaseRLS.from('object_type_actions').select('*').eq('object_type_id', objectType.id);

  return NextResponse.json({ objectType: fullOT, properties: fullProps || [], actions: fullActions || [], sync }, { status: 201 });
}

async function handleBatchCreate(body: any, userId: string, workspaceId: string) {
  const { projectId, objectTypes, linkTypes, saveLocation } = body;
  if (!objectTypes || !Array.isArray(objectTypes) || objectTypes.length === 0) return NextResponse.json({ error: 'objectTypes array required' }, { status: 400 });

  const createdObjects: any[] = [];
  const errors: string[] = [];

  let folderId: string | null = saveLocation?.folderId || null;
  if (saveLocation?.projectId && saveLocation?.folderName) {
    const { data: folder } = await supabaseRLS.from('project_files').insert({
      workspace_id: workspaceId, created_by: userId,
      project_id: saveLocation.projectId, parent_id: saveLocation.folderId || null, name: saveLocation.folderName,
      type: 'folder', url: '', source_id: '', metadata: { autoDetected: true, createdAt: new Date().toISOString() },
    }).select().single();
    if (folder) folderId = folder.id;
  }

  const objectTypeIdMap: Record<string, string> = {};

  for (const ot of objectTypes) {
    const resolvedDatasetId = await resolveDatasetId(ot.datasetId);
    const { data: created, error } = await supabaseRLS.from('object_types').insert({
      workspace_id: workspaceId, created_by: userId,
      project_id: projectId || saveLocation?.projectId || null,
      name: ot.name, plural_name: ot.pluralName || `${ot.name}s`, description: ot.description || '', color: ot.color || '#2d72d2',
      source_id: ot.sourceId || null, source_service: ot.sourceService || null, dataset_id: resolvedDatasetId,
      dataset_name: ot.datasetName || null, primary_key_column: ot.primaryKeyColumn || null, title_column: ot.titleColumn || null, status: 'active',
    }).select().single();
    if (error) { errors.push(`Failed to create ${ot.name}: ${error.message}`); continue; }

    if (ot.tempId) objectTypeIdMap[ot.tempId] = created.id;
    objectTypeIdMap[ot.name] = created.id;

    // Insert into object_type_datasets (N:M) — triggers auto-populate
    if (resolvedDatasetId) {
      await supabaseRLS.from('object_type_datasets').upsert({
        object_type_id: created.id, dataset_id: resolvedDatasetId,
        role: 'primary', key_column: ot.primaryKeyColumn || null,
        dataset_name: ot.datasetName || null, source_service: ot.sourceService || null, priority: 0,
      }, { onConflict: 'object_type_id,dataset_id' });
    }

    if (ot.properties && ot.properties.length > 0) {
      const propRows = ot.properties.map((p: any, idx: number) => ({
        object_type_id: created.id, column_name: p.columnName || p.column_name, display_name: p.displayName || p.display_name,
        data_type: p.dataType || p.data_type || 'Text', raw_type: p.rawType || p.raw_type || null, role: p.role || null,
        enabled: p.enabled !== false, searchable: p.searchable !== false, sort_order: idx,
        source: 'dataset', source_dataset_id: resolvedDatasetId || null,
      }));
      await supabaseRLS.from('object_type_properties').insert(propRows);
    }

    await createDefaultActions(created.id);

    // Phase 3: register schema dependency. Same helper as the
    // single-create path; reads OT canonical state from the DB.
    await refreshObjectTypeDependencies(created.id, workspaceId);

    if (ot.actions) { for (const action of ot.actions) { await supabaseRLS.from('object_type_actions').update({ enabled: action.enabled !== false }).eq('object_type_id', created.id).eq('action_type', action.type || action.action_type); } }

    if (saveLocation?.projectId) {
      const { error: pfError } = await supabaseRLS.from('project_files').insert({
        workspace_id: workspaceId, created_by: userId,
        project_id: saveLocation.projectId, parent_id: folderId, name: ot.name,
        type: 'object_type', url: '', source_id: created.id,
        metadata: { object_type_id: created.id, objectTypeId: created.id, icon: ot.icon || 'cube', color: ot.color || '#2d72d2', sourceService: ot.sourceService, datasetName: ot.datasetName },
      });
      if (pfError) errors.push(`Failed to store "${ot.name}" in project: ${pfError.message}`);
    }

    createdObjects.push(created);
  }

  const createdLinks: any[] = [];
  if (linkTypes && Array.isArray(linkTypes)) {
    for (const lt of linkTypes) {
      const sourceId = objectTypeIdMap[lt.sourceTypeName] || objectTypeIdMap[lt.sourceTempId] || lt.sourceTypeId;
      const targetId = objectTypeIdMap[lt.targetTypeName] || objectTypeIdMap[lt.targetTempId] || lt.targetTypeId;
      if (!sourceId || !targetId) { errors.push(`Could not resolve link: ${lt.name}`); continue; }

      const { data: link, error: linkErr } = await supabaseRLS.from('link_types').insert({
        workspace_id: workspaceId, created_by: userId,
        project_id: projectId || saveLocation?.projectId || null,
        name: lt.name, display_name: lt.displayName || `${lt.sourceTypeName} ${lt.name} ${lt.targetTypeName}`,
        description: lt.description || '', source_type_id: sourceId, target_type_id: targetId,
        cardinality: lt.cardinality || 'many_to_one', foreign_key_column: lt.foreignKeyColumn || null,
        auto_detected: true, status: 'active',
      }).select().single();
      if (linkErr) errors.push(`Failed to create link ${lt.name}: ${linkErr.message}`);
      else createdLinks.push(link);
    }
  }

  return NextResponse.json({ objectTypes: createdObjects, linkTypes: createdLinks, folderId, errors: errors.length > 0 ? errors : undefined }, { status: 201 });
}

async function handleCreateLink(body: any, userId: string, workspaceId: string) {
  const { projectId, name, displayName, description, sourceTypeId, targetTypeId, cardinality, foreignKeyColumn, joinTable, backingObjectType, reverseLink, saveLocation } = body;
  if (!sourceTypeId || !targetTypeId || !name) return NextResponse.json({ error: 'name, sourceTypeId, targetTypeId required' }, { status: 400 });

  // ── Backing object: create new OT if mode === 'new' ──
  let resolvedBackingTypeId = backingObjectType?.objectTypeId || null;
  let createdBackingOt: any = null;

  if (backingObjectType?.mode === 'new' && backingObjectType.newObjectType) {
    const newOt = backingObjectType.newObjectType;
    const { data: otData, error: otErr } = await supabaseRLS.from('object_types').insert({
      workspace_id: workspaceId, created_by: userId,
      project_id: projectId || saveLocation?.projectId || null,
      name: newOt.name, plural_name: newOt.name.endsWith('s') ? newOt.name : `${newOt.name}s`,
      description: '', icon: newOt.icon || 'cube', color: newOt.color || '#2d72d2',
      primary_key_column: null, title_column: null, status: 'active',
    }).select().single();

    if (otErr) {
      console.error('[handleCreateLink] Failed to create backing object type:', otErr);
      return NextResponse.json({ error: `Failed to create backing object type: ${otErr.message}` }, { status: 500 });
    }

    createdBackingOt = otData;
    resolvedBackingTypeId = otData.id;

    // ── Insert properties for the new backing OT ──
    const pkProp = newOt.properties?.find((p: any) => p.id === newOt.primaryKeyProp);
    const titleProp = newOt.properties?.find((p: any) => p.id === newOt.titleProp);
    const fkLeftProp = newOt.properties?.find((p: any) => p.id === newOt.fkLeftProp);
    const fkRightProp = newOt.properties?.find((p: any) => p.id === newOt.fkRightProp);

    const toColumnName = (name: string, fallback: string) =>
      (name || fallback).replace(/[\[\]"]+/g, '').replace(/\s+/g, '_').toLowerCase();

    if (newOt.properties && newOt.properties.length > 0) {
      // Build property rows — same columns as handleCreateObjectType
      const propRows = newOt.properties.map((p: any, idx: number) => {
        const isPk = p.id === newOt.primaryKeyProp;
        const isTitle = p.id === newOt.titleProp;
        const colName = toColumnName(p.name, `prop_${idx}`);
        return {
          object_type_id: otData.id,
          column_name: colName,
          display_name: p.name || `Property ${idx + 1}`,
          data_type: p.dataType || p.data_type || 'Text',
          role: isPk ? 'primary' : isTitle ? 'title' : null,
          enabled: true,
          searchable: isPk || isTitle,
          sort_order: idx,
        };
      });

      // Try full insert first
      const { data: insertedProps, error: propErr } = await supabaseRLS
        .from('object_type_properties').insert(propRows).select();

      if (propErr) {
        console.error('[handleCreateLink] Properties insert failed:', propErr.code, propErr.message, propErr.details, propErr.hint);
        // Retry one-by-one to identify which row fails
        for (const row of propRows) {
          const { error: singleErr } = await supabaseRLS.from('object_type_properties').insert(row);
          if (singleErr) console.error('[handleCreateLink] Single prop insert failed:', row.column_name, singleErr.message);
        }
      } else {
        console.log(`[handleCreateLink] Inserted ${insertedProps?.length || 0} properties for backing OT ${otData.id}`);
      }
    }

    // ── Update primary_key_column and title_column on the OT ──
    const pkColName = pkProp ? toColumnName(pkProp.name, 'primary_key') : null;
    const titleColName = titleProp ? toColumnName(titleProp.name, 'title') : null;
    await supabaseRLS.from('object_types').update({
      primary_key_column: pkColName,
      title_column: titleColName,
    }).eq('id', otData.id);

    // ── Create default actions (create, modify, delete) ──
    await createDefaultActions(otData.id);

    // ── Create FK link types from backing OT → source and → target ──
    const fkLinks = [];
    const otSlug = newOt.name.replace(/[\[\]"\s]+/g, '').replace(/^./, (c: string) => c.toLowerCase());

    if (fkLeftProp) {
      const fkSlug = fkLeftProp.name.replace(/[\[\]"\s]+/g, '').replace(/^./, (c: string) => c.toLowerCase());
      fkLinks.push({
        workspace_id: workspaceId, created_by: userId,
        project_id: projectId || saveLocation?.projectId || null,
        name: `${otSlug}.${fkSlug}`, display_name: fkLeftProp.name,
        description: `Foreign key from ${newOt.name} to ${body.sourceTypeName || 'source'}`,
        source_type_id: otData.id, target_type_id: sourceTypeId,
        cardinality: 'many_to_one',
        foreign_key_column: toColumnName(fkLeftProp.name, 'fk_left'),
        auto_detected: false, status: 'active',
        metadata: { auto_created_for_backing: true, backing_link_role: 'fk_to_source' },
      });
    }
    if (fkRightProp) {
      const fkSlug = fkRightProp.name.replace(/[\[\]"\s]+/g, '').replace(/^./, (c: string) => c.toLowerCase());
      fkLinks.push({
        workspace_id: workspaceId, created_by: userId,
        project_id: projectId || saveLocation?.projectId || null,
        name: `${otSlug}.${fkSlug}`, display_name: fkRightProp.name,
        description: `Foreign key from ${newOt.name} to ${body.targetTypeName || 'target'}`,
        source_type_id: otData.id, target_type_id: targetTypeId,
        cardinality: 'many_to_one',
        foreign_key_column: toColumnName(fkRightProp.name, 'fk_right'),
        auto_detected: false, status: 'active',
        metadata: { auto_created_for_backing: true, backing_link_role: 'fk_to_target' },
      });
    }
    if (fkLinks.length > 0) {
      const { error: fkErr } = await supabaseRLS.from('link_types').insert(fkLinks);
      if (fkErr) {
        console.error('[handleCreateLink] Insert FK link types for backing OT error:', fkErr);
        return NextResponse.json({ error: `Failed to create FK link types for backing object: ${fkErr.message}` }, { status: 500 });
      }
    }

    // ── Save the new OT to project_files ──
    if (saveLocation?.projectId) {
      await supabaseRLS.from('project_files').insert({
        workspace_id: workspaceId, created_by: userId,
        project_id: saveLocation.projectId, parent_id: saveLocation.folderId || null,
        name: newOt.name, type: 'object_type', url: '', source_id: otData.id,
        metadata: {
          object_type_id: otData.id, objectTypeId: otData.id,
          icon: newOt.icon || 'cube', color: newOt.color || '#2d72d2',
          created_as_backing_for: { sourceTypeId, targetTypeId },
        },
      });
    }
  }

  // ── Build forward link insert payload ──
  const insertPayload: Record<string, any> = {
    workspace_id: workspaceId, created_by: userId,
    project_id: projectId || saveLocation?.projectId || null, name, display_name: displayName || '',
    description: description || '', source_type_id: sourceTypeId, target_type_id: targetTypeId,
    cardinality: cardinality || 'many_to_one', foreign_key_column: foreignKeyColumn || null,
    auto_detected: false, status: 'active',
  };

  // Join table → store config in metadata JSONB column
  if (joinTable) {
    insertPayload.metadata = {
      join_method: 'join_table',
      join_dataset_id: joinTable.datasetId,
      join_dataset_name: joinTable.datasetName,
      join_source_column: joinTable.sourceColumn,
      join_target_column: joinTable.targetColumn,
    };
  }

  // Backing object → store config in metadata JSONB column
  if (backingObjectType) {
    insertPayload.metadata = {
      join_method: 'backing_object',
      backing_object_type_id: resolvedBackingTypeId,
      backing_object_type_name: backingObjectType.objectTypeName || backingObjectType.newObjectType?.name || null,
      backing_mode: backingObjectType.mode,
    };
  }

  // Preserve original metadata before any retry logic can delete it
  const originalMetadata = insertPayload.metadata ? { ...insertPayload.metadata } : null;

  // INSERT forward link — triggers trg_instantiate_links_on_create for FK mode
  let data: any;
  const { data: d1, error: e1 } = await supabaseRLS.from('link_types').insert(insertPayload).select().single();

  if (e1) {
    // If metadata column doesn't exist yet, retry without it
    if (e1.message?.includes('metadata') || e1.code === '42703') {
      delete insertPayload.metadata;
      const { data: d2, error: e2 } = await supabaseRLS.from('link_types').insert(insertPayload).select().single();
      if (e2) return NextResponse.json({ error: e2.message }, { status: 500 });
      data = d2;
      if (joinTable || backingObjectType) console.warn('[handleCreateLink] metadata column missing on link_types. Run: ALTER TABLE link_types ADD COLUMN metadata JSONB DEFAULT \'{}\'::jsonb;');
    } else {
      return NextResponse.json({ error: e1.message }, { status: 500 });
    }
  } else {
    data = d1;
  }

  // ── Create reverse link type ──
  let reverseData: any = null;
  if (reverseLink) {
    const reversePayload: Record<string, any> = {
      workspace_id: workspaceId, created_by: userId,
      project_id: projectId || saveLocation?.projectId || null,
      name: reverseLink.name, display_name: reverseLink.displayName || '',
      description: '', source_type_id: targetTypeId, target_type_id: sourceTypeId,
      // Flip cardinality: many_to_one ↔ one_to_many, symmetric ones stay
      cardinality: cardinality === 'many_to_one' ? 'one_to_many'
        : cardinality === 'one_to_many' ? 'many_to_one'
        : cardinality, // one_to_one and many_to_many are symmetric
      foreign_key_column: null, auto_detected: false, status: 'active',
      metadata: {
        reverse_of: data.id,
        join_method: originalMetadata?.join_method || 'fk',
        ...(originalMetadata?.backing_object_type_id ? { backing_object_type_id: originalMetadata.backing_object_type_id, backing_object_type_name: originalMetadata.backing_object_type_name, backing_mode: originalMetadata.backing_mode } : {}),
        ...(originalMetadata?.join_dataset_id ? { join_dataset_id: originalMetadata.join_dataset_id, join_dataset_name: originalMetadata.join_dataset_name, join_source_column: originalMetadata.join_source_column, join_target_column: originalMetadata.join_target_column } : {}),
      },
    };
    const { data: revD, error: revE } = await supabaseRLS.from('link_types').insert(reversePayload).select().single();
    if (revE) {
      // Retry without metadata if column missing
      if (revE.message?.includes('metadata') || revE.code === '42703') {
        delete reversePayload.metadata;
        const { data: revD2, error: revE2 } = await supabaseRLS.from('link_types').insert(reversePayload).select().single();
        if (revE2) {
          console.error('[handleCreateLink] Failed to create reverse link (retry without metadata):', revE2);
          return NextResponse.json({ error: `Failed to create reverse link: ${revE2.message}` }, { status: 500 });
        }
        reverseData = revD2;
      } else {
        console.error('[handleCreateLink] Failed to create reverse link:', revE);
        return NextResponse.json({ error: `Failed to create reverse link: ${revE.message}` }, { status: 500 });
      }
    } else {
      reverseData = revD;
    }

    // Cross-reference forward ↔ reverse in metadata
    if (reverseData) {
      await supabaseRLS.from('link_types').update({
        metadata: { ...originalMetadata, reverse_link_id: reverseData.id, reverse_display_name: reverseLink?.displayName || '' },
      }).eq('id', data.id);
    }
  }

  // Save to project_files if saveLocation provided
  if (saveLocation?.projectId) {
    // Fetch source/target names for a descriptive file name
    const [{ data: srcOt }, { data: tgtOt }] = await Promise.all([
      supabaseRLS.from('object_types').select('name').eq('id', sourceTypeId).single(),
      supabaseRLS.from('object_types').select('name').eq('id', targetTypeId).single(),
    ]);
    const fileName = `${srcOt?.name || 'Source'} → ${tgtOt?.name || 'Target'}`;
    await supabaseRLS.from('project_files').insert({
      workspace_id: workspaceId, created_by: userId,
      project_id: saveLocation.projectId, parent_id: saveLocation.folderId || null,
      name: fileName, type: 'link_type', url: '', source_id: data.id,
      metadata: {
        link_type_id: data.id, icon: 'link', color: '#2d72d2',
        ...(reverseData ? { reverse_link_type_id: reverseData.id } : {}),
        ...(resolvedBackingTypeId ? { backing_object_type_id: resolvedBackingTypeId } : {}),
        ...(joinTable || {}),
      },
    });
  }

  // Count instantiated links (fire-and-forget read for response)
  let linkCount = 0;
  if (foreignKeyColumn) {
    const { count } = await supabaseRLS.from('object_links')
      .select('id', { count: 'exact', head: true })
      .eq('link_type_id', data.id);
    linkCount = count || 0;
  }

  // Phase E — register the schema dependency for the new link so the
  // reconciler picks it up on the next dataset schema commit.
  // Reverse links (when the user opted into bidirectional creation)
  // typically don't carry their own foreign_key_column — the refresh
  // helper short-circuits cleanly in that case.
  try {
    await refreshLinkTypeDependencies(String(data.id), workspaceId);
    if (reverseData?.id) {
      await refreshLinkTypeDependencies(String(reverseData.id), workspaceId);
    }
  } catch (e) {
    console.error('[handleCreateLink] register deps failed:', e instanceof Error ? e.message : e);
  }

  // If a backing OT was created, return it with full properties
  let fullBackingOt = createdBackingOt;
  if (createdBackingOt) {
    const [{ data: fullOt }, { data: fullProps }] = await Promise.all([
      supabaseRLS.from('object_types').select('*').eq('id', createdBackingOt.id).single(),
      supabaseRLS.from('object_type_properties').select('*').eq('object_type_id', createdBackingOt.id).order('sort_order'),
    ]);
    fullBackingOt = { ...fullOt, properties: fullProps || [] };
  }

  return NextResponse.json({
    linkType: data,
    reverseLinkType: reverseData,
    backingObjectType: fullBackingOt,
    linksInstantiated: linkCount,
  }, { status: 201 });
}

async function handleReinstantiateLinks(body: any) {
  const { linkTypeId } = body;
  if (!linkTypeId) return NextResponse.json({ error: 'linkTypeId required' }, { status: 400 });

  // Verify visibility via RLS — if the caller can see the row, they own it.
  const { data: lt, error: ltErr } = await supabaseRLS.from('link_types')
    .select('id, foreign_key_column').eq('id', linkTypeId).single();
  if (ltErr || !lt) return NextResponse.json({ error: 'Link type not found' }, { status: 404 });
  if (!lt.foreign_key_column) return NextResponse.json({ error: 'No foreign key column configured' }, { status: 400 });

  // RPC — the function itself enforces link-type scoping and runs under the
  // caller's session context.
  const { data, error } = await supabaseRLS.rpc('fn_instantiate_links_for_type', { p_link_type_id: linkTypeId });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const result = data?.[0] || { created: 0, skipped: 0 };
  return NextResponse.json({ created: result.created, skipped: result.skipped });
}

// ============================================================================
// PUT — v3.2: passes actual update fields to schemaChanged
// ============================================================================

export async function PUT(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const { id, resource, updates, status, enabled } = body;
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  try {
    if (resource === 'object_type' && status) {
      const { data, error } = await supabaseRLS.from('object_types').update({ status, updated_at: new Date().toISOString() }).eq('id', id).select().single();
      if (error) throw error;
      return NextResponse.json({ objectType: data });
    }

    if (resource === 'action_type' && typeof enabled === 'boolean') {
      const { data, error } = await supabaseRLS.from('object_type_actions').update({ enabled }).eq('id', id).select().single();
      if (error) throw error;
      return NextResponse.json({ actionType: data });
    }

    if (resource === 'link_type' && updates) {
      const allowed = ['name', 'display_name', 'description', 'cardinality', 'status', 'foreign_key_column', 'source_type_id', 'target_type_id', 'metadata'];
      const safe: Record<string, any> = {};
      for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
      safe.updated_at = new Date().toISOString();
      const { data, error } = await supabaseRLS.from('link_types').update(safe).eq('id', id).select().single();
      if (error) throw error;
      // Phase E — re-assert the link's schema dependency. FK / source-
      // type / join-method changes all shift which dataset+columns the
      // link reaches into. Best-effort: a refresh failure doesn't roll
      // back the link update.
      try {
        await refreshLinkTypeDependencies(id, workspaceId);
      } catch (e) {
        console.error('[link_type update] refresh deps failed:', e instanceof Error ? e.message : e);
      }
      return NextResponse.json({ linkType: data });
    }

    // ── Property update ──
    if (resource === 'property' && updates) {
      const allowed = ['display_name', 'description', 'data_type', 'role', 'enabled', 'searchable', 'sort_order', 'source', 'source_dataset_id'];
      const safe: Record<string, any> = {};
      for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
      let { data, error } = await supabaseRLS.from('object_type_properties').update(safe).eq('id', id).select().single();
      // Fallback: if description column doesn't exist yet, retry without it
      if (error && safe.description !== undefined) {
        const { description: _, ...safeWithout } = safe;
        ({ data, error } = await supabaseRLS.from('object_type_properties').update(safeWithout).eq('id', id).select().single());
      }
      if (error) throw error;
      return NextResponse.json({ property: data });
    }

    // ── Property delete ──
    if (resource === 'property' && body.action === 'delete') {
      // Capture object_type_id before deletion so we can refresh deps.
      const { data: propBeforeDelete } = await supabaseRLS
        .from('object_type_properties')
        .select('object_type_id')
        .eq('id', id)
        .maybeSingle();
      const { error } = await supabaseRLS.from('object_type_properties').delete().eq('id', id);
      if (error) throw error;
      if (propBeforeDelete?.object_type_id) {
        // Phase 3: dropping a property shrinks the OT's column refs.
        await refreshObjectTypeDependencies(
          String(propBeforeDelete.object_type_id),
          workspaceId,
        );
      }
      return NextResponse.json({ success: true, deleted: id });
    }

    // ── Property create (add new property to existing object type) ──
    if (resource === 'property' && body.action === 'create') {
      const { object_type_id, column_name, display_name, data_type, role, enabled, searchable, sort_order } = body;
      if (!object_type_id || !column_name) return NextResponse.json({ error: 'object_type_id and column_name required' }, { status: 400 });
      const row: Record<string, any> = {
        object_type_id,
        column_name: column_name.trim(),
        display_name: display_name || column_name.trim(),
        description: body.description || null,
        data_type: data_type || 'String',
        role: role || null,
        enabled: enabled !== false,
        searchable: searchable !== false,
        sort_order: sort_order || 0,
        source: body.source || 'manual',
        source_dataset_id: body.source_dataset_id || null,
      };
      let { data, error } = await supabaseRLS.from('object_type_properties').insert(row).select().single();
      // Fallback: if description column doesn't exist yet, retry without it
      if (error && row.description !== undefined) {
        const { description: _, ...rowWithout } = row;
        ({ data, error } = await supabaseRLS.from('object_type_properties').insert(rowWithout).select().single());
      }
      if (error) throw error;
      // Phase 3: a new property extends the OT's column refs.
      await refreshObjectTypeDependencies(object_type_id, workspaceId);
      return NextResponse.json({ property: data }, { status: 201 });
    }

    // ── Batch property update (for sort_order reordering and bulk edits) ──
    if (resource === 'properties_batch' && body.properties) {
      const results: any[] = [];
      const allowed = ['display_name', 'data_type', 'role', 'enabled', 'searchable', 'sort_order'];
      for (const prop of body.properties) {
        if (!prop.id) continue;
        const safe: Record<string, any> = {};
        for (const k of allowed) { if (prop[k] !== undefined) safe[k] = prop[k]; }
        if (Object.keys(safe).length === 0) continue;
        const { data, error } = await supabaseRLS.from('object_type_properties').update(safe).eq('id', prop.id).select().single();
        if (!error && data) results.push(data);
      }
      return NextResponse.json({ properties: results });
    }

    // ── Manage object_type_datasets (add/remove backing datasets) ──
    if (resource === 'datasets') {
      const { datasetId, role, keyColumn, datasetName: dsName, sourceService: dsSvc, action: dsAction } = body;
      if (dsAction === 'remove' && datasetId) {
        await supabaseRLS.from('object_type_datasets').delete().eq('object_type_id', id).eq('dataset_id', datasetId);
        // Phase 3: drop the schema dependency for the unbound dataset.
        await unregisterSchemaDependency('object_type', id, datasetId);
        return NextResponse.json({ success: true });
      }
      if (!datasetId) return NextResponse.json({ error: 'datasetId required' }, { status: 400 });
      const resolvedDsId = await resolveDatasetId(datasetId);
      if (!resolvedDsId) return NextResponse.json({ error: 'Could not resolve dataset' }, { status: 404 });
      const { data: otd, error: otdErr } = await supabaseRLS.from('object_type_datasets').upsert({
        object_type_id: id, dataset_id: resolvedDsId,
        role: 'backing', key_column: keyColumn || null,
        dataset_name: dsName || null, source_service: dsSvc || null, priority: 0,
      }, { onConflict: 'object_type_id,dataset_id' }).select().single();
      if (otdErr) return NextResponse.json({ error: otdErr.message }, { status: 500 });
      // Also update legacy field on object_types for backwards compat
      await supabaseRLS.from('object_types').update({ dataset_id: resolvedDsId, dataset_name: dsName || null, source_service: dsSvc || null, updated_at: new Date().toISOString() }).eq('id', id);

      // Phase 3: a new dataset binding means a new dependency row.
      await refreshObjectTypeDependencies(id, workspaceId);

      // ── Auto-sync: create/update objects from dataset rows ──
      const { data: otForSync } = await supabaseRLS
        .from('object_types')
        .select('primary_key_column, title_column')
        .eq('id', id).single();

      let sync: { status: string } | null = null;
      if (otForSync?.primary_key_column) {
        // Non-blocking: kick off the sync and return immediately. Progress
        // and final result are reported via GET /api/model/objects/sync-status.
        runSyncBackground({
          objectTypeId: id, userId, datasetId: resolvedDsId,
          keyColumn: keyColumn || null,
        });
        sync = { status: 'queued' };
        console.log(`[Model API] Dataset sync queued for object type ${id}`);
      }

      return NextResponse.json({ dataset: otd, sync }, { status: 202 });
    }

    if (!updates) return NextResponse.json({ error: 'updates required' }, { status: 400 });
    const allowed = ['name', 'plural_name', 'description', 'color', 'icon', 'primary_key_column', 'title_column', 'status', 'dataset_id', 'dataset_name', 'source_service', 'twin_sync_config'];
    const safe: Record<string, any> = {};
    for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
    // Resolve dataset_id if provided (may be a project_file ID)
    if (safe.dataset_id) {
      safe.dataset_id = await resolveDatasetId(safe.dataset_id);
    }
    safe.updated_at = new Date().toISOString();
    const { data, error } = await supabaseRLS.from('object_types').update(safe).eq('id', id).select().single();
    if (error) throw error;

    // ── Keep `object_type_properties.role` in lockstep with
    //    `object_types.primary_key_column` / `title_column` ──
    //
    // Historically the two were maintained independently and would
    // drift: change the PK in the mapping UI and half the app still
    // reads the old one because they derive PK/Title from the
    // properties' `role` field instead of the columns on object_types.
    // After every OT update that touches PK/title, rewrite the role
    // on every property so any consumer (new or old) gets a
    // consistent picture.
    //
    if (updates.primary_key_column !== undefined || updates.title_column !== undefined) {
      const pkCol = data.primary_key_column as string | null;
      const titleCol = data.title_column as string | null;
      try {
        // Clear old primary/title/both roles on all properties for this OT.
        await supabaseRLS
          .from('object_type_properties')
          .update({ role: null })
          .eq('object_type_id', id)
          .in('role', ['primary', 'title', 'both']);

        // Stamp the new PK.
        if (pkCol) {
          await supabaseRLS
            .from('object_type_properties')
            .update({ role: 'primary' })
            .eq('object_type_id', id)
            .eq('column_name', pkCol);
        }

        // Stamp the new Title — unless it's the same column as the PK,
        // in which case the single row becomes role='both'.
        if (titleCol) {
          if (titleCol === pkCol) {
            await supabaseRLS
              .from('object_type_properties')
              .update({ role: 'both' })
              .eq('object_type_id', id)
              .eq('column_name', titleCol);
          } else {
            await supabaseRLS
              .from('object_type_properties')
              .update({ role: 'title' })
              .eq('object_type_id', id)
              .eq('column_name', titleCol);
          }
        }
      } catch (err: any) {
        console.error('[Model API] PUT role sync error (non-blocking):', err.message);
      }
    }

    // Sync icon/color/name to project_files metadata for object_type and child objects (fire-and-forget)
    if (updates.icon !== undefined || updates.color !== undefined || updates.name !== undefined) {
      const metaPatch: Record<string, any> = {};
      if (updates.icon !== undefined) metaPatch.icon = updates.icon;
      if (updates.color !== undefined) metaPatch.color = updates.color;

      (async () => {
        try {
          // Update object_type entries — RLS filters by workspace automatically.
          const { data: otFiles } = await supabaseRLS
            .from('project_files').select('id, metadata')
            .eq('type', 'object_type')
            .filter('metadata->>objectTypeId', 'eq', id);
          for (const f of (otFiles || [])) {
            const up: Record<string, any> = { metadata: { ...(f.metadata || {}), ...metaPatch } };
            if (updates.name) up.name = updates.name;
            await supabaseRLS.from('project_files').update(up).eq('id', f.id);
          }
          // Update child object entries
          const { data: objFiles } = await supabaseRLS
            .from('project_files').select('id, metadata')
            .eq('type', 'object')
            .filter('metadata->>objectTypeId', 'eq', id);
          for (const f of (objFiles || [])) {
            await supabaseRLS.from('project_files').update({ metadata: { ...(f.metadata || {}), ...metaPatch } }).eq('id', f.id);
          }
        } catch (err: any) {
          console.error('[Model API] PUT project_files metadata sync error (non-blocking):', err.message);
        }
      })();
    }

    // Phase 3: PK/title or property changes shift the column refs of
    // this object type's schema dependency. Refresh from canonical
    // state regardless of which fields the caller updated.
    await refreshObjectTypeDependencies(id, workspaceId);

    // ── Auto-sync objects when PK or title column changes ──
    if ((updates.primary_key_column !== undefined || updates.title_column !== undefined)
        && data.primary_key_column && data.title_column) {
      const { data: linkedDs } = await supabaseRLS
        .from('object_type_datasets')
        .select('dataset_id, role, key_column')
        .eq('object_type_id', id);

      if (linkedDs && linkedDs.length > 0) {
        const primary = linkedDs.filter(d => d.role === 'primary');
        const enrichment = linkedDs.filter(d => d.role !== 'primary');

        // PK/title change → re-sync all linked datasets in the background.
        // We dispatch the primary first; the status endpoint reflects the
        // most recent dispatch's progress.
        for (const ds of primary) {
          runSyncBackground({ objectTypeId: id, userId, datasetId: ds.dataset_id });
        }
        for (const ds of enrichment) {
          runSyncBackground({ objectTypeId: id, userId, datasetId: ds.dataset_id, keyColumn: ds.key_column });
        }
        console.log(`[Model API] PK/title change → ${primary.length + enrichment.length} background syncs queued`);
      }
    }

    return NextResponse.json({ objectType: data });

  } catch (err: any) {
    console.error('[Model API] PUT error:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// DELETE — v3.3: Neo4j-aware cleanup for ObjectType deletes
//
// ObjectType delete flow:
//   1. Mark net as 'deleted' (before Supabase cascade can destroy it)
//   2. Clean Supabase (project_files, object_types with FK cascade)
//   3. Hot path sync (netSync.objectTypeDeleted for instant state)
//   4. Enqueue Neo4j cleanup with explicit deletedTypeIds
//      → Neo4j removes :ObjectType + all extracted children
//      → Works regardless of FK cascade behavior
//
// LinkType delete flow (unchanged):
//   1. Delete from Supabase
//   2. netSync.linkTypeDeleted triggers Networker → Neo4j chain
//      → Networker updates relationship_topology for both types
//      → Neo4j sync prunes stale RELATES_TO edges
// ============================================================================

export async function DELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const sp = request.nextUrl.searchParams;
  const id = sp.get('id');
  const resource = sp.get('resource');

  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  if (resource === 'link_type') {
    const { data: ltData } = await supabaseRLS
      .from('link_types')
      .select('id, name, source_type_id, target_type_id, metadata')
      .eq('id', id).maybeSingle();

    if (!ltData) return NextResponse.json({ error: 'Link type not found' }, { status: 404 });

    // Step 1: Delete all object_links for this link type
    await supabaseRLS.from('object_links').delete().eq('link_type_id', id);

    // Step 2: Delete reverse link type if one exists
    const reverseId = (ltData.metadata as any)?.reverse_link_id;
    if (reverseId) {
      await supabaseRLS.from('object_links').delete().eq('link_type_id', reverseId);
      await supabaseRLS.from('project_files').delete().eq('type', 'link_type').filter('metadata->>link_type_id', 'eq', reverseId);
      await supabaseRLS.from('link_types').delete().eq('id', reverseId);
    }

    // Step 3: Also check if we are the reverse of another link — clean the reference
    const forwardId = (ltData.metadata as any)?.reverse_of;
    if (forwardId) {
      // We are the reverse: remove reverse_link_id from the forward's metadata
      const { data: fwdLt } = await supabaseRLS.from('link_types').select('metadata').eq('id', forwardId).maybeSingle();
      if (fwdLt?.metadata) {
        const updatedMeta = { ...(fwdLt.metadata as any) };
        delete updatedMeta.reverse_link_id;
        await supabaseRLS.from('link_types').update({ metadata: updatedMeta }).eq('id', forwardId);
      }
    }

    // Step 4: Delete project_files referencing this link type
    await supabaseRLS.from('project_files').delete().eq('type', 'link_type').filter('metadata->>link_type_id', 'eq', id);

    // Step 5: Delete the link type itself
    const { error } = await supabaseRLS.from('link_types').delete().eq('id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Phase E — schema_dependencies for link_types use consumer_id as
    // a polymorphic uuid (no FK), so deletes don't cascade. Drop the
    // dep rows for both the forward link and any reverse explicitly.
    try {
      await unregisterSchemaDependency('link_type', id);
      if (reverseId) {
        await unregisterSchemaDependency('link_type', String(reverseId));
      }
    } catch (e) {
      console.error('[link_type delete] unregister deps failed:', e instanceof Error ? e.message : e);
    }

    return NextResponse.json({ success: true, deleted: id });
  }

  // ══════════════════════════════════════════════════════════════
  // ObjectType delete — with full cascade of link_types & links
  // ══════════════════════════════════════════════════════════════

  const { data: otData } = await supabaseRLS.from('object_types').select('id').eq('id', id).single();
  if (!otData) return NextResponse.json({ error: 'Object type not found' }, { status: 404 });

  // Step 1: Find ALL link_types where this OT is source, target, or backing OT.
  // RLS on link_types already scopes this to the current workspace.
  const { data: allUserLinks } = await supabaseRLS
    .from('link_types')
    .select('id, name, source_type_id, target_type_id, metadata, foreign_key_column');

  // Filter: directly referenced as source/target, OR referenced as backing OT in metadata
  const affectedLinks = (allUserLinks || []).filter(lt =>
    lt.source_type_id === id ||
    lt.target_type_id === id ||
    (lt.metadata as any)?.backing_object_type_id === id
  );

  // Merge all affected link type IDs (deduplicate) + reverse/forward references
  const allAffectedLinkIds = new Set<string>();
  const allAffectedLinks: any[] = [];
  for (const lt of affectedLinks) {
    if (!allAffectedLinkIds.has(lt.id)) {
      allAffectedLinkIds.add(lt.id);
      allAffectedLinks.push(lt);
      // Also collect reverse link IDs from metadata
      const reverseId = (lt.metadata as any)?.reverse_link_id;
      if (reverseId) allAffectedLinkIds.add(reverseId);
      const forwardId = (lt.metadata as any)?.reverse_of;
      if (forwardId) allAffectedLinkIds.add(forwardId);
    }
  }

  const linkIdsToDelete = Array.from(allAffectedLinkIds);

  // Step 2: Delete all object_links for affected link types
  if (linkIdsToDelete.length > 0) {
    await supabaseRLS.from('object_links').delete().in('link_type_id', linkIdsToDelete);
  }

  // Step 3: Delete project_files for affected link types
  for (const ltId of linkIdsToDelete) {
    await supabaseRLS.from('project_files').delete().eq('type', 'link_type').filter('metadata->>link_type_id', 'eq', ltId);
  }

  // Step 4: Delete all affected link types
  if (linkIdsToDelete.length > 0) {
    await supabaseRLS.from('link_types').delete().in('id', linkIdsToDelete);
  }

  // Step 5: Mark net as 'deleted' BEFORE any Supabase cascade.
  // `net` has workspace_id and RLS; this is tenant-scoped.
  await supabaseRLS.from('net').delete().eq('object_type_id', id);

  // Step 7: Clean project_files for the object type and its objects
  await supabaseRLS.from('project_files').delete().eq('type', 'object_type').filter('metadata->>objectTypeId', 'eq', id);
  await supabaseRLS.from('project_files').delete().eq('type', 'object').filter('metadata->>objectTypeId', 'eq', id);

  // Step 7b: Delete object_extractions referencing this object type (cascades via object_types RLS)
  await supabaseRLS.from('object_extractions').delete().eq('object_type_id', id);

  // Step 8: Delete the object type itself
  const { error } = await supabaseRLS.from('object_types').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Phase 3: drop ALL schema dependencies for this object type. The
  // ON DELETE CASCADE on dataset_id wouldn't fire here (the OT's
  // dataset still exists); we clean explicitly per consumer_id.
  await unregisterSchemaDependency('object_type', id);

  return NextResponse.json({
    success: true,
    deleted: id,
    cascadedLinkTypes: linkIdsToDelete.length,
  });
}
