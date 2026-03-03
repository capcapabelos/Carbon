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
    const { action, userId, canvasId, evalId, message, conversationHistory } = body;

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
        const { buildCiroContext } = await import('@/lib/ai/ciro-context');
        const { processCiroMessage } = await import('@/lib/ai/ciro-agent');

        // 1. Load the evaluation (validate it exists)
        const evaluation = await getEvaluationById(evalId);
        if (!evaluation) {
          return NextResponse.json(
            { success: false, error: `Evaluation ${evalId} not found` },
            { status: 404 },
          );
        }

        // 2. Build full context (handles intel + capabilities internally)
        const context = await buildCiroContext(evalId, userId);

        // 3. Process message through Ciro's brain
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