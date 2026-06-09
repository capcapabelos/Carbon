// app/api/model/objects/links/route.ts — v3.0 (workspace migration)
/**
 * v3.0: Clerk Organizations + RLS (Phase 1.3)
 *   - Replaces `?userId=` / body.userId with `requirePermission('view'|'write')`.
 *   - object_links / object_pending_links / link_types / objects are read/written
 *     through supabaseRLS — workspace membership enforces row visibility.
 *   - INSERT semantics:
 *       · object_links:          workspace_id + user_id (legacy) + created_by (provenance tag)
 *       · object_pending_links:  workspace_id + created_by (= userId; column was renamed)
 *       · link_types:            workspace_id + created_by (= userId; column was renamed)
 *   - App-level `.eq('user_id', userId)` / `.eq('created_by', userId)` filters removed.
 *   - supabaseAdmin is no longer needed here — all tables involved are tenant-scoped.
 *
 * v2.2: Two-path sync
 *   - POST: netSync.linksChanged(userId, sourceTypeId, targetTypeId, linkTypeName)
 *   - PUT resolve: netSync.linksChanged(userId, sourceTypeId, targetTypeId)
 *   - DELETE: netSync.linkDeleted(userId, sourceTypeId, targetTypeId, linkTypeName)
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// HELPER: Resolve object type IDs from object IDs
// ============================================================================

async function resolveObjectTypeIds(
  sourceObjectId: string,
  targetObjectId: string,
): Promise<{ sourceTypeId: string | null; targetTypeId: string | null }> {
  const { data } = await supabaseRLS
    .from('objects')
    .select('id, object_type_id')
    .in('id', [sourceObjectId, targetObjectId]);

  const map = new Map((data || []).map(o => [o.id, o.object_type_id]));
  return {
    sourceTypeId: map.get(sourceObjectId) || null,
    targetTypeId: map.get(targetObjectId) || null,
  };
}

// ============================================================================
// HELPER: Get link type name from link type ID
// ============================================================================

async function getLinkTypeName(linkTypeId: string): Promise<string> {
  const { data } = await supabaseRLS
    .from('link_types')
    .select('name')
    .eq('id', linkTypeId)
    .maybeSingle();
  return data?.name || 'related_to';
}

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const { searchParams } = new URL(request.url);
  const objectId = searchParams.get('objectId');
  const objectTypeId = searchParams.get('objectTypeId');
  const scope = searchParams.get('scope');

  try {
    // ── Scope: pending_count ──
    if (scope === 'pending_count' && objectTypeId) {
      const { count: outgoing } = await supabaseRLS
        .from('object_pending_links')
        .select('*', { count: 'exact', head: true })
        .eq('source_type_id', objectTypeId)
        .eq('status', 'pending');

      const { count: incoming } = await supabaseRLS
        .from('object_pending_links')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'pending')
        .or(`target_type_id.eq.${objectTypeId}`);

      return NextResponse.json({ pendingCount: (outgoing || 0) + (incoming || 0) });
    }

    // ── Scope: all pending for a type ──
    if (scope === 'pending' && objectTypeId) {
      const { data: pendingLinks, error } = await supabaseRLS
        .from('object_pending_links')
        .select(`id, source_object_id, source_type_id, target_type_name, target_object_name, target_type_id, target_object_id, relationship, confidence, source_context, ai_reasoning, status, created_at`)
        .eq('status', 'pending')
        .or(`source_type_id.eq.${objectTypeId}`)
        .order('created_at', { ascending: false });
      if (error) throw error;
      const enriched = await enrichPendingLinks(pendingLinks || [], userId);
      return NextResponse.json({ pendingLinks: enriched });
    }

    // ── Scope: link_sources ──
    // Source-side objects that participate in ≥1 object_links row of a
    // given link_type. Used by the action-type wizard's delete_link
    // mapping to constrain the source picker to objects with active links.
    // Returns the same paginated shape as /api/model/objects.
    if (scope === 'link_sources') {
      const linkTypeId = searchParams.get('linkTypeId');
      if (!linkTypeId) return NextResponse.json({ error: 'linkTypeId required' }, { status: 400 });
      return await listLinkedObjects(searchParams, {
        linkTypeId,
        side: 'source',
        sourceObjectId: null,
      });
    }

    // ── Scope: link_targets ──
    // Target-side objects already linked FROM a given source_object_id
    // via a given link_type. Used by delete_link's target picker once
    // the user picks a source — it shows only the objects that actually
    // share an active link with that source.
    if (scope === 'link_targets') {
      const linkTypeId = searchParams.get('linkTypeId');
      const sourceObjectId = searchParams.get('sourceObjectId');
      if (!linkTypeId || !sourceObjectId) {
        return NextResponse.json({ error: 'linkTypeId and sourceObjectId required' }, { status: 400 });
      }
      return await listLinkedObjects(searchParams, {
        linkTypeId,
        side: 'target',
        sourceObjectId,
      });
    }

    // ── Main: links for a specific object ──
    if (!objectId) return NextResponse.json({ error: 'objectId required' }, { status: 400 });

    const { data: outgoingLinks, error: outErr } = await supabaseRLS
      .from('object_links')
      .select(`id, link_type_id, source_object_id, target_object_id, confidence, properties, created_at, created_by, link_types!inner (id, name, display_name, cardinality, source_type_id, target_type_id)`)
      .eq('source_object_id', objectId);
    if (outErr) throw outErr;

    const { data: incomingLinks, error: inErr } = await supabaseRLS
      .from('object_links')
      .select(`id, link_type_id, source_object_id, target_object_id, confidence, properties, created_at, created_by, link_types!inner (id, name, display_name, cardinality, source_type_id, target_type_id)`)
      .eq('target_object_id', objectId);
    if (inErr) throw inErr;

    const allLinks = [...(outgoingLinks || []), ...(incomingLinks || [])];
    const objectIds = new Set<string>();
    for (const l of allLinks) { objectIds.add(l.source_object_id); objectIds.add(l.target_object_id); }

    const objectNameMap = new Map<string, { name: string; typeName: string; typeId: string; typeColor: string; typeIcon: string; properties: Record<string, any> }>();
    if (objectIds.size > 0) {
      const ids = Array.from(objectIds);
      // Property values come from objects_resolved (the view that merges
      // dataset_rows.data), not raw objects.properties — which is empty `{}`
      // for dataset-backed object types. Keyed by column_name, matching the
      // object type schema. Type chrome (name/color/icon) is joined from objects.
      const [{ data: objData }, { data: resolvedData }] = await Promise.all([
        supabaseRLS
          .from('objects').select('id, name, properties, object_type_id, object_types!inner(name, color, icon)')
          .in('id', ids),
        supabaseRLS
          .from('objects_resolved').select('id, properties')
          .in('id', ids),
      ]);
      const resolvedProps = new Map((resolvedData || []).map((r: any) => [r.id, r.properties || {}]));
      for (const obj of objData || []) {
        const ot = (obj as any).object_types;
        objectNameMap.set(obj.id, { name: obj.name, typeName: ot?.name || '', typeId: obj.object_type_id, typeColor: ot?.color || '#2d72d2', typeIcon: ot?.icon || 'cube', properties: resolvedProps.get(obj.id) || obj.properties || {} });
      }
    }

    const enrichedLinks = allLinks.map(l => {
      const isOutgoing = l.source_object_id === objectId;
      const otherObjId = isOutgoing ? l.target_object_id : l.source_object_id;
      const other = objectNameMap.get(otherObjId);
      const lt = l.link_types as any;
      return {
        id: l.id, linkTypeId: l.link_type_id, linkTypeName: lt?.display_name || lt?.name || '',
        direction: isOutgoing ? 'outgoing' : 'incoming', otherObjectId: otherObjId,
        otherObjectName: other?.name || 'Unknown', otherTypeName: other?.typeName || '',
        otherTypeId: other?.typeId || '', otherTypeColor: other?.typeColor || '#2d72d2', otherTypeIcon: other?.typeIcon || 'cube',
        otherProperties: other?.properties || {}, confidence: l.confidence,
        createdAt: l.created_at, createdBy: l.created_by,
      };
    });

    const { data: pendingOut } = await supabaseRLS.from('object_pending_links').select('*').eq('source_object_id', objectId).eq('status', 'pending').order('created_at', { ascending: false });
    const { data: pendingIn } = await supabaseRLS.from('object_pending_links').select('*').eq('target_object_id', objectId).eq('status', 'pending').order('created_at', { ascending: false });

    const pendingLinks = [...(pendingOut || []), ...(pendingIn || [])].map(pl => ({
      id: pl.id, direction: pl.source_object_id === objectId ? 'outgoing' : 'incoming',
      sourceObjectId: pl.source_object_id, targetTypeName: pl.target_type_name,
      targetObjectName: pl.target_object_name, targetTypeId: pl.target_type_id,
      targetObjectId: pl.target_object_id, relationship: pl.relationship,
      confidence: pl.confidence, sourceContext: pl.source_context, status: pl.status,
      createdAt: pl.created_at, typeExists: !!pl.target_type_id, objectExists: !!pl.target_object_id,
    }));

    return NextResponse.json({
      links: enrichedLinks, pendingLinks,
      total: enrichedLinks.length, pendingTotal: pendingLinks.length,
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
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { linkTypeId, sourceObjectId, targetObjectId, confidence } = body;

  if (!linkTypeId || !sourceObjectId || !targetObjectId) {
    return NextResponse.json({ error: 'linkTypeId, sourceObjectId, targetObjectId required' }, { status: 400 });
  }

  try {
    const { data, error } = await supabaseRLS
      .from('object_links')
      .insert({
        workspace_id: workspaceId,
        user_id: userId, // legacy
        link_type_id: linkTypeId,
        source_object_id: sourceObjectId,
        target_object_id: targetObjectId,
        confidence: confidence || 1.0,
        created_by: 'manual',
      })
      .select().single();

    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Link already exists' }, { status: 409 });
      throw error;
    }

    // ── v2.2: Hot + Warm sync for both object types ──
    const [typeIds, linkTypeName] = await Promise.all([
      resolveObjectTypeIds(sourceObjectId, targetObjectId),
      getLinkTypeName(linkTypeId),
    ]);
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
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { pendingLinkId, action, targetObjectId } = body;

  if (!pendingLinkId || !action) {
    return NextResponse.json({ error: 'pendingLinkId and action required' }, { status: 400 });
  }

  try {
    if (action === 'reject') {
      const { error } = await supabaseRLS.from('object_pending_links')
        .update({ status: 'rejected', resolved_at: new Date().toISOString(), resolved_by: 'user' })
        .eq('id', pendingLinkId);
      if (error) throw error;
      return NextResponse.json({ status: 'rejected' });
    }

    if (action === 'resolve') {
      if (!targetObjectId) return NextResponse.json({ error: 'targetObjectId required for resolve action' }, { status: 400 });

      const { data: pl, error: plErr } = await supabaseRLS.from('object_pending_links').select('*').eq('id', pendingLinkId).single();
      if (plErr || !pl) return NextResponse.json({ error: 'Pending link not found' }, { status: 404 });

      const { data: targetObj } = await supabaseRLS.from('objects').select('id, object_type_id').eq('id', targetObjectId).single();
      if (!targetObj) return NextResponse.json({ error: 'Target object not found' }, { status: 404 });

      const sourceTypeId = pl.source_type_id;
      const targetTypeId = targetObj.object_type_id;

      // ── Find or create link_type ──
      let linkTypeId: string | null = null;
      const relName = (pl.relationship || 'related_to').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

      const { data: exactLt } = await supabaseRLS.from('link_types').select('id').ilike('name', relName)
        .or(`and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`)
        .limit(1).maybeSingle();

      if (exactLt) {
        linkTypeId = exactLt.id;
      } else {
        const { data: anyLt } = await supabaseRLS.from('link_types').select('id')
          .or(`and(source_type_id.eq.${sourceTypeId},target_type_id.eq.${targetTypeId}),and(source_type_id.eq.${targetTypeId},target_type_id.eq.${sourceTypeId})`)
          .limit(1).maybeSingle();

        if (anyLt) { linkTypeId = anyLt.id; }
        else {
          const { data: newLt, error: ltErr } = await supabaseRLS.from('link_types')
            .insert({
              workspace_id: workspaceId,
              created_by: userId,
              name: relName,
              display_name: pl.relationship || 'related_to',
              source_type_id: sourceTypeId,
              target_type_id: targetTypeId,
              cardinality: 'many_to_one',
              auto_detected: true,
              status: 'active',
            })
            .select('id').single();
          if (ltErr) throw ltErr;
          linkTypeId = newLt.id;
        }
      }

      if (linkTypeId) {
        const { error: linkErr } = await supabaseRLS.from('object_links')
          .upsert({
            workspace_id: workspaceId,
            user_id: userId, // legacy
            link_type_id: linkTypeId,
            source_object_id: pl.source_object_id,
            target_object_id: targetObjectId,
            confidence: pl.confidence || 0.9,
            created_by: 'user-resolve',
          }, { onConflict: 'link_type_id,source_object_id,target_object_id' });
        if (linkErr) throw linkErr;
      }

      const { error: updateErr } = await supabaseRLS.from('object_pending_links')
        .update({ status: 'resolved', target_object_id: targetObjectId, target_type_id: targetTypeId, resolved_at: new Date().toISOString(), resolved_by: 'user' })
        .eq('id', pendingLinkId);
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
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const isPending = searchParams.get('pending') === 'true';

  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  try {
    // ── v2.2: Pre-fetch link data for hot path context ──
    let sourceTypeId: string | null = null;
    let targetTypeId: string | null = null;
    let linkTypeName: string = 'related_to';

    if (!isPending) {
      const { data: linkData } = await supabaseRLS
        .from('object_links')
        .select('source_object_id, target_object_id, link_type_id')
        .eq('id', id).maybeSingle();

      if (linkData) {
        const [typeIds, ltName] = await Promise.all([
          resolveObjectTypeIds(linkData.source_object_id, linkData.target_object_id),
          getLinkTypeName(linkData.link_type_id),
        ]);
        sourceTypeId = typeIds.sourceTypeId;
        targetTypeId = typeIds.targetTypeId;
        linkTypeName = ltName;
      }
    }

    // Execute delete
    if (isPending) {
      const { error } = await supabaseRLS.from('object_pending_links').delete().eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await supabaseRLS.from('object_links').delete().eq('id', id);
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

// ── Linked-objects pagination helper ────────────────────────────────────
//
// Two-step query: first collect the relevant object IDs from
// object_links (cheap thanks to the (link_type_id, source_object_id)
// composite indexing), then page over the matching rows in objects_resolved.
// We keep the response shape identical to /api/model/objects so the
// client's picker component can be reused for both add/delete flows.
//
// LINK_ID_FETCH_CAP bounds the worst-case memory footprint of the first
// query — workspaces with more linked objects than this for a single
// link_type are extremely rare and would warrant an RPC instead.

const LINK_ID_FETCH_CAP = 50000;

async function listLinkedObjects(
  searchParams: URLSearchParams,
  opts: { linkTypeId: string; side: 'source' | 'target'; sourceObjectId: string | null },
) {
  const { linkTypeId, side, sourceObjectId } = opts;

  const search = searchParams.get('search') || '';
  const cursorName = searchParams.get('cursorName');
  const cursorId = searchParams.get('cursorId');
  const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10), 200);

  // ── Step 1: collect distinct object IDs from object_links ──
  let idsQuery = supabaseRLS
    .from('object_links')
    .select(side === 'source' ? 'source_object_id' : 'target_object_id')
    .eq('link_type_id', linkTypeId)
    .limit(LINK_ID_FETCH_CAP);

  if (side === 'target' && sourceObjectId) {
    idsQuery = idsQuery.eq('source_object_id', sourceObjectId);
  }

  const { data: linkRows, error: linksErr } = await idsQuery;
  if (linksErr) throw linksErr;

  const idSet = new Set<string>();
  for (const row of linkRows || []) {
    const id = (row as any)[side === 'source' ? 'source_object_id' : 'target_object_id'];
    if (id) idSet.add(id);
  }
  const ids = Array.from(idSet);

  if (ids.length === 0) {
    return NextResponse.json({
      objects: [], total: 0, page: 1, limit, totalPages: 0,
      hasMore: false, nextCursor: null,
    });
  }

  // ── Step 2: page over objects matching those IDs ──
  let query = supabaseRLS
    .from('objects_resolved').select('*', { count: 'estimated' })
    .in('id', ids)
    .neq('status', 'archived')
    .order('name', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit + 1);

  // Multi-token name search — same semantics as /api/model/objects so
  // the GIN trigram index on objects.name is used.
  if (search.trim()) {
    const tokens = search.trim().split(/\s+/).filter(Boolean).slice(0, 8);
    for (const tok of tokens) {
      const escaped = tok.replace(/[%_]/g, '\\$&');
      query = query.ilike('name', `%${escaped}%`);
    }
  }

  if (cursorName !== null) {
    const safeName = cursorName.replace(/,/g, '\\,');
    const safeId = (cursorId || '').replace(/,/g, '\\,');
    query = query.or(`name.gt.${safeName},and(name.eq.${safeName},id.gt.${safeId})`);
  }

  const { data: rawData, error, count } = await query;
  if (error) throw error;

  const data = rawData || [];
  const hasMore = data.length > limit;
  const objects = hasMore ? data.slice(0, limit) : data;
  const last = objects[objects.length - 1];

  return NextResponse.json({
    objects,
    total: count || 0,
    page: 1, limit,
    totalPages: Math.ceil((count || 0) / limit),
    hasMore,
    nextCursor: hasMore && last ? { name: last.name, id: last.id } : null,
  });
}

async function enrichPendingLinks(pendingLinks: any[], _userId: string) {
  const sourceIds = [...new Set(pendingLinks.map(pl => pl.source_object_id))];
  if (sourceIds.length === 0) return pendingLinks;

  const { data: sourceObjs } = await supabaseRLS.from('objects')
    .select('id, name, object_type_id, object_types!inner(name)').in('id', sourceIds);

  const sourceMap = new Map<string, { name: string; typeName: string }>();
  for (const obj of sourceObjs || []) {
    sourceMap.set(obj.id, { name: obj.name, typeName: (obj as any).object_types?.name || '' });
  }

  return pendingLinks.map(pl => {
    const source = sourceMap.get(pl.source_object_id);
    return { ...pl, sourceObjectName: source?.name || 'Unknown', sourceTypeName: source?.typeName || '', typeExists: !!pl.target_type_id, objectExists: !!pl.target_object_id };
  });
}
