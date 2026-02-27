// app/api/canvas-workflows/context/route.ts
// ═══════════════════════════════════════════════════════════════════
// Canvas Context API v3.0 — Organism-Powered Intelligence
// ═══════════════════════════════════════════════════════════════════
//
// v3.0: The AI no longer reads a static document. It receives a LIVE
// intelligence field computed from the canvas organism's graph.
//
// buildLiveContext() traverses :CANVAS_SCOPE edges and assembles
// a CanvasIntelligence object — 5 layers of structured awareness
// computed on every call, never cached.
//
// ACTIONS:
//
//   GET  ?workflowId=xxx&userId=xxx
//     → Quick check: does this canvas have a live organism?
//
//   POST { userId, action, ... }
//     → save          — bind a lens to this canvas (persists to Supabase)
//     → clear         — remove lens binding
//     → get_context   — LIVE intelligence from canvas organism graph
//     → get_rendered  — AI prompt-ready text format
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { buildLiveContext, renderForAI } from '@/lib/neo4j/canvas-intelligence';
import { findCanvasByWorkflow } from '@/lib/neo4j/canvas-graph';

export const dynamic = 'force-dynamic';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// ── GET: Quick status check ──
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

    // Check for live canvas organism
    const canvas = await findCanvasByWorkflow(userId, workflowId);

    // Also check Supabase for lens binding (backward compat)
    const { data: workflow } = await supabaseAdmin
      .from('canvas_workflows')
      .select('id, meta')
      .eq('id', workflowId)
      .eq('user_id', userId)
      .single();

    const meta = (workflow?.meta || {}) as Record<string, any>;
    const lens = meta.lens || null;

    const response = NextResponse.json({
      success: true,
      workflowId,
      // Organism status
      hasOrganism: !!canvas,
      canvasId: canvas?.canvasId || null,
      canvasStatus: canvas?.status || null,
      // Legacy lens binding
      hasLens: !!lens?.lensId || !!canvas,
      lens: lens ? {
        lensId: lens.lensId,
        name: lens.name,
        depth: lens.depth,
        purpose: lens.purpose,
        boundAt: lens.boundAt,
      } : null,
    });

    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (err: any) {
    console.error('[GET /api/canvas-workflows/context] Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// ── POST: Context operations ──
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, action } = body;

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'userId is required' },
        { status: 400 },
      );
    }

    switch (action) {
      // ══════════════════════════════════════════════════════════
      // SAVE — Bind lens to canvas (Supabase persistence)
      // ══════════════════════════════════════════════════════════
      case 'save': {
        const { workflowId, lensId, lensProjection } = body;

        if (!workflowId || !lensId) {
          return NextResponse.json(
            { success: false, error: 'workflowId and lensId are required' },
            { status: 400 },
          );
        }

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
        const projection = lensProjection || {};
        const focusTypes = (projection.focus || []).map((t: any) => ({
          id: t.id, name: t.name, healthScore: t.healthScore, role: t.role,
        }));
        const contextTypes = (projection.context || []).map((t: any) => ({
          id: t.id, name: t.name, healthScore: t.healthScore, role: t.role,
        }));

        const lensData = {
          lensId,
          name: projection.name || 'Lens',
          depth: projection.depth || 'connected',
          purpose: projection.purpose || '',
          metrics: projection.metrics || null,
          focusTypes,
          contextTypes,
          boundAt: new Date().toISOString(),
        };

        const updatedMeta = { ...currentMeta, lens: lensData, context: undefined };

        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: updatedMeta })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        return NextResponse.json({
          success: true, lensId,
          typeCount: focusTypes.length + contextTypes.length,
          message: `Canvas bound to lens "${lensData.name}"`,
        });
      }

      // ══════════════════════════════════════════════════════════
      // CLEAR — Remove lens binding
      // ══════════════════════════════════════════════════════════
      case 'clear': {
        const { workflowId } = body;
        if (!workflowId) {
          return NextResponse.json(
            { success: false, error: 'workflowId is required' },
            { status: 400 },
          );
        }

        const { data: workflow } = await supabaseAdmin
          .from('canvas_workflows')
          .select('id, meta')
          .eq('id', workflowId)
          .eq('user_id', userId)
          .single();

        if (!workflow) {
          return NextResponse.json(
            { success: false, error: 'Workflow not found' },
            { status: 404 },
          );
        }

        const currentMeta = (workflow.meta || {}) as Record<string, any>;
        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: { ...currentMeta, lens: null } })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        return NextResponse.json({ success: true, message: 'Lens binding cleared' });
      }

      // ══════════════════════════════════════════════════════════
      // GET_CONTEXT — LIVE intelligence from canvas organism
      // ══════════════════════════════════════════════════════════
      //
      // This is the core API that the AI consumes.
      // It does NOT read a cached document — it traverses the
      // live graph via :CANVAS_SCOPE edges and builds a fresh
      // CanvasIntelligence object on every call.
      //
      case 'get_context': {
        const { workflowId, canvasId: providedCanvasId } = body;

        // Resolve canvasId
        let canvasId = providedCanvasId;
        if (!canvasId && workflowId) {
          const found = await findCanvasByWorkflow(userId, workflowId);
          canvasId = found?.canvasId;
        }

        if (!canvasId) {
          return NextResponse.json({
            success: true,
            hasOrganism: false,
            context: null,
            rendered: null,
            message: 'No canvas organism found. Activate a lens to create one.',
          });
        }

        // Build LIVE intelligence
        const intelligence = await buildLiveContext(userId, canvasId);

        if (!intelligence) {
          return NextResponse.json({
            success: true,
            hasOrganism: false,
            context: null,
            rendered: null,
            message: `Canvas ${canvasId} not found in graph.`,
          });
        }

        return NextResponse.json({
          success: true,
          hasOrganism: true,
          canvasId,
          context: intelligence,
          computeMs: intelligence.computeMs,
        });
      }

      // ══════════════════════════════════════════════════════════
      // GET_RENDERED — AI prompt-ready text format
      // ══════════════════════════════════════════════════════════
      //
      // Same live query, but returns a structured text block
      // optimized for injection into the AI system prompt.
      //
      case 'get_rendered': {
        const { workflowId, canvasId: providedCanvasId } = body;

        let canvasId = providedCanvasId;
        if (!canvasId && workflowId) {
          const found = await findCanvasByWorkflow(userId, workflowId);
          canvasId = found?.canvasId;
        }

        if (!canvasId) {
          return NextResponse.json({
            success: true,
            hasOrganism: false,
            rendered: null,
          });
        }

        const intelligence = await buildLiveContext(userId, canvasId);
        if (!intelligence) {
          return NextResponse.json({
            success: true,
            hasOrganism: false,
            rendered: null,
          });
        }

        const rendered = renderForAI(intelligence);

        return NextResponse.json({
          success: true,
          hasOrganism: true,
          canvasId,
          rendered,
          computeMs: intelligence.computeMs,
          // Also include the narrative sections separately
          narrative: intelligence.narrative,
          pulse: {
            health: intelligence.pulse.health,
            momentum: intelligence.pulse.momentum,
            driftScore: intelligence.pulse.driftScore,
            driftEvents: intelligence.pulse.driftEvents,
          },
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: ${action}. Valid: save, clear, get_context, get_rendered` },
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