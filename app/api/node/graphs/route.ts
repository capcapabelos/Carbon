// app/api/node/graphs/route.ts
/**
 * CRUD for node_graphs — the ReactFlow canvas persistence for the
 * Node / data-lineage tab (NOT the same paradigm as the `graphs`
 * satellite of project_files). Each graph stores its full ReactFlow
 * state (nodes, edges, viewport) in a JSONB column.
 *
 *   GET    /api/node/graphs              — list every graph in the workspace
 *   GET    /api/node/graphs?id=X         — fetch a single graph
 *   POST   /api/node/graphs              — body: { name, description?, graph_data?, is_template? }
 *   PUT    /api/node/graphs              — body: { id, updates: { name?, description?, graph_data?, is_template?, is_favorite?, is_promoted? } }
 *   DELETE /api/node/graphs?id=X         — delete a graph
 *
 * Tenancy is enforced by Postgres RLS via `node_graphs.workspace_id`
 * (migrated in 20260429/30). The caller's identity is resolved from
 * the Clerk session through `requirePermission`; nothing is read from
 * body/query for auth purposes.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ── GET — list or single ─────────────────────────────────────────

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const id = req.nextUrl.searchParams.get('id');
  const containsObject = req.nextUrl.searchParams.get('containsObject');

  try {
    if (id) {
      const { data, error } = await supabaseRLS
        .from('node_graphs')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      if (!data) return NextResponse.json({ error: 'Graph not found' }, { status: 404 });
      return NextResponse.json({ graph: data });
    }

    // ── Find graphs whose canvas contains a given object as a node ──
    // Used by the object detail "new link" shortcut to reopen the canvas
    // where an object's relationships were authored, most-recent first.
    if (containsObject) {
      const { data, error } = await supabaseRLS
        .from('node_graphs')
        .select('id, name, graph_data, updated_at')
        .order('updated_at', { ascending: false })
        .limit(300);
      if (error) {
        if (error.code === '42P01' || error.message?.includes('does not exist')) return NextResponse.json({ graphs: [] });
        throw error;
      }
      const graphs = (data || [])
        .filter((g: any) => Array.isArray(g.graph_data?.nodes) && g.graph_data.nodes.some((n: any) => n?.objectId === containsObject))
        .map((g: any) => ({ id: g.id, name: g.name }));
      return NextResponse.json({ graphs });
    }

    const { data, error } = await supabaseRLS
      .from('node_graphs')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) {
      // Table may not exist on a very fresh instance — return empty.
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json({ graphs: [] });
      }
      throw error;
    }

    return NextResponse.json({ graphs: data ?? [] });
  } catch (err: any) {
    console.error('[API node/graphs GET]', err);
    return NextResponse.json({ graphs: [] });
  }
}

// ── POST — create ────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  try {
    const body = await req.json();
    const { name, description, graph_data, is_template } = body;

    if (!name) {
      return NextResponse.json({ error: 'name required' }, { status: 400 });
    }

    const { data, error } = await supabaseRLS
      .from('node_graphs')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        name: String(name).trim(),
        description: description || '',
        graph_data: graph_data || { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
        is_template: is_template || false,
        is_favorite: false,
        is_promoted: false,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json(
          { error: 'Table node_graphs does not exist. Run the migration first.' },
          { status: 500 },
        );
      }
      throw error;
    }

    return NextResponse.json({ graph: data }, { status: 201 });
  } catch (err: any) {
    console.error('[API node/graphs POST]', err);
    return NextResponse.json({ error: err.message || 'Failed to create' }, { status: 500 });
  }
}

// ── PUT — update ─────────────────────────────────────────────────

export async function PUT(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const body = await req.json();
    const { id, updates } = body;

    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

    // Whitelist editable fields — identity + ownership cols stay off limits.
    const allowed: Record<string, any> = {};
    for (const f of ['name', 'description', 'graph_data', 'is_template', 'is_favorite', 'is_promoted']) {
      if (updates?.[f] !== undefined) allowed[f] = updates[f];
    }
    allowed.updated_at = new Date().toISOString();

    const { data, error } = await supabaseRLS
      .from('node_graphs')
      .update(allowed)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return NextResponse.json({ graph: data });
  } catch (err: any) {
    console.error('[API node/graphs PUT]', err);
    return NextResponse.json({ error: err.message || 'Failed to update' }, { status: 500 });
  }
}

// ── DELETE ───────────────────────────────────────────────────────

export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  try {
    const { error } = await supabaseRLS.from('node_graphs').delete().eq('id', id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[API node/graphs DELETE]', err);
    return NextResponse.json({ error: err.message || 'Failed to delete' }, { status: 500 });
  }
}
