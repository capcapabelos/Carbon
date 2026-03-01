// app/api/canvas-workflows/ciro/details/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro API v1.0 — AI Assistant Endpoint
// ═══════════════════════════════════════════════════════════════════
//
// ACTIONS:
//   chat     — Send a message to Ciro, get a response (may modify workflow)
//   execute  — Execute the finalized workflow
//
// ARCHITECTURE:
//   1. Receive message from frontend (EvalDetailView)
//   2. Load evaluation + canvas intelligence + ALL capabilities
//   3. Route to Gemini (conversation) or Claude (workflow edits)
//   4. Return response + any workflow modifications + learned context
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 25; // Gemini is fast; Claude workflow edits are moderate

// ── POST: All Ciro actions ──
export async function POST(req: NextRequest) {
  const t0 = Date.now();

  try {
    const body = await req.json();
    const { action, userId, canvasId, evalId, message, currentWorkflow, conversationHistory } = body;

    if (!userId || !canvasId || !action) {
      return NextResponse.json(
        { success: false, error: 'userId, canvasId, and action are required' },
        { status: 400 },
      );
    }

    switch (action) {
      // ════════════════════════════════════════════════════════════════
      // CHAT — Send a message to Ciro
      // ════════════════════════════════════════════════════════════════
      case 'chat': {
        if (!evalId || !message) {
          return NextResponse.json(
            { success: false, error: 'evalId and message are required for chat' },
            { status: 400 },
          );
        }

        // Dynamic imports — only load when needed
        const { getEvaluationById } = await import('@/lib/neo4j/evaluation-store');
        const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');
        const { buildCiroContext } = await import('@/lib/ai/ciro-context');
        const { processCiroMessage } = await import('@/lib/ai/ciro-agent');

        // 1. Load the evaluation
        const evaluation = await getEvaluationById(evalId);
        if (!evaluation) {
          return NextResponse.json(
            { success: false, error: `Evaluation ${evalId} not found` },
            { status: 404 },
          );
        }

        // 2. Load live canvas intelligence
        let intel;
        try {
          intel = await buildLiveContext(userId, canvasId);
        } catch (err) {
          console.error('[Ciro API] Failed to load canvas intelligence:', err);
          return NextResponse.json({
            success: false,
            error: 'Failed to load canvas intelligence. Is the canvas organism active?',
          }, { status: 500 });
        }

        if (!intel) {
          return NextResponse.json({
            success: false,
            error: 'No intelligence available for this canvas. Activate a lens first.',
          }, { status: 404 });
        }

        // 3. Build the workflow from frontend state (or from evaluation)
        const workflow = currentWorkflow || {
          steps: (evaluation.suggestedActions || []).map((a: any, i: number) => ({
            id: `step_${i}`,
            index: i,
            actionId: a.actionId || '',
            nodeName: a.nodeName || '',
            description: a.description || '',
            automatable: a.automatable ?? true,
            domain: a.domain || '',
          })),
          fullyAutomatable: evaluation.automatable ?? false,
        };

        // 4. Build full context
        const context = await buildCiroContext(
          {
            id: evaluation.id,
            level: evaluation.level,
            title: evaluation.title,
            insight: evaluation.insight,
            reasoning: evaluation.reasoning || '',
            patternName: evaluation.patternName,
            suggestedActions: evaluation.suggestedActions || [],
          },
          intel,
          workflow,
        );

        // 5. Process message through Ciro's brain
        const ciroResponse = await processCiroMessage({
          message,
          context,
          conversationHistory: conversationHistory || [],
        });

        const elapsed = Date.now() - t0;
        console.log(`[Ciro API] Chat processed in ${elapsed}ms | Response: ${ciroResponse.response.slice(0, 80)}...`);

        return NextResponse.json({
          success: true,
          response: ciroResponse.response,
          workflowUpdate: ciroResponse.workflowUpdate || null,
          updatedWorkflow: ciroResponse.updatedWorkflow || null,
          learned: ciroResponse.learned || null,
          timing: { totalMs: elapsed },
        });
      }

      // ════════════════════════════════════════════════════════════════
      // EXECUTE — Run the finalized workflow
      // ════════════════════════════════════════════════════════════════
      case 'execute': {
        // TODO: Phase 2 — wire to n8n workflow executor
        return NextResponse.json({
          success: false,
          error: 'Workflow execution is not yet implemented. Coming in next release.',
        }, { status: 501 });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: ${action}` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[Ciro API] Unhandled error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Internal server error',
      },
      { status: 500 },
    );
  }
}