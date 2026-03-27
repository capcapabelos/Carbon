// app/api/model/objects/links/types/route.ts
/**
 * Link Types API — Find or create link_types
 *
 * GET ?userId=X&sourceTypeId=Y&targetTypeId=Z&name=abc
 *   → Find matching link_type between two object types
 *
 * POST { userId, name, displayName, sourceTypeId, targetTypeId, cardinality }
 *   → Create a new link_type
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const sourceTypeId = searchParams.get('sourceTypeId');
  const targetTypeId = searchParams.get('targetTypeId');
  const name = searchParams.get('name');

  const objectTypeId = searchParams.get('objectTypeId');

  // ── List all link types involving a given object type (source OR target) ──
  if (userId && objectTypeId && !sourceTypeId && !targetTypeId) {
    try {
      const { data, error } = await supabaseAdmin
        .from('link_types')
        .select(`
          id, name, display_name, description, cardinality, foreign_key_column,
          auto_detected, status, metadata,
          source_type_id, target_type_id,
          source_type:object_types!link_types_source_type_id_fkey(id, name, color, icon),
          target_type:object_types!link_types_target_type_id_fkey(id, name, color, icon)
        `)
        .eq('user_id', userId)
        .neq('status', 'archived')
        .or(`source_type_id.eq.${objectTypeId},target_type_id.eq.${objectTypeId}`)
        .order('display_name');

      if (error) throw error;

      const linkTypes = (data || []).map((lt: any) => ({
        ...lt,
        source_type_name: lt.source_type?.name || '',
        source_type_color: lt.source_type?.color || '#6b7280',
        source_type_icon: lt.source_type?.icon || 'cube',
        target_type_name: lt.target_type?.name || '',
        target_type_color: lt.target_type?.color || '#6b7280',
        target_type_icon: lt.target_type?.icon || 'cube',
        source_type: undefined,
        target_type: undefined,
      }));

      return NextResponse.json({ linkTypes });
    } catch (err: any) {
      console.error('[LinkTypes API] GET by objectTypeId error:', err);
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }

  // ── Find specific link type between two object types ──
  if (!userId || !sourceTypeId || !targetTypeId) {
    return NextResponse.json({ error: 'userId, sourceTypeId, targetTypeId required' }, { status: 400 });
  }

  try {
    let query = supabaseAdmin
      .from('link_types')
      .select('id, name, display_name, cardinality')
      .eq('user_id', userId)
      .or(
        `and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),` +
        `and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`
      );

    if (name) {
      query = query.ilike('name', name);
    }

    const { data, error } = await query.limit(1).maybeSingle();
    if (error) throw error;

    if (data) {
      return NextResponse.json({ linkTypeId: data.id, linkType: data });
    }

    return NextResponse.json({ linkTypeId: null });
  } catch (err: any) {
    console.error('[LinkTypes API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, name, displayName, sourceTypeId, targetTypeId, cardinality } = body;

  if (!userId || !name || !sourceTypeId || !targetTypeId) {
    return NextResponse.json(
      { error: 'userId, name, sourceTypeId, targetTypeId required' },
      { status: 400 },
    );
  }

  try {
    // Check if already exists (avoid duplicates)
    const { data: existing } = await supabaseAdmin
      .from('link_types')
      .select('id')
      .eq('user_id', userId)
      .ilike('name', name)
      .or(
        `and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),` +
        `and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`
      )
      .limit(1)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ linkType: existing, id: existing.id });
    }

    const { data, error } = await supabaseAdmin
      .from('link_types')
      .insert({
        user_id: userId,
        name: name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
        display_name: displayName || name,
        source_type_id: sourceTypeId,
        target_type_id: targetTypeId,
        cardinality: cardinality || 'many_to_one',
        auto_detected: false,
        status: 'active',
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ linkType: data, id: data.id });
  } catch (err: any) {
    console.error('[LinkTypes API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}