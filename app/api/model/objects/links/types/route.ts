// app/api/model/objects/links/types/route.ts
/**
 * Link Types API — Find or create link_types.
 *
 * GET ?objectTypeId=X
 *   → List every link_type involving that object type (as source OR target).
 *
 * GET ?sourceTypeId=Y&targetTypeId=Z[&name=abc]
 *   → Resolve the specific link_type that connects the two types.
 *
 * POST { name, displayName, sourceTypeId, targetTypeId, cardinality }
 *   → Create a new link_type in the active workspace (idempotent on name).
 *
 * Tenancy is enforced by Postgres RLS via `link_types.workspace_id`.
 * Callers never send `userId`; it's inferred from the Clerk session.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const sourceTypeId = searchParams.get('sourceTypeId');
  const targetTypeId = searchParams.get('targetTypeId');
  const name = searchParams.get('name');
  const objectTypeId = searchParams.get('objectTypeId');

  // ── List every link type involving a given object type ──
  if (objectTypeId && !sourceTypeId && !targetTypeId) {
    try {
      const { data, error } = await supabaseRLS
        .from('link_types')
        .select(`
          id, name, display_name, description, cardinality, foreign_key_column,
          auto_detected, status, metadata,
          source_type_id, target_type_id,
          source_type:object_types!link_types_source_type_id_fkey(id, name, color, icon),
          target_type:object_types!link_types_target_type_id_fkey(id, name, color, icon)
        `)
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
  if (!sourceTypeId || !targetTypeId) {
    return NextResponse.json(
      { error: 'sourceTypeId and targetTypeId required' },
      { status: 400 },
    );
  }

  try {
    let query = supabaseRLS
      .from('link_types')
      .select('id, name, display_name, cardinality')
      .or(
        `and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),` +
        `and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`,
      );

    if (name) query = query.ilike('name', name);

    const { data, error } = await query.limit(1).maybeSingle();
    if (error) throw error;

    return NextResponse.json(
      data ? { linkTypeId: data.id, linkType: data } : { linkTypeId: null },
    );
  } catch (err: any) {
    console.error('[LinkTypes API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { name, displayName, sourceTypeId, targetTypeId, cardinality } = body;

  if (!name || !sourceTypeId || !targetTypeId) {
    return NextResponse.json(
      { error: 'name, sourceTypeId, targetTypeId required' },
      { status: 400 },
    );
  }

  try {
    // Check if already exists (avoid duplicates)
    const { data: existing } = await supabaseRLS
      .from('link_types')
      .select('id')
      .ilike('name', name)
      .or(
        `and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),` +
        `and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`,
      )
      .limit(1)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({ linkType: existing, id: existing.id });
    }

    const { data, error } = await supabaseRLS
      .from('link_types')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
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
