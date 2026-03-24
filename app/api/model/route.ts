// app/api/model/route.ts — v3.5
//
// v3.5: Incremental Neo4j sync + Property CRUD
//   - PUT object_type: uses incrementalObjectTypeUpsert() for O(1) Neo4j sync
//     Replaces netSync.schemaChanged() — syncs ALL fields, not just 4
//   - PUT property: individual property update (display_name, data_type, etc.)
//   - PUT property (create/delete): add/remove properties on existing types
//   - PUT properties_batch: bulk property updates (sort_order, etc.)
//
// v3.3: Neo4j-aware deletes
//   - DELETE object_type: enqueues Neo4j cleanup with explicit deletedTypeIds
//   - DELETE link_type: unchanged (netSync chain handles RELATES_TO refresh)
//

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { netSync } from '@/lib/canvas/helper/sync-triggers';
import { enqueueNeo4jSyncJob } from '@/lib/workers/neo4j-sync';
import { incrementalObjectTypeUpsert } from '@/lib/canvas/helper/incremental-sync';

const DEFAULT_ACTIONS = ['create', 'modify', 'delete'];

// ============================================================================
// RESOLVE dataset_id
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
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const projectId = sp.get('projectId');
  const objectTypeId = sp.get('objectTypeId');
  const resource = sp.get('resource');
  const scope = sp.get('scope');
  const includeArchived = sp.get('includeArchived') === 'true';

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  try {
    if (scope === 'counts') {
      const [otRes, propRes, linkRes, actionRes] = await Promise.all([
        supabaseAdmin.from('object_types').select('*', { count: 'exact', head: true }).eq('user_id', userId).neq('status', 'archived'),
        supabaseAdmin.from('object_type_properties').select('id, object_types!inner(user_id, status)', { count: 'exact', head: true }).eq('object_types.user_id', userId).neq('object_types.status', 'archived'),
        supabaseAdmin.from('link_types').select('*', { count: 'exact', head: true }).eq('user_id', userId),
        supabaseAdmin.from('object_type_actions').select('id, object_types!inner(user_id, status)', { count: 'exact', head: true }).eq('object_types.user_id', userId).neq('object_types.status', 'archived'),
      ]);
      return NextResponse.json({ object_types: otRes.count || 0, properties: propRes.count || 0, link_types: linkRes.count || 0, action_types: actionRes.count || 0 });
    }

    if (scope === 'all_properties') {
      const { data, error } = await supabaseAdmin.from('object_type_properties').select(`id, column_name, display_name, data_type, role, enabled, searchable, sort_order, object_type_id, object_types!inner (name, color, user_id, status)`).eq('object_types.user_id', userId).neq('object_types.status', 'archived').order('sort_order', { ascending: true });
      if (error) throw error;
      const properties = (data || []).map((p: any) => ({ id: p.id, object_type_id: p.object_type_id, object_type_name: p.object_types?.name || '', object_type_color: p.object_types?.color || '#2d72d2', column_name: p.column_name, display_name: p.display_name, data_type: p.data_type, role: p.role, enabled: p.enabled, searchable: p.searchable, sort_order: p.sort_order }));
      return NextResponse.json({ properties });
    }

    if (scope === 'all_link_types') {
      const { data, error } = await supabaseAdmin.from('link_types').select(`id, name, display_name, description, cardinality, source_type_id, target_type_id, created_at, source_type:object_types!link_types_source_type_id_fkey (name, color), target_type:object_types!link_types_target_type_id_fkey (name, color)`).eq('user_id', userId).order('created_at', { ascending: false });
      if (error) throw error;
      const linkTypes = [];
      for (const lt of data || []) {
        const { count } = await supabaseAdmin.from('object_links').select('*', { count: 'exact', head: true }).eq('link_type_id', lt.id);
        linkTypes.push({ id: lt.id, name: lt.name, display_name: lt.display_name, description: lt.description || '', cardinality: lt.cardinality, source_type_id: lt.source_type_id, target_type_id: lt.target_type_id, source_type_name: (lt as any).source_type?.name || '', target_type_name: (lt as any).target_type?.name || '', source_type_color: (lt as any).source_type?.color || '#2d72d2', target_type_color: (lt as any).target_type?.color || '#2d72d2', link_count: count || 0, created_at: lt.created_at });
      }
      return NextResponse.json({ linkTypes });
    }

    if (scope === 'all_action_types') {
      const { data, error } = await supabaseAdmin.from('object_type_actions').select(`id, action_type, enabled, permissions, created_at, object_type_id, object_types!inner (name, color, user_id, status)`).eq('object_types.user_id', userId).neq('object_types.status', 'archived').order('created_at', { ascending: true });
      if (error) throw error;
      const actionTypes = (data || []).map((a: any) => ({ id: a.id, object_type_id: a.object_type_id, object_type_name: a.object_types?.name || '', object_type_color: a.object_types?.color || '#2d72d2', action_type: a.action_type, enabled: a.enabled, permissions: a.permissions, created_at: a.created_at }));
      return NextResponse.json({ actionTypes });
    }

    if (objectTypeId) {
      const { data: objectType, error: otErr } = await supabaseAdmin.from('object_types').select('*').eq('id', objectTypeId).eq('user_id', userId).single();
      if (otErr || !objectType) return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
      const { data: properties } = await supabaseAdmin.from('object_type_properties').select('*').eq('object_type_id', objectTypeId).order('sort_order', { ascending: true });
      const { data: actions } = await supabaseAdmin.from('object_type_actions').select('*').eq('object_type_id', objectTypeId);
      const { data: links } = await supabaseAdmin.from('link_types').select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color), target_type:object_types!link_types_target_type_id_fkey(id, name, color)').or(`source_type_id.eq.${objectTypeId},target_type_id.eq.${objectTypeId}`).eq('user_id', userId);
      return NextResponse.json({ objectType, properties: properties || [], actions: actions || [], links: links || [] });
    }

    if (resource === 'link_types' && projectId) {
      const { data, error } = await supabaseAdmin.from('link_types').select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color), target_type:object_types!link_types_target_type_id_fkey(id, name, color)').eq('project_id', projectId).eq('user_id', userId).eq('status', 'active').order('created_at', { ascending: false });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ linkTypes: data || [] });
    }

    let query = supabaseAdmin.from('object_types').select('*').eq('user_id', userId).order('created_at', { ascending: false });
    if (!includeArchived) query = query.neq('status', 'archived');
    if (projectId) query = query.eq('project_id', projectId);
    const { data: otRows, error: otErr } = await query;
    if (otErr) return NextResponse.json({ error: otErr.message }, { status: 500 });

    const objectTypes = [];
    for (const ot of otRows || []) {
      const [propRes, linkRes, objRes] = await Promise.all([
        supabaseAdmin.from('object_type_properties').select('*', { count: 'exact', head: true }).eq('object_type_id', ot.id),
        supabaseAdmin.from('link_types').select('*', { count: 'exact', head: true }).or(`source_type_id.eq.${ot.id},target_type_id.eq.${ot.id}`),
        supabaseAdmin.from('objects').select('*', { count: 'exact', head: true }).eq('object_type_id', ot.id).eq('status', 'active'),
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
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const { userId, action } = body;
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
  if (action === 'batch_create') return handleBatchCreate(body);
  if (action === 'create_link') return handleCreateLink(body);
  return handleCreateObjectType(body);
}

async function createDefaultActions(objectTypeId: string) {
  const rows = DEFAULT_ACTIONS.map(actionType => ({ object_type_id: objectTypeId, action_type: actionType, enabled: true, permissions: {} }));
  const { error } = await supabaseAdmin.from('object_type_actions').insert(rows);
  if (error) { for (const row of rows) { await supabaseAdmin.from('object_type_actions').upsert(row, { onConflict: 'object_type_id,action_type', ignoreDuplicates: true }); } }
}

async function handleCreateObjectType(body: any) {
  const { userId, projectId, name, pluralName, description, color, icon, sourceId, sourceService, datasetId, datasetName, primaryKeyColumn, titleColumn, properties, actions, saveLocation } = body;
  if (!name?.trim()) return NextResponse.json({ error: 'name required' }, { status: 400 });

  const resolvedDatasetId = await resolveDatasetId(datasetId);

  const { data: objectType, error: otErr } = await supabaseAdmin.from('object_types').insert({
    user_id: userId, project_id: projectId || saveLocation?.projectId || null,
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
    }));
    const { error: propErr } = await supabaseAdmin.from('object_type_properties').insert(propRows);
    if (propErr) console.error('[Model API] Insert properties error:', propErr);
  }

  await createDefaultActions(objectType.id);

  if (actions && actions.length > 0) {
    for (const action of actions) {
      await supabaseAdmin.from('object_type_actions').update({ enabled: action.enabled !== false, name: action.name || undefined, description: action.description || undefined }).eq('object_type_id', objectType.id).eq('action_type', action.type || action.action_type);
    }
  }

  if (body.saveLocation?.projectId) {
    await supabaseAdmin.from('project_files').insert({
      project_id: body.saveLocation.projectId, user_id: userId, parent_id: body.saveLocation.folderId || null,
      name: name.trim(), type: 'object_type', url: '', source_id: objectType.id,
      metadata: { object_type_id: objectType.id, objectTypeId: objectType.id, icon: icon || 'cube', color: color || '#2d72d2', sourceService, datasetName },
    });
  }

  const { data: fullOT } = await supabaseAdmin.from('object_types').select('*').eq('id', objectType.id).single();
  const { data: fullProps } = await supabaseAdmin.from('object_type_properties').select('*').eq('object_type_id', objectType.id).order('sort_order');
  const { data: fullActions } = await supabaseAdmin.from('object_type_actions').select('*').eq('object_type_id', objectType.id);

  return NextResponse.json({ objectType: fullOT, properties: fullProps || [], actions: fullActions || [] }, { status: 201 });
}

async function handleBatchCreate(body: any) {
  const { userId, projectId, objectTypes, linkTypes, saveLocation } = body;
  if (!objectTypes || !Array.isArray(objectTypes) || objectTypes.length === 0) return NextResponse.json({ error: 'objectTypes array required' }, { status: 400 });

  const createdObjects: any[] = [];
  const errors: string[] = [];

  let folderId: string | null = saveLocation?.folderId || null;
  if (saveLocation?.projectId && saveLocation?.folderName) {
    const { data: folder } = await supabaseAdmin.from('project_files').insert({
      project_id: saveLocation.projectId, user_id: userId, parent_id: saveLocation.folderId || null, name: saveLocation.folderName,
      type: 'folder', url: '', source_id: '', metadata: { autoDetected: true, createdAt: new Date().toISOString() },
    }).select().single();
    if (folder) folderId = folder.id;
  }

  const objectTypeIdMap: Record<string, string> = {};

  for (const ot of objectTypes) {
    const resolvedDatasetId = await resolveDatasetId(ot.datasetId);
    const { data: created, error } = await supabaseAdmin.from('object_types').insert({
      user_id: userId, project_id: projectId || saveLocation?.projectId || null,
      name: ot.name, plural_name: ot.pluralName || `${ot.name}s`, description: ot.description || '', color: ot.color || '#2d72d2',
      source_id: ot.sourceId || null, source_service: ot.sourceService || null, dataset_id: resolvedDatasetId,
      dataset_name: ot.datasetName || null, primary_key_column: ot.primaryKeyColumn || null, title_column: ot.titleColumn || null, status: 'active',
    }).select().single();
    if (error) { errors.push(`Failed to create ${ot.name}: ${error.message}`); continue; }

    if (ot.tempId) objectTypeIdMap[ot.tempId] = created.id;
    objectTypeIdMap[ot.name] = created.id;

    if (ot.properties && ot.properties.length > 0) {
      const propRows = ot.properties.map((p: any, idx: number) => ({
        object_type_id: created.id, column_name: p.columnName || p.column_name, display_name: p.displayName || p.display_name,
        data_type: p.dataType || p.data_type || 'Text', raw_type: p.rawType || p.raw_type || null, role: p.role || null,
        enabled: p.enabled !== false, searchable: p.searchable !== false, sort_order: idx,
      }));
      await supabaseAdmin.from('object_type_properties').insert(propRows);
    }

    await createDefaultActions(created.id);

    if (ot.actions) { for (const action of ot.actions) { await supabaseAdmin.from('object_type_actions').update({ enabled: action.enabled !== false }).eq('object_type_id', created.id).eq('action_type', action.type || action.action_type); } }

    if (saveLocation?.projectId) {
      const { error: pfError } = await supabaseAdmin.from('project_files').insert({
        project_id: saveLocation.projectId, user_id: userId, parent_id: folderId, name: ot.name,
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

      const { data: link, error: linkErr } = await supabaseAdmin.from('link_types').insert({
        user_id: userId, project_id: projectId || saveLocation?.projectId || null,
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

async function handleCreateLink(body: any) {
  const { userId, projectId, name, displayName, description, sourceTypeId, targetTypeId, cardinality, foreignKeyColumn } = body;
  if (!sourceTypeId || !targetTypeId || !name) return NextResponse.json({ error: 'name, sourceTypeId, targetTypeId required' }, { status: 400 });
  const { data, error } = await supabaseAdmin.from('link_types').insert({
    user_id: userId, project_id: projectId || null, name, display_name: displayName || '',
    description: description || '', source_type_id: sourceTypeId, target_type_id: targetTypeId,
    cardinality: cardinality || 'many_to_one', foreign_key_column: foreignKeyColumn || null,
    auto_detected: false, status: 'active',
  }).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ linkType: data }, { status: 201 });
}

// ============================================================================
// PUT — v3.2: passes actual update fields to schemaChanged
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const { userId, id, resource, updates, status, enabled } = body;
  if (!userId || !id) return NextResponse.json({ error: 'userId and id required' }, { status: 400 });

  try {
    if (resource === 'object_type' && status) {
      const { data, error } = await supabaseAdmin.from('object_types').update({ status, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId).select().single();
      if (error) throw error;
      return NextResponse.json({ objectType: data });
    }

    if (resource === 'action_type' && typeof enabled === 'boolean') {
      const { data, error } = await supabaseAdmin.from('object_type_actions').update({ enabled }).eq('id', id).select().single();
      if (error) throw error;
      return NextResponse.json({ actionType: data });
    }

    if (resource === 'link_type' && updates) {
      const allowed = ['name', 'display_name', 'description', 'cardinality', 'status', 'foreign_key_column'];
      const safe: Record<string, any> = {};
      for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
      safe.updated_at = new Date().toISOString();
      const { data, error } = await supabaseAdmin.from('link_types').update(safe).eq('id', id).eq('user_id', userId).select().single();
      if (error) throw error;
      return NextResponse.json({ linkType: data });
    }

    // ── Property update ──
    if (resource === 'property' && updates) {
      const allowed = ['display_name', 'data_type', 'role', 'enabled', 'searchable', 'sort_order'];
      const safe: Record<string, any> = {};
      for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
      const { data, error } = await supabaseAdmin.from('object_type_properties').update(safe).eq('id', id).select().single();
      if (error) throw error;
      return NextResponse.json({ property: data });
    }

    // ── Property delete ──
    if (resource === 'property' && body.action === 'delete') {
      const { error } = await supabaseAdmin.from('object_type_properties').delete().eq('id', id);
      if (error) throw error;
      // Update property_count
      const prop = await supabaseAdmin.from('object_type_properties').select('object_type_id').eq('id', id).maybeSingle();
      return NextResponse.json({ success: true, deleted: id });
    }

    // ── Property create (add new property to existing object type) ──
    if (resource === 'property' && body.action === 'create') {
      const { object_type_id, column_name, display_name, data_type, role, enabled, searchable, sort_order } = body;
      if (!object_type_id || !column_name) return NextResponse.json({ error: 'object_type_id and column_name required' }, { status: 400 });
      const { data, error } = await supabaseAdmin.from('object_type_properties').insert({
        object_type_id,
        column_name: column_name.trim(),
        display_name: display_name || column_name.trim(),
        data_type: data_type || 'Text',
        role: role || null,
        enabled: enabled !== false,
        searchable: searchable !== false,
        sort_order: sort_order || 0,
      }).select().single();
      if (error) throw error;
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
        const { data, error } = await supabaseAdmin.from('object_type_properties').update(safe).eq('id', prop.id).select().single();
        if (!error && data) results.push(data);
      }
      return NextResponse.json({ properties: results });
    }

    if (!updates) return NextResponse.json({ error: 'updates required' }, { status: 400 });
    const allowed = ['name', 'plural_name', 'description', 'color', 'icon', 'primary_key_column', 'title_column', 'status', 'dataset_id', 'dataset_name', 'source_service'];
    const safe: Record<string, any> = {};
    for (const k of allowed) { if (updates[k] !== undefined) safe[k] = updates[k]; }
    // Resolve dataset_id if provided (may be a project_file ID)
    if (safe.dataset_id) {
      safe.dataset_id = await resolveDatasetId(safe.dataset_id);
    }
    safe.updated_at = new Date().toISOString();
    const { data, error } = await supabaseAdmin.from('object_types').update(safe).eq('id', id).eq('user_id', userId).select().single();
    if (error) throw error;

    // ── v3.5: Incremental sync to Neo4j — O(1) MATCH+SET of :ObjectType node ──
    // Fire-and-forget: pushes ALL changed fields to Neo4j directly.
    // Replaces the old SCHEMA_CHANGE_FIELDS → netSync.schemaChanged() path
    // which only synced 4 fields and triggered a full warm-path rebuild.
    // Now it's the same pattern as incrementalObjectUpsert for :Object nodes.
    incrementalObjectTypeUpsert(userId, id).catch(err => {
      console.error('[Model API] PUT ObjectType incremental sync failed (non-blocking):', err.message);
    });

    // Sync icon/color/name to project_files metadata for object_type and child objects (fire-and-forget)
    if (updates.icon !== undefined || updates.color !== undefined || updates.name !== undefined) {
      const metaPatch: Record<string, any> = {};
      if (updates.icon !== undefined) metaPatch.icon = updates.icon;
      if (updates.color !== undefined) metaPatch.color = updates.color;

      (async () => {
        try {
          // Update object_type entries
          const { data: otFiles } = await supabaseAdmin
            .from('project_files').select('id, metadata')
            .eq('user_id', userId).eq('type', 'object_type')
            .filter('metadata->>objectTypeId', 'eq', id);
          for (const f of (otFiles || [])) {
            const up: Record<string, any> = { metadata: { ...(f.metadata || {}), ...metaPatch } };
            if (updates.name) up.name = updates.name;
            await supabaseAdmin.from('project_files').update(up).eq('id', f.id);
          }
          // Update child object entries
          const { data: objFiles } = await supabaseAdmin
            .from('project_files').select('id, metadata')
            .eq('user_id', userId).eq('type', 'object')
            .filter('metadata->>objectTypeId', 'eq', id);
          for (const f of (objFiles || [])) {
            await supabaseAdmin.from('project_files').update({ metadata: { ...(f.metadata || {}), ...metaPatch } }).eq('id', f.id);
          }
        } catch (err: any) {
          console.error('[Model API] PUT project_files metadata sync error (non-blocking):', err.message);
        }
      })();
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
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const id = sp.get('id');
  const resource = sp.get('resource');

  if (!userId || !id) return NextResponse.json({ error: 'userId and id required' }, { status: 400 });

  if (resource === 'link_type') {
    const { data: ltData } = await supabaseAdmin
      .from('link_types')
      .select('name, source_type_id, target_type_id')
      .eq('id', id).eq('user_id', userId).maybeSingle();

    const { error } = await supabaseAdmin.from('link_types').delete().eq('id', id).eq('user_id', userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    if (ltData) {
      await netSync.linkTypeDeleted(userId, ltData.source_type_id, ltData.target_type_id, ltData.name);
    }

    return NextResponse.json({ success: true, deleted: id });
  }

  // ── ObjectType delete ──

  const { data: otData } = await supabaseAdmin.from('object_types').select('id').eq('id', id).eq('user_id', userId).single();
  if (!otData) return NextResponse.json({ error: 'Object type not found' }, { status: 404 });

  // v3.3 Step 1: Mark net as 'deleted' BEFORE any Supabase cascade.
  // If the FK cascade deletes the net row, that's fine — the job data
  // carries the deletedTypeIds independently.
  await supabaseAdmin.from('net').delete().eq('object_type_id', id).eq('user_id', userId);

  // Step 2: Clean Supabase
  await supabaseAdmin.from('project_files').delete().eq('user_id', userId).eq('type', 'object_type').filter('metadata->>objectTypeId', 'eq', id);
  await supabaseAdmin.from('project_files').delete().eq('user_id', userId).eq('type', 'object').filter('metadata->>objectTypeId', 'eq', id);

  const { error } = await supabaseAdmin.from('object_types').delete().eq('id', id).eq('user_id', userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Step 3: Hot path sync (existing behavior)
  await netSync.objectTypeDeleted(userId, id);

  // v3.3 Step 4: Enqueue Neo4j cleanup with explicit ID.
  // The ID is in the job data (Redis), not dependent on the net row
  // surviving Postgres FK cascades. Neo4j will clean up:
  //   - :ObjectType node
  //   - All :Segment, :Property, :LinkPattern, :Anomaly, :CrossBridge, :DataSource children
  //   - All OWNS, RELATES_TO, REPRESENTS edges
  //   - Associated :Net node
  try {
    if (process.env.NEO4J_URI) {
      await enqueueNeo4jSyncJob({
        userId,
        triggerType: 'type_deleted',
        deletedTypeIds: [id],
      });
    }
  } catch (syncErr: any) {
    // Non-fatal: Neo4j cleanup will happen on next sync
    console.warn(`[Model API] Neo4j cleanup enqueue failed for ${id}:`, syncErr.message);
  }

  return NextResponse.json({ success: true, deleted: id });
}