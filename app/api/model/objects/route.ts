// app/api/model/objects/route.ts
/**
 * Objects CRUD API — v3
 *
 * GET    /api/model/objects?objectTypeId=xxx&userId=yyy[&objectId=...][&search=...][&page=1][&limit=50]
 * POST   /api/model/objects
 *        → Single:  { objectTypeId, name, properties, userId }
 *        → Batch:   { objectTypeId, objects: [{name, properties}], userId }
 *        → Bulk:    { objectTypeId, userId, bulk: true, datasetId, nameColumn, saveLocation? }
 * PUT    /api/model/objects  → Update object
 * DELETE /api/model/objects  → Soft delete (archive)
 *
 * v3 CHANGES:
 *   - Bulk mode now creates project_files entries (folder + objects)
 *     so created objects appear in Projects & Files
 *   - Updates object_count on object_types after creation
 *   - saveLocation: { projectId, folderId?, folderName }
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generatePrimaryKey } from '@/lib/utils/primary-key';
import { enqueueEnrichment } from '@/lib/workers/object-population-worker';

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
      const { data: obj, error } = await supabaseAdmin
        .from('objects').select('*').eq('id', objectId).eq('user_id', userId).single();
      if (error || !obj) return NextResponse.json({ error: 'Object not found' }, { status: 404 });
      return NextResponse.json({ object: obj });
    }

    if (!objectTypeId) return NextResponse.json({ error: 'objectTypeId required' }, { status: 400 });

    let query = supabaseAdmin
      .from('objects').select('*', { count: 'exact' })
      .eq('object_type_id', objectTypeId).eq('user_id', userId)
      .neq('status', 'archived')
      .order('name', { ascending: true })
      .range(offset, offset + limit - 1);

    if (search.trim()) query = query.ilike('name', `%${search.trim()}%`);

    const { data, error, count } = await query;
    if (error) throw error;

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

    // Standard single/batch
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

    // Update object_count
    if (created.length > 0) {
      await updateObjectCount(objectTypeId);

      // If properties look like raw dataset columns, trigger enrichment
      const hasRawProps = created.some((o: any) => {
        const keys = Object.keys(o.properties || {});
        return keys.length > 0 && keys.some(k => k.includes('_') || k === k.toLowerCase());
      });
      if (hasRawProps && body.createdBy !== 'manual-form') {
        try {
          await enqueueEnrichment({
            jobType: 'enrich-properties',
            userId,
            objectTypeId,
            objectIds: created.map((o: any) => o.id),
          });
        } catch (err) {
          console.error('[Objects API] Failed to enqueue enrichment (batch):', err);
        }
      }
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
  const { objectTypeId, userId, datasetId, nameColumn, createdBy, saveLocation } = body;

  if (!datasetId) return NextResponse.json({ error: 'datasetId required for bulk mode' }, { status: 400 });
  if (!nameColumn) return NextResponse.json({ error: 'nameColumn required for bulk mode' }, { status: 400 });

  // Resolve dataset ID
  const resolvedDatasetId = await resolveDatasetId(datasetId, userId);
  if (!resolvedDatasetId) return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });

  // Get object type info (for naming the folder/files)
  const { data: objectType } = await supabaseAdmin
    .from('object_types').select('name, color').eq('id', objectTypeId).single();

  // Read ALL rows
  const { data: rows, error: rowsErr } = await supabaseAdmin
    .from('dataset_rows').select('data')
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

  // ── Create output folder in project_files if saveLocation provided ──
  let outputFolderId: string | null = null;

  if (saveLocation?.projectId) {
    const folderName = saveLocation.folderName || `${objectType?.name || 'Objects'} Objects`;
    const { data: folder, error: folderErr } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: saveLocation.projectId,
        user_id: userId,
        parent_id: saveLocation.folderId || null,
        name: folderName,
        type: 'folder',
        metadata: {
          objectTypeId,
          objectTypeName: objectType?.name || '',
          createdByBulk: true,
          datasetId: resolvedDatasetId,
          rowCount: rows.length,
        },
      })
      .select('id')
      .single();

    if (folderErr) {
      console.error('[Objects API] Failed to create output folder:', folderErr);
      // Continue without folder — objects still get created in DB
    } else {
      outputFolderId = folder.id;
      console.log(`[Objects API] Created output folder: ${folder.id} (${folderName})`);
    }
  }

  // ── Create objects from rows ──
  const created: any[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (const row of rows) {
    const data = row.data || {};
    const rawName = data[nameColumn];

    let name: string;
    if (rawName == null || String(rawName).trim() === '') {
      skipped++;
      name = findFallbackName(data, nameColumn) || `Row ${created.length + skipped}`;
    } else {
      name = String(rawName).trim();
    }

    const primaryKey = generatePrimaryKey(name);
    if (!primaryKey) { errors.push(`Could not generate key for "${name}"`); continue; }

    // All columns become properties
    const properties = { ...data };

    const { data: obj, error } = await supabaseAdmin
      .from('objects')
      .upsert({
        object_type_id: objectTypeId, user_id: userId,
        name, primary_key: primaryKey, properties,
        source_dataset_ids: [resolvedDatasetId],
        confidence: 1.0, status: 'active',
        created_by: createdBy || 'manual-bulk',
      }, { onConflict: 'object_type_id,user_id,primary_key' })
      .select().single();

    if (error) {
      errors.push(`Failed to create "${name}": ${error.message}`);
    } else {
      created.push(obj);

      // ── Create project_files entry for this object ──
      if (outputFolderId && saveLocation?.projectId) {
        await supabaseAdmin.from('project_files').insert({
          project_id: saveLocation.projectId,
          user_id: userId,
          parent_id: outputFolderId,
          name,
          type: 'object',
          source_id: obj.id,
          metadata: {
            object_id: obj.id,
            objectId: obj.id,
            object_type_id: objectTypeId,
            objectTypeId,
            objectTypeName: objectType?.name || '',
            color: objectType?.color || '#2d72d2',
          },
        });
      }
    }
  }

  // ── Update object_count on the object_type ──
  await updateObjectCount(objectTypeId);

  // ── Auto-trigger property enrichment (fire-and-forget) ──
  // Cleans up raw CSV column names → display-ready property names/values
  const createdIds = created.map((o: any) => o.id);
  if (createdIds.length > 0) {
    try {
      await enqueueEnrichment({
        jobType: 'enrich-properties',
        userId,
        objectTypeId,
        objectIds: createdIds,
      });
      console.log(`[Objects API] Enqueued enrichment for ${createdIds.length} objects`);
    } catch (err) {
      // Non-fatal: objects are created, enrichment just didn't start
      console.error('[Objects API] Failed to enqueue enrichment:', err);
    }
  }

  return NextResponse.json({
    created, errors, total: created.length, skipped,
    rowsRead: rows.length,
    outputFolderId,
    objectIds: createdIds,
  }, { status: created.length > 0 ? 201 : 400 });
}

// ============================================================================
// UPDATE OBJECT COUNT
// ============================================================================

async function updateObjectCount(objectTypeId: string) {
  try {
    const { count } = await supabaseAdmin
      .from('objects')
      .select('id', { count: 'exact', head: true })
      .eq('object_type_id', objectTypeId)
      .neq('status', 'archived');

    await supabaseAdmin
      .from('object_types')
      .update({ object_count: count || 0 })
      .eq('id', objectTypeId);
  } catch (err) {
    console.error('[Objects API] updateObjectCount error:', err);
  }
}

// ============================================================================
// RESOLVE DATASET ID
// ============================================================================

async function resolveDatasetId(inputId: string, userId: string): Promise<string | null> {
  // A: Direct match
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('id', inputId).maybeSingle(); if (data) return data.id; }

  // B: project_files.id → resolve via metadata/name
  {
    const { data: pf } = await supabaseAdmin
      .from('project_files').select('id, name, source_id, metadata')
      .eq('id', inputId).maybeSingle();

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

  // C: file_id
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('file_id', inputId).limit(1).maybeSingle(); if (data) return data.id; }

  // D: credential_id
  { const { data } = await supabaseAdmin.from('datasets').select('id').eq('credential_id', inputId).limit(1).maybeSingle(); if (data) return data.id; }

  return null;
}

// ============================================================================
// HELPERS
// ============================================================================

function findFallbackName(data: Record<string, any>, skipColumn: string): string | null {
  const candidates = ['name', 'title', 'nombre', 'producto', 'product', 'label', 'subject', 'id'];
  for (const c of candidates) {
    if (c === skipColumn) continue;
    const val = data[c];
    if (val != null && String(val).trim() !== '') return String(val).trim();
  }
  for (const [key, val] of Object.entries(data)) {
    if (key === skipColumn) continue;
    if (val != null && typeof val === 'string' && val.trim() !== '') return val.trim();
  }
  return null;
}

// ============================================================================
// PUT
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
    return NextResponse.json({ object: data });
  } catch (err: any) {
    console.error('[Objects API] PUT error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE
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
    const { data, error } = await supabaseAdmin
      .from('objects')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .in('id', ids).eq('user_id', userId).select('id, object_type_id');
    if (error) throw error;

    // Update object_count for affected types
    const typeIds = [...new Set((data || []).map(d => d.object_type_id))];
    for (const tid of typeIds) await updateObjectCount(tid);

    return NextResponse.json({ archived: data?.length || 0, ids: data?.map(d => d.id) || [] });
  } catch (err: any) {
    console.error('[Objects API] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}