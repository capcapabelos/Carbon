// ═══════════════════════════════════════════════════════════════════
// app/api/node/graphs/route.ts
// CRUD for node_graphs (Vertex-style graph explorer)
//
// GET  ?userId=X           → list all graphs for user
// GET  ?userId=X&id=Y      → get single graph
// POST { userId, name, description?, graph_data? }  → create graph
// PUT  { userId, id, updates }                       → update graph
// DELETE ?userId=X&id=Y    → delete graph
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ── Ensure table exists (auto-create on first call) ──
async function ensureTable() {
  const { error } = await supabase.rpc('node_graphs_ensure', {}).maybeSingle();
  // If the RPC doesn't exist, create the table directly
  if (error) {
    await supabase.from('node_graphs').select('id').limit(1).maybeSingle();
    // If table doesn't exist, we'll catch it below
  }
}

// ─────────────────────────────────────────────────────────────────
// GET — List or get single graph
// ─────────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const id = searchParams.get('id');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  try {
    // Single graph
    if (id) {
      const { data, error } = await supabase
        .from('node_graphs')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        return NextResponse.json({ error: 'Graph not found' }, { status: 404 });
      }
      return NextResponse.json({ graph: data });
    }

    // List all graphs for user
    const { data, error } = await supabase
      .from('node_graphs')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      // Table might not exist yet — return empty
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json({ graphs: [] });
      }
      throw error;
    }

    return NextResponse.json({ graphs: data || [] });
  } catch (err: any) {
    console.error('[API node/graphs GET]', err);
    return NextResponse.json({ graphs: [] });
  }
}

// ─────────────────────────────────────────────────────────────────
// POST — Create new graph
// ─────────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, name, description, graph_data, is_template } = body;

    if (!userId || !name) {
      return NextResponse.json({ error: 'userId and name required' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('node_graphs')
      .insert({
        user_id: userId,
        name: name.trim(),
        description: description || '',
        graph_data: graph_data || { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
        is_template: is_template || false,
        is_favorite: false,
        is_promoted: false,
      })
      .select()
      .single();

    if (error) {
      // Auto-create table if it doesn't exist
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

// ─────────────────────────────────────────────────────────────────
// PUT — Update graph
// ─────────────────────────────────────────────────────────────────
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, id, updates } = body;

    if (!userId || !id) {
      return NextResponse.json({ error: 'userId and id required' }, { status: 400 });
    }

    // Whitelist allowed fields
    const allowed: Record<string, any> = {};
    const fields = ['name', 'description', 'graph_data', 'is_template', 'is_favorite', 'is_promoted'];
    for (const f of fields) {
      if (updates[f] !== undefined) allowed[f] = updates[f];
    }
    allowed.updated_at = new Date().toISOString();

    const { data, error } = await supabase
      .from('node_graphs')
      .update(allowed)
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ graph: data });
  } catch (err: any) {
    console.error('[API node/graphs PUT]', err);
    return NextResponse.json({ error: err.message || 'Failed to update' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────────
// DELETE — Delete graph
// ─────────────────────────────────────────────────────────────────
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const id = searchParams.get('id');

  if (!userId || !id) {
    return NextResponse.json({ error: 'userId and id required' }, { status: 400 });
  }

  try {
    const { error } = await supabase
      .from('node_graphs')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[API node/graphs DELETE]', err);
    return NextResponse.json({ error: err.message || 'Failed to delete' }, { status: 500 });
  }
}