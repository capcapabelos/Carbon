// app/api/model/route.ts
/**
 * Semantic Model API — CRUD for object_types, properties, actions, link_types
 *
 * GET    /api/model?userId=X&projectId=Y                         → list all object types
 * GET    /api/model?userId=X&objectTypeId=Z                      → single object type + properties + actions
 * GET    /api/model?userId=X&projectId=Y&resource=link_types     → list link types
 * POST   /api/model                                              → create object type (+ properties + actions)
 * PUT    /api/model                                              → update object type
 * DELETE /api/model?userId=X&id=Z&resource=object_type           → delete object type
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
  const resource = sp.get('resource'); // 'link_types' | 'properties' | 'actions'

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── Single object type with full details ──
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

    // Fetch properties
    const { data: properties } = await supabaseAdmin
      .from('object_type_properties')
      .select('*')
      .eq('object_type_id', objectTypeId)
      .order('sort_order', { ascending: true });

    // Fetch actions
    const { data: actions } = await supabaseAdmin
      .from('object_type_actions')
      .select('*')
      .eq('object_type_id', objectTypeId);

    // Fetch links (as source or target)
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

  // ── Link types for project ──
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

  // ── List all object types for user (optionally filtered by project) ──
  let query = supabaseAdmin
    .from('object_types')
    .select('*')
    .eq('user_id', userId)
    .neq('status', 'archived')
    .order('created_at', { ascending: false });

  if (projectId) {
    query = query.eq('project_id', projectId);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ objectTypes: data || [] });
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

  // 2. Insert properties (if provided — auto-detect sends these)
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
      // Don't fail the whole request — object type is already created
    }
  }

  // 3. Actions are auto-generated by the trigger, but if custom actions provided, update them
  if (actions && actions.length > 0) {
    // The trigger already created default CRUD actions, update enable/disable status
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

  // 4. If saveLocation provided, create a project_file entry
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

  // Fetch the complete object type with properties and actions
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

  // 1. Create folder in project if saveLocation provided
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

  // 2. Create each object type
  const objectTypeIdMap: Record<string, string> = {}; // tempId → realId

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

    // Map temp ID to real ID for link resolution
    if (ot.tempId) objectTypeIdMap[ot.tempId] = created.id;
    objectTypeIdMap[ot.name] = created.id;

    // Insert properties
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

    // Update auto-generated actions enable/disable
    if (ot.actions) {
      for (const action of ot.actions) {
        await supabaseAdmin
          .from('object_type_actions')
          .update({ enabled: action.enabled !== false })
          .eq('object_type_id', created.id)
          .eq('action_type', action.type || action.action_type);
      }
    }

    // Create project_file entry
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

  // 3. Create link types (relationships between objects)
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
// PUT — Update object type or link type
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, id, resource, updates } = body;
  if (!userId || !id || !updates) {
    return NextResponse.json({ error: 'userId, id, updates required' }, { status: 400 });
  }

  if (resource === 'link_type') {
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

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ linkType: data });
  }

  // Default: update object type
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

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ objectType: data });
}

// ============================================================================
// DELETE
// ============================================================================

export async function DELETE(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const id = sp.get('id');
  const resource = sp.get('resource'); // 'object_type' | 'link_type'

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
  // Also remove project_files entries
  const { data: otData } = await supabaseAdmin
    .from('object_types')
    .select('id')
    .eq('id', id)
    .eq('user_id', userId)
    .single();

  if (!otData) {
    return NextResponse.json({ error: 'Object type not found' }, { status: 404 });
  }

  // Remove project_file entries pointing to this object type
  await supabaseAdmin
    .from('project_files')
    .delete()
    .eq('user_id', userId)
    .eq('type', 'object_type')
    .filter('metadata->>objectTypeId', 'eq', id);

  // Delete the object type (cascades properties + actions)
  const { error } = await supabaseAdmin
    .from('object_types')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, deleted: id });
}