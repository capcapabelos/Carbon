// app/api/model/canvas/route.ts
// ═══════════════════════════════════════════════════════════════════
// Canvas Organism API v1.0
// ═══════════════════════════════════════════════════════════════════
//
// POST /api/model/canvas { userId, action, ... }
//
// Actions:
//   materialize    { workflowId, lensId, name? }  → Birth the canvas
//   activate       { canvasId }                    → User opens canvas
//   deactivate     { canvasId }                    → User leaves canvas
//   sync_scope     { canvasId }                    → Re-sync with lens
//   scope          { canvasId }                    → Get live scope
//   pulse          { canvasId }                    → Compute fresh pulse
//   pulse_history  { canvasId, limit? }            → Timeline of pulses
//   organism       { canvasId }                    → Full organism read
//   find           { workflowId }                  → Find canvas for workflow
//   archive        { canvasId }                    → Archive canvas
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import {
  materializeCanvas,
  activateCanvas,
  deactivateCanvas,
  archiveCanvas,
  syncCanvasScope,
  getCanvasScope,
  getCanvasGraph,
  computePulse,
  getPulseHistory,
  getCanvasOrganism,
  findCanvasByWorkflow,
} from '@/lib/neo4j/canvas-graph';

export const dynamic = 'force-dynamic';

const validActions = [
  'materialize', 'activate', 'deactivate', 'sync_scope',
  'scope', 'graph', 'pulse', 'pulse_history', 'organism', 'find', 'archive',
] as const;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, action } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    if (!action || !validActions.includes(action)) {
      return NextResponse.json(
        { error: `Invalid action. Valid: ${validActions.join(', ')}` },
        { status: 400 },
      );
    }

    switch (action) {
      // ── LIFECYCLE ──────────────────────────────────────────────

      case 'materialize': {
        const { workflowId, lensId, name } = body;
        if (!workflowId || !lensId) {
          return NextResponse.json(
            { error: 'workflowId and lensId are required' },
            { status: 400 },
          );
        }

        const organism = await materializeCanvas(userId, workflowId, lensId, name);
        return NextResponse.json({
          success: true,
          canvasId: organism.id,
          organism,
        });
      }

      case 'activate': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const organism = await activateCanvas(userId, canvasId);
        return NextResponse.json({
          success: true,
          organism,
        });
      }

      case 'deactivate': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        await deactivateCanvas(userId, canvasId);
        return NextResponse.json({ success: true });
      }

      case 'archive': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        await archiveCanvas(userId, canvasId);
        return NextResponse.json({ success: true });
      }

      // ── SCOPE ──────────────────────────────────────────────────

      case 'sync_scope': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const delta = await syncCanvasScope(userId, canvasId);
        return NextResponse.json({
          success: true,
          delta,
          hasChanges: delta.added.length > 0 || delta.removed.length > 0,
        });
      }

      case 'scope': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const scope = await getCanvasScope(userId, canvasId);
        return NextResponse.json({ success: true, scope });
      }

      // ── PULSE ──────────────────────────────────────────────────

      case 'pulse': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const pulse = await computePulse(userId, canvasId);
        return NextResponse.json({ success: true, pulse });
      }

      case 'pulse_history': {
        const { canvasId, limit } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const history = await getPulseHistory(userId, canvasId, limit || 10);
        return NextResponse.json({ success: true, history });
      }

      // ── READ ───────────────────────────────────────────────────

      case 'organism': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const organism = await getCanvasOrganism(userId, canvasId);
        if (!organism) {
          return NextResponse.json(
            { error: `Canvas ${canvasId} not found` },
            { status: 404 },
          );
        }
        return NextResponse.json({ success: true, organism });
      }

      case 'find': {
        const { workflowId } = body;
        if (!workflowId) {
          return NextResponse.json({ error: 'workflowId is required' }, { status: 400 });
        }

        const found = await findCanvasByWorkflow(userId, workflowId);
        return NextResponse.json({
          success: true,
          exists: !!found,
          ...found,
        });
      }

      // ── GRAPH ──────────────────────────────────────────────────
      case 'graph': {
        const { canvasId } = body;
        if (!canvasId) {
          return NextResponse.json({ error: 'canvasId is required' }, { status: 400 });
        }

        const graph = await getCanvasGraph(userId, canvasId);
        return NextResponse.json({ success: true, nodes: graph.nodes, edges: graph.edges });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[canvas] POST error:', err);
    return NextResponse.json(
      { error: err.message || 'Internal server error' },
      { status: 500 },
    );
  }
}