// app/api/canvas-workflows/evaluate/route.ts
// ═══════════════════════════════════════════════════════════════════
// Evaluation Loop API v1.0 — The Organism's Nervous System Endpoint
// ═══════════════════════════════════════════════════════════════════
//
// This route is the HTTP interface to the evaluation loop.
// Every action the frontend needs — from triggering cycles to
// recording feedback — flows through here.
//
// ACTIONS (via POST body):
//
//   CYCLE TRIGGERS:
//     evaluate       — Run a full evaluation cycle (manual trigger)
//     session_start  — Open session: expire stale, reset, evaluate
//     pulse_drift    — Triggered by pulse when drift > threshold
//     anomaly        — Triggered when new anomaly appears
//
//   USER INTERACTION:
//     feedback       — Record user action (seen/acted/dismissed/deferred)
//
//   QUERIES:
//     active         — Get active evaluations for display
//     history        — Get evaluation history with pagination
//     recurrence     — Get recurrence chain for a pattern
//     sessions       — Get session history
//
//   DIAGNOSTICS:
//     diagnostics    — Full loop health report
//     dry_run        — Simulate a cycle without persisting
//     memory         — Get canvas memory state
//     analytics      — Get evaluation analytics
//     unsuppress     — Re-enable a suppressed pattern
//     clear_memory   — Nuclear reset of canvas memory
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // AI evaluation can take a few seconds

// ── POST: All evaluation loop actions ──
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, canvasId, action } = body;

    if (!userId || !canvasId || !action) {
      return NextResponse.json(
        { success: false, error: 'userId, canvasId, and action are required' },
        { status: 400 },
      );
    }

    // Dynamic imports to avoid cold-start overhead when route isn't used
    const loop = await import('@/lib/neo4j/evaluation-loop');

    switch (action) {
      // ════════════════════════════════════════════════════════════════
      // CYCLE TRIGGERS
      // ════════════════════════════════════════════════════════════════

      case 'evaluate': {
        const config = {
          trigger: 'manual' as const,
          skipAI: body.skipAI || false,
          maxTokenBudget: body.maxTokenBudget || 2000,
          patternFilter: body.patternFilter || undefined,
          forceEvaluate: body.forceEvaluate || false,
        };
        const result = await loop.runEvaluationCycle(userId, canvasId, config);
        return NextResponse.json({
          success: result.ok,
          data: sanitizeCycleResult(result),
        });
      }

      case 'session_start': {
        const result = await loop.onSessionStart(userId, canvasId);
        return NextResponse.json({
          success: result.ok,
          data: sanitizeCycleResult(result),
        });
      }

      case 'pulse_drift': {
        const driftScore = Number(body.driftScore) || 0;
        const result = await loop.onPulseDrift(userId, canvasId, driftScore);
        if (!result) {
          return NextResponse.json({
            success: true,
            data: { skipped: true, reason: 'Drift below threshold' },
          });
        }
        return NextResponse.json({
          success: result.ok,
          data: sanitizeCycleResult(result),
        });
      }

      case 'anomaly': {
        const result = await loop.onAnomalyDetected(userId, canvasId);
        return NextResponse.json({
          success: result.ok,
          data: sanitizeCycleResult(result),
        });
      }

      // ════════════════════════════════════════════════════════════════
      // USER INTERACTION
      // ════════════════════════════════════════════════════════════════

      case 'feedback': {
        const { evalId, feedbackAction } = body;
        if (!evalId || !feedbackAction) {
          return NextResponse.json(
            { success: false, error: 'evalId and feedbackAction are required' },
            { status: 400 },
          );
        }
        const valid = ['seen', 'acted', 'dismissed', 'deferred', 'expanded'];
        if (!valid.includes(feedbackAction)) {
          return NextResponse.json(
            { success: false, error: `feedbackAction must be one of: ${valid.join(', ')}` },
            { status: 400 },
          );
        }
        const feedback = await loop.handleUserFeedback(
          userId, canvasId, evalId, feedbackAction,
        );
        return NextResponse.json({ success: feedback.ok, data: feedback });
      }

      // ════════════════════════════════════════════════════════════════
      // QUERIES
      // ════════════════════════════════════════════════════════════════

      case 'active': {
        const level = body.level || undefined;
        const limit = body.limit || 20;
        const evaluations = await loop.getActiveEvaluations(canvasId, { level, limit });
        return NextResponse.json({ success: true, data: { evaluations } });
      }

      case 'history': {
        const result = await loop.getEvaluationHistory(canvasId, {
          status: body.status || undefined,
          patternName: body.patternName || undefined,
          limit: body.limit || 50,
          offset: body.offset || 0,
        });
        return NextResponse.json({ success: true, data: result });
      }

      case 'recurrence': {
        const { patternName } = body;
        if (!patternName) {
          return NextResponse.json(
            { success: false, error: 'patternName is required' },
            { status: 400 },
          );
        }
        const chain = await loop.getPatternRecurrenceChain(
          canvasId, patternName, body.limit || 10,
        );
        return NextResponse.json({ success: true, data: { chain } });
      }

      case 'sessions': {
        const sessions = await loop.getSessionHistory(canvasId, body.limit || 20);
        return NextResponse.json({ success: true, data: { sessions } });
      }

      // ════════════════════════════════════════════════════════════════
      // DIAGNOSTICS
      // ════════════════════════════════════════════════════════════════

      case 'diagnostics': {
        const diag = await loop.getLoopDiagnostics(userId, canvasId);
        return NextResponse.json({ success: true, data: diag });
      }

      case 'dry_run': {
        const result = await loop.dryRunCycle(userId, canvasId);
        return NextResponse.json({
          success: true,
          data: {
            hasOrganism: !!result.intelligence,
            patternsDetected: result.patterns.length,
            patterns: result.patterns.map(p => ({
              patternId: p.patternId,
              name: p.name,
              title: p.title,
              severity: p.severity,
              confidence: p.confidence,
              impact: p.impact,
            })),
            evaluationsProduced: result.evaluations?.evaluations.length || 0,
            wouldSurface: result.wouldSurface,
          },
        });
      }

      case 'memory': {
        const memory = await loop.getCanvasMemory(userId, canvasId);
        return NextResponse.json({ success: true, data: { memory } });
      }

      case 'analytics': {
        const analytics = await loop.getEvaluationAnalytics(canvasId);
        return NextResponse.json({ success: true, data: { analytics } });
      }

      case 'unsuppress': {
        const { patternName } = body;
        if (!patternName) {
          return NextResponse.json(
            { success: false, error: 'patternName is required' },
            { status: 400 },
          );
        }
        await loop.unsuppressPattern(userId, canvasId, patternName);
        return NextResponse.json({ success: true, data: { unsuppressed: patternName } });
      }

      case 'clear_memory': {
        await loop.clearCanvasMemory(userId, canvasId);
        return NextResponse.json({ success: true, data: { cleared: true } });
      }

      default:
        return NextResponse.json(
          {
            success: false,
            error: `Unknown action: "${action}". Valid actions: evaluate, session_start, pulse_drift, anomaly, feedback, active, history, recurrence, sessions, diagnostics, dry_run, memory, analytics, unsuppress, clear_memory`,
          },
          { status: 400 },
        );
    }
  } catch (error: any) {
    console.error('🔄 [Evaluate API] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

// ── GET: Quick status + active evaluations ──
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId') || request.headers.get('X-User-Id');
    const canvasId = searchParams.get('canvasId');

    if (!userId || !canvasId) {
      return NextResponse.json(
        { success: false, error: 'userId and canvasId query params required' },
        { status: 400 },
      );
    }

    const loop = await import('@/lib/neo4j/evaluation-loop');
    const evaluations = await loop.getActiveEvaluations(canvasId);

    return NextResponse.json({
      success: true,
      data: {
        canvasId,
        activeCount: evaluations.length,
        evaluations: evaluations.map(e => ({
          id: e.id,
          patternName: e.patternName,
          level: e.level,
          title: e.title,
          insight: e.insight,
          reasoning: e.reasoning,
          suggestedActions: e.suggestedActions,
          score: e.score,
          confidence: e.confidence,
          impact: e.impact,
          urgency: e.urgency,
          automatable: e.automatable,
          displayRank: e.displayRank,
          status: e.status,
          recurrenceCount: e.recurrenceCount,
          createdAt: e.createdAt,
        })),
      },
    });
  } catch (error: any) {
    console.error('🔄 [Evaluate API] GET Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 },
    );
  }
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Sanitize cycle result for HTTP response.
 * Removes the full intelligence object (too large for API response)
 * and provides summary stats instead.
 */
function sanitizeCycleResult(result: any) {
  return {
    ok: result.ok,
    cycleId: result.cycleId,
    trigger: result.trigger,
    error: result.error,

    // Intelligence summary (not full object)
    intelligence: result.intelligence ? {
      canvasName: result.intelligence.canvas.name,
      health: result.intelligence.pulse.health,
      risk: result.intelligence.pulse.risk,
      momentum: result.intelligence.pulse.momentum,
      driftScore: result.intelligence.pulse.driftScore,
      typesInScope: result.intelligence.scope.totals.types,
      totalObjects: result.intelligence.scope.totals.objects,
      anomalyCount: result.intelligence.scope.totals.anomalies,
    } : null,

    // Detection summary
    detection: result.detection ? {
      patternsFound: result.detection.stats.patternsFound,
      criticalCount: result.detection.stats.criticalCount,
      warningCount: result.detection.stats.warningCount,
      infoCount: result.detection.stats.infoCount,
    } : null,

    // Evaluation summary
    evaluation: result.evaluation ? {
      evaluationsOutput: result.evaluation.stats.evaluationsOutput,
      observationCount: result.evaluation.stats.observationCount,
      recommendationCount: result.evaluation.stats.recommendationCount,
      proposalCount: result.evaluation.stats.proposalCount,
      capabilitiesResolved: result.evaluation.stats.capabilitiesResolved,
      usedFallback: result.evaluation.stats.usedFallback,
    } : null,

    // Scoring summary
    scoring: result.scoring ? {
      surfacedCount: result.scoring.stats.surfacedCount,
      suppressedCount: result.scoring.stats.suppressedCount,
      avgScore: result.scoring.stats.avgScore,
    } : null,

    // Materialization
    materialization: result.materialization,

    // Active evaluations (what to display)
    active: result.active?.map((e: any) => ({
      id: e.id,
      patternName: e.patternName,
      level: e.level,
      title: e.title,
      insight: e.insight,
      reasoning: e.reasoning,
      suggestedActions: e.suggestedActions,
      score: e.score,
      confidence: e.confidence,
      impact: e.impact,
      urgency: e.urgency,
      automatable: e.automatable,
      displayRank: e.displayRank,
      status: e.status,
      recurrenceCount: e.recurrenceCount,
      createdAt: e.createdAt,
    })) || [],

    // Timing breakdown
    timing: result.timing,
  };
}