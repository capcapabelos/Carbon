// app/api/model/route.ts
/**
 * Semantic Model API — CRUD for object_types, properties, actions, link_types
 *
 * GET    /api/model?userId=X&projectId=Y                              → list all object types
 * GET    /api/model?userId=X&objectTypeId=Z                           → single object type + properties + actions + links
 * GET    /api/model?userId=X&projectId=Y&resource=link_types          → list link types for project
 * GET    /api/model?userId=X&scope=counts                             → counts of all resource types
 * GET    /api/model?userId=X&scope=all_properties                     → all properties across all types
 * GET    /api/model?userId=X&scope=all_link_types                     → all link types with enriched data
 * GET    /api/model?userId=X&scope=all_action_types                   → all action types across all types
 * GET    /api/model?userId=X&includeArchived=true                     → include archived object types
 * POST   /api/model                                                   → create object type (+ properties + actions)
 * PUT    /api/model                                                   → update object type / archive / toggle action
 * DELETE /api/model?userId=X&id=Z&resource=object_type                → delete object type
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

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

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {

    // ────────────────────────────────────────────────────────────────
    // SCOPE: counts — sidebar badge numbers
    // ────────────────────────────────────────────────────────────────
    if (scope === 'counts') {
      const [otRes, propRes, linkRes, actionRes] = await Promise.all([
        supabaseAdmin
          .from('object_types')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId)
          .neq('status', 'archived'),
        supabaseAdmin
          .from('object_type_properties')
          .select('id, object_types!inner(user_id, status)', { count: 'exact', head: true })
          .eq('object_types.user_id', userId)
          .neq('object_types.status', 'archived'),
        supabaseAdmin
          .from('link_types')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId),
        supabaseAdmin
          .from('object_type_actions')
          .select('id, object_types!inner(user_id, status)', { count: 'exact', head: true })
          .eq('object_types.user_id', userId)
          .neq('object_types.status', 'archived'),
      ]);

      return NextResponse.json({
        object_types: otRes.count || 0,
        properties: propRes.count || 0,
        link_types: linkRes.count || 0,
        action_types: actionRes.count || 0,
      });
    }

    // ────────────────────────────────────────────────────────────────
    // SCOPE: all_properties — properties section table
    // ────────────────────────────────────────────────────────────────
    if (scope === 'all_properties') {
      const { data, error } = await supabaseAdmin
        .from('object_type_properties')
        .select(`
          id, column_name, display_name, data_type, role,
          enabled, searchable, sort_order,
          object_type_id,
          object_types!inner (name, color, user_id, status)
        `)
        .eq('object_types.user_id', userId)
        .neq('object_types.status', 'archived')
        .order('sort_order', { ascending: true });

      if (error) throw error;

      const properties = (data || []).map((p: any) => ({
        id: p.id,
        object_type_id: p.object_type_id,
        object_type_name: p.object_types?.name || '',
        object_type_color: p.object_types?.color || '#2d72d2',
        column_name: p.column_name,
        display_name: p.display_name,
        data_type: p.data_type,
        role: p.role,
        enabled: p.enabled,
        searchable: p.searchable,
        sort_order: p.sort_order,
      }));

      return NextResponse.json({ properties });
    }

    // ────────────────────────────────────────────────────────────────
    // SCOPE: all_link_types — link types section table
    // ────────────────────────────────────────────────────────────────
    if (scope === 'all_link_types') {
      const { data, error } = await supabaseAdmin
        .from('link_types')
        .select(`
          id, name, display_name, description, cardinality,
          source_type_id, target_type_id, created_at,
          source_type:object_types!link_types_source_type_id_fkey (name, color),
          target_type:object_types!link_types_target_type_id_fkey (name, color)
        `)
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) throw error;

      const linkTypes = [];
      for (const lt of data || []) {
        const { count } = await supabaseAdmin
          .from('object_links')
          .select('*', { count: 'exact', head: true })
          .eq('link_type_id', lt.id);

        linkTypes.push({
          id: lt.id,
          name: lt.name,
          display_name: lt.display_name,
          description: lt.description || '',
          cardinality: lt.cardinality,
          source_type_id: lt.source_type_id,
          target_type_id: lt.target_type_id,
          source_type_name: (lt as any).source_type?.name || '',
          target_type_name: (lt as any).target_type?.name || '',
          source_type_color: (lt as any).source_type?.color || '#2d72d2',
          target_type_color: (lt as any).target_type?.color || '#2d72d2',
          link_count: count || 0,
          created_at: lt.created_at,
        });
      }

      return NextResponse.json({ linkTypes });
    }

    // ────────────────────────────────────────────────────────────────
    // SCOPE: all_action_types — action types section table
    // ────────────────────────────────────────────────────────────────
    if (scope === 'all_action_types') {
      const { data, error } = await supabaseAdmin
        .from('object_type_actions')
        .select(`
          id, action_type, enabled, permissions, created_at,
          object_type_id,
          object_types!inner (name, color, user_id, status)
        `)
        .eq('object_types.user_id', userId)
        .neq('object_types.status', 'archived')
        .order('created_at', { ascending: true });

      if (error) throw error;

      const actionTypes = (data || []).map((a: any) => ({
        id: a.id,
        object_type_id: a.object_type_id,
        object_type_name: a.object_types?.name || '',
        object_type_color: a.object_types?.color || '#2d72d2',
        action_type: a.action_type,
        enabled: a.enabled,
        permissions: a.permissions,
        created_at: a.created_at,
      }));

      return NextResponse.json({ actionTypes });
    }

    // ────────────────────────────────────────────────────────────────
    // Single object type with full details
    // ────────────────────────────────────────────────────────────────
    if (objectTypeId) {
      const { data: objectType, error: otErr } = await supabaseAdmin
        .from('object_types')
        .select('*')
        .eq('id', objectTypeId)
        .eq('user_id', userId)
        .single();

      if (otErr || !objectType) {
        return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
      }

      const { data: properties } = await supabaseAdmin
        .from('object_type_properties')
        .select('*')
        .eq('object_type_id', objectTypeId)
        .order('sort_order', { ascending: true });

      const { data: actions } = await supabaseAdmin
        .from('object_type_actions')
        .select('*')
        .eq('object_type_id', objectTypeId);

      const { data: links } = await supabaseAdmin
        .from('link_types')
        .select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color), target_type:object_types!link_types_target_type_id_fkey(id, name, color)')
        .or(`source_type_id.eq.${objectTypeId},target_type_id.eq.${objectTypeId}`)
        .eq('user_id', userId);

      return NextResponse.json({
        objectType,
        properties: properties || [],
        actions: actions || [],
        links: links || [],
      });
    }

    // ────────────────────────────────────────────────────────────────
    // Link types for project
    // ────────────────────────────────────────────────────────────────
    if (resource === 'link_types' && projectId) {
      const { data, error } = await supabaseAdmin
        .from('link_types')
        .select('*, source_type:object_types!link_types_source_type_id_fkey(id, name, color), target_type:object_types!link_types_target_type_id_fkey(id, name, color)')
        .eq('project_id', projectId)
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('created_at', { ascending: false });

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      return NextResponse.json({ linkTypes: data || [] });
    }

    // ────────────────────────────────────────────────────────────────
    // List all object types (with enriched counts)
    // ────────────────────────────────────────────────────────────────
    let query = supabaseAdmin
      .from('object_types')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (!includeArchived) {
      query = query.neq('status', 'archived');
    }

    if (projectId) {
      query = query.eq('project_id', projectId);
    }

    const { data: otRows, error: otErr } = await query;

    if (otErr) {
      return NextResponse.json({ error: otErr.message }, { status: 500 });
    }

    // Enrich with counts
    const objectTypes = [];
    for (const ot of otRows || []) {
      const [propRes, linkRes, objRes] = await Promise.all([
        supabaseAdmin
          .from('object_type_properties')
          .select('*', { count: 'exact', head: true })
          .eq('object_type_id', ot.id),
        supabaseAdmin
          .from('link_types')
          .select('*', { count: 'exact', head: true })
          .or(`source_type_id.eq.${ot.id},target_type_id.eq.${ot.id}`),
        supabaseAdmin
          .from('objects')
          .select('*', { count: 'exact', head: true })
          .eq('object_type_id', ot.id)
          .eq('status', 'active'),
      ]);

      objectTypes.push({
        ...ot,
        property_count: propRes.count || 0,
        link_count: linkRes.count || 0,
        object_count: objRes.count || 0,
      });
    }

    return NextResponse.json({ objectTypes });

  } catch (err: any) {
    console.error('[Model API] GET error:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// POST — Create object type with properties and actions
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, action } = body;
  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── Batch create (from auto-detect) ──
  if (action === 'batch_create') {
    return handleBatchCreate(body);
  }

  // ── Create link type ──
  if (action === 'create_link') {
    return handleCreateLink(body);
  }

  // ── Single object type creation ──
  return handleCreateObjectType(body);
}

// ── Create a single object type + properties + actions ──
async function handleCreateObjectType(body: any) {
  const {
    userId, projectId, name, pluralName, description, color,
    sourceId, sourceService, datasetId, datasetName,
    primaryKeyColumn, titleColumn,
    properties, actions, saveLocation,
  } = body;

  if (!name?.trim()) {
    return NextResponse.json({ error: 'name required' }, { status: 400 });
  }

  // 1. Insert object type
  const { data: objectType, error: otErr } = await supabaseAdmin
    .from('object_types')
    .insert({
      user_id: userId,
      project_id: projectId || saveLocation?.projectId || null,
      name: name.trim(),
      plural_name: pluralName || `${name.trim()}s`,
      description: description || '',
      color: color || '#2d72d2',
      source_id: sourceId || null,
      source_service: sourceService || null,
      dataset_id: datasetId || null,
      dataset_name: datasetName || null,
      primary_key_column: primaryKeyColumn || null,
      title_column: titleColumn || null,
      status: 'active',
    })
    .select()
    .single();

  if (otErr) {
    console.error('[Model API] Create object type error:', otErr);
    return NextResponse.json({ error: otErr.message }, { status: 500 });
  }

  // 2. Insert properties
  if (properties && properties.length > 0) {
    const propRows = properties.map((p: any, idx: number) => ({
      object_type_id: objectType.id,
      column_name: p.columnName || p.column_name,
      display_name: p.displayName || p.display_name,
      data_type: p.dataType || p.data_type || 'Text',
      raw_type: p.rawType || p.raw_type || null,
      role: p.role || null,
      enabled: p.enabled !== false,
      searchable: p.searchable !== false,
      sort_order: idx,
    }));

    const { error: propErr } = await supabaseAdmin
      .from('object_type_properties')
      .insert(propRows);

    if (propErr) {
      console.error('[Model API] Insert properties error:', propErr);
    }
  }

  // 3. Actions are auto-generated by trigger; update if custom provided
  if (actions && actions.length > 0) {
    for (const action of actions) {
      await supabaseAdmin
        .from('object_type_actions')
        .update({
          enabled: action.enabled !== false,
          name: action.name || undefined,
          description: action.description || undefined,
        })
        .eq('object_type_id', objectType.id)
        .eq('action_type', action.type || action.action_type);
    }
  }

  // 4. Create project_file entry if saveLocation provided
  if (body.saveLocation?.projectId) {
    const { error: pfError } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: body.saveLocation.projectId,
        user_id: userId,
        parent_id: body.saveLocation.folderId || null,
        name: name.trim(),
        type: 'object_type',
        url: '',
        source_id: sourceId || '',
        metadata: {
          objectTypeId: objectType.id,
          color: color || '#2d72d2',
          sourceService: sourceService,
          datasetName: datasetName,
        },
      });

    if (pfError) {
      console.error('[Model API] Failed to create project_file:', pfError);
    }
  }

  // Fetch complete data
  const { data: fullOT } = await supabaseAdmin
    .from('object_types')
    .select('*')
    .eq('id', objectType.id)
    .single();

  const { data: fullProps } = await supabaseAdmin
    .from('object_type_properties')
    .select('*')
    .eq('object_type_id', objectType.id)
    .order('sort_order');

  const { data: fullActions } = await supabaseAdmin
    .from('object_type_actions')
    .select('*')
    .eq('object_type_id', objectType.id);

  return NextResponse.json({
    objectType: fullOT,
    properties: fullProps || [],
    actions: fullActions || [],
  }, { status: 201 });
}

// ── Batch create from auto-detect ──
async function handleBatchCreate(body: any) {
  const { userId, projectId, objectTypes, linkTypes, saveLocation } = body;

  if (!objectTypes || !Array.isArray(objectTypes) || objectTypes.length === 0) {
    return NextResponse.json({ error: 'objectTypes array required' }, { status: 400 });
  }

  const createdObjects: any[] = [];
  const errors: string[] = [];

  let folderId: string | null = saveLocation?.folderId || null;
  if (saveLocation?.projectId && saveLocation?.folderName) {
    const { data: folder } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: saveLocation.projectId,
        user_id: userId,
        parent_id: saveLocation.folderId || null,
        name: saveLocation.folderName,
        type: 'folder',
        url: '',
        source_id: '',
        metadata: { autoDetected: true, createdAt: new Date().toISOString() },
      })
      .select()
      .single();

    if (folder) folderId = folder.id;
  }

  const objectTypeIdMap: Record<string, string> = {};

  for (const ot of objectTypes) {
    const { data: created, error } = await supabaseAdmin
      .from('object_types')
      .insert({
        user_id: userId,
        project_id: projectId || saveLocation?.projectId || null,
        name: ot.name,
        plural_name: ot.pluralName || `${ot.name}s`,
        description: ot.description || '',
        color: ot.color || '#2d72d2',
        source_id: ot.sourceId || null,
        source_service: ot.sourceService || null,
        dataset_id: ot.datasetId || null,
        dataset_name: ot.datasetName || null,
        primary_key_column: ot.primaryKeyColumn || null,
        title_column: ot.titleColumn || null,
        status: 'active',
      })
      .select()
      .single();

    if (error) {
      errors.push(`Failed to create ${ot.name}: ${error.message}`);
      continue;
    }

    if (ot.tempId) objectTypeIdMap[ot.tempId] = created.id;
    objectTypeIdMap[ot.name] = created.id;

    if (ot.properties && ot.properties.length > 0) {
      const propRows = ot.properties.map((p: any, idx: number) => ({
        object_type_id: created.id,
        column_name: p.columnName || p.column_name,
        display_name: p.displayName || p.display_name,
        data_type: p.dataType || p.data_type || 'Text',
        raw_type: p.rawType || p.raw_type || null,
        role: p.role || null,
        enabled: p.enabled !== false,
        searchable: p.searchable !== false,
        sort_order: idx,
      }));

      await supabaseAdmin.from('object_type_properties').insert(propRows);
    }

    if (ot.actions) {
      for (const action of ot.actions) {
        await supabaseAdmin
          .from('object_type_actions')
          .update({ enabled: action.enabled !== false })
          .eq('object_type_id', created.id)
          .eq('action_type', action.type || action.action_type);
      }
    }

    if (saveLocation?.projectId) {
      const { error: pfError } = await supabaseAdmin
        .from('project_files')
        .insert({
          project_id: saveLocation.projectId,
          user_id: userId,
          parent_id: folderId,
          name: ot.name,
          type: 'object_type',
          url: '',
          source_id: ot.sourceId || '',
          metadata: {
            objectTypeId: created.id,
            color: ot.color || '#2d72d2',
            sourceService: ot.sourceService,
            datasetName: ot.datasetName,
          },
        });

      if (pfError) {
        console.error('[Model API] Failed to create project_file for object type:', pfError);
        errors.push(`Failed to store "${ot.name}" in project: ${pfError.message}`);
      }
    }

    createdObjects.push(created);
  }

  const createdLinks: any[] = [];
  if (linkTypes && Array.isArray(linkTypes)) {
    for (const lt of linkTypes) {
      const sourceId = objectTypeIdMap[lt.sourceTypeName] || objectTypeIdMap[lt.sourceTempId] || lt.sourceTypeId;
      const targetId = objectTypeIdMap[lt.targetTypeName] || objectTypeIdMap[lt.targetTempId] || lt.targetTypeId;

      if (!sourceId || !targetId) {
        errors.push(`Could not resolve link: ${lt.name} (${lt.sourceTypeName} → ${lt.targetTypeName})`);
        continue;
      }

      const { data: link, error: linkErr } = await supabaseAdmin
        .from('link_types')
        .insert({
          user_id: userId,
          project_id: projectId || saveLocation?.projectId || null,
          name: lt.name,
          display_name: lt.displayName || `${lt.sourceTypeName} ${lt.name} ${lt.targetTypeName}`,
          description: lt.description || '',
          source_type_id: sourceId,
          target_type_id: targetId,
          cardinality: lt.cardinality || 'many_to_one',
          foreign_key_column: lt.foreignKeyColumn || null,
          auto_detected: true,
          status: 'active',
        })
        .select()
        .single();

      if (linkErr) {
        errors.push(`Failed to create link ${lt.name}: ${linkErr.message}`);
      } else {
        createdLinks.push(link);
      }
    }
  }

  return NextResponse.json({
    objectTypes: createdObjects,
    linkTypes: createdLinks,
    folderId,
    errors: errors.length > 0 ? errors : undefined,
  }, { status: 201 });
}

// ── Create link type ──
async function handleCreateLink(body: any) {
  const { userId, projectId, name, displayName, description, sourceTypeId, targetTypeId, cardinality, foreignKeyColumn } = body;

  if (!sourceTypeId || !targetTypeId || !name) {
    return NextResponse.json({ error: 'name, sourceTypeId, targetTypeId required' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('link_types')
    .insert({
      user_id: userId,
      project_id: projectId || null,
      name,
      display_name: displayName || '',
      description: description || '',
      source_type_id: sourceTypeId,
      target_type_id: targetTypeId,
      cardinality: cardinality || 'many_to_one',
      foreign_key_column: foreignKeyColumn || null,
      auto_detected: false,
      status: 'active',
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ linkType: data }, { status: 201 });
}

// ============================================================================
// PUT — Update object type, link type, archive/restore, toggle action
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, id, resource, updates, status, enabled } = body;
  if (!userId || !id) {
    return NextResponse.json({ error: 'userId and id required' }, { status: 400 });
  }

  try {
    // ── Archive/restore object type ──
    if (resource === 'object_type' && status) {
      const { data, error } = await supabaseAdmin
        .from('object_types')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ objectType: data });
    }

    // ── Toggle action type enabled ──
    if (resource === 'action_type' && typeof enabled === 'boolean') {
      const { data, error } = await supabaseAdmin
        .from('object_type_actions')
        .update({ enabled })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ actionType: data });
    }

    // ── Update link type ──
    if (resource === 'link_type' && updates) {
      const allowed = ['name', 'display_name', 'description', 'cardinality', 'status', 'foreign_key_column'];
      const safe: Record<string, any> = {};
      for (const k of allowed) {
        if (updates[k] !== undefined) safe[k] = updates[k];
      }
      safe.updated_at = new Date().toISOString();

      const { data, error } = await supabaseAdmin
        .from('link_types')
        .update(safe)
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ linkType: data });
    }

    // ── Default: update object type ──
    if (!updates) {
      return NextResponse.json({ error: 'updates required' }, { status: 400 });
    }

    const allowed = ['name', 'plural_name', 'description', 'color', 'icon', 'primary_key_column', 'title_column', 'status'];
    const safe: Record<string, any> = {};
    for (const k of allowed) {
      if (updates[k] !== undefined) safe[k] = updates[k];
    }
    safe.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('object_types')
      .update(safe)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) throw error;
    return NextResponse.json({ objectType: data });

  } catch (err: any) {
    console.error('[Model API] PUT error:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// DELETE
// ============================================================================

export async function DELETE(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const id = sp.get('id');
  const resource = sp.get('resource');

  if (!userId || !id) {
    return NextResponse.json({ error: 'userId and id required' }, { status: 400 });
  }

  if (resource === 'link_type') {
    const { error } = await supabaseAdmin
      .from('link_types')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, deleted: id });
  }

  // Delete object type (cascades to properties + actions via FK)
  const { data: otData } = await supabaseAdmin
    .from('object_types')
    .select('id')
    .eq('id', id)
    .eq('user_id', userId)
    .single();

  if (!otData) {
    return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
  }

  await supabaseAdmin
    .from('project_files')
    .delete()
    .eq('user_id', userId)
    .eq('type', 'object_type')
    .filter('metadata->>objectTypeId', 'eq', id);

  const { error } = await supabaseAdmin
    .from('object_types')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, deleted: id });
}