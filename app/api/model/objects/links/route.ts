// app/api/model/objects/links/route.ts — v2
/**
 * Object Links API — Relationships between objects
 *
 * GET /api/model/objects/links?objectId=X&userId=Y
 *   → Returns real links + pending links for an object
 *   → Response: { links: [...], pendingLinks: [...] }
 *
 * GET /api/model/objects/links?userId=Y&objectTypeId=Z&scope=pending_count
 *   → Returns count of pending links for an object type (for badge)
 *
 * POST /api/model/objects/links
 *   → Create a link manually
 *
 * PUT /api/model/objects/links
 *   → Resolve or reject a pending link
 *
 * DELETE /api/model/objects/links?id=X&userId=Y
 *   → Remove a link
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GET — Fetch links for an object (real + pending)
// ============================================================================

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const objectId = searchParams.get('objectId');
  const userId = searchParams.get('userId');
  const objectTypeId = searchParams.get('objectTypeId');
  const scope = searchParams.get('scope');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {
    // ── Scope: pending_count (for badge display) ──
    if (scope === 'pending_count' && objectTypeId) {
      // Count pending links where source is in this type OR target is this type
      const { count: outgoing } = await supabaseAdmin
        .from('object_pending_links')
        .select('*', { count: 'exact', head: true })
        .eq('source_type_id', objectTypeId)
        .eq('user_id', userId)
        .eq('status', 'pending');

      const { count: incoming } = await supabaseAdmin
        .from('object_pending_links')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('status', 'pending')
        .or(`target_type_id.eq.${objectTypeId}`);

      return NextResponse.json({
        pendingCount: (outgoing || 0) + (incoming || 0),
      });
    }

    // ── Scope: all pending for a type ──
    if (scope === 'pending' && objectTypeId) {
      const { data: pendingLinks, error } = await supabaseAdmin
        .from('object_pending_links')
        .select(`
          id, source_object_id, source_type_id,
          target_type_name, target_object_name,
          target_type_id, target_object_id,
          relationship, confidence,
          source_context, ai_reasoning,
          status, created_at
        `)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .or(`source_type_id.eq.${objectTypeId}`)
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Enrich with source object names
      const enriched = await enrichPendingLinks(pendingLinks || [], userId);

      return NextResponse.json({ pendingLinks: enriched });
    }

    // ── Main: get links for a specific object ──
    if (!objectId) {
      return NextResponse.json({ error: 'objectId required' }, { status: 400 });
    }

    // Real links (as source)
    const { data: outgoingLinks, error: outErr } = await supabaseAdmin
      .from('object_links')
      .select(`
        id, link_type_id, source_object_id, target_object_id,
        confidence, properties, created_at, created_by,
        link_types!inner (id, name, display_name, cardinality, source_type_id, target_type_id)
      `)
      .eq('source_object_id', objectId)
      .eq('user_id', userId);

    if (outErr) throw outErr;

    // Real links (as target)
    const { data: incomingLinks, error: inErr } = await supabaseAdmin
      .from('object_links')
      .select(`
        id, link_type_id, source_object_id, target_object_id,
        confidence, properties, created_at, created_by,
        link_types!inner (id, name, display_name, cardinality, source_type_id, target_type_id)
      `)
      .eq('target_object_id', objectId)
      .eq('user_id', userId);

    if (inErr) throw inErr;

    // Enrich with object names
    const allLinks = [...(outgoingLinks || []), ...(incomingLinks || [])];
    const objectIds = new Set<string>();
    for (const l of allLinks) {
      objectIds.add(l.source_object_id);
      objectIds.add(l.target_object_id);
    }

    const objectNameMap = new Map<string, { name: string; typeName: string; typeId: string; typeColor: string; properties: Record<string, any> }>();
    if (objectIds.size > 0) {
      const { data: objData } = await supabaseAdmin
        .from('objects')
        .select('id, name, properties, object_type_id, object_types!inner(name, color)')
        .in('id', Array.from(objectIds));

      for (const obj of objData || []) {
        const ot = (obj as any).object_types;
        objectNameMap.set(obj.id, {
          name: obj.name,
          typeName: ot?.name || '',
          typeId: obj.object_type_id,
          typeColor: ot?.color || '#2d72d2',
          properties: obj.properties || {},
        });
      }
    }

    const enrichedLinks = allLinks.map(l => {
      const isOutgoing = l.source_object_id === objectId;
      const otherObjId = isOutgoing ? l.target_object_id : l.source_object_id;
      const other = objectNameMap.get(otherObjId);
      const lt = l.link_types as any;

      return {
        id: l.id,
        linkTypeId: l.link_type_id,
        linkTypeName: lt?.display_name || lt?.name || '',
        direction: isOutgoing ? 'outgoing' : 'incoming',
        otherObjectId: otherObjId,
        otherObjectName: other?.name || 'Unknown',
        otherTypeName: other?.typeName || '',
        otherTypeId: other?.typeId || '',
        otherTypeColor: other?.typeColor || '#2d72d2',
        otherProperties: other?.properties || {},
        confidence: l.confidence,
        createdAt: l.created_at,
        createdBy: l.created_by,
      };
    });

    // Pending links (as source)
    const { data: pendingOut } = await supabaseAdmin
      .from('object_pending_links')
      .select('*')
      .eq('source_object_id', objectId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    // Pending links (as target — where this object could be the target)
    const { data: pendingIn } = await supabaseAdmin
      .from('object_pending_links')
      .select('*')
      .eq('target_object_id', objectId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    const pendingLinks = [...(pendingOut || []), ...(pendingIn || [])].map(pl => ({
      id: pl.id,
      direction: pl.source_object_id === objectId ? 'outgoing' : 'incoming',
      sourceObjectId: pl.source_object_id,
      targetTypeName: pl.target_type_name,
      targetObjectName: pl.target_object_name,
      targetTypeId: pl.target_type_id,
      targetObjectId: pl.target_object_id,
      relationship: pl.relationship,
      confidence: pl.confidence,
      sourceContext: pl.source_context,
      status: pl.status,
      createdAt: pl.created_at,
      // Status labels for UI
      typeExists: !!pl.target_type_id,
      objectExists: !!pl.target_object_id,
    }));

    return NextResponse.json({
      links: enrichedLinks,
      pendingLinks,
      total: enrichedLinks.length,
      pendingTotal: pendingLinks.length,
    });

  } catch (err: any) {
    console.error('[Links API] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// POST — Create a link manually
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { linkTypeId, sourceObjectId, targetObjectId, userId, confidence } = body;

  if (!linkTypeId || !sourceObjectId || !targetObjectId || !userId) {
    return NextResponse.json(
      { error: 'linkTypeId, sourceObjectId, targetObjectId, and userId required' },
      { status: 400 },
    );
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('object_links')
      .insert({
        link_type_id: linkTypeId,
        source_object_id: sourceObjectId,
        target_object_id: targetObjectId,
        user_id: userId,
        confidence: confidence || 1.0,
        created_by: 'manual',
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Link already exists' }, { status: 409 });
      }
      throw error;
    }

    return NextResponse.json({ link: data });

  } catch (err: any) {
    console.error('[Links API] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// PUT — Resolve or reject a pending link
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { pendingLinkId, action, targetObjectId, userId } = body;

  if (!pendingLinkId || !action || !userId) {
    return NextResponse.json({ error: 'pendingLinkId, action, and userId required' }, { status: 400 });
  }

  try {
    if (action === 'reject') {
      const { error } = await supabaseAdmin
        .from('object_pending_links')
        .update({
          status: 'rejected',
          resolved_at: new Date().toISOString(),
          resolved_by: 'user',
        })
        .eq('id', pendingLinkId)
        .eq('user_id', userId);

      if (error) throw error;
      return NextResponse.json({ status: 'rejected' });
    }

    if (action === 'resolve') {
      if (!targetObjectId) {
        return NextResponse.json({ error: 'targetObjectId required for resolve action' }, { status: 400 });
      }

      // Get the pending link details
      const { data: pl, error: plErr } = await supabaseAdmin
        .from('object_pending_links')
        .select('*')
        .eq('id', pendingLinkId)
        .eq('user_id', userId)
        .single();

      if (plErr || !pl) {
        return NextResponse.json({ error: 'Pending link not found' }, { status: 404 });
      }

      // Get target object's type
      const { data: targetObj } = await supabaseAdmin
        .from('objects')
        .select('id, object_type_id')
        .eq('id', targetObjectId)
        .single();

      if (!targetObj) {
        return NextResponse.json({ error: 'Target object not found' }, { status: 404 });
      }

      const sourceTypeId = pl.source_type_id;
      const targetTypeId = targetObj.object_type_id;

      // ── Find or create link_type ──
      let linkTypeId: string | null = null;

      // 1) Try exact relationship name match between these types
      const relName = (pl.relationship || 'related_to').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const { data: exactLt } = await supabaseAdmin
        .from('link_types')
        .select('id')
        .eq('user_id', userId)
        .ilike('name', relName)
        .or(`and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`)
        .limit(1)
        .maybeSingle();

      if (exactLt) {
        linkTypeId = exactLt.id;
      } else {
        // 2) Try any link type between these two types
        const { data: anyLt } = await supabaseAdmin
          .from('link_types')
          .select('id')
          .eq('user_id', userId)
          .or(`and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`)
          .limit(1)
          .maybeSingle();

        if (anyLt) {
          linkTypeId = anyLt.id;
        } else {
          // 3) Auto-create link type
          const { data: newLt, error: ltErr } = await supabaseAdmin
            .from('link_types')
            .insert({
              user_id: userId,
              name: relName,
              display_name: pl.relationship || 'related_to',
              source_type_id: sourceTypeId,
              target_type_id: targetTypeId,
              cardinality: 'many_to_one',
              auto_detected: true,
              status: 'active',
            })
            .select('id')
            .single();

          if (ltErr) {
            console.error('[Links API] Failed to auto-create link type:', ltErr);
          } else {
            linkTypeId = newLt.id;
          }
        }
      }

      // ── Create actual object_link ──
      if (linkTypeId) {
        const { error: linkErr } = await supabaseAdmin
          .from('object_links')
          .upsert({
            link_type_id: linkTypeId,
            source_object_id: pl.source_object_id,
            target_object_id: targetObjectId,
            user_id: userId,
            confidence: pl.confidence || 0.9,
            created_by: 'user-resolve',
          }, { onConflict: 'link_type_id,source_object_id,target_object_id' });

        if (linkErr) {
          console.error('[Links API] Failed to create object_link:', linkErr);
        }
      }

      // ── Mark pending link as resolved ──
      const { error: updateErr } = await supabaseAdmin
        .from('object_pending_links')
        .update({
          status: 'resolved',
          target_object_id: targetObjectId,
          target_type_id: targetTypeId,
          resolved_at: new Date().toISOString(),
          resolved_by: 'user',
        })
        .eq('id', pendingLinkId)
        .eq('user_id', userId);

      if (updateErr) throw updateErr;

      return NextResponse.json({ status: 'resolved', targetObjectId, linkTypeId });
    }

    return NextResponse.json({ error: 'action must be "resolve" or "reject"' }, { status: 400 });

  } catch (err: any) {
    console.error('[Links API] PUT error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Remove a link
// ============================================================================

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const userId = searchParams.get('userId');
  const isPending = searchParams.get('pending') === 'true';

  if (!id || !userId) {
    return NextResponse.json({ error: 'id and userId required' }, { status: 400 });
  }

  try {
    if (isPending) {
      const { error } = await supabaseAdmin
        .from('object_pending_links')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin
        .from('object_links')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (error) throw error;
    }

    return NextResponse.json({ deleted: true });

  } catch (err: any) {
    console.error('[Links API] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// HELPERS
// ============================================================================

async function enrichPendingLinks(pendingLinks: any[], userId: string) {
  const sourceIds = [...new Set(pendingLinks.map(pl => pl.source_object_id))];

  if (sourceIds.length === 0) return pendingLinks;

  const { data: sourceObjs } = await supabaseAdmin
    .from('objects')
    .select('id, name, object_type_id, object_types!inner(name)')
    .in('id', sourceIds);

  const sourceMap = new Map<string, { name: string; typeName: string }>();
  for (const obj of sourceObjs || []) {
    sourceMap.set(obj.id, {
      name: obj.name,
      typeName: (obj as any).object_types?.name || '',
    });
  }

  return pendingLinks.map(pl => {
    const source = sourceMap.get(pl.source_object_id);
    return {
      ...pl,
      sourceObjectName: source?.name || 'Unknown',
      sourceTypeName: source?.typeName || '',
      typeExists: !!pl.target_type_id,
      objectExists: !!pl.target_object_id,
    };
  });
}