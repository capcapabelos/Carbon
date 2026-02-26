// app/api/model/node/data-nodes/route.ts
//
// GET  /api/model/node/data-nodes?userId=xxx[&type=...][&category=...][&tags=...][&search=...]
//   → List data nodes with filtering for canvas selection
//
// POST /api/model/node/data-nodes { userId, action, ... }
//   → trigger define / get specific node / batch select
//
// Data nodes are defined, user-facing fragments cut from the raw
// neural graph by the datanodeworker.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueDataNodeJob } from '@/lib/workers/datanodeworker';

// ── GET: List & filter data nodes ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  // Filters
  const nodeType = searchParams.get('type');        // primary | semantic | cross_domain
  const category = searchParams.get('category');     // object_type | segment | pattern | ...
  const tags = searchParams.get('tags');             // comma-separated
  const search = searchParams.get('search');         // text search in label + description
  const minWeight = searchParams.get('minWeight');   // 0-1 threshold
  const limit = parseInt(searchParams.get('limit') || '50', 10);
  const offset = parseInt(searchParams.get('offset') || '0', 10);

  try {
    let query = supabaseAdmin
      .from('data_nodes')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('weight', { ascending: false })
      .range(offset, offset + limit - 1);

    if (nodeType) {
      query = query.eq('node_type', nodeType);
    }
    if (category) {
      query = query.eq('category', category);
    }
    if (tags) {
      // Filter by any matching tag using overlap operator
      const tagArray = tags.split(',').map(t => t.trim());
      query = query.overlaps('tags', tagArray);
    }
    if (search) {
      query = query.or(`label.ilike.%${search}%,description.ilike.%${search}%`);
    }
    if (minWeight) {
      query = query.gte('weight', parseFloat(minWeight));
    }

    const { data, error, count } = await query;

    if (error) throw error;

    return NextResponse.json({
      dataNodes: data || [],
      total: count || 0,
      limit,
      offset,
    });
  } catch (err: any) {
    console.error('[data-nodes] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── POST: Actions ──
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, action } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    switch (action) {
      // ── Trigger re-definition ──
      case 'define':
      case 'refresh': {
        // Find the user's node first
        const { data: node, error: nodeErr } = await supabaseAdmin
          .from('node')
          .select('id, status, generation')
          .eq('user_id', userId)
          .single();

        if (nodeErr || !node) {
          return NextResponse.json(
            { error: 'No neural graph found. Run node weave first.' },
            { status: 404 },
          );
        }

        if (node.status !== 'ready') {
          return NextResponse.json(
            { error: `Node is ${node.status} — wait for weave to complete before defining data nodes.` },
            { status: 409 },
          );
        }

        const jobId = await enqueueDataNodeJob({
          userId,
          nodeId: node.id,
          triggerType: 'manual',
        });

        return NextResponse.json({ success: true, jobId, message: 'Data node definition enqueued' });
      }

      // ── Get a specific data node by stable_id ──
      case 'get': {
        const { stableId } = body;
        if (!stableId) {
          return NextResponse.json({ error: 'stableId is required' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
          .from('data_nodes')
          .select('*')
          .eq('user_id', userId)
          .eq('stable_id', stableId)
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ error: 'Data node not found' }, { status: 404 });
        }
        if (error) throw error;

        return NextResponse.json({ dataNode: data });
      }

      // ── Get multiple data nodes by IDs (for canvas batch select) ──
      case 'batch': {
        const { stableIds } = body;
        if (!stableIds || !Array.isArray(stableIds) || stableIds.length === 0) {
          return NextResponse.json({ error: 'stableIds array is required' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
          .from('data_nodes')
          .select('*')
          .eq('user_id', userId)
          .in('stable_id', stableIds);

        if (error) throw error;

        return NextResponse.json({ dataNodes: data || [] });
      }

      // ── Get composable suggestions for a node ──
      case 'composable': {
        const { stableId } = body;
        if (!stableId) {
          return NextResponse.json({ error: 'stableId is required' }, { status: 400 });
        }

        // First get the node to read its composable_with
        const { data: node, error: nodeErr } = await supabaseAdmin
          .from('data_nodes')
          .select('composable_with')
          .eq('user_id', userId)
          .eq('stable_id', stableId)
          .single();

        if (nodeErr || !node) {
          return NextResponse.json({ error: 'Data node not found' }, { status: 404 });
        }

        const composableIds = node.composable_with || [];
        if (composableIds.length === 0) {
          return NextResponse.json({ suggestions: [] });
        }

        // Fetch the suggested nodes
        const { data: suggestions, error: sugErr } = await supabaseAdmin
          .from('data_nodes')
          .select('*')
          .eq('user_id', userId)
          .in('stable_id', composableIds);

        if (sugErr) throw sugErr;

        return NextResponse.json({ suggestions: suggestions || [] });
      }

      // ── Summary stats ──
      case 'stats': {
        const { data, error } = await supabaseAdmin
          .from('data_nodes')
          .select('node_type, category', { count: 'exact' })
          .eq('user_id', userId);

        if (error) throw error;

        const nodes = data || [];
        const byType: Record<string, number> = {};
        const byCategory: Record<string, number> = {};

        for (const n of nodes) {
          byType[n.node_type] = (byType[n.node_type] || 0) + 1;
          byCategory[n.category] = (byCategory[n.category] || 0) + 1;
        }

        return NextResponse.json({
          total: nodes.length,
          byType,
          byCategory,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: define, refresh, get, batch, composable, stats` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[data-nodes] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}