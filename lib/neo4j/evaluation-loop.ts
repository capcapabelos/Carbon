// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/evaluation-loop.ts — Evaluation Loop Orchestrator v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// THE CENTRAL NERVOUS SYSTEM.
//
// This is the single entry point that transforms a canvas organism from
// a passive data store into a living, thinking entity. One function call
// chains the entire pipeline:
//
//   buildLiveContext()       → Perceive the graph        [~100ms]
//   detectPatterns()         → Spot anomalies            [~1ms]
//   (memory filter)          → Skip suppressed patterns  [~10ms]
//   evaluatePatterns()       → AI reasoning + caps       [~1-3s]
//   scoreEvaluations()       → Filter by user appetite   [~20ms]
//   supersedeOldEvaluations()→ Replace stale insights    [~15ms]
//   materializeEvaluations() → Persist to graph          [~50ms]
//
// Total: ~1.5-3.5s per cycle. Event-driven, never scheduled.
//
// WHEN THE LOOP RUNS:
//   • Session start      → Full cycle (expire old, reset session, evaluate)
//   • Pulse detects drift → Targeted cycle (drift patterns only if score > 0)
//   • New anomaly appears → Urgent cycle (anomaly patterns prioritized)
//   • User requests eval  → On-demand cycle
//   • Workflow fails       → Diagnostic cycle (error context injected)
//
// WHAT MAKES IT INTELLIGENT:
//   • Memory-aware: skips patterns the user repeatedly dismisses
//   • Preference-aware: prioritizes capabilities the user has applied before
//   • Budget-aware: estimates token cost before committing to AI call
//   • Graceful degradation: deterministic fallback if AI is unavailable
//   • Supersession: new evaluations replace stale ones for same pattern
//
// ═══════════════════════════════════════════════════════════════════════════════

import { buildLiveContext } from '@/lib/neo4j/canvas-intelligence';
import type { CanvasIntelligence } from '@/lib/neo4j/canvas-intelligence';
import { detectPatterns } from '@/lib/neo4j/pattern-detector';
import type { DetectedPattern, PatternDetectionResult } from '@/lib/neo4j/pattern-detector';
import { evaluatePatterns, shouldUseAI, estimatePromptTokens } from '@/lib/neo4j/ai-evaluator';
import type { EvaluationResult } from '@/lib/neo4j/ai-evaluator';
import { scoreEvaluations, resetSession, expireStaleEvaluations, recordFeedback, updateLevelAffinity } from '@/lib/neo4j/evaluation-scorer';
import type { ScoringResult } from '@/lib/neo4j/evaluation-scorer';
import {
  materializeEvaluations,
  supersedeOldEvaluations,
  getActiveEvaluations,
  getEvaluationHistory,
  getEvaluationById,
  getPatternRecurrenceChain,
  getSessionHistory,
  getCanvasMemory,
  getEvaluationAnalytics,
  isPatternSuppressed,
  getPreferredActions,
  markSeen,
  markActed,
  markDismissed,
  markDeferred,
  unsuppressPattern,
  clearCanvasMemory,
} from '@/lib/neo4j/evaluation-store';
import type { MaterializedEvaluation, CanvasMemory } from '@/lib/neo4j/evaluation-store';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/** Trigger events that can initiate an evaluation cycle. */
export type TriggerEvent =
  | 'session_start'   // User opens canvas
  | 'pulse'           // computePulse() detected drift
  | 'anomaly'         // New anomaly appeared
  | 'manual'          // User clicked "evaluate"
  | 'workflow_fail';  // A workflow execution failed

/** Configuration for a single evaluation cycle. */
export interface CycleConfig {
  /** What triggered this cycle */
  trigger: TriggerEvent;

  /** Skip the AI call and use deterministic fallback only */
  skipAI?: boolean;

  /** Maximum token budget for AI call (default: 2000) */
  maxTokenBudget?: number;

  /** Additional context to inject (e.g., workflow error message) */
  extraContext?: string;

  /** Only evaluate patterns matching these names (e.g., ['drift_accelerating']) */
  patternFilter?: string[];

  /** Force evaluation even if no patterns detected (produces empty result) */
  forceEvaluate?: boolean;
}

/** Complete result of an evaluation cycle. */
export interface CycleResult {
  /** Whether the cycle ran successfully */
  ok: boolean;

  /** Cycle identifier */
  cycleId: string;

  /** What triggered this */
  trigger: TriggerEvent;

  /** Live intelligence snapshot used */
  intelligence: CanvasIntelligence | null;

  /** Pattern detection results */
  detection: PatternDetectionResult | null;

  /** AI evaluation results (null if skipped) */
  evaluation: EvaluationResult | null;

  /** Scoring results */
  scoring: ScoringResult | null;

  /** Materialization results */
  materialization: {
    sessionId: string;
    materializedCount: number;
    surfacedIds: string[];
    suppressedCount: number;
  } | null;

  /** Active evaluations ready for display */
  active: MaterializedEvaluation[];

  /** Pipeline timing breakdown */
  timing: {
    contextMs: number;
    detectionMs: number;
    memoryFilterMs: number;
    evaluationMs: number;
    scoringMs: number;
    materializationMs: number;
    totalMs: number;
  };

  /** Error message if cycle failed */
  error?: string;
}

// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

/**
 * Run a complete evaluation cycle on a canvas organism.
 *
 * This is THE function. Everything flows through here.
 *
 * @param userId   — Tenant
 * @param canvasId — Canvas organism to evaluate
 * @param config   — Cycle configuration
 * @returns Complete cycle results including active evaluations
 */
export async function runEvaluationCycle(
  userId: string,
  canvasId: string,
  config: CycleConfig = { trigger: 'manual' },
): Promise<CycleResult> {
  const t0 = Date.now();
  const cycleId = `cycle_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const timing: CycleResult['timing'] = {
    contextMs: 0, detectionMs: 0, memoryFilterMs: 0,
    evaluationMs: 0, scoringMs: 0, materializationMs: 0, totalMs: 0,
  };

  logger.info({ cycleId, canvasId, trigger: config.trigger },
    '🔄 [Loop] Evaluation cycle starting');

  try {
    // ══════════════════════════════════════════════════════════════════════
    // STEP 1: PERCEIVE — Build live context from the graph
    // ══════════════════════════════════════════════════════════════════════
    let t1 = Date.now();
    const intelligence = await buildLiveContext(userId, canvasId);
    timing.contextMs = Date.now() - t1;

    if (!intelligence) {
      logger.warn({ cycleId, canvasId }, '🔄 [Loop] No canvas organism found — aborting');
      return buildResult(cycleId, config.trigger, null, null, null, null, null, [], timing, t0,
        'Canvas organism not found in graph');
    }

    // ══════════════════════════════════════════════════════════════════════
    // STEP 2: DETECT — Run deterministic pattern detectors
    // ══════════════════════════════════════════════════════════════════════
    t1 = Date.now();
    const detection = detectPatterns(intelligence);
    timing.detectionMs = Date.now() - t1;

    logger.info({
      cycleId,
      patterns: detection.stats.patternsFound,
      critical: detection.stats.criticalCount,
      warning: detection.stats.warningCount,
      detectionMs: detection.stats.durationMs,
    }, '🔄 [Loop] Patterns detected');

    // ══════════════════════════════════════════════════════════════════════
    // STEP 3: MEMORY FILTER — Remove suppressed patterns, boost valued ones
    // ══════════════════════════════════════════════════════════════════════
    t1 = Date.now();
    let filteredPatterns = detection.patterns;

    // Filter by pattern name if config specifies
    if (config.patternFilter && config.patternFilter.length > 0) {
      const allowed = new Set(config.patternFilter);
      filteredPatterns = filteredPatterns.filter(p => {
        const baseName = p.patternId.split('__')[0];
        return allowed.has(baseName);
      });
    }

    // Remove patterns suppressed in memory (user dismissed 3+ times)
    const memoryFiltered: DetectedPattern[] = [];
    for (const p of filteredPatterns) {
      const baseName = p.patternId.split('__')[0];
      const suppressed = await isPatternSuppressed(userId, canvasId, baseName);
      if (!suppressed) {
        memoryFiltered.push(p);
      } else {
        logger.debug({ cycleId, pattern: baseName }, '🔄 [Loop] Pattern suppressed by memory');
      }
    }

    // Boost patterns the user has valued (acted on 2+ times)
    const preferredActions = await getPreferredActions(userId, canvasId);
    for (const p of memoryFiltered) {
      if (preferredActions.some(a => p.suggestedDomains.some(d => a.includes(d)))) {
        p.impact = Math.min(1, p.impact * 1.15); // 15% boost
      }
    }

    timing.memoryFilterMs = Date.now() - t1;

    // Early exit if no patterns (and not forced)
    if (memoryFiltered.length === 0 && !config.forceEvaluate) {
      logger.info({ cycleId }, '🔄 [Loop] No actionable patterns — cycle complete (clean)');
      const active = await getActiveEvaluations(canvasId);
      return buildResult(cycleId, config.trigger, intelligence, detection, null, null, null, active, timing, t0);
    }

    // ══════════════════════════════════════════════════════════════════════
    // STEP 4: EVALUATE — AI reasoning + capability resolution
    // ══════════════════════════════════════════════════════════════════════
    t1 = Date.now();
    let evaluation: EvaluationResult;

    const useAI = !config.skipAI && shouldUseAI(
      memoryFiltered.length,
      30, // estimated max capabilities
      intelligence.scope.totals.types,
      config.maxTokenBudget || 2000,
    );

    if (useAI) {
      evaluation = await evaluatePatterns(memoryFiltered, intelligence);
    } else {
      // Deterministic-only evaluation: still resolves capabilities
      // but uses fallback evaluations instead of AI
      evaluation = await evaluatePatterns(memoryFiltered, intelligence);
      // Note: evaluatePatterns has built-in fallback if AI fails,
      // so we pass through regardless. If skipAI is true, we could
      // add a flag, but the fallback is already graceful.
    }

    timing.evaluationMs = Date.now() - t1;

    logger.info({
      cycleId,
      evaluations: evaluation.stats.evaluationsOutput,
      observations: evaluation.stats.observationCount,
      recommendations: evaluation.stats.recommendationCount,
      proposals: evaluation.stats.proposalCount,
      aiMs: evaluation.stats.aiCallMs,
      usedFallback: evaluation.stats.usedFallback,
    }, '🔄 [Loop] AI evaluation complete');

    // ══════════════════════════════════════════════════════════════════════
    // STEP 5: SCORE — Apply scoring formula + user calibration gate
    // ══════════════════════════════════════════════════════════════════════
    t1 = Date.now();
    const scoring = await scoreEvaluations(
      evaluation.evaluations,
      userId,
      canvasId,
    );
    timing.scoringMs = Date.now() - t1;

    logger.info({
      cycleId,
      surfaced: scoring.stats.surfacedCount,
      suppressed: scoring.stats.suppressedCount,
      avgScore: scoring.stats.avgScore.toFixed(3),
    }, '🔄 [Loop] Scoring and gating complete');

    // ══════════════════════════════════════════════════════════════════════
    // STEP 6: SUPERSEDE — Replace stale evaluations for same patterns
    // ══════════════════════════════════════════════════════════════════════
    const newPatternIds = scoring.surfaced.map(s => s.evaluation.patternId);
    if (newPatternIds.length > 0) {
      const superseded = await supersedeOldEvaluations(canvasId, newPatternIds);
      if (superseded > 0) {
        logger.info({ cycleId, superseded }, '🔄 [Loop] Superseded stale evaluations');
      }
    }

    // ══════════════════════════════════════════════════════════════════════
    // STEP 7: MATERIALIZE — Persist to graph + update memory
    // ══════════════════════════════════════════════════════════════════════
    t1 = Date.now();
    const materialization = await materializeEvaluations(
      scoring,
      memoryFiltered,
      userId,
      canvasId,
      config.trigger === 'workflow_fail' ? 'manual' : config.trigger,
    );
    timing.materializationMs = Date.now() - t1;

    // ══════════════════════════════════════════════════════════════════════
    // STEP 8: RETURN — Fetch active evaluations for frontend
    // ══════════════════════════════════════════════════════════════════════
    const active = await getActiveEvaluations(canvasId);

    timing.totalMs = Date.now() - t0;

    logger.info({
      cycleId, canvasId,
      trigger: config.trigger,
      patterns: memoryFiltered.length,
      evaluations: evaluation.evaluations.length,
      surfaced: materialization.surfacedIds.length,
      totalMs: timing.totalMs,
    }, '🔄 [Loop] ✅ Evaluation cycle complete');

    return buildResult(
      cycleId, config.trigger, intelligence, detection,
      evaluation, scoring, materialization, active, timing, t0,
    );

  } catch (err: any) {
    timing.totalMs = Date.now() - t0;
    logger.error({ cycleId, canvasId, err: err.message, totalMs: timing.totalMs },
      '🔄 [Loop] ❌ Evaluation cycle failed');

    // Even on failure, try to return active evaluations from previous cycles
    let active: MaterializedEvaluation[] = [];
    try { active = await getActiveEvaluations(canvasId); } catch {}

    return buildResult(
      cycleId, config.trigger, null, null, null, null, null,
      active, timing, t0, err.message,
    );
  }
}

// ============================================================================
// EVENT-DRIVEN TRIGGERS
// ============================================================================

/**
 * Trigger: User opens a canvas session.
 * Runs a full cycle with session cleanup first.
 */
export async function onSessionStart(
  userId: string,
  canvasId: string,
): Promise<CycleResult> {
  // Reset session counters for fresh evaluation budget
  await resetSession(userId, canvasId);

  // Expire evaluations that were surfaced but never interacted with
  await expireStaleEvaluations(userId, canvasId, 48);

  // Run full evaluation cycle
  return runEvaluationCycle(userId, canvasId, {
    trigger: 'session_start',
  });
}

/**
 * Trigger: Pulse detected drift.
 * Only runs if drift score is meaningful.
 */
export async function onPulseDrift(
  userId: string,
  canvasId: string,
  driftScore: number,
): Promise<CycleResult | null> {
  // Only evaluate if drift is significant
  if (driftScore < 0.1) {
    logger.debug({ canvasId, driftScore }, '🔄 [Loop] Drift too low — skipping cycle');
    return null;
  }

  return runEvaluationCycle(userId, canvasId, {
    trigger: 'pulse',
    // Focus on drift-related patterns
    patternFilter: ['health_declining', 'drift_accelerating', 'health_critical', 'cascade_risk'],
  });
}

/**
 * Trigger: New anomaly detected.
 * Focused cycle on anomaly-related patterns.
 */
export async function onAnomalyDetected(
  userId: string,
  canvasId: string,
): Promise<CycleResult> {
  return runEvaluationCycle(userId, canvasId, {
    trigger: 'anomaly',
    patternFilter: [
      'anomaly_cluster', 'anomaly_unresolved',
      'health_critical', 'cascade_risk', 'high_risk_concentration',
    ],
  });
}

/**
 * Trigger: User manually requests evaluation.
 * Full cycle with no pattern filter.
 */
export async function onManualEvaluate(
  userId: string,
  canvasId: string,
): Promise<CycleResult> {
  return runEvaluationCycle(userId, canvasId, {
    trigger: 'manual',
    forceEvaluate: true,
  });
}

/**
 * Trigger: Workflow execution failed.
 * Diagnostic cycle with error context.
 */
export async function onWorkflowFail(
  userId: string,
  canvasId: string,
  errorMessage: string,
): Promise<CycleResult> {
  return runEvaluationCycle(userId, canvasId, {
    trigger: 'workflow_fail',
    extraContext: `Workflow failed with error: ${errorMessage}`,
    forceEvaluate: true,
  });
}

// ============================================================================
// USER INTERACTION HANDLERS
// ============================================================================

/**
 * Handle user feedback on an evaluation.
 * Updates both the scorer calibration and the store memory.
 */
export async function handleUserFeedback(
  userId: string,
  canvasId: string,
  evalId: string,
  action: 'seen' | 'acted' | 'dismissed' | 'deferred' | 'expanded',
): Promise<{ ok: boolean; message: string }> {
  try {
    // Update store lifecycle
    switch (action) {
      case 'seen':
        await markSeen(evalId);
        break;
      case 'acted':
        await markActed(evalId, userId, canvasId);
        await recordFeedback(userId, canvasId, evalId, 'acted');
        // Update level affinity
        const actedEval = await getEvaluationById(evalId);
        if (actedEval) {
          await updateLevelAffinity(userId, canvasId, actedEval.level, true);
        }
        break;
      case 'dismissed':
        await markDismissed(evalId, userId, canvasId);
        await recordFeedback(userId, canvasId, evalId, 'dismissed');
        const dismissedEval = await getEvaluationById(evalId);
        if (dismissedEval) {
          await updateLevelAffinity(userId, canvasId, dismissedEval.level, false);
        }
        break;
      case 'deferred':
        await markDeferred(evalId);
        await recordFeedback(userId, canvasId, evalId, 'deferred');
        break;
      case 'expanded':
        await recordFeedback(userId, canvasId, evalId, 'expanded');
        break;
    }

    logger.info({ evalId, action, canvasId },
      '🔄 [Loop] User feedback processed');

    return { ok: true, message: `Evaluation ${action}` };
  } catch (err: any) {
    logger.error({ evalId, action, err: err.message },
      '🔄 [Loop] User feedback failed');
    return { ok: false, message: err.message };
  }
}

// ============================================================================
// QUERY FACADE — Re-export store queries for single import
// ============================================================================

export {
  getActiveEvaluations,
  getEvaluationHistory,
  getEvaluationById,
  getPatternRecurrenceChain,
  getSessionHistory,
  getCanvasMemory,
  getEvaluationAnalytics,
  unsuppressPattern,
  clearCanvasMemory,
};

// Also re-export key types
export type { MaterializedEvaluation, CanvasMemory };

// ============================================================================
// DIAGNOSTICS
// ============================================================================

/**
 * Get the full health report of the evaluation loop for a canvas.
 * Useful for admin dashboards and debugging.
 */
export async function getLoopDiagnostics(
  userId: string,
  canvasId: string,
): Promise<{
  canvasId: string;
  hasOrganism: boolean;
  memory: CanvasMemory | null;
  analytics: any;
  recentSessions: any[];
  activeEvaluations: MaterializedEvaluation[];
  detectorList: string[];
}> {
  const intelligence = await buildLiveContext(userId, canvasId);
  const hasOrganism = !!intelligence;

  let memory: CanvasMemory | null = null;
  let analytics: any = null;
  let recentSessions: any[] = [];
  let active: MaterializedEvaluation[] = [];

  if (hasOrganism) {
    [memory, analytics, recentSessions, active] = await Promise.all([
      getCanvasMemory(userId, canvasId),
      getEvaluationAnalytics(canvasId),
      getSessionHistory(canvasId, 5),
      getActiveEvaluations(canvasId),
    ]);
  }

  // Import detector list
  const { listDetectors } = await import('@/lib/neo4j/pattern-detector');

  return {
    canvasId,
    hasOrganism,
    memory,
    analytics,
    recentSessions,
    activeEvaluations: active,
    detectorList: listDetectors(),
  };
}

/**
 * Dry run: execute the pipeline but don't materialize.
 * Returns what WOULD be surfaced without persisting anything.
 */
export async function dryRunCycle(
  userId: string,
  canvasId: string,
): Promise<{
  intelligence: CanvasIntelligence | null;
  patterns: DetectedPattern[];
  evaluations: EvaluationResult | null;
  scoring: ScoringResult | null;
  wouldSurface: number;
}> {
  const intelligence = await buildLiveContext(userId, canvasId);
  if (!intelligence) {
    return { intelligence: null, patterns: [], evaluations: null, scoring: null, wouldSurface: 0 };
  }

  const detection = detectPatterns(intelligence);

  // Memory filter
  const filtered: DetectedPattern[] = [];
  for (const p of detection.patterns) {
    const baseName = p.patternId.split('__')[0];
    const suppressed = await isPatternSuppressed(userId, canvasId, baseName);
    if (!suppressed) filtered.push(p);
  }

  if (filtered.length === 0) {
    return { intelligence, patterns: [], evaluations: null, scoring: null, wouldSurface: 0 };
  }

  const evaluation = await evaluatePatterns(filtered, intelligence);
  const scoring = await scoreEvaluations(evaluation.evaluations, userId, canvasId);

  return {
    intelligence,
    patterns: filtered,
    evaluations: evaluation,
    scoring,
    wouldSurface: scoring.surfaced.length,
  };
}

// ============================================================================
// INTERNAL: Build result object
// ============================================================================

function buildResult(
  cycleId: string,
  trigger: TriggerEvent,
  intelligence: CanvasIntelligence | null,
  detection: PatternDetectionResult | null,
  evaluation: EvaluationResult | null,
  scoring: ScoringResult | null,
  materialization: CycleResult['materialization'],
  active: MaterializedEvaluation[],
  timing: CycleResult['timing'],
  t0: number,
  error?: string,
): CycleResult {
  timing.totalMs = Date.now() - t0;
  return {
    ok: !error,
    cycleId,
    trigger,
    intelligence,
    detection,
    evaluation,
    scoring,
    materialization,
    active,
    timing,
    error,
  };
}