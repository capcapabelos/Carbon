// ═══════════════════════════════════════════════════════════════════
// app/api/canvas-workflows/ciro/snippets/route.ts — Snippets API v1.0
//
// Full CRUD for Ciro's snippet filesystem.
// Persisted in Supabase (table: ciro_snippets).
// Each snippet links to a CiroSession in Neo4j via session_id.
//
// ENDPOINTS:
//   GET    ?userId=X&canvasId=Y                          → root items
//   GET    ?userId=X&canvasId=Y&parentId=Z               → items in folder
//   GET    ?userId=X&canvasId=Y&itemId=Z                 → single item
//   GET    ?userId=X&canvasId=Y&filter=pinned             → pinned items
//   GET    ?userId=X&canvasId=Y&filter=trashed            → trashed items
//   GET    ?userId=X&canvasId=Y&search=Q                  → search by name
//   POST   { userId, canvasId, type, name, ... }          → create folder/snippet
//   PUT    { userId, id, updates: { name, ... } }         → update item
//   DELETE ?userId=X&id=Y                                 → soft delete (trash)
//   DELETE ?userId=X&id=Y&permanent=true                  → permanent delete
//
// SUPABASE TABLE: ciro_snippets
//
//   CREATE TABLE ciro_snippets (
//     id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
//     user_id     TEXT NOT NULL,
//     canvas_id   TEXT NOT NULL,
//     parent_id   UUID REFERENCES ciro_snippets(id) ON DELETE CASCADE,
//     type        TEXT NOT NULL CHECK (type IN ('folder', 'snippet')),
//     name        TEXT NOT NULL,
//     icon        TEXT,
//     color       TEXT,
//     session_id  TEXT,         -- Neo4j CiroSession ID
//     status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'trashed')),
//     pinned      BOOLEAN DEFAULT false,
//     sort_order  INTEGER DEFAULT 0,
//     metadata    JSONB DEFAULT '{}'::jsonb,
//     created_at  TIMESTAMPTZ DEFAULT now(),
//     updated_at  TIMESTAMPTZ DEFAULT now()
//   );
//
//   CREATE INDEX idx_ciro_snippets_user_canvas ON ciro_snippets(user_id, canvas_id);
//   CREATE INDEX idx_ciro_snippets_parent ON ciro_snippets(parent_id);
//   CREATE INDEX idx_ciro_snippets_status ON ciro_snippets(status);
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// GET — List items, get single item, filter, search
// ============================================================================

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const canvasId = sp.get('canvasId');
  const parentId = sp.get('parentId');
  const itemId = sp.get('itemId');
  const filter = sp.get('filter');
  const search = sp.get('search');

  if (!userId || !canvasId) {
    return NextResponse.json({ error: 'userId and canvasId required' }, { status: 400 });
  }

  // ── Single item by ID ──
  if (itemId) {
    const { data, error } = await supabaseAdmin
      .from('ciro_snippets')
      .select('*')
      .eq('id', itemId)
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .single();

    if (error || !data) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }
    return NextResponse.json({ item: data });
  }

  // ── Search ──
  if (search && search.trim()) {
    const { data, error } = await supabaseAdmin
      .from('ciro_snippets')
      .select('*')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .eq('status', 'active')
      .ilike('name', `%${search.trim()}%`)
      .order('updated_at', { ascending: false })
      .limit(20);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ items: data || [] });
  }

  // ── Filter: pinned ──
  if (filter === 'pinned') {
    const { data, error } = await supabaseAdmin
      .from('ciro_snippets')
      .select('*')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .eq('status', 'active')
      .eq('pinned', true)
      .order('sort_order', { ascending: true })
      .order('updated_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ items: data || [] });
  }

  // ── Filter: trashed ──
  if (filter === 'trashed') {
    const { data, error } = await supabaseAdmin
      .from('ciro_snippets')
      .select('*')
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .eq('status', 'trashed')
      .order('updated_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ items: data || [] });
  }

  // ── List items in folder (or root) ──
  let query = supabaseAdmin
    .from('ciro_snippets')
    .select('*')
    .eq('user_id', userId)
    .eq('canvas_id', canvasId)
    .eq('status', 'active');

  if (parentId) {
    query = query.eq('parent_id', parentId);
  } else {
    query = query.is('parent_id', null);
  }

  query = query
    .order('pinned', { ascending: false })
    .order('type', { ascending: true })   // folders first
    .order('sort_order', { ascending: true })
    .order('updated_at', { ascending: false });

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Also return counts for UI badges
  const { count: totalCount } = await supabaseAdmin
    .from('ciro_snippets')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('canvas_id', canvasId)
    .eq('status', 'active');

  return NextResponse.json({
    items: data || [],
    totalCount: totalCount || 0,
  });
}

// ============================================================================
// POST — Create folder or snippet
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, canvasId, parentId, type, name, icon, color, sessionId, metadata } = body;

  if (!userId || !canvasId) {
    return NextResponse.json({ error: 'userId and canvasId required' }, { status: 400 });
  }
  if (!type || !['folder', 'snippet'].includes(type)) {
    return NextResponse.json({ error: 'type must be folder or snippet' }, { status: 400 });
  }
  if (!name?.trim()) {
    return NextResponse.json({ error: 'name required' }, { status: 400 });
  }

  // Validate parentId exists (if provided)
  if (parentId) {
    const { data: parent } = await supabaseAdmin
      .from('ciro_snippets')
      .select('id, type')
      .eq('id', parentId)
      .eq('user_id', userId)
      .eq('canvas_id', canvasId)
      .single();

    if (!parent) {
      return NextResponse.json({ error: 'Parent folder not found' }, { status: 404 });
    }
    if (parent.type !== 'folder') {
      return NextResponse.json({ error: 'Parent must be a folder' }, { status: 400 });
    }
  }

  // Get next sort_order for this parent
  const { data: siblings } = await supabaseAdmin
    .from('ciro_snippets')
    .select('sort_order')
    .eq('user_id', userId)
    .eq('canvas_id', canvasId)
    .eq('status', 'active')
    .order('sort_order', { ascending: false })
    .limit(1);

  // Handle parentId: if null, use .is() — supabase needs explicit null handling
  let sortOrderQuery = supabaseAdmin
    .from('ciro_snippets')
    .select('sort_order')
    .eq('user_id', userId)
    .eq('canvas_id', canvasId)
    .eq('status', 'active');

  if (parentId) {
    sortOrderQuery = sortOrderQuery.eq('parent_id', parentId);
  } else {
    sortOrderQuery = sortOrderQuery.is('parent_id', null);
  }

  const { data: localSiblings } = await sortOrderQuery
    .order('sort_order', { ascending: false })
    .limit(1);

  const nextOrder = ((localSiblings?.[0]?.sort_order) || 0) + 1;

  const { data, error } = await supabaseAdmin
    .from('ciro_snippets')
    .insert({
      user_id: userId,
      canvas_id: canvasId,
      parent_id: parentId || null,
      type,
      name: name.trim(),
      icon: icon || null,
      color: color || null,
      session_id: sessionId || null,
      status: 'active',
      pinned: false,
      sort_order: nextOrder,
      metadata: metadata || {},
    })
    .select()
    .single();

  if (error) {
    console.error('[Snippets API] Create error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ item: data }, { status: 201 });
}

// ============================================================================
// PUT — Update item
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, id, updates } = body;

  if (!userId || !id || !updates) {
    return NextResponse.json({ error: 'userId, id, and updates required' }, { status: 400 });
  }

  // Whitelist allowed fields
  const allowed = ['name', 'icon', 'color', 'parent_id', 'pinned', 'status', 'sort_order', 'metadata', 'session_id'];
  const safeFields: Record<string, any> = {};

  for (const key of allowed) {
    // Map camelCase from frontend to snake_case
    const camelMap: Record<string, string> = {
      parentId: 'parent_id',
      sortOrder: 'sort_order',
      sessionId: 'session_id',
    };
    const snakeKey = camelMap[key] || key;

    if (updates[key] !== undefined) {
      safeFields[snakeKey] = updates[key];
    }
    if (updates[snakeKey] !== undefined) {
      safeFields[snakeKey] = updates[snakeKey];
    }
  }

  if (Object.keys(safeFields).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  // Always update updated_at
  safeFields.updated_at = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from('ciro_snippets')
    .update(safeFields)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    console.error('[Snippets API] Update error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ item: data });
}

// ============================================================================
// DELETE — Soft delete (trash) or permanent delete with cascade
// ============================================================================

export async function DELETE(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const id = sp.get('id');
  const permanent = sp.get('permanent') === 'true';

  if (!userId || !id) {
    return NextResponse.json({ error: 'userId and id required' }, { status: 400 });
  }

  if (permanent) {
    // ── Permanent delete with cascade ──

    // 1. Find all descendant items (recursive via parent_id)
    //    Supabase doesn't support recursive CTEs in select,
    //    so we do iterative descent
    const toDelete = new Set<string>([id]);
    let frontier = [id];

    while (frontier.length > 0) {
      const { data: children } = await supabaseAdmin
        .from('ciro_snippets')
        .select('id')
        .eq('user_id', userId)
        .in('parent_id', frontier);

      frontier = [];
      for (const child of (children || [])) {
        if (!toDelete.has(child.id)) {
          toDelete.add(child.id);
          frontier.push(child.id);
        }
      }
    }

    // 2. Delete all descendants + the item itself
    const ids = Array.from(toDelete);
    const { error } = await supabaseAdmin
      .from('ciro_snippets')
      .delete()
      .eq('user_id', userId)
      .in('id', ids);

    if (error) {
      console.error('[Snippets API] Permanent delete error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, deleted: ids.length, permanent: true });
  }

  // ── Soft delete: move to trash ──
  // Also trash all descendants
  const toTrash = new Set<string>([id]);
  let frontier = [id];

  while (frontier.length > 0) {
    const { data: children } = await supabaseAdmin
      .from('ciro_snippets')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'active')
      .in('parent_id', frontier);

    frontier = [];
    for (const child of (children || [])) {
      if (!toTrash.has(child.id)) {
        toTrash.add(child.id);
        frontier.push(child.id);
      }
    }
  }

  const ids = Array.from(toTrash);
  const now = new Date().toISOString();

  const { error } = await supabaseAdmin
    .from('ciro_snippets')
    .update({ status: 'trashed', updated_at: now })
    .eq('user_id', userId)
    .in('id', ids);

  if (error) {
    console.error('[Snippets API] Trash error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, trashed: ids.length });
}