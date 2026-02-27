// app/api/canvas-workflows/context/route.ts
// ═══════════════════════════════════════════════════════════════════
// Canvas Context API v2.0 — Lens-Powered
//
// Each canvas instance is powered by a Lens projection from the
// digital twin (Neo4j). This API persists the lens binding and
// provides context for AI operations within the canvas.
//
// GET  ?workflowId=xxx&userId=xxx
//   → Returns the active lens context for this canvas instance
//
// POST { workflowId, userId, action, ... }
//   → action: 'save'      — bind a lens to this canvas
//   → action: 'clear'     — remove lens binding
//   → action: 'get_context' — returns AI-ready context from the lens
//
// Stored in: canvas_workflows.meta.lens
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// ── GET: Load active lens context for this canvas ──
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
    const lens = meta.lens || null;

    return NextResponse.json({
      success: true,
      workflowId,
      hasLens: !!lens?.lensId,
      lens: lens
        ? {
            lensId: lens.lensId,
            name: lens.name,
            depth: lens.depth,
            purpose: lens.purpose,
            metrics: lens.metrics || null,
            narrative: lens.narrative || null,
            focusTypes: lens.focusTypes || [],
            boundAt: lens.boundAt,
          }
        : null,
    });
  } catch (err: any) {
    console.error('[GET /api/canvas-workflows/context] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message },
      { status: 500 },
    );
  }
}

// ── POST: Save / clear / get context ──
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
      // Save lens binding to this canvas
      // ────────────────────────────────────────────────
      case 'save': {
        const { lensId, lensProjection } = body;

        if (!lensId) {
          return NextResponse.json(
            { success: false, error: 'lensId is required' },
            { status: 400 },
          );
        }

        // Extract a lightweight snapshot from the projection
        const projection = lensProjection || {};
        const focusTypes = (projection.focus || []).map((t: any) => ({
          id: t.id,
          name: t.name,
          healthScore: t.healthScore,
          role: t.role,
        }));
        const contextTypes = (projection.context || []).map((t: any) => ({
          id: t.id,
          name: t.name,
          healthScore: t.healthScore,
          role: t.role,
        }));

        const lensData = {
          lensId,
          name: projection.name || 'Lens',
          depth: projection.depth || 'connected',
          purpose: projection.purpose || '',
          metrics: projection.metrics || null,
          narrative: projection.narrative || null,
          focusTypes,
          contextTypes,
          boundAt: new Date().toISOString(),
        };

        const updatedMeta = {
          ...currentMeta,
          lens: lensData,
          // Remove old data_nodes context if it exists
          context: undefined,
        };

        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: updatedMeta })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        return NextResponse.json({
          success: true,
          lensId,
          typeCount: focusTypes.length + contextTypes.length,
          message: `Canvas bound to lens "${lensData.name}"`,
        });
      }

      // ────────────────────────────────────────────────
      // Clear lens binding
      // ────────────────────────────────────────────────
      case 'clear': {
        const updatedMeta = {
          ...currentMeta,
          lens: null,
        };

        const { error: updateErr } = await supabaseAdmin
          .from('canvas_workflows')
          .update({ meta: updatedMeta })
          .eq('id', workflowId)
          .eq('user_id', userId);

        if (updateErr) throw updateErr;

        return NextResponse.json({
          success: true,
          message: 'Lens binding cleared',
        });
      }

      // ────────────────────────────────────────────────
      // Get AI-ready context from the bound lens
      // ────────────────────────────────────────────────
      case 'get_context': {
        const lens = currentMeta.lens;

        if (!lens?.lensId) {
          return NextResponse.json({
            success: true,
            hasLens: false,
            context: null,
            message: 'No lens bound to this canvas',
          });
        }

        // Build AI-consumable context from the stored snapshot
        const focusNames = (lens.focusTypes || []).map((t: any) => t.name);
        const contextNames = (lens.contextTypes || []).map((t: any) => `${t.name} (${t.role})`);
        const metrics = lens.metrics || {};

        const aiContext = {
          lensId: lens.lensId,
          lensName: lens.name,
          depth: lens.depth,
          purpose: lens.purpose,
          focusTypes: focusNames,
          contextTypes: contextNames,
          metrics: {
            totalTypes: metrics.totalTypes || 0,
            totalObjects: metrics.totalObjects || 0,
            avgHealth: metrics.avgHealth || 0,
            totalSegments: metrics.totalSegments || 0,
            totalAnomalies: metrics.totalAnomalies || 0,
          },
          narrative: lens.narrative || '',
        };

        // Build a combined prompt-ready synthesis
        const synthesis = [
          `[Lens: ${lens.name} — ${lens.depth} depth]`,
          lens.purpose ? `Purpose: ${lens.purpose}` : '',
          `Focus: ${focusNames.join(', ')}`,
          contextNames.length > 0 ? `Context: ${contextNames.join(', ')}` : '',
          `Scope: ${metrics.totalTypes || 0} types, ${(metrics.totalObjects || 0).toLocaleString()} objects, ${(metrics.avgHealth * 100).toFixed(0)}% avg health`,
          '',
          lens.narrative || '',
        ]
          .filter(Boolean)
          .join('\n');

        return NextResponse.json({
          success: true,
          hasLens: true,
          context: aiContext,
          synthesis,
          boundAt: lens.boundAt,
        });
      }

      default:
        return NextResponse.json(
          {
            success: false,
            error: `Unknown action: ${action}. Valid: save, clear, get_context`,
          },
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