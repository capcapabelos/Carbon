// app/api/model/objects/links/route.ts
/**
 * Object Links API
 *
 * GET    /api/model/objects/links?objectId=xxx&userId=yyy
 *        → All links for an object (both as source and target)
 *        → Also supports: ?objectTypeId=xxx for all links of a type
 *
 * POST   /api/model/objects/links
 *        → body: { linkTypeId, sourceObjectId, targetObjectId, userId, properties? }
 *        → Creates a link manually
 *
 * DELETE /api/model/objects/links
 *        → body: { id, userId } or { ids, userId }
 *        → Remove link(s)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GET — List links
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const objectId = searchParams.get('objectId');
  const objectTypeId = searchParams.get('objectTypeId');
  const userId = searchParams.get('userId');
  const limit = Math.min(parseInt(searchParams.get('limit') || '100', 10), 500);

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  if (!objectId && !objectTypeId) {
    return NextResponse.json({ error: 'objectId or objectTypeId required' }, { status: 400 });
  }

  try {
    if (objectId) {
      // ── Links for a specific object (both directions) ──
      const { data, error } = await supabaseAdmin
        .from('object_links')
        .select(`
          id,
          link_type_id,
          source_object_id,
          target_object_id,
          properties,
          confidence,
          created_by,
          created_at,
          source_object:objects!object_links_source_object_id_fkey(id, name, primary_key, object_type_id),
          target_object:objects!object_links_target_object_id_fkey(id, name, primary_key, object_type_id),
          link_type:link_types!object_links_link_type_id_fkey(id, name, display_name, cardinality)
        `)
        .eq('user_id', userId)
        .or(`source_object_id.eq.${objectId},target_object_id.eq.${objectId}`)
        .limit(limit);

      if (error) throw error;

      return NextResponse.json({ links: data || [], total: data?.length || 0 });
    }

    if (objectTypeId) {
      // ── All links involving objects of a specific type ──
      // First get all object IDs of this type
      const { data: objects, error: objError } = await supabaseAdmin
        .from('objects')
        .select('id')
        .eq('object_type_id', objectTypeId)
        .eq('user_id', userId)
        .eq('status', 'active');

      if (objError) throw objError;

      const objectIds = (objects || []).map(o => o.id);

      if (objectIds.length === 0) {
        return NextResponse.json({ links: [], total: 0 });
      }

      // Get links where any of these objects are source or target
      const { data, error } = await supabaseAdmin
        .from('object_links')
        .select(`
          id,
          link_type_id,
          source_object_id,
          target_object_id,
          properties,
          confidence,
          created_by,
          created_at,
          source_object:objects!object_links_source_object_id_fkey(id, name, primary_key, object_type_id),
          target_object:objects!object_links_target_object_id_fkey(id, name, primary_key, object_type_id),
          link_type:link_types!object_links_link_type_id_fkey(id, name, display_name, cardinality)
        `)
        .eq('user_id', userId)
        .or(`source_object_id.in.(${objectIds.join(',')}),target_object_id.in.(${objectIds.join(',')})`)
        .limit(limit);

      if (error) throw error;

      return NextResponse.json({ links: data || [], total: data?.length || 0 });
    }

  } catch (err: any) {
    console.error('[Object Links API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// POST — Create link
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { linkTypeId, sourceObjectId, targetObjectId, userId, properties } = body;

  if (!linkTypeId || !sourceObjectId || !targetObjectId || !userId) {
    return NextResponse.json({
      error: 'linkTypeId, sourceObjectId, targetObjectId, and userId required',
    }, { status: 400 });
  }

  try {
    // Verify both objects exist and belong to user
    const { data: srcObj, error: srcErr } = await supabaseAdmin
      .from('objects')
      .select('id')
      .eq('id', sourceObjectId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .single();

    if (srcErr || !srcObj) {
      return NextResponse.json({ error: 'Source object not found' }, { status: 404 });
    }

    const { data: tgtObj, error: tgtErr } = await supabaseAdmin
      .from('objects')
      .select('id')
      .eq('id', targetObjectId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .single();

    if (tgtErr || !tgtObj) {
      return NextResponse.json({ error: 'Target object not found' }, { status: 404 });
    }

    // Create link (upsert to handle duplicates gracefully)
    const { data, error } = await supabaseAdmin
      .from('object_links')
      .upsert({
        link_type_id: linkTypeId,
        source_object_id: sourceObjectId,
        target_object_id: targetObjectId,
        user_id: userId,
        properties: properties || {},
        confidence: body.confidence || 1.0,
        created_by: body.createdBy || 'manual',
      }, {
        onConflict: 'link_type_id,source_object_id,target_object_id',
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ link: data }, { status: 201 });

  } catch (err: any) {
    console.error('[Object Links API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Remove link(s)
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
      .from('object_links')
      .delete()
      .in('id', ids)
      .eq('user_id', userId)
      .select('id');

    if (error) throw error;

    return NextResponse.json({
      deleted: data?.length || 0,
      ids: data?.map(d => d.id) || [],
    });

  } catch (err: any) {
    console.error('[Object Links API] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}