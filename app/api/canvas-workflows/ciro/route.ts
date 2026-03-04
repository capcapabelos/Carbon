// ═══════════════════════════════════════════════════════════════════
// app/api/canvas-workflows/ciro/route.ts — HTTP Adapter v5.0
// ═══════════════════════════════════════════════════════════════════
//
// THIS FILE DOES NOT THINK. It translates HTTP ↔ Cognition.
//
//   HTTP request  →  cognition method  →  HTTP response
//   { action, … } →  cognition.think() →  Response(stream) | JSON
//
// All cognitive logic lives in lib/workers/ciro-cognition.ts.
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

import {
  // Reactive
  think,
  getMindState,
  getProactiveMessages,
  // Actions
  approveIntention,
  rejectIntention,
  rollbackAction,
  executeIntention,
  // Investigation
  continueInvestigation,
  actOnHypothesis,
  expandScope,
  // Sessions
  getHistory,
  listSessions,
  createSession,
  deleteSession,
  renameSession,
  // Autonomous
  heartbeat,
  // Types
  type ThinkResult,
} from '@/lib/workers/ciro-cognition';


// ════════════════════════════════════════════════════════════════════
// POST /api/canvas-workflows/ciro
// ════════════════════════════════════════════════════════════════════

export async function POST(request: NextRequest): Promise<Response> {
  const t0 = Date.now();

  try {
    const body = await request.json();
    const { userId, canvasId, action } = body;

    if (!userId || !canvasId) {
      return NextResponse.json({ error: 'Missing userId or canvasId' }, { status: 400 });
    }

    const base = { userId, canvasId };

    logger.info({ canvasId, action, t: Date.now() - t0 }, '🌐 [Route] →');

    switch (action) {

      // ── REACTIVE ──

      case 'chat':
        return thinkToResponse(
          await think({ ...base, message: body.message, sessionId: body.sessionId, conversationHistory: body.conversationHistory, existingWorkflow: body.existingWorkflow }),
          t0,
        );

      case 'mind':
        return json(await getMindState(base));

      case 'proactive':
        return json(await getProactiveMessages(base));

      // ── SESSIONS ──

      case 'history':
        return json(await getHistory({ ...base, sessionId: body.sessionId }));

      case 'list_sessions':
        return json(await listSessions(base));

      case 'create_session':
        return json(await createSession(base));

      case 'delete_session':
        return json(await deleteSession({ ...base, sessionId: body.sessionId }));

      case 'rename_session':
        return json(await renameSession({ ...base, sessionId: body.sessionId, title: body.title }));

      // ── ACTIONS ──

      case 'approve_step':
        return json(await approveIntention({ ...base, intentionId: body.intentionId, stepId: body.stepId }));

      case 'reject_step':
        return json(await rejectIntention({ ...base, intentionId: body.intentionId, reason: body.reason }));

      case 'rollback_transformation':
        return json(await rollbackAction({ ...base, actionId: body.actionId }));

      case 'execute_intention':
        return json(await executeIntention({ ...base, intentionId: body.intentionId }));

      // ── INVESTIGATION ──

      case 'continue_investigation':
        return json(await continueInvestigation({ ...base, investigationId: body.investigationId, direction: body.direction }));

      case 'hypothesis_action':
        return json(await actOnHypothesis({ ...base, hypothesisId: body.hypothesisId, verb: body.verb }));

      case 'expand_scope':
        return json(await expandScope({ ...base, typeId: body.typeId }));

      // ── AUTONOMOUS ──

      case 'heartbeat':
        return json(await heartbeat(base));

      // ── FALLBACK ──

      default:
        if (body.message?.trim()) {
          return thinkToResponse(
            await think({ ...base, message: body.message, sessionId: body.sessionId, conversationHistory: body.conversationHistory }),
            t0,
          );
        }
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }

  } catch (err: any) {
    logger.error({ err: err.message, stack: err.stack }, '🌐 [Route] Error');
    return NextResponse.json({ error: 'Internal server error', detail: err.message }, { status: 500 });
  }
}


// ════════════════════════════════════════════════════════════════════
// ADAPTERS — translate cognition results to HTTP responses
// ════════════════════════════════════════════════════════════════════

/** Convert ThinkResult → HTTP Response (stream or JSON) */
function thinkToResponse(result: ThinkResult, t0: number): Response {
  const headers: Record<string, string> = {
    ...result.meta,
    'X-Ciro-Duration': `${Date.now() - t0}ms`,
  };

  if (result.type === 'stream' && result.stream) {
    return new Response(result.stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        ...headers,
      },
    });
  }

  return NextResponse.json({
    ...result.json,
    duration: Date.now() - t0,
  });
}

/** Shorthand: any object → JSON response */
function json(data: any): Response {
  return NextResponse.json(data);
}