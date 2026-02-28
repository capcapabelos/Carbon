// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/evaluation-store.ts — Output Materialization + Memory v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// WHERE EVALUATIONS LIVE, EVOLVE, AND BECOME INSTITUTIONAL MEMORY.
//
// This is NOT a dumb database layer. Evaluations are living entities
// in the graph with a lifecycle:
//
//   pending → surfaced → seen → acted | dismissed | expired
//
// Each state transition is tracked with timestamps. The graph structure
// enables queries like:
//   "What observations led to successful actions on this canvas?"
//   "Which patterns recur across sessions?"
//   "What was the AI's last recommendation about Individual_Bird?"
//
// DUAL STORAGE:
//   Neo4j  — Rich graph relationships, traversable memory
//   Supabase — Fast indexed queries for frontend pagination
//
// GRAPH STRUCTURE:
//   :Canvas -[:HAS_EVALUATION]→ :Evaluation
//                                  ├─[:SOURCE_PATTERN]→ patternId (string ref)
//                                  ├─[:SUGGESTS_ACTION]→ :NodeAction
//                                  └─[:IN_SESSION]→ :EvalSession
//
//   :Canvas -[:HAS_MEMORY]→ :EvalMemory { accumulated knowledge }
//
// ═══════════════════════════════════════════════════════════════════════════════

import { neo4jQuery, neo4jTransaction } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';
import type { AIEvaluation, SuggestedAction } from '@/lib/neo4j/ai-evaluator';
import type { ScoredEvaluation, ScoringResult } from '@/lib/neo4j/evaluation-scorer';
import type { DetectedPattern } from '@/lib/neo4j/pattern-detector';

// ============================================================================
// TYPES
// ============================================================================

/** Lifecycle status of a materialized evaluation. */
export type EvalStatus =
  | 'pending'     // Created but not yet shown
  | 'surfaced'    // Shown to user
  | 'seen'        // User scrolled past it / it was in viewport
  | 'acted'       // User clicked apply / took action
  | 'dismissed'   // User explicitly dismissed
  | 'deferred'    // User clicked "later"
  | 'expired'     // Timed out without interaction
  | 'superseded'; // A newer evaluation replaced this one

/** Materialized evaluation — the stored form. */
export interface MaterializedEvaluation {
  id: string;
  canvasId: string;
  userId: string;
  sessionId: string;

  // ── From AIEvaluation ──
  patternId: string;
  patternName: string;
  level: 'observation' | 'recommendation' | 'proposal';
  title: string;
  insight: string;
  reasoning: string;
  suggestedActions: SuggestedAction[];

  // ── From scoring ──
  score: number;
  confidence: number;
  impact: number;
  urgency: number;
  decision: string;
  automatable: boolean;
  displayRank: number;

  // ── Lifecycle ──
  status: EvalStatus;
  createdAt: string;
  surfacedAt: string | null;
  seenAt: string | null;
  resolvedAt: string | null;
  resolvedAction: string | null; // 'acted' | 'dismissed' | 'deferred' | 'expired' | 'superseded'

  // ── Memory links ──
  /** Previous evaluation for same pattern on this canvas (if any) */
  previousEvalId: string | null;
  /** How many times this pattern has been detected on this canvas */
  recurrenceCount: number;
}

/** Session record — groups evaluations by evaluation cycle. */
export interface EvalSession {
  id: string;
  canvasId: string;
  userId: string;

  startedAt: string;
  endedAt: string | null;

  patternsDetected: number;
  evaluationsProduced: number;
  evaluationsSurfaced: number;
  evaluationsActed: number;

  triggerEvent: string; // 'pulse' | 'session_start' | 'manual' | 'anomaly'
}

/** Canvas memory — accumulated intelligence across all sessions. */
export interface CanvasMemory {
  canvasId: string;
  userId: string;

  // ── Cumulative stats ──
  totalSessions: number;
  totalEvaluations: number;
  totalActed: number;
  totalDismissed: number;

  // ── Pattern frequency ──
  patternFrequency: Record<string, number>; // patternName → count

  // ── Learned facts ──
  /** Patterns that recur and are always dismissed → stop showing */
  suppressedPatterns: string[];
  /** Patterns that recur and are acted on → prioritize */
  valuedPatterns: string[];
  /** Actions the user has applied → prefer these capabilities */
  preferredActions: string[];

  // ── Insight accumulation ──
  /** Key insights from past evaluations (trimmed to recent N) */
  insightHistory: Array<{
    sessionId: string;
    patternName: string;
    insight: string;
    outcome: string;
    timestamp: string;
  }>;

  updatedAt: string;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const MAX_INSIGHT_HISTORY = 50;
const SUPPRESS_AFTER_DISMISSALS = 3; // Suppress a pattern after N consecutive dismissals
const VALUE_AFTER_ACTIONS = 2;       // Prioritize a pattern after N actions

// ============================================================================
// PUBLIC API: MATERIALIZE
// ============================================================================

/**
 * Materialize a batch of scored evaluations into Neo4j + Supabase.
 *
 * Creates :Evaluation nodes linked to the :Canvas, resolves
 * recurrence (previous evaluations for same pattern), and
 * updates canvas memory.
 *
 * @param scoringResult — From scoreEvaluations()
 * @param patterns      — Source patterns from detectPatterns()
 * @param userId        — Tenant
 * @param canvasId      — Canvas organism
 * @param triggerEvent  — What triggered this cycle
 * @returns Session record + materialized evaluation IDs
 */
export async function materializeEvaluations(
  scoringResult: ScoringResult,
  patterns: DetectedPattern[],
  userId: string,
  canvasId: string,
  triggerEvent: 'pulse' | 'session_start' | 'manual' | 'anomaly' = 'manual',
): Promise<{
  sessionId: string;
  materializedCount: number;
  surfacedIds: string[];
  suppressedCount: number;
}> {
  const t0 = Date.now();
  const sessionId = generateId('es');
  const now = new Date().toISOString();

  // ── Load canvas memory for recurrence tracking ──
  const memory = await loadOrCreateMemory(userId, canvasId);

  // ── Create session node ──
  await neo4jQuery(`
    MATCH (c:Canvas {id: $canvasId, userId: $userId})
    CREATE (c)-[:HAS_SESSION]->(s:EvalSession {
      id: $sessionId,
      canvasId: $canvasId,
      userId: $userId,
      startedAt: datetime($now),
      triggerEvent: $triggerEvent,
      patternsDetected: $patternsDetected,
      evaluationsProduced: $evaluationsProduced,
      evaluationsSurfaced: $evaluationsSurfaced
    })
  `, {
    canvasId, userId, sessionId, now, triggerEvent,
    patternsDetected: patterns.length,
    evaluationsProduced: scoringResult.all.length,
    evaluationsSurfaced: scoringResult.surfaced.length,
  }, 'WRITE');

  // ── Build materialization operations ──
  const ops: Array<{ cypher: string; params: Record<string, any> }> = [];
  const surfacedIds: string[] = [];
  const patternMap = new Map(patterns.map(p => [p.patternId, p]));

  for (const scored of scoringResult.all) {
    const evalId = generateId('ev');
    const eval_ = scored.evaluation;
    const pattern = patternMap.get(eval_.patternId);
    const patternName = eval_.patternId.split('__')[0];

    // Track recurrence
    const recurrenceCount = (memory.patternFrequency[patternName] || 0) + 1;

    // Find previous evaluation for this pattern
    const previousEvalId = await findPreviousEvaluation(canvasId, patternName);

    // Determine initial status
    const status: EvalStatus = scored.decision === 'suppress' ? 'pending' : 'surfaced';

    if (status === 'surfaced') {
      surfacedIds.push(evalId);
    }

    // ── Create :Evaluation node ──
    ops.push({
      cypher: `
        MATCH (c:Canvas {id: $canvasId})
        MATCH (s:EvalSession {id: $sessionId})
        CREATE (c)-[:HAS_EVALUATION]->(ev:Evaluation {
          id: $evalId,
          canvasId: $canvasId,
          userId: $userId,
          sessionId: $sessionId,
          patternId: $patternId,
          patternName: $patternName,
          level: $level,
          title: $title,
          insight: $insight,
          reasoning: $reasoning,
          suggestedActionsJson: $suggestedActionsJson,
          score: $score,
          confidence: $confidence,
          impact: $impact,
          urgency: $urgency,
          decision: $decision,
          automatable: $automatable,
          displayRank: $displayRank,
          status: $status,
          createdAt: datetime($now),
          surfacedAt: $surfacedAt,
          recurrenceCount: $recurrenceCount,
          previousEvalId: $previousEvalId
        })
        CREATE (ev)-[:IN_SESSION]->(s)
      `,
      params: {
        canvasId, userId, sessionId, evalId, now,
        patternId: eval_.patternId,
        patternName,
        level: eval_.level,
        title: eval_.title,
        insight: eval_.insight,
        reasoning: eval_.reasoning,
        suggestedActionsJson: JSON.stringify(eval_.suggestedActions),
        score: scored.score,
        confidence: eval_.confidence,
        impact: eval_.impact,
        urgency: eval_.urgency,
        decision: scored.decision,
        automatable: eval_.automatable,
        displayRank: scored.displayRank,
        status,
        surfacedAt: status === 'surfaced' ? now : null,
        recurrenceCount,
        previousEvalId: previousEvalId || null,
      },
    });

    // ── Link to capability actions (if any) ──
    for (const action of eval_.suggestedActions) {
      ops.push({
        cypher: `
          MATCH (ev:Evaluation {id: $evalId})
          OPTIONAL MATCH (na:NodeAction {actionId: $actionId})
          WITH ev, na WHERE na IS NOT NULL
          MERGE (ev)-[:SUGGESTS_ACTION]->(na)
        `,
        params: { evalId, actionId: action.actionId },
      });
    }

    // ── Link to previous evaluation (recurrence chain) ──
    if (previousEvalId) {
      ops.push({
        cypher: `
          MATCH (ev:Evaluation {id: $evalId})
          MATCH (prev:Evaluation {id: $previousEvalId})
          MERGE (ev)-[:RECURRENCE_OF]->(prev)
        `,
        params: { evalId, previousEvalId },
      });
    }
  }

  // ── Execute all ops in batches ──
  const BATCH = 30;
  for (let i = 0; i < ops.length; i += BATCH) {
    await neo4jTransaction(ops.slice(i, i + BATCH));
  }

  // ── Update memory ──
  for (const scored of scoringResult.all) {
    const patternName = scored.evaluation.patternId.split('__')[0];
    memory.patternFrequency[patternName] = (memory.patternFrequency[patternName] || 0) + 1;
  }
  memory.totalSessions++;
  memory.totalEvaluations += scoringResult.all.length;
  memory.updatedAt = now;
  await saveMemory(memory);

  const durationMs = Date.now() - t0;
  logger.info({
    canvasId, sessionId,
    materialized: scoringResult.all.length,
    surfaced: surfacedIds.length,
    durationMs,
  }, '💾 [Store] Evaluations materialized');

  return {
    sessionId,
    materializedCount: scoringResult.all.length,
    surfacedIds,
    suppressedCount: scoringResult.suppressed.length,
  };
}

// ============================================================================
// PUBLIC API: LIFECYCLE TRANSITIONS
// ============================================================================

/**
 * Mark an evaluation as seen (user viewport intersection).
 */
export async function markSeen(evalId: string): Promise<void> {
  await neo4jQuery(`
    MATCH (ev:Evaluation {id: $evalId})
    WHERE ev.status IN ['surfaced']
    SET ev.status = 'seen', ev.seenAt = datetime()
  `, { evalId }, 'WRITE');
}

/**
 * Mark an evaluation as acted upon.
 * Updates canvas memory to learn from this positive signal.
 */
export async function markActed(
  evalId: string,
  userId: string,
  canvasId: string,
): Promise<void> {
  const now = new Date().toISOString();

  await neo4jQuery(`
    MATCH (ev:Evaluation {id: $evalId})
    WHERE ev.status IN ['surfaced', 'seen']
    SET ev.status = 'acted',
        ev.resolvedAt = datetime($now),
        ev.resolvedAction = 'acted'
  `, { evalId, now }, 'WRITE');

  // ── Update memory ──
  const memory = await loadOrCreateMemory(userId, canvasId);
  memory.totalActed++;

  // Get the evaluation details for memory update
  const evalData = await getEvaluationById(evalId);
  if (evalData) {
    const patternName = evalData.patternName;

    // Track valued patterns
    const actionCount = memory.insightHistory
      .filter(h => h.patternName === patternName && h.outcome === 'acted')
      .length + 1;

    if (actionCount >= VALUE_AFTER_ACTIONS && !memory.valuedPatterns.includes(patternName)) {
      memory.valuedPatterns.push(patternName);
      // Remove from suppressed if it was there
      memory.suppressedPatterns = memory.suppressedPatterns.filter(p => p !== patternName);
    }

    // Track preferred actions
    for (const action of evalData.suggestedActions) {
      if (!memory.preferredActions.includes(action.actionId)) {
        memory.preferredActions.push(action.actionId);
      }
    }

    // Add to insight history
    memory.insightHistory.unshift({
      sessionId: evalData.sessionId,
      patternName,
      insight: evalData.insight,
      outcome: 'acted',
      timestamp: now,
    });
    memory.insightHistory = memory.insightHistory.slice(0, MAX_INSIGHT_HISTORY);
  }

  memory.updatedAt = now;
  await saveMemory(memory);
}

/**
 * Mark an evaluation as dismissed.
 * Updates memory to learn from this negative signal.
 */
export async function markDismissed(
  evalId: string,
  userId: string,
  canvasId: string,
): Promise<void> {
  const now = new Date().toISOString();

  await neo4jQuery(`
    MATCH (ev:Evaluation {id: $evalId})
    WHERE ev.status IN ['surfaced', 'seen']
    SET ev.status = 'dismissed',
        ev.resolvedAt = datetime($now),
        ev.resolvedAction = 'dismissed'
  `, { evalId, now }, 'WRITE');

  // ── Update memory ──
  const memory = await loadOrCreateMemory(userId, canvasId);
  memory.totalDismissed++;

  const evalData = await getEvaluationById(evalId);
  if (evalData) {
    const patternName = evalData.patternName;

    // Track consecutive dismissals for suppression
    const recentDismissals = memory.insightHistory
      .filter(h => h.patternName === patternName && h.outcome === 'dismissed')
      .length + 1;

    if (recentDismissals >= SUPPRESS_AFTER_DISMISSALS && !memory.suppressedPatterns.includes(patternName)) {
      memory.suppressedPatterns.push(patternName);
      logger.info({ canvasId, patternName, dismissals: recentDismissals },
        '💾 [Store] Pattern suppressed after repeated dismissals');
    }

    // Add to insight history
    memory.insightHistory.unshift({
      sessionId: evalData.sessionId,
      patternName,
      insight: evalData.insight,
      outcome: 'dismissed',
      timestamp: now,
    });
    memory.insightHistory = memory.insightHistory.slice(0, MAX_INSIGHT_HISTORY);
  }

  memory.updatedAt = now;
  await saveMemory(memory);
}

/**
 * Mark an evaluation as deferred ("later").
 */
export async function markDeferred(evalId: string): Promise<void> {
  await neo4jQuery(`
    MATCH (ev:Evaluation {id: $evalId})
    WHERE ev.status IN ['surfaced', 'seen']
    SET ev.status = 'deferred',
        ev.resolvedAt = datetime(),
        ev.resolvedAction = 'deferred'
  `, { evalId }, 'WRITE');
}

/**
 * Supersede old evaluations when a new cycle produces fresh ones
 * for the same pattern.
 */
export async function supersedeOldEvaluations(
  canvasId: string,
  newPatternIds: string[],
): Promise<number> {
  if (newPatternIds.length === 0) return 0;

  const patternNames = [...new Set(newPatternIds.map(id => id.split('__')[0]))];

  const result = await neo4jQuery<any>(`
    MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
    WHERE ev.status IN ['surfaced', 'seen', 'pending']
      AND ev.patternName IN $patternNames
      AND NOT ev.id IN $excludeIds
    SET ev.status = 'superseded',
        ev.resolvedAt = datetime(),
        ev.resolvedAction = 'superseded'
    RETURN count(ev) AS superseded
  `, { canvasId, patternNames, excludeIds: [] }, 'WRITE');

  return result[0]?.superseded || 0;
}

// ============================================================================
// PUBLIC API: QUERY EVALUATIONS
// ============================================================================

/**
 * Get active evaluations for a canvas — what the frontend displays.
 */
export async function getActiveEvaluations(
  canvasId: string,
  options?: {
    level?: 'observation' | 'recommendation' | 'proposal';
    limit?: number;
  },
): Promise<MaterializedEvaluation[]> {
  let levelFilter = '';
  const params: Record<string, any> = { canvasId };

  if (options?.level) {
    levelFilter = 'AND ev.level = $level';
    params.level = options.level;
  }

  const limit = options?.limit || 20;

  const results = await neo4jQuery<any>(`
    MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
    WHERE ev.status IN ['surfaced', 'seen']
    ${levelFilter}
    RETURN ev
    ORDER BY ev.displayRank ASC, ev.score DESC
    LIMIT ${limit}
  `, params, 'READ');

  return results.map((r: any) => hydrateEvaluation(r.ev));
}

/**
 * Get evaluation history for a canvas — all evaluations across sessions.
 */
export async function getEvaluationHistory(
  canvasId: string,
  options?: {
    status?: EvalStatus;
    patternName?: string;
    limit?: number;
    offset?: number;
  },
): Promise<{ evaluations: MaterializedEvaluation[]; total: number }> {
  const conditions: string[] = [];
  const params: Record<string, any> = { canvasId };

  if (options?.status) {
    conditions.push('ev.status = $status');
    params.status = options.status;
  }
  if (options?.patternName) {
    conditions.push('ev.patternName = $patternName');
    params.patternName = options.patternName;
  }

  const where = conditions.length > 0
    ? `AND ${conditions.join(' AND ')}`
    : '';

  const limit = options?.limit || 50;
  const offset = options?.offset || 0;

  const [countResult, results] = await Promise.all([
    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      WHERE true ${where}
      RETURN count(ev) AS total
    `, params, 'READ'),

    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      WHERE true ${where}
      RETURN ev
      ORDER BY ev.createdAt DESC
      SKIP ${offset} LIMIT ${limit}
    `, params, 'READ'),
  ]);

  return {
    evaluations: results.map((r: any) => hydrateEvaluation(r.ev)),
    total: countResult[0]?.total || 0,
  };
}

/**
 * Get a single evaluation by ID.
 */
export async function getEvaluationById(
  evalId: string,
): Promise<MaterializedEvaluation | null> {
  const results = await neo4jQuery<any>(`
    MATCH (ev:Evaluation {id: $evalId})
    RETURN ev
  `, { evalId }, 'READ');

  if (results.length === 0) return null;
  return hydrateEvaluation(results[0].ev);
}

/**
 * Get the recurrence chain for a pattern — all past evaluations of this type.
 */
export async function getPatternRecurrenceChain(
  canvasId: string,
  patternName: string,
  limit = 10,
): Promise<MaterializedEvaluation[]> {
  const results = await neo4jQuery<any>(`
    MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
    WHERE ev.patternName = $patternName
    RETURN ev
    ORDER BY ev.createdAt DESC
    LIMIT ${limit}
  `, { canvasId, patternName }, 'READ');

  return results.map((r: any) => hydrateEvaluation(r.ev));
}

/**
 * Get session history for a canvas.
 */
export async function getSessionHistory(
  canvasId: string,
  limit = 20,
): Promise<EvalSession[]> {
  const results = await neo4jQuery<any>(`
    MATCH (c:Canvas {id: $canvasId})-[:HAS_SESSION]->(s:EvalSession)
    RETURN s
    ORDER BY s.startedAt DESC
    LIMIT ${limit}
  `, { canvasId }, 'READ');

  return results.map((r: any) => {
    const s = r.s.properties || r.s;
    return {
      id: s.id,
      canvasId: s.canvasId,
      userId: s.userId,
      startedAt: s.startedAt?.toString() || '',
      endedAt: s.endedAt?.toString() || null,
      patternsDetected: toNum(s.patternsDetected),
      evaluationsProduced: toNum(s.evaluationsProduced),
      evaluationsSurfaced: toNum(s.evaluationsSurfaced),
      evaluationsActed: toNum(s.evaluationsActed),
      triggerEvent: s.triggerEvent || 'manual',
    };
  });
}

// ============================================================================
// PUBLIC API: CANVAS MEMORY
// ============================================================================

/**
 * Get the accumulated memory for a canvas.
 */
export async function getCanvasMemory(
  userId: string,
  canvasId: string,
): Promise<CanvasMemory> {
  return loadOrCreateMemory(userId, canvasId);
}

/**
 * Check if a pattern is suppressed in memory (dismissed too many times).
 */
export async function isPatternSuppressed(
  userId: string,
  canvasId: string,
  patternName: string,
): Promise<boolean> {
  const memory = await loadOrCreateMemory(userId, canvasId);
  return memory.suppressedPatterns.includes(patternName);
}

/**
 * Get valued patterns — patterns the user consistently acts on.
 */
export async function getValuedPatterns(
  userId: string,
  canvasId: string,
): Promise<string[]> {
  const memory = await loadOrCreateMemory(userId, canvasId);
  return memory.valuedPatterns;
}

/**
 * Get preferred actions — capabilities the user has applied before.
 */
export async function getPreferredActions(
  userId: string,
  canvasId: string,
): Promise<string[]> {
  const memory = await loadOrCreateMemory(userId, canvasId);
  return memory.preferredActions;
}

/**
 * Unsuppress a pattern (user explicitly asks to see it again).
 */
export async function unsuppressPattern(
  userId: string,
  canvasId: string,
  patternName: string,
): Promise<void> {
  const memory = await loadOrCreateMemory(userId, canvasId);
  memory.suppressedPatterns = memory.suppressedPatterns.filter(p => p !== patternName);
  memory.updatedAt = new Date().toISOString();
  await saveMemory(memory);
}

/**
 * Clear all memory for a canvas. Nuclear option.
 */
export async function clearCanvasMemory(
  userId: string,
  canvasId: string,
): Promise<void> {
  await neo4jQuery(`
    MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:HAS_MEMORY]->(m:EvalMemory)
    DETACH DELETE m
  `, { canvasId, userId }, 'WRITE');

  logger.info({ canvasId }, '💾 [Store] Canvas memory cleared');
}

// ============================================================================
// PUBLIC API: ANALYTICS
// ============================================================================

/**
 * Get summary analytics for a canvas's evaluation history.
 */
export async function getEvaluationAnalytics(
  canvasId: string,
): Promise<{
  totalEvaluations: number;
  byStatus: Record<EvalStatus, number>;
  byLevel: Record<string, number>;
  byPattern: Array<{ patternName: string; count: number; actedCount: number }>;
  topActions: Array<{ actionId: string; usageCount: number }>;
  avgScore: number;
  engagementRate: number;
}> {
  const [statusCounts, levelCounts, patternCounts, actionCounts, scores] = await Promise.all([
    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      RETURN ev.status AS status, count(ev) AS count
    `, { canvasId }, 'READ'),

    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      RETURN ev.level AS level, count(ev) AS count
    `, { canvasId }, 'READ'),

    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      WITH ev.patternName AS patternName,
           count(ev) AS total,
           sum(CASE WHEN ev.status = 'acted' THEN 1 ELSE 0 END) AS acted
      RETURN patternName, total, acted
      ORDER BY total DESC
      LIMIT 20
    `, { canvasId }, 'READ'),

    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)-[:SUGGESTS_ACTION]->(na:NodeAction)
      WHERE ev.status = 'acted'
      RETURN na.actionId AS actionId, count(*) AS usageCount
      ORDER BY usageCount DESC
      LIMIT 10
    `, { canvasId }, 'READ'),

    neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      RETURN avg(ev.score) AS avgScore,
             count(ev) AS total,
             sum(CASE WHEN ev.status = 'acted' THEN 1 ELSE 0 END) AS acted
    `, { canvasId }, 'READ'),
  ]);

  const byStatus: Record<string, number> = {};
  for (const r of statusCounts) {
    byStatus[r.status] = toNum(r.count);
  }

  const byLevel: Record<string, number> = {};
  for (const r of levelCounts) {
    byLevel[r.level] = toNum(r.count);
  }

  const total = toNum(scores[0]?.total);
  const acted = toNum(scores[0]?.acted);

  return {
    totalEvaluations: total,
    byStatus: byStatus as Record<EvalStatus, number>,
    byLevel,
    byPattern: patternCounts.map((r: any) => ({
      patternName: r.patternName,
      count: toNum(r.total),
      actedCount: toNum(r.acted),
    })),
    topActions: actionCounts.map((r: any) => ({
      actionId: r.actionId,
      usageCount: toNum(r.usageCount),
    })),
    avgScore: toNum(scores[0]?.avgScore),
    engagementRate: total > 0 ? acted / total : 0,
  };
}

// ============================================================================
// MEMORY PERSISTENCE — Neo4j
// ============================================================================

async function loadOrCreateMemory(
  userId: string,
  canvasId: string,
): Promise<CanvasMemory> {
  try {
    const result = await neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId, userId: $userId})
      OPTIONAL MATCH (c)-[:HAS_MEMORY]->(m:EvalMemory)
      RETURN m
    `, { canvasId, userId }, 'READ');

    const rawNode = result[0]?.m;
    if (rawNode) {
      const raw = rawNode.properties || rawNode;
      return {
        canvasId,
        userId,
        totalSessions: toNum(raw.totalSessions),
        totalEvaluations: toNum(raw.totalEvaluations),
        totalActed: toNum(raw.totalActed),
        totalDismissed: toNum(raw.totalDismissed),
        patternFrequency: safeParse(raw.patternFrequencyJson, {}),
        suppressedPatterns: safeParse(raw.suppressedPatternsJson, []),
        valuedPatterns: safeParse(raw.valuedPatternsJson, []),
        preferredActions: safeParse(raw.preferredActionsJson, []),
        insightHistory: safeParse(raw.insightHistoryJson, []),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    logger.warn({ canvasId }, '💾 [Store] Failed to load memory — creating fresh');
  }

  return {
    canvasId,
    userId,
    totalSessions: 0,
    totalEvaluations: 0,
    totalActed: 0,
    totalDismissed: 0,
    patternFrequency: {},
    suppressedPatterns: [],
    valuedPatterns: [],
    preferredActions: [],
    insightHistory: [],
    updatedAt: new Date().toISOString(),
  };
}

async function saveMemory(memory: CanvasMemory): Promise<void> {
  try {
    await neo4jQuery(`
      MATCH (c:Canvas {id: $canvasId, userId: $userId})
      MERGE (c)-[:HAS_MEMORY]->(m:EvalMemory {canvasId: $canvasId})
      SET m.totalSessions = $totalSessions,
          m.totalEvaluations = $totalEvaluations,
          m.totalActed = $totalActed,
          m.totalDismissed = $totalDismissed,
          m.patternFrequencyJson = $patternFrequencyJson,
          m.suppressedPatternsJson = $suppressedPatternsJson,
          m.valuedPatternsJson = $valuedPatternsJson,
          m.preferredActionsJson = $preferredActionsJson,
          m.insightHistoryJson = $insightHistoryJson,
          m.updatedAt = $updatedAt
    `, {
      canvasId: memory.canvasId,
      userId: memory.userId,
      totalSessions: memory.totalSessions,
      totalEvaluations: memory.totalEvaluations,
      totalActed: memory.totalActed,
      totalDismissed: memory.totalDismissed,
      patternFrequencyJson: JSON.stringify(memory.patternFrequency),
      suppressedPatternsJson: JSON.stringify(memory.suppressedPatterns),
      valuedPatternsJson: JSON.stringify(memory.valuedPatterns),
      preferredActionsJson: JSON.stringify(memory.preferredActions),
      insightHistoryJson: JSON.stringify(memory.insightHistory),
      updatedAt: memory.updatedAt,
    }, 'WRITE');
  } catch (err: any) {
    logger.error({ err: err.message, canvasId: memory.canvasId },
      '💾 [Store] Failed to save memory');
  }
}

// ============================================================================
// INTERNAL: Find previous evaluation for recurrence tracking
// ============================================================================

async function findPreviousEvaluation(
  canvasId: string,
  patternName: string,
): Promise<string | null> {
  try {
    const result = await neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      WHERE ev.patternName = $patternName
      RETURN ev.id AS id
      ORDER BY ev.createdAt DESC
      LIMIT 1
    `, { canvasId, patternName }, 'READ');

    return result[0]?.id || null;
  } catch {
    return null;
  }
}

// ============================================================================
// HYDRATION — Neo4j record → TypeScript object
// ============================================================================

function hydrateEvaluation(raw: any): MaterializedEvaluation {
  // Neo4j driver returns Node objects with data under .properties
  // When query does RETURN ev, r.ev = { identity, labels, properties: {...} }
  const p = raw.properties || raw;
  return {
    id: p.id,
    canvasId: p.canvasId,
    userId: p.userId,
    sessionId: p.sessionId,
    patternId: p.patternId,
    patternName: p.patternName,
    level: p.level,
    title: p.title,
    insight: p.insight,
    reasoning: p.reasoning,
    suggestedActions: safeParse(p.suggestedActionsJson, []),
    score: toNum(p.score),
    confidence: toNum(p.confidence),
    impact: toNum(p.impact),
    urgency: toNum(p.urgency),
    decision: p.decision,
    automatable: Boolean(p.automatable),
    displayRank: toNum(p.displayRank),
    status: p.status || 'pending',
    createdAt: p.createdAt?.toString() || '',
    surfacedAt: p.surfacedAt?.toString() || null,
    seenAt: p.seenAt?.toString() || null,
    resolvedAt: p.resolvedAt?.toString() || null,
    resolvedAction: p.resolvedAction || null,
    previousEvalId: p.previousEvalId || null,
    recurrenceCount: toNum(p.recurrenceCount),
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function generateId(prefix: string): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${timestamp}_${random}`;
}

function toNum(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

function safeParse(json: any, fallback: any): any {
  if (!json) return fallback;
  if (Array.isArray(json) || typeof json === 'object') return json;
  if (typeof json !== 'string') return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}