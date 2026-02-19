// app/api/model/objects/route.ts
/**
 * Objects CRUD API
 *
 * GET    /api/model/objects?objectTypeId=xxx&userId=yyy[&search=...][&page=1][&limit=50]
 *        → List objects for a type (paginated, searchable)
 *
 * POST   /api/model/objects
 *        → body: { objectTypeId, name, properties, userId }
 *        → Creates a single object manually (or batch with objects[])
 *
 * PUT    /api/model/objects
 *        → body: { id, name?, properties?, status?, userId }
 *        → Update object
 *
 * DELETE /api/model/objects
 *        → body: { id, userId } or { ids, userId } for batch
 *        → Soft delete (status → 'archived')
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generatePrimaryKey } from '@/lib/utils/primary-key';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GET — List objects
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

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {
    // ── Single object fetch ──
    if (objectId) {
      const { data: obj, error } = await supabaseAdmin
        .from('objects')
        .select('*')
        .eq('id', objectId)
        .eq('user_id', userId)
        .single();

      if (error || !obj) {
        return NextResponse.json({ error: 'Object not found' }, { status: 404 });
      }

      return NextResponse.json({ object: obj });
    }

    if (!objectTypeId) {
      return NextResponse.json({ error: 'objectTypeId required' }, { status: 400 });
    }
    let query = supabaseAdmin
      .from('objects')
      .select('*', { count: 'exact' })
      .eq('object_type_id', objectTypeId)
      .eq('user_id', userId)
      .neq('status', 'archived')
      .order('name', { ascending: true })
      .range(offset, offset + limit - 1);

    if (search.trim()) {
      query = query.ilike('name', `%${search.trim()}%`);
    }

    const { data, error, count } = await query;

    if (error) throw error;

    return NextResponse.json({
      objects: data || [],
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    });

  } catch (err: any) {
    console.error('[Objects API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// POST — Create object(s)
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
    // Batch or single
    const items: Array<{ name: string; properties: Record<string, any> }> =
      body.objects || [{ name: body.name, properties: body.properties || {} }];

    if (items.length === 0 || !items[0].name) {
      return NextResponse.json({ error: 'At least one object with a name is required' }, { status: 400 });
    }

    const created: any[] = [];
    const errors: string[] = [];

    for (const item of items) {
      const primaryKey = generatePrimaryKey(item.name);
      if (!primaryKey) {
        errors.push(`Could not generate key for "${item.name}"`);
        continue;
      }

      const { data, error } = await supabaseAdmin
        .from('objects')
        .upsert({
          object_type_id: objectTypeId,
          user_id: userId,
          name: item.name.trim(),
          primary_key: primaryKey,
          properties: item.properties || {},
          source_dataset_ids: body.datasetIds || [],
          confidence: 1.0,
          status: 'active',
          created_by: body.createdBy || 'manual',
        }, {
          onConflict: 'object_type_id,user_id,primary_key',
        })
        .select()
        .single();

      if (error) {
        errors.push(`Failed to create "${item.name}": ${error.message}`);
      } else {
        created.push(data);
      }
    }

    return NextResponse.json({
      created,
      errors,
      total: created.length,
    }, { status: created.length > 0 ? 201 : 400 });

  } catch (err: any) {
    console.error('[Objects API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// PUT — Update object
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { id, userId } = body;

  if (!id || !userId) {
    return NextResponse.json({ error: 'id and userId required' }, { status: 400 });
  }

  try {
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };

    if (body.name !== undefined) {
      updates.name = body.name.trim();
      updates.primary_key = generatePrimaryKey(body.name);
    }
    if (body.properties !== undefined) updates.properties = body.properties;
    if (body.status !== undefined) updates.status = body.status;

    const { data, error } = await supabaseAdmin
      .from('objects')
      .update(updates)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ object: data });

  } catch (err: any) {
    console.error('[Objects API] PUT error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Soft delete (archive)
// ============================================================================

export async function DELETE(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId } = body;
  const ids: string[] = body.ids || (body.id ? [body.id] : []);

  if (ids.length === 0 || !userId) {
    return NextResponse.json({ error: 'id(s) and userId required' }, { status: 400 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('objects')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('user_id', userId)
      .select('id');

    if (error) throw error;

    return NextResponse.json({
      archived: data?.length || 0,
      ids: data?.map(d => d.id) || [],
    });

  } catch (err: any) {
    console.error('[Objects API] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}