// app/api/canvas-workflows/context/route.ts
//
// Canvas Context API — Manages data node selection per canvas instance.
//
// GET  ?workflowId=xxx&userId=xxx
//   → Returns available data nodes + current selection for this workflow
//
// POST { workflowId, userId, selectedDataNodeIds, action }
//   → action: 'save' — saves selected data nodes for this workflow
//   → action: 'dismiss' — marks onboarding as consumed (no nodes selected)
//   → action: 'get_context' — returns combined synthesis for selected nodes
//
// The context_data_nodes field is stored in canvas_workflows.meta.context

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// ── GET: Load available data nodes + current selection ──
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const workflowId = searchParams.get('workflowId');
    const userId = searchParams.get('userId') || request.headers.get('X-User-Id');

    if (!workflowId || !userId) {
      return NextResponse.json(
        { success: false, error: 'workflowId and userId are required' },
        { status: 400 },
      );
    }

    // 1. Get workflow meta (current context selection)
    const { data: workflow, error: wfErr } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, meta')
      .eq('id', workflowId)
      .eq('user_id', userId)
      .single();

    if (wfErr || !workflow) {
      return NextResponse.json(
        { success: false, error: 'Workflow not found' },
        { status: 404 },
      );
    }

    const meta = (workflow.meta || {}) as Record<string, any>;
    const contextMeta = meta.context || {};
    const selectedStableIds: string[] = contextMeta.selectedDataNodeIds || [];
    const onboardingConsumed: boolean = contextMeta.onboardingConsumed || false;

    // 2. Get all active data nodes for this user
    const { data: allNodes, error: nodesErr } = await supabaseAdmin
      .from('data_nodes')
      .select(
        'id, stable_id, label, description, scope, category, synthesis, ' +
        'composition, insights, suggested_actions, key_metrics, ' +
        'member_count, type_count, coherence, context_density, weight, ' +
        'tags, source, pinned, status',
      )
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('weight', { ascending: false });

    if (nodesErr) {
      return NextResponse.json(
        { success: false, error: nodesErr.message },
        { status: 500 },
      );
    }

    const dataNodes = allNodes || [];

    // 3. Get edges between data nodes (for graph display)
    // We need the node_id first
    const { data: nodeRow } = await supabaseAdmin
      .from('node')
      .select('id')
      .eq('user_id', userId)
      .single();

    let edges: any[] = [];
    if (nodeRow) {
      const { data: edgeRows } = await supabaseAdmin
        .from('data_node_edges')
        .select(`
          id, relationship, weight, overlap_pct, description,
          source:data_nodes!data_node_edges_source_id_fkey(stable_id, label),
          target:data_nodes!data_node_edges_target_id_fkey(stable_id, label)
        `)
        .eq('node_id', nodeRow.id)
        .order('weight', { ascending: false })
        .limit(200);

      edges = (edgeRows || []).map((e: any) => ({
        id: e.id,
        source_stable_id: e.source?.stable_id || '',
        target_stable_id: e.target?.stable_id || '',
        source_label: e.source?.label || '',
        target_label: e.target?.label || '',
        relationship: e.relationship,
        weight: e.weight,
        description: e.description,
      }));
    }

    // 4. Mark which nodes are selected
    const selectedSet = new Set(selectedStableIds);
    const enrichedNodes = dataNodes.map((dn: any) => ({
      ...dn,
      isSelected: selectedSet.has(dn.stable_id),
    }));

    // 5. Group by scope for easier UI rendering
    const byScope: Record<string, any[]> = {
      constellation: [],
      composite: [],
      focused: [],
      atomic: [],
    };
    for (const dn of enrichedNodes) {
      if (byScope[dn.scope]) byScope[dn.scope].push(dn);
      else byScope.focused.push(dn);
    }

    return NextResponse.json({
      success: true,
      workflowId,
      onboardingConsumed,
      selectedDataNodeIds: selectedStableIds,
      dataNodes: enrichedNodes,
      edges,
      byScope,
      stats: {
        total: dataNodes.length,
        selected: selectedStableIds.length,
        byScope: Object.fromEntries(
          Object.entries(byScope).map(([k, v]) => [k, v.length]),
        ),
        byCategory: dataNodes.reduce((acc: Record<string, number>, dn: any) => {
          acc[dn.category] = (acc[dn.category] || 0) + 1;
          return acc;
        }, {}),
      },
    });
  } catch (err: any) {
    console.error('[GET /api/canvas-workflows/context] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 },
    );
  }
}

// ── POST: Save context selection / dismiss onboarding / get context ──
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { workflowId, userId, action } = body;

    if (!workflowId || !userId) {
      return NextResponse.json(
        { success: false, error: 'workflowId and userId are required' },
        { status: 400 },
      );
    }

    // Fetch current workflow
    const { data: workflow, error: wfErr } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, meta')
      .eq('id', workflowId)
      .eq('user_id', userId)
      .single();

    if (wfErr || !workflow) {
      return NextResponse.json(
        { success: false, error: 'Workflow not found' },
        { status: 404 },
      );
    }

    const currentMeta = (workflow.meta || {}) as Record<string, any>;

    switch (action) {
      // ────────────────────────────────────────────────
      // Save selected data nodes
      // ────────────────────────────────────────────────
      case 'save': {
        const { selectedDataNodeIds } = body;

        if (!Array.isArray(selectedDataNodeIds)) {
          return NextResponse.json(
            { success: false, error: 'selectedDataNodeIds must be an array' },
            { status: 400 },
          );
        }

        const updatedMeta = {
          ...currentMeta,
          context: {
            ...currentMeta.context,
            selectedDataNodeIds,
            onboardingConsumed: true,
            lastUpdated: new Date().toISOString(),
          },
        };

        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: updatedMeta })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        // Fetch the syntheses for the selected nodes (to cache in meta)
        if (selectedDataNodeIds.length > 0) {
          const { data: selectedNodes } = await supabaseAdmin
            .from('data_nodes')
            .select('stable_id, label, scope, category, synthesis, key_metrics')
            .eq('user_id', userId)
            .eq('status', 'active')
            .in('stable_id', selectedDataNodeIds);

          // Also store a snapshot of the combined synthesis in meta
          const combinedSynthesis = (selectedNodes || [])
            .map((n: any) => `[${n.label} (${n.scope}/${n.category})]\n${n.synthesis}`)
            .join('\n\n---\n\n');

          const metaWithSynthesis = {
            ...updatedMeta,
            context: {
              ...updatedMeta.context,
              combinedSynthesis,
              selectedNodeSnapshots: (selectedNodes || []).map((n: any) => ({
                stable_id: n.stable_id,
                label: n.label,
                scope: n.scope,
                category: n.category,
              })),
            },
          };

          await supabaseAdmin
            .from('canvas_workflows')
            .update({ meta: metaWithSynthesis })
            .eq('id', workflowId)
            .eq('user_id', userId);
        }

        return NextResponse.json({
          success: true,
          selectedCount: selectedDataNodeIds.length,
          message: `Context updated with ${selectedDataNodeIds.length} data node(s)`,
        });
      }

      // ────────────────────────────────────────────────
      // Dismiss onboarding without selecting
      // ────────────────────────────────────────────────
      case 'dismiss': {
        const updatedMeta = {
          ...currentMeta,
          context: {
            ...currentMeta.context,
            onboardingConsumed: true,
            dismissedAt: new Date().toISOString(),
          },
        };

        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: updatedMeta })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        return NextResponse.json({
          success: true,
          message: 'Onboarding dismissed',
        });
      }

      // ────────────────────────────────────────────────
      // Get combined synthesis for AI canvas context
      // ────────────────────────────────────────────────
      case 'get_context': {
        const contextMeta = currentMeta.context || {};
        const selectedIds: string[] = contextMeta.selectedDataNodeIds || [];

        if (selectedIds.length === 0) {
          return NextResponse.json({
            success: true,
            context: [],
            combinedSynthesis: '',
            message: 'No data nodes selected for this canvas',
          });
        }

        const { data: selectedNodes, error: selErr } = await supabaseAdmin
          .from('data_nodes')
          .select('stable_id, label, scope, category, synthesis, composition, key_metrics, insights, suggested_actions, weight')
          .eq('user_id', userId)
          .eq('status', 'active')
          .in('stable_id', selectedIds)
          .order('weight', { ascending: false });

        if (selErr) throw selErr;

        const combinedSynthesis = (selectedNodes || [])
          .map((n: any) => `[${n.label} (${n.scope}/${n.category})]\n${n.synthesis}`)
          .join('\n\n---\n\n');

        return NextResponse.json({
          success: true,
          context: selectedNodes || [],
          combinedSynthesis,
          nodeCount: (selectedNodes || []).length,
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: ${action}. Valid: save, dismiss, get_context` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[POST /api/canvas-workflows/context] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 },
    );
  }
}