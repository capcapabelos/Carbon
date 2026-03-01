// app/api/canvas-workflows/ciro/route.ts
// ═══════════════════════════════════════════════════════════════════
// Ciro API v2.0 — Canvas-Level Intelligence Endpoint
// ═══════════════════════════════════════════════════════════════════
//
// This is the MAIN Ciro endpoint. Canvas-scoped, not eval-scoped.
//
// ACTIONS:
//   chat        — Conversation with Ciro about the canvas data
//   proactive   — Fetch pending proactive messages
//   intent      — Update or query canvas intent
//   action      — Execute a workspace action
//   awareness   — Get Ciro's current awareness state
//
// CONNECTS TO:
//   - ciro-agent.ts        (conversation + action interpretation)
//   - workspace actions     (all 17 executors)
//   - consciousness system  (awareness, intent, trust)
//   - BullMQ workers        (async execution)
//
// The eval-specific chat lives at ciro/details/route.ts
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const t0 = Date.now();

  try {
    const body = await req.json();
    const { action, userId, canvasId } = body;

    if (!userId || !canvasId || !action) {
      return NextResponse.json(
        { success: false, error: 'userId, canvasId, and action are required' },
        { status: 400 },
      );
    }

    switch (action) {
      // ════════════════════════════════════════════════════════════════
      // CHAT — Canvas-level conversation with Ciro
      // ════════════════════════════════════════════════════════════════
      case 'chat': {
        const { message, conversationHistory, activeTypeName } = body;

        if (!message) {
          return NextResponse.json(
            { success: false, error: 'message is required for chat' },
            { status: 400 },
          );
        }

        // 1. Build canvas-level intelligence context
        const { buildLiveContext } = await import('@/lib/neo4j/canvas-intelligence');
        let intel;
        try {
          intel = await buildLiveContext(userId, canvasId);
        } catch {
          intel = null;
        }

        // 2. Load intent for enriched context
        let intent = null;
        try {
          const { loadIntentFromGraph } = await import('@/lib/workspace/intent/intent-store');
          intent = await loadIntentFromGraph(canvasId);
        } catch {}

        // 3. Build a canvas-level CiroContext (no evaluation required)
        const { buildCanvasLevelContext } = await import('@/lib/ai/ciro-context');
        const context = await buildCanvasLevelContext(
          canvasId,
          userId,
          intel,
          intent,
          activeTypeName,
        );

        // 4. Process through Ciro's brain
        const { processCiroMessage } = await import('@/lib/ai/ciro-agent');
        const ciroResponse = await processCiroMessage({
          message,
          context,
          conversationHistory: conversationHistory || [],
          canvasId,
          userId,
        });

        // 5. Feed conversation signal to intent evolution (async, non-blocking)
        try {
          const { enqueueConversationSignal } = await import('@/lib/workers/intent-evolution');
          enqueueConversationSignal(canvasId, userId, message).catch(() => {});
        } catch {}

        const elapsed = Date.now() - t0;

        return NextResponse.json({
          success: true,
          response: ciroResponse.response,
          actionExecuted: ciroResponse.actionExecuted || null,
          workflowUpdate: ciroResponse.workflowUpdate || null,
          updatedWorkflow: ciroResponse.updatedWorkflow || null,
          learned: ciroResponse.learned || null,
          timing: { totalMs: elapsed },
        });
      }

      // ════════════════════════════════════════════════════════════════
      // PROACTIVE — Fetch Ciro's pending proactive messages
      // ════════════════════════════════════════════════════════════════
      case 'proactive': {
        try {
          const { supabaseAdmin } = await import('@/lib/db/client');
          const { data, error } = await supabaseAdmin
            .from('ciro_proactive_messages')
            .select('*')
            .eq('canvas_id', canvasId)
            .eq('user_id', userId)
            .eq('seen', false)
            .order('created_at', { ascending: false })
            .limit(10);

          if (error) throw error;

          // Mark as seen
          if (data && data.length > 0) {
            const ids = data.map((d: any) => d.id);
            await supabaseAdmin
              .from('ciro_proactive_messages')
              .update({ seen: true })
              .in('id', ids);
          }

          return NextResponse.json({
            success: true,
            messages: data || [],
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({
            success: true,
            messages: [],
            error: err.message,
          });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // INTENT — Query or update canvas intent
      // ════════════════════════════════════════════════════════════════
      case 'intent': {
        const { subAction, statement, questionId, answer } = body;

        if (subAction === 'get') {
          try {
            const { loadIntent } = await import('@/lib/workspace/intent/intent-store');
            const stored = await loadIntent(userId, canvasId);
            return NextResponse.json({
              success: true,
              intent: stored?.intent || null,
              version: stored?.version || 0,
              timing: { totalMs: Date.now() - t0 },
            });
          } catch {
            return NextResponse.json({ success: true, intent: null });
          }
        }

        if (subAction === 'update' && statement) {
          try {
            const { enqueueGoalStatement } = await import('@/lib/workers/intent-evolution');
            await enqueueGoalStatement(canvasId, userId, statement);
            return NextResponse.json({
              success: true,
              message: 'Intent update enqueued',
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        if (subAction === 'answer' && questionId && answer) {
          try {
            const { enqueueIntentEvolution } = await import('@/lib/workers/intent-evolution');
            await enqueueIntentEvolution({
              canvasId,
              userId,
              signalType: 'question_answer',
              payload: { questionId, answer },
            });
            return NextResponse.json({
              success: true,
              message: 'Answer processed',
              timing: { totalMs: Date.now() - t0 },
            });
          } catch (err: any) {
            return NextResponse.json({ success: false, error: err.message }, { status: 500 });
          }
        }

        return NextResponse.json({ success: false, error: 'Invalid intent subAction' }, { status: 400 });
      }

      // ════════════════════════════════════════════════════════════════
      // ACTION — Execute a workspace action (async via worker)
      // ════════════════════════════════════════════════════════════════
      case 'action': {
        const { actionId, params } = body;
        if (!actionId) {
          return NextResponse.json(
            { success: false, error: 'actionId is required' },
            { status: 400 },
          );
        }

        try {
          const { enqueueAction } = await import('@/lib/workers/action-executor');
          const jobId = await enqueueAction({
            actionId,
            canvasId,
            userId,
            params: params || {},
            source: 'chat',
            correlationId: body.correlationId,
          });

          return NextResponse.json({
            success: true,
            jobId,
            message: `Action ${actionId} enqueued`,
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════════
      // AWARENESS — Get Ciro's current consciousness state
      // ════════════════════════════════════════════════════════════════
      case 'awareness': {
        try {
          const { computeAwareness } = await import(
            '@/lib/workspace/consciousness/ciro-consciousness'
          );
          const awareness = await computeAwareness(canvasId, userId);

          return NextResponse.json({
            success: true,
            awareness: {
              intentClarity: awareness.intentClarity,
              dataHealth: awareness.dataHealth,
              intentCoverage: awareness.intentCoverage,
              userEngagement: awareness.userEngagement,
              status: awareness.selfAssessment.status,
              gaps: awareness.gaps,
              risks: awareness.risks,
              opportunities: awareness.opportunities,
              observations: awareness.observations,
              pendingMessages: awareness.pendingMessages.length,
            },
            timing: { totalMs: Date.now() - t0 },
          });
        } catch (err: any) {
          return NextResponse.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      default:
        return NextResponse.json(
          { success: false, error: `Unknown action: ${action}` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[Ciro API v2] Unhandled error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 },
    );
  }
}