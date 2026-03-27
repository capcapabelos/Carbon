// app/api/model/objects/route.ts — v3.4
/**
 * v3.4: PUT handler now triggers incremental Neo4j sync
 *   - After updating properties/name/status in Supabase, calls
 *     incrementalObjectUpsert() for O(1) Neo4j sync of the changed object.
 *   - No full sync. No warm-path trigger. Just a targeted MERGE of the
 *     single :Object node — same pattern used by the net-sync-listener.
 *   - Falls back gracefully: if incremental sync fails, the Supabase
 *     update still succeeds (Neo4j catches up on next full sync).
 *
 * v3.3: Hard delete — objects are physically deleted (was soft delete/archive)
 *   - DELETE now removes rows from objects table (fires PG trigger → twin sync)
 *   - object_links are cascade-deleted before objects
 *
 * v3.2: Two-path sync — hot path (instant Neo4j) + warm path (AI when threshold met)
 *   - POST: netSync.objectsChanged(userId, objectTypeId, count)
 *   - DELETE: netSync.objectsDeleted(userId, objectTypeId, count)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generatePrimaryKey } from '@/lib/utils/primary-key';
import { netSync } from '@/lib/canvas/helper/sync-triggers';
import { incrementalObjectUpsert } from '@/lib/canvas/helper/incremental-sync';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const objectTypeId = searchParams.get('objectTypeId');
  const userId = searchParams.get('userId');
  const objectId = searchParams.get('objectId');
  const search = searchParams.get('search') || '';
  const page = parseInt(searchParams.get('page') || '1', 10);
  const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 200);
  const offset = (page - 1) * limit;

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

  try {
    if (objectId) {
      // Use resolved view for single object — merges dataset_row.data + property_overrides
      const { data: obj, error } = await supabaseAdmin
        .from('objects_resolved').select('*').eq('id', objectId).eq('user_id', userId).single();
      if (error || !obj) {
        // Fallback to raw objects table if view fails
        const { data: rawObj, error: rawErr } = await supabaseAdmin
          .from('objects').select('*').eq('id', objectId).eq('user_id', userId).single();
        if (rawErr || !rawObj) return NextResponse.json({ error: 'Object not found' }, { status: 404 });
        return NextResponse.json({ object: rawObj });
      }
      return NextResponse.json({ object: obj });
    }

    if (!objectTypeId && !search.trim()) return NextResponse.json({ error: 'objectTypeId or search required' }, { status: 400 });

    // Use resolved view for list — merges dataset_row.data + property_overrides
    let query = supabaseAdmin
      .from('objects_resolved').select('*', { count: 'exact' })
      .eq('user_id', userId)
      .neq('status', 'archived')
      .order('name', { ascending: true })
      .range(offset, offset + limit - 1);

    if (objectTypeId) query = query.eq('object_type_id', objectTypeId);
    if (search.trim()) query = query.ilike('name', `%${search.trim()}%`);

    const { data, error, count } = await query;
    if (error) {
      // Fallback to raw table if view fails
      let fallback = supabaseAdmin.from('objects').select('*', { count: 'exact' }).eq('user_id', userId).neq('status', 'archived').order('name', { ascending: true }).range(offset, offset + limit - 1);
      if (objectTypeId) fallback = fallback.eq('object_type_id', objectTypeId);
      if (search.trim()) fallback = fallback.ilike('name', `%${search.trim()}%`);
      const { data: fbData, error: fbErr, count: fbCount } = await fallback;
      if (fbErr) throw fbErr;
      return NextResponse.json({ objects: fbData || [], total: fbCount || 0, page, limit, totalPages: Math.ceil((fbCount || 0) / limit) });
    }

    return NextResponse.json({
      objects: data || [], total: count || 0, page, limit,
      totalPages: Math.ceil((count || 0) / limit),
    });
  } catch (err: any) {
    console.error('[Objects API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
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

  const { objectTypeId, userId } = body;
  if (!objectTypeId || !userId) {
    return NextResponse.json({ error: 'objectTypeId and userId required' }, { status: 400 });
  }

  try {
    if (body.bulk === true) return handleBulkCreate(body);

    const items: Array<{ name: string; properties: Record<string, any> }> =
      body.objects || [{ name: body.name, properties: body.properties || {} }];

    if (items.length === 0 || !items[0].name) {
      return NextResponse.json({ error: 'At least one object with a name is required' }, { status: 400 });
    }

    const created: any[] = [];
    const errors: string[] = [];

    for (const item of items) {
      const primaryKey = generatePrimaryKey(item.name);
      if (!primaryKey) { errors.push(`Could not generate key for "${item.name}"`); continue; }

      const { data, error } = await supabaseAdmin
        .from('objects')
        .upsert({
          object_type_id: objectTypeId, user_id: userId,
          name: item.name.trim(), primary_key: primaryKey,
          properties: item.properties || {},
          source_dataset_ids: body.datasetIds || [],
          confidence: 1.0, status: 'active',
          created_by: body.createdBy || 'manual',
        }, { onConflict: 'object_type_id,user_id,primary_key' })
        .select().single();

      if (error) errors.push(`Failed to create "${item.name}": ${error.message}`);
      else created.push(data);
    }

    if (created.length > 0) {
      await updateObjectCount(objectTypeId);

      // Enrichment removed — properties come directly from dataset_rows via resolved view

      // ── v3.2: Hot + Warm sync with count ──
      await netSync.objectsChanged(userId, objectTypeId, created.length);
    }

    return NextResponse.json({ created, errors, total: created.length }, { status: created.length > 0 ? 201 : 400 });
  } catch (err: any) {
    console.error('[Objects API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// BULK CREATE
// ============================================================================

async function handleBulkCreate(body: any) {
  const { objectTypeId, userId, datasetId, nameColumn, excludedColumns, createdBy, saveLocation } = body;

  if (!datasetId) return NextResponse.json({ error: 'datasetId required for bulk mode' }, { status: 400 });
  if (!nameColumn) return NextResponse.json({ error: 'nameColumn required for bulk mode' }, { status: 400 });

  const resolvedDatasetId = await resolveDatasetId(datasetId, userId);
  if (!resolvedDatasetId) return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });

  const { data: objectType } = await supabaseAdmin
    .from('object_types').select('name, color, icon, primary_key_column, title_column').eq('id', objectTypeId).single();

  // Read rows WITH their IDs so we can create references (new paradigm)
  const { data: rows, error: rowsErr } = await supabaseAdmin
    .from('dataset_rows').select('id, data')
    .eq('dataset_id', resolvedDatasetId)
    .order('created_at', { ascending: true })
    .limit(1000);

  if (rowsErr) {
    console.error('[Objects API] Bulk read error:', rowsErr);
    return NextResponse.json({ error: 'Failed to read dataset rows' }, { status: 500 });
  }
  if (!rows || rows.length === 0) {
    return NextResponse.json({ error: 'Dataset has no rows' }, { status: 400 });
  }

  // Ensure dataset is linked to object type (N:M)
  await supabaseAdmin.from('object_type_datasets').upsert({
    object_type_id: objectTypeId, dataset_id: resolvedDatasetId,
    role: 'primary', dataset_name: rows[0]?.data?.[nameColumn] ? null : null,
    priority: 0,
  }, { onConflict: 'object_type_id,dataset_id' });

  // Create output folder in project_files if saveLocation provided
  let outputFolderId: string | null = null;
  if (saveLocation?.projectId && saveLocation?.folderName) {
    const { data: folder } = await supabaseAdmin.from('project_files').insert({
      project_id: saveLocation.projectId, user_id: userId,
      parent_id: saveLocation.folderId || null,
      name: saveLocation.folderName, type: 'folder', url: '', source_id: '',
      metadata: { autoCreated: true, objectTypeId },
    }).select('id').single();
    if (folder) outputFolderId = folder.id;
  }

  const excludedSet = new Set<string>(excludedColumns || []);
  const created: any[] = [];
  const errors: string[] = [];
  const skipped: string[] = [];

  for (const row of rows) {
    const data = row.data as Record<string, any>;
    if (!data) continue;

    const rawName = data[nameColumn];
    const name = rawName != null ? String(rawName).trim() : '';
    if (!name) {
      const fallback = findFallbackName(data, nameColumn);
      if (!fallback) { skipped.push(`Row missing "${nameColumn}"`); continue; }
    }
    const finalName = name || findFallbackName(data, nameColumn) || '';
    if (!finalName) { skipped.push(`Row missing name`); continue; }

    // PK: use primary_key_column value from dataset (uniqueness), fallback to slugified name
    const pkCol = objectType?.primary_key_column;
    let primaryKey: string;
    if (pkCol && data[pkCol] != null) {
      primaryKey = String(data[pkCol]).trim().substring(0, 200);
    } else {
      primaryKey = generatePrimaryKey(finalName);
    }
    if (!primaryKey) { skipped.push(`Could not generate key for "${finalName}"`); continue; }

    // New paradigm: object references the dataset row, properties come from the resolved view
    const { data: obj, error } = await supabaseAdmin
      .from('objects')
      .upsert({
        object_type_id: objectTypeId, user_id: userId,
        name: finalName.substring(0, 200), primary_key: primaryKey.substring(0, 200),
        dataset_row_id: row.id, // Reference to the source row
        properties: {}, // Empty — resolved view merges dataset_row.data
        property_overrides: {}, // No overrides yet
        source_dataset_ids: [resolvedDatasetId],
        confidence: 1.0, status: 'active',
        created_by: createdBy || 'manual-bulk',
      }, { onConflict: 'object_type_id,user_id,primary_key' })
      .select().single();

    if (error) errors.push(`Failed "${finalName}": ${error.message}`);
    else created.push(obj);
  }

  // Save objects to project_files if we have a folder
  const targetProjectId = saveLocation?.projectId;
  if (targetProjectId && created.length > 0) {
    const parentId = outputFolderId || saveLocation?.folderId || null;
    const batchSize = 100;
    for (let i = 0; i < created.length; i += batchSize) {
      const chunk = created.slice(i, i + batchSize);
      await supabaseAdmin.from('project_files').insert(
        chunk.map((obj: any) => ({
          project_id: targetProjectId, user_id: userId,
          parent_id: parentId, name: obj.name, type: 'object',
          url: '', source_id: obj.id,
          metadata: {
            objectId: obj.id, objectTypeId,
            objectTypeName: objectType?.name || '',
            icon: objectType?.icon || 'cube',
            color: objectType?.color || '#2d72d2',
          },
        }))
      );
    }
  }

  await updateObjectCount(objectTypeId);

  const createdIds = created.map((o: any) => o.id);
  if (createdIds.length > 0) {
    // ── v3.2: Hot + Warm sync with bulk count ──
    await netSync.objectsChanged(userId, objectTypeId, createdIds.length);
  }

  return NextResponse.json({
    created, errors, total: created.length, skipped,
    rowsRead: rows.length, outputFolderId, objectIds: createdIds,
  }, { status: created.length > 0 ? 201 : 400 });
}

// ============================================================================
// HELPERS
// ============================================================================

async function updateObjectCount(objectTypeId: string) {
  try {
    const { count } = await supabaseAdmin.from('objects').select('id', { count: 'exact', head: true }).eq('object_type_id', objectTypeId).neq('status', 'archived');
    await supabaseAdmin.from('object_types').update({ object_count: count || 0 }).eq('id', objectTypeId);
  } catch (err) { console.error('[Objects API] updateObjectCount error:', err); }
}

async function resolveDatasetId(inputId: string, userId: string): Promise<string | null> {
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('id', inputId).maybeSingle(); if (data) return data.id; }
  { const { data: pf } = await supabaseAdmin.from('project_files').select('id, name, source_id, metadata').eq('id', inputId).maybeSingle();
    if (pf) {
      const meta = pf.metadata as Record<string, any> | null;
      const embeddedId = meta?.datasetId || meta?.dataset_id;
      if (embeddedId) { const { data } = await supabaseAdmin.from('datasets').select('id').eq('id', embeddedId).maybeSingle(); if (data) return data.id; }
      if (meta?.dataset_name) { const { data } = await supabaseAdmin.from('datasets').select('id').eq('name', meta.dataset_name).limit(1).maybeSingle(); if (data) return data.id; }
      { const { data } = await supabaseAdmin.from('datasets').select('id').eq('name', pf.name).limit(1).maybeSingle(); if (data) return data.id; }
      if (pf.source_id) { const { data } = await supabaseAdmin.from('datasets').select('id').eq('id', pf.source_id).maybeSingle(); if (data) return data.id; }
      if (pf.source_id) { const { data } = await supabaseAdmin.from('datasets').select('id').eq('credential_id', pf.source_id).eq('name', pf.name).limit(1).maybeSingle(); if (data) return data.id; }
    }
  }
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('file_id', inputId).limit(1).maybeSingle(); if (data) return data.id; }
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('credential_id', inputId).limit(1).maybeSingle(); if (data) return data.id; }
  return null;
}

function findFallbackName(data: Record<string, any>, skipColumn: string): string | null {
  const candidates = ['name', 'title', 'nombre', 'producto', 'product', 'label', 'subject', 'id'];
  for (const c of candidates) { if (c === skipColumn) continue; const val = data[c]; if (val != null && String(val).trim() !== '') return String(val).trim(); }
  for (const [key, val] of Object.entries(data)) { if (key === skipColumn) continue; if (val != null && typeof val === 'string' && val.trim() !== '') return val.trim(); }
  return null;
}

// ============================================================================
// PUT — v3.4: Incremental Neo4j sync after property/name/status update
//
// Strategy:
//   1. Update Supabase (source of truth) — same as v3.3
//   2. Call incrementalObjectUpsert() with the single object ID
//      → O(1) MERGE on the :Object node in Neo4j
//      → Updates propertiesJson, name, etc. instantly
//   3. Fire-and-forget: if Neo4j sync fails, the API still returns
//      success (Supabase was updated). Neo4j catches up on next
//      full sync cycle.
//
// Why not netSync.objectsChanged()?
//   objectsChanged() writes to net_mutations + pg_notify, which flows
//   through the listener's 3s debounce and reads recent objects by
//   created_at (optimized for bulk INSERT, not single UPDATE).
//   Direct incrementalObjectUpsert() is faster and more precise —
//   it syncs exactly the object that changed, immediately.
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { id, userId } = body;
  if (!id || !userId) return NextResponse.json({ error: 'id and userId required' }, { status: 400 });

  try {
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) { updates.name = body.name.trim(); updates.primary_key = generatePrimaryKey(body.name); }
    if (body.properties !== undefined) updates.properties = body.properties;
    if (body.status !== undefined) updates.status = body.status;

    const { data, error } = await supabaseAdmin
      .from('objects').update(updates).eq('id', id).eq('user_id', userId).select().single();
    if (error) throw error;

    // ── v3.4: Incremental sync to Neo4j — O(1) MERGE of this object ──
    // Fire-and-forget: don't block the API response on Neo4j latency.
    // If it fails, the object still lives in Supabase and Neo4j catches
    // up on the next full sync (staleness cron / manual rebuild).
    const objectTypeId = data.object_type_id;
    if (objectTypeId) {
      incrementalObjectUpsert(userId, objectTypeId, [id]).catch(err => {
        console.error('[Objects API] PUT incremental sync failed (non-blocking):', err.message);
      });
    }

    return NextResponse.json({ object: data });
  } catch (err: any) {
    console.error('[Objects API] PUT error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — v3.3: Hard delete (was soft delete/archive in v3.2)
//
// Hard delete ensures:
//   - PG trigger fires as DELETE (not UPDATE), recording 'object_deleted'
//   - Population worker won't find archived ghosts and "enrich" them
//   - Neo4j sync cleans up the :Object node on next run
//   - object_links are cascade-deleted first (FK constraint)
// ============================================================================

export async function DELETE(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId } = body;
  const ids: string[] = body.ids || (body.id ? [body.id] : []);
  if (ids.length === 0 || !userId) return NextResponse.json({ error: 'id(s) and userId required' }, { status: 400 });

  try {
    // Step 1: Get object data BEFORE deleting (need object_type_ids for count update + sync)
    const { data: objectData, error: fetchError } = await supabaseAdmin
      .from('objects')
      .select('id, object_type_id')
      .in('id', ids)
      .eq('user_id', userId);
    if (fetchError) throw fetchError;
    if (!objectData || objectData.length === 0) {
      return NextResponse.json({ error: 'No objects found' }, { status: 404 });
    }

    const objectIds = objectData.map(d => d.id);

    // Step 2: Delete associated object_links (both directions)
    await supabaseAdmin
      .from('object_links')
      .delete()
      .or(`source_object_id.in.(${objectIds.join(',')}),target_object_id.in.(${objectIds.join(',')})`)
      .eq('user_id', userId);

    // Step 3: Hard delete the objects
    // This fires the PG trigger trg_objects_net_sync_delete which records
    // 'object_deleted' in net_mutations → pg_notify → listener → sync
    const { error: deleteError } = await supabaseAdmin
      .from('objects')
      .delete()
      .in('id', objectIds)
      .eq('user_id', userId);
    if (deleteError) throw deleteError;

    // Step 4: Update object counts per type
    const typeIds = [...new Set(objectData.map(d => d.object_type_id))];
    for (const tid of typeIds) await updateObjectCount(tid);

    // Step 5: Hot-sync (fast path — PG trigger + listener also handles this,
    // but this gives instant feedback in the same request)
    for (const tid of typeIds) {
      const countForType = objectData.filter(d => d.object_type_id === tid).length;
      await netSync.objectsDeleted(userId, tid, countForType);
    }

    return NextResponse.json({ deleted: objectData.length, ids: objectIds });
  } catch (err: any) {
    console.error('[Objects API] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}