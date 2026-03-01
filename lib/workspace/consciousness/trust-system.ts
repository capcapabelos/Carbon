// ═══════════════════════════════════════════════════════════════════
// lib/workspace/consciousness/trust-system.ts
//
// TRUST SYSTEM — Progressive autonomy through earned confidence
//
// Ciro doesn't become autonomous because time passes.
// Ciro becomes autonomous because it EARNS trust.
//
// The model tracks:
//   - Proposals made → outcomes observed
//   - Predictions → were they correct?
//   - Actions taken → did they help or hurt?
//   - User overrides → Ciro was wrong about something
//
// Trust level determines what Ciro can do without asking:
//   Level 0: ALWAYS ASK — Ciro proposes, user decides
//   Level 1: ACT ON SAFE — Ciro acts on read-only, asks on mutations
//   Level 2: ACT FREELY — Ciro acts and reports afterward
//
// Trust can go UP (correct predictions, successful actions) and
// DOWN (user overrides, failed actions, explicit demotion).
//
// The user can always override the trust level manually.
// ═══════════════════════════════════════════════════════════════════

import type { CanvasIntent } from '../types';

// ============================================================================
// TRUST STATE
// ============================================================================

export interface TrustState {
  /** Current autonomy level */
  level: 0 | 1 | 2;
  /** Trust score (0-100) that determines level transitions */
  score: number;
  /** Evidence that built (or reduced) trust */
  evidence: TrustEvidence[];
  /** Transition thresholds */
  thresholds: { toLevel1: number; toLevel2: number };
  /** Whether user manually set the level (overrides auto-calculation) */
  userOverride: boolean;
  /** Last time trust was re-evaluated */
  lastEvaluation: string;
}

export interface TrustEvidence {
  type: TrustEventType;
  description: string;
  impact: number; // positive = trust gained, negative = trust lost
  timestamp: string;
  actionId?: string;
}

export type TrustEventType =
  | 'correct_prediction'     // Ciro predicted something and it happened (+3)
  | 'successful_action'      // Action Ciro took/proposed worked (+2)
  | 'useful_insight'         // User engaged with Ciro's insight (+1)
  | 'user_followed_advice'   // User did what Ciro suggested (+2)
  | 'user_override'          // User rejected Ciro's suggestion (-2)
  | 'failed_action'          // Action Ciro took caused issues (-3)
  | 'missed_issue'           // Ciro missed something important (-2)
  | 'user_promoted'          // User explicitly increased autonomy (+10)
  | 'user_demoted'           // User explicitly decreased autonomy (-10)
  | 'time_decay';            // Natural decay toward baseline (-0.5/week)

// ============================================================================
// TRUST COMPUTATION
// ============================================================================

/**
 * Create a fresh trust state — starting point for new canvases.
 */
export function createInitialTrust(): TrustState {
  return {
    level: 0,
    score: 20,  // Start with a small base of trust
    evidence: [],
    thresholds: { toLevel1: 40, toLevel2: 75 },
    userOverride: false,
    lastEvaluation: new Date().toISOString(),
  };
}

/**
 * Record a trust event and recalculate the trust level.
 */
export function recordTrustEvent(
  state: TrustState,
  event: Omit<TrustEvidence, 'timestamp'>,
): TrustState {
  const evidence: TrustEvidence = {
    ...event,
    timestamp: new Date().toISOString(),
  };

  // Keep last 50 evidence items (sliding window)
  const allEvidence = [...state.evidence, evidence].slice(-50);

  // Calculate new score
  const newScore = calculateTrustScore(allEvidence);

  // Determine level (unless user manually overrode)
  let newLevel = state.level;
  if (!state.userOverride) {
    if (event.type === 'user_promoted') {
      newLevel = Math.min(2, state.level + 1) as 0 | 1 | 2;
    } else if (event.type === 'user_demoted') {
      newLevel = Math.max(0, state.level - 1) as 0 | 1 | 2;
    } else {
      newLevel = scoreToLevel(newScore, state.thresholds);
    }
  }

  // Handle manual overrides
  let userOverride = state.userOverride;
  if (event.type === 'user_promoted' || event.type === 'user_demoted') {
    userOverride = true;
  }

  return {
    level: newLevel,
    score: Math.max(0, Math.min(100, newScore)),
    evidence: allEvidence,
    thresholds: state.thresholds,
    userOverride,
    lastEvaluation: new Date().toISOString(),
  };
}

/**
 * Calculate trust score from evidence history.
 * Recent evidence weighs more than old evidence (temporal decay).
 */
function calculateTrustScore(evidence: TrustEvidence[]): number {
  if (evidence.length === 0) return 20;

  const now = Date.now();
  let weightedSum = 0;
  let weightTotal = 0;

  for (const e of evidence) {
    const ageHours = (now - new Date(e.timestamp).getTime()) / 3600000;
    // Exponential decay: events lose 50% weight per week
    const recencyWeight = Math.exp(-0.004 * ageHours);
    weightedSum += e.impact * recencyWeight;
    weightTotal += Math.abs(e.impact) * recencyWeight;
  }

  // Normalize to 0-100 range with base of 20
  const baseScore = 20;
  const normalizedDelta = weightTotal > 0 ? (weightedSum / weightTotal) * 80 : 0;
  return baseScore + normalizedDelta;
}

function scoreToLevel(
  score: number,
  thresholds: { toLevel1: number; toLevel2: number },
): 0 | 1 | 2 {
  // Hysteresis: require score to exceed threshold to go UP,
  // but only drop DOWN if score falls 10 points below threshold
  if (score >= thresholds.toLevel2) return 2;
  if (score >= thresholds.toLevel1) return 1;
  return 0;
}

// ============================================================================
// TRUST-BASED DECISION MAKING
// ============================================================================

/**
 * Should Ciro ask before executing this action?
 * Combines trust level with action risk assessment.
 */
export function shouldAskPermission(
  trust: TrustState,
  actionEffect: 'read' | 'write' | 'delete',
  actionRisk: 'low' | 'medium' | 'high',
): boolean {
  switch (trust.level) {
    case 0:
      // Always ask
      return true;

    case 1:
      // Act on safe operations, ask on risky ones
      if (actionEffect === 'read') return false;
      if (actionEffect === 'write' && actionRisk === 'low') return false;
      return true;

    case 2:
      // Act freely on everything except high-risk deletes
      if (actionEffect === 'delete' && actionRisk === 'high') return true;
      return false;

    default:
      return true;
  }
}

/**
 * Get the impact score for each event type.
 */
export function getEventImpact(type: TrustEventType): number {
  const impacts: Record<TrustEventType, number> = {
    correct_prediction: 3,
    successful_action: 2,
    useful_insight: 1,
    user_followed_advice: 2,
    user_override: -2,
    failed_action: -3,
    missed_issue: -2,
    user_promoted: 10,
    user_demoted: -10,
    time_decay: -0.5,
  };
  return impacts[type] || 0;
}

/**
 * Build a trust summary for display to the user.
 * This is the transparent view of WHY Ciro has this trust level.
 */
export function buildTrustSummary(trust: TrustState): TrustSummary {
  const recentPositive = trust.evidence
    .filter(e => e.impact > 0)
    .slice(-5)
    .map(e => e.description);

  const recentNegative = trust.evidence
    .filter(e => e.impact < 0)
    .slice(-3)
    .map(e => e.description);

  const levelDescriptions: Record<number, string> = {
    0: 'Ciro always asks before acting. Every action needs your approval.',
    1: 'Ciro acts on safe operations (analysis, reading) but asks before making changes.',
    2: 'Ciro acts freely and reports afterward. You can review and undo.',
  };

  const progressToNext = trust.level < 2
    ? {
        currentScore: Math.round(trust.score),
        nextThreshold: trust.level === 0 ? trust.thresholds.toLevel1 : trust.thresholds.toLevel2,
        remaining: Math.max(0, (trust.level === 0 ? trust.thresholds.toLevel1 : trust.thresholds.toLevel2) - trust.score),
      }
    : null;

  return {
    level: trust.level,
    description: levelDescriptions[trust.level],
    score: Math.round(trust.score),
    isManualOverride: trust.userOverride,
    positiveEvidence: recentPositive,
    negativeEvidence: recentNegative,
    progressToNext,
  };
}

export interface TrustSummary {
  level: 0 | 1 | 2;
  description: string;
  score: number;
  isManualOverride: boolean;
  positiveEvidence: string[];
  negativeEvidence: string[];
  progressToNext: {
    currentScore: number;
    nextThreshold: number;
    remaining: number;
  } | null;
}