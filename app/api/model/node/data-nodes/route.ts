// app/api/model/node/data-nodes/route.ts
//
// GET  /api/model/node/data-nodes?userId=xxx[&scope=...][&category=...][&tags=...][&search=...][&status=...]
//   → List data nodes with filtering for canvas selection
//
// POST /api/model/node/data-nodes { userId, action, ... }
//   → trigger define / get specific node / batch select / related / stats
//
// Data nodes v2: coherent subgraph fragments of the user's digital twin.
// Each is a selectable unit that can feed a canvas workspace.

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
  const scope = searchParams.get('scope');           // atomic | focused | composite | constellation
  const category = searchParams.get('category');     // type | segment | cluster | relationship | process | pattern | risk | opportunity | anomaly | cross_domain
  const tags = searchParams.get('tags');             // comma-separated
  const search = searchParams.get('search');         // text search in label + description + synthesis
  const minWeight = searchParams.get('minWeight');   // 0-1 threshold
  const source = searchParams.get('source');         // ai | user | hybrid
  const status = searchParams.get('status') || 'active'; // active | deprecated | archived | draft
  const limit = parseInt(searchParams.get('limit') || '50', 10);
  const offset = parseInt(searchParams.get('offset') || '0', 10);

  try {
    let query = supabaseAdmin
      .from('data_nodes')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('status', status)
      .order('weight', { ascending: false })
      .range(offset, offset + limit - 1);

    if (scope) {
      query = query.eq('scope', scope);
    }
    if (category) {
      query = query.eq('category', category);
    }
    if (source) {
      query = query.eq('source', source);
    }
    if (tags) {
      const tagArray = tags.split(',').map(t => t.trim());
      query = query.overlaps('tags', tagArray);
    }
    if (search) {
      query = query.or(`label.ilike.%${search}%,description.ilike.%${search}%,synthesis.ilike.%${search}%`);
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
      // ────────────────────────────────────────────────────────
      // Trigger re-definition
      // ────────────────────────────────────────────────────────
      case 'define':
      case 'refresh': {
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
            { error: `Node is ${node.status} — wait for weave to complete.` },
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

      // ────────────────────────────────────────────────────────
      // Get a specific data node by stable_id (with members)
      // ────────────────────────────────────────────────────────
      case 'get': {
        const { stableId } = body;
        if (!stableId) {
          return NextResponse.json({ error: 'stableId is required' }, { status: 400 });
        }

        const { data: dn, error } = await supabaseAdmin
          .from('data_nodes')
          .select('*')
          .eq('user_id', userId)
          .eq('stable_id', stableId)
          .eq('status', 'active')
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ error: 'Data node not found' }, { status: 404 });
        }
        if (error) throw error;

        // Fetch members
        const { data: members } = await supabaseAdmin
          .from('data_node_members')
          .select('*')
          .eq('data_node_id', dn.id)
          .order('role', { ascending: true })
          .order('weight', { ascending: false });

        // Fetch edges
        const { data: edges } = await supabaseAdmin
          .from('data_node_edges')
          .select('*, source:data_nodes!data_node_edges_source_id_fkey(stable_id, label), target:data_nodes!data_node_edges_target_id_fkey(stable_id, label)')
          .or(`source_id.eq.${dn.id},target_id.eq.${dn.id}`)
          .order('weight', { ascending: false });

        return NextResponse.json({
          dataNode: dn,
          members: members || [],
          edges: edges || [],
        });
      }

      // ────────────────────────────────────────────────────────
      // Batch select: get multiple data nodes by IDs (for canvas)
      // Returns the syntheses + compositions for canvas context
      // ────────────────────────────────────────────────────────
      case 'batch': {
        const { stableIds, ids } = body;
        const idList = stableIds || ids;

        if (!idList || !Array.isArray(idList) || idList.length === 0) {
          return NextResponse.json({ error: 'stableIds or ids array is required' }, { status: 400 });
        }

        // Determine if these are stable_ids or UUIDs
        const isStableId = typeof idList[0] === 'string' && idList[0].startsWith('dn::');

        let query = supabaseAdmin
          .from('data_nodes')
          .select('*')
          .eq('user_id', userId)
          .eq('status', 'active');

        if (isStableId) {
          query = query.in('stable_id', idList);
        } else {
          query = query.in('id', idList);
        }

        const { data, error } = await query;
        if (error) throw error;

        return NextResponse.json({ dataNodes: data || [] });
      }

      // ────────────────────────────────────────────────────────
      // Canvas context: optimized payload for canvas AI
      // Returns ONLY the fields the canvas AI needs
      // ────────────────────────────────────────────────────────
      case 'canvas_context': {
        const { stableIds, ids } = body;
        const idList = stableIds || ids;

        if (!idList || !Array.isArray(idList) || idList.length === 0) {
          return NextResponse.json({ error: 'stableIds or ids array is required' }, { status: 400 });
        }

        const isStableId = typeof idList[0] === 'string' && idList[0].startsWith('dn::');

        let query = supabaseAdmin
          .from('data_nodes')
          .select('stable_id, label, scope, category, synthesis, composition, key_metrics, insights, suggested_actions, weight')
          .eq('user_id', userId)
          .eq('status', 'active')
          .order('weight', { ascending: false });

        if (isStableId) {
          query = query.in('stable_id', idList);
        } else {
          query = query.in('id', idList);
        }

        const { data, error } = await query;
        if (error) throw error;

        return NextResponse.json({
          context: data || [],
          // Pre-built combined synthesis for direct injection into canvas AI
          combinedSynthesis: (data || [])
            .map((d: any) => `[${d.label} (${d.scope}/${d.category})]\n${d.synthesis}`)
            .join('\n\n---\n\n'),
        });
      }

      // ────────────────────────────────────────────────────────
      // Related: get data nodes related to a given node
      // Powers "suggested nodes" in canvas
      // ────────────────────────────────────────────────────────
      case 'related': {
        const { stableId, id, limit: relLimit = 10 } = body;

        if (!stableId && !id) {
          return NextResponse.json({ error: 'stableId or id is required' }, { status: 400 });
        }

        // Find the node first
        let dnQuery = supabaseAdmin
          .from('data_nodes')
          .select('id')
          .eq('user_id', userId)
          .eq('status', 'active');

        if (stableId) {
          dnQuery = dnQuery.eq('stable_id', stableId);
        } else {
          dnQuery = dnQuery.eq('id', id);
        }

        const { data: dnData, error: dnErr } = await dnQuery.single();
        if (dnErr || !dnData) {
          return NextResponse.json({ error: 'Data node not found' }, { status: 404 });
        }

        const dnId = dnData.id;

        // Get edges from this node
        const { data: edges, error: edgeErr } = await supabaseAdmin
          .from('data_node_edges')
          .select('source_id, target_id, relationship, weight, description')
          .or(`source_id.eq.${dnId},target_id.eq.${dnId}`)
          .order('weight', { ascending: false })
          .limit(relLimit);

        if (edgeErr) throw edgeErr;

        // Collect related node IDs
        const relatedIds = new Set<string>();
        for (const edge of (edges || [])) {
          if (edge.source_id !== dnId) relatedIds.add(edge.source_id);
          if (edge.target_id !== dnId) relatedIds.add(edge.target_id);
        }

        if (relatedIds.size === 0) {
          return NextResponse.json({ related: [] });
        }

        // Fetch the related nodes
        const { data: relatedNodes } = await supabaseAdmin
          .from('data_nodes')
          .select('id, stable_id, label, scope, category, description, weight, tags')
          .in('id', [...relatedIds])
          .eq('status', 'active');

        // Merge edge info with node info
        const related = (relatedNodes || []).map((rn: any) => {
          const edge = (edges || []).find(
            (e: any) => e.source_id === rn.id || e.target_id === rn.id
          );
          return {
            ...rn,
            relationship: edge?.relationship || 'unknown',
            relationshipWeight: edge?.weight || 0,
            relationshipDescription: edge?.description || '',
          };
        });

        return NextResponse.json({ related });
      }

      // ────────────────────────────────────────────────────────
      // Members: find data nodes containing a specific object/type
      // "Which data nodes contain this object?"
      // ────────────────────────────────────────────────────────
      case 'containing': {
        const { memberId, memberType } = body;

        if (!memberId) {
          return NextResponse.json({ error: 'memberId is required' }, { status: 400 });
        }

        let memberQuery = supabaseAdmin
          .from('data_node_members')
          .select('data_node_id, role, weight, member_type, member_label')
          .eq('member_id', memberId);

        if (memberType) {
          memberQuery = memberQuery.eq('member_type', memberType);
        }

        const { data: memberRows, error: memErr } = await memberQuery;
        if (memErr) throw memErr;

        if (!memberRows || memberRows.length === 0) {
          return NextResponse.json({ dataNodes: [] });
        }

        const dnIds = [...new Set(memberRows.map((m: any) => m.data_node_id))];

        const { data: dns } = await supabaseAdmin
          .from('data_nodes')
          .select('id, stable_id, label, scope, category, description, weight, tags')
          .in('id', dnIds)
          .eq('user_id', userId)
          .eq('status', 'active')
          .order('weight', { ascending: false });

        // Merge role info
        const dataNodes = (dns || []).map((dn: any) => {
          const membership = memberRows.find((m: any) => m.data_node_id === dn.id);
          return {
            ...dn,
            memberRole: membership?.role || 'contextual',
            memberWeight: membership?.weight || 0,
          };
        });

        return NextResponse.json({ dataNodes });
      }

      // ────────────────────────────────────────────────────────
      // Pin/unpin a data node (prevents auto-deprecation)
      // ────────────────────────────────────────────────────────
      case 'pin':
      case 'unpin': {
        const { stableId, id } = body;

        if (!stableId && !id) {
          return NextResponse.json({ error: 'stableId or id is required' }, { status: 400 });
        }

        const pinned = action === 'pin';

        let updateQuery = supabaseAdmin
          .from('data_nodes')
          .update({ pinned })
          .eq('user_id', userId);

        if (stableId) {
          updateQuery = updateQuery.eq('stable_id', stableId);
        } else {
          updateQuery = updateQuery.eq('id', id);
        }

        const { error } = await updateQuery;
        if (error) throw error;

        return NextResponse.json({ success: true, pinned });
      }

      // ────────────────────────────────────────────────────────
      // Archive/restore a data node
      // ────────────────────────────────────────────────────────
      case 'archive':
      case 'restore': {
        const { stableId, id } = body;

        if (!stableId && !id) {
          return NextResponse.json({ error: 'stableId or id is required' }, { status: 400 });
        }

        const newStatus = action === 'archive' ? 'archived' : 'active';

        let updateQuery = supabaseAdmin
          .from('data_nodes')
          .update({ status: newStatus })
          .eq('user_id', userId);

        if (stableId) {
          updateQuery = updateQuery.eq('stable_id', stableId);
        } else {
          updateQuery = updateQuery.eq('id', id);
        }

        const { error } = await updateQuery;
        if (error) throw error;

        return NextResponse.json({ success: true, status: newStatus });
      }

      // ────────────────────────────────────────────────────────
      // Summary stats
      // ────────────────────────────────────────────────────────
      case 'stats': {
        const { data, error } = await supabaseAdmin
          .from('data_nodes')
          .select('scope, category, source, status, weight')
          .eq('user_id', userId);

        if (error) throw error;

        const nodes = data || [];
        const active = nodes.filter((n: any) => n.status === 'active');

        const byScope: Record<string, number> = {};
        const byCategory: Record<string, number> = {};
        const bySource: Record<string, number> = {};

        for (const n of active) {
          byScope[n.scope] = (byScope[n.scope] || 0) + 1;
          byCategory[n.category] = (byCategory[n.category] || 0) + 1;
          bySource[n.source] = (bySource[n.source] || 0) + 1;
        }

        // Edge count
        const { count: edgeCount } = await supabaseAdmin
          .from('data_node_edges')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId);

        return NextResponse.json({
          total: nodes.length,
          active: active.length,
          deprecated: nodes.filter((n: any) => n.status === 'deprecated').length,
          archived: nodes.filter((n: any) => n.status === 'archived').length,
          byScope,
          byCategory,
          bySource,
          edges: edgeCount || 0,
          avgWeight: active.length > 0
            ? Math.round((active.reduce((s: number, n: any) => s + n.weight, 0) / active.length) * 100) / 100
            : 0,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: define, refresh, get, batch, canvas_context, related, containing, pin, unpin, archive, restore, stats` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[data-nodes] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}