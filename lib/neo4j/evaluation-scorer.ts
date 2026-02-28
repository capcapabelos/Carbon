// ═══════════════════════════════════════════════════════════════════════════════
// lib/neo4j/evaluation-scorer.ts — Scoring & Calibration System v1.0
// ═══════════════════════════════════════════════════════════════════════════════
//
// THE INTELLIGENT FILTER.
//
// Every evaluation cycle produces N evaluations. But showing all of them
// would overwhelm the user. This system decides WHAT surfaces and WHEN,
// calibrating itself to each user's engagement appetite over time.
//
// THREE RESPONSIBILITIES:
//
//   1. SCORING — Composite formula that ranks evaluations by real value
//   2. CALIBRATION — User appetite model that learns from engagement
//   3. GATING — Fatigue prevention, deduplication, throttling
//
// THE KEY INSIGHT:
//   A user who never clicks insights → system stays quiet (high threshold)
//   A user who acts on 3 of 5 recs → system starts proposing workflows
//   The threshold adapts continuously. No configuration needed.
//
// SCORING FORMULA:
//   rawScore = (confidence × W_CONF) + (impact × W_IMPACT) + (urgency × W_URG)
//   finalScore = rawScore × levelMultiplier × noveltyBoost − fatiguePenalty
//
// OUTPUT ROUTING:
//   score < suppressThreshold  → silenced (stored in memory only)
//   score < observeThreshold   → observation (ambient, non-intrusive)
//   score < recommendThreshold → recommendation (actionable card)
//   score ≥ recommendThreshold → proposal (workflow-ready)
//
// ═══════════════════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';
import type { AIEvaluation, SuggestedAction } from '@/lib/neo4j/ai-evaluator';

// ============================================================================
// TYPES
// ============================================================================

/** A scored evaluation ready for output routing. */
export interface ScoredEvaluation {
  /** Original evaluation data */
  evaluation: AIEvaluation;

  /** Composite score (0-1) */
  score: number;

  /** Score components for transparency */
  scoreBreakdown: {
    rawScore: number;
    levelMultiplier: number;
    noveltyBoost: number;
    fatiguePenalty: number;
    finalScore: number;
  };

  /** Output decision */
  decision: 'suppress' | 'observe' | 'recommend' | 'propose';

  /** Whether this was deduplicated (similar to a recent evaluation) */
  deduplicated: boolean;

  /** Session display rank (1 = show first) */
  displayRank: number;
}

/** User's calibration profile — how they engage with evaluations. */
export interface UserCalibration {
  canvasId: string;
  userId: string;

  // ── Engagement metrics ──
  /** Total evaluations surfaced to this user on this canvas */
  totalSurfaced: number;
  /** Total evaluations the user acted on (clicked, applied, etc.) */
  totalActed: number;
  /** Total evaluations the user dismissed */
  totalDismissed: number;
  /** Total evaluations that expired without interaction */
  totalExpired: number;

  // ── Appetite model ──
  /** Engagement ratio: totalActed / totalSurfaced (0-1) */
  engagementRatio: number;
  /** Current threshold — evaluations below this score are suppressed */
  suppressThreshold: number;
  /** Current observation threshold */
  observeThreshold: number;
  /** Current recommendation threshold */
  recommendThreshold: number;

  // ── Fatigue state ──
  /** Evaluations surfaced in the current session */
  sessionSurfacedCount: number;
  /** Pattern names recently surfaced (for deduplication) */
  recentPatterns: string[];
  /** Timestamp of last evaluation surfaced */
  lastSurfacedAt: string | null;

  // ── Level preferences (learned from interaction) ──
  /** How often user engages with observations (0-1) */
  observationAffinity: number;
  /** How often user engages with recommendations (0-1) */
  recommendationAffinity: number;
  /** How often user engages with proposals (0-1) */
  proposalAffinity: number;

  // ── Timestamps ──
  createdAt: string;
  updatedAt: string;
}

/** Result of scoring an evaluation batch. */
export interface ScoringResult {
  /** All scored evaluations (including suppressed) */
  all: ScoredEvaluation[];

  /** Only evaluations that passed the gate — ready to show */
  surfaced: ScoredEvaluation[];

  /** Evaluations that were suppressed */
  suppressed: ScoredEvaluation[];

  /** Updated calibration profile */
  calibration: UserCalibration;

  /** Stats */
  stats: {
    inputCount: number;
    surfacedCount: number;
    suppressedCount: number;
    deduplicatedCount: number;
    observeCount: number;
    recommendCount: number;
    proposeCount: number;
    avgScore: number;
    durationMs: number;
  };
}

// ============================================================================
// SCORING WEIGHTS — Tuned for data ecosystem analysis
// ============================================================================

/** Core scoring weights (sum = 1.0) */
const W_CONFIDENCE = 0.25;
const W_IMPACT     = 0.45;
const W_URGENCY    = 0.30;

/** Level multipliers — proposals naturally score higher */
const LEVEL_MULTIPLIER: Record<string, number> = {
  observation:    0.7,
  recommendation: 1.0,
  proposal:       1.15,
};

/** Novelty boost: first time seeing this pattern type = boosted */
const NOVELTY_BOOST_NEW = 1.15;
const NOVELTY_BOOST_REPEAT = 0.85;

/** Session fatigue: penalty per evaluation already surfaced this session */
const FATIGUE_PER_ITEM = 0.03;

/** Maximum evaluations to surface per session */
const MAX_PER_SESSION = 8;

/** Cooldown: minimum seconds between surfacing same pattern name */
const PATTERN_COOLDOWN_SECONDS = 3600; // 1 hour

/** Deduplication: max recent patterns to track */
const MAX_RECENT_PATTERNS = 50;

// ============================================================================
// DEFAULT THRESHOLDS — Conservative start, adapts over time
// ============================================================================

const DEFAULT_CALIBRATION: Omit<UserCalibration, 'canvasId' | 'userId'> = {
  totalSurfaced: 0,
  totalActed: 0,
  totalDismissed: 0,
  totalExpired: 0,
  engagementRatio: 0.5,   // Assume moderate engagement initially
  suppressThreshold: 0.25, // Only suppress very low scores
  observeThreshold: 0.40,  // Observations need modest signal
  recommendThreshold: 0.60, // Recommendations need clear signal
  sessionSurfacedCount: 0,
  recentPatterns: [],
  lastSurfacedAt: null,
  observationAffinity: 0.5,
  recommendationAffinity: 0.5,
  proposalAffinity: 0.5,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Score and gate a batch of AI evaluations.
 *
 * Takes raw evaluations from the AI Evaluator, applies the scoring
 * formula, checks against the user's calibration profile, and
 * returns only what should be surfaced.
 *
 * @param evaluations — From evaluatePatterns()
 * @param userId      — The tenant
 * @param canvasId    — The canvas organism
 * @returns Scored and gated evaluations
 */
export async function scoreEvaluations(
  evaluations: AIEvaluation[],
  userId: string,
  canvasId: string,
): Promise<ScoringResult> {
  const t0 = Date.now();

  if (evaluations.length === 0) {
    const cal = await loadOrCreateCalibration(userId, canvasId);
    return emptyResult(cal, t0);
  }

  // ── Load user calibration ──
  const calibration = await loadOrCreateCalibration(userId, canvasId);

  // ── Score each evaluation ──
  const scored: ScoredEvaluation[] = evaluations.map((evaluation, index) => {
    return scoreOne(evaluation, calibration, index);
  });

  // ── Sort by score descending ──
  scored.sort((a, b) => b.score - a.score);

  // ── Apply session gate ──
  const gated = applySessionGate(scored, calibration);

  // ── Assign display ranks ──
  let rank = 1;
  for (const s of gated.surfaced) {
    s.displayRank = rank++;
  }

  // ── Update calibration state for this session ──
  calibration.sessionSurfacedCount += gated.surfaced.length;
  const now = new Date().toISOString();
  if (gated.surfaced.length > 0) {
    calibration.lastSurfacedAt = now;
  }

  // Track recent patterns for deduplication
  for (const s of gated.surfaced) {
    const patternName = s.evaluation.patternId.split('__')[0];
    if (!calibration.recentPatterns.includes(patternName)) {
      calibration.recentPatterns.unshift(patternName);
    }
  }
  calibration.recentPatterns = calibration.recentPatterns.slice(0, MAX_RECENT_PATTERNS);
  calibration.updatedAt = now;

  // ── Persist calibration ──
  await saveCalibration(calibration);

  const durationMs = Date.now() - t0;
  const surfacedScores = gated.surfaced.map(s => s.score);
  const avgScore = surfacedScores.length > 0
    ? surfacedScores.reduce((a, b) => a + b, 0) / surfacedScores.length
    : 0;

  const result: ScoringResult = {
    all: scored,
    surfaced: gated.surfaced,
    suppressed: gated.suppressed,
    calibration,
    stats: {
      inputCount: evaluations.length,
      surfacedCount: gated.surfaced.length,
      suppressedCount: gated.suppressed.length,
      deduplicatedCount: scored.filter(s => s.deduplicated).length,
      observeCount: gated.surfaced.filter(s => s.decision === 'observe').length,
      recommendCount: gated.surfaced.filter(s => s.decision === 'recommend').length,
      proposeCount: gated.surfaced.filter(s => s.decision === 'propose').length,
      avgScore,
      durationMs,
    },
  };

  logger.info({
    canvasId,
    input: evaluations.length,
    surfaced: gated.surfaced.length,
    suppressed: gated.suppressed.length,
    avgScore: avgScore.toFixed(3),
    durationMs,
  }, '📊 [Scorer] Evaluation batch scored and gated');

  return result;
}

// ============================================================================
// CORE SCORING — The formula
// ============================================================================

function scoreOne(
  evaluation: AIEvaluation,
  calibration: UserCalibration,
  batchIndex: number,
): ScoredEvaluation {
  // ── Raw score: weighted sum of confidence, impact, urgency ──
  const rawScore =
    (evaluation.confidence * W_CONFIDENCE) +
    (evaluation.impact * W_IMPACT) +
    (evaluation.urgency * W_URGENCY);

  // ── Level multiplier ──
  const levelMult = LEVEL_MULTIPLIER[evaluation.level] || 1.0;

  // ── Novelty boost ──
  const patternName = evaluation.patternId.split('__')[0];
  const isRepeat = calibration.recentPatterns.includes(patternName);
  const noveltyBoost = isRepeat ? NOVELTY_BOOST_REPEAT : NOVELTY_BOOST_NEW;

  // ── Fatigue penalty ──
  const fatiguePenalty = calibration.sessionSurfacedCount * FATIGUE_PER_ITEM;

  // ── Affinity adjustment: boost levels the user engages with ──
  let affinityMult = 1.0;
  if (evaluation.level === 'observation') {
    affinityMult = 0.8 + (calibration.observationAffinity * 0.4);
  } else if (evaluation.level === 'recommendation') {
    affinityMult = 0.8 + (calibration.recommendationAffinity * 0.4);
  } else if (evaluation.level === 'proposal') {
    affinityMult = 0.8 + (calibration.proposalAffinity * 0.4);
  }

  // ── Final score ──
  const finalScore = clamp(
    (rawScore * levelMult * noveltyBoost * affinityMult) - fatiguePenalty
  );

  // ── Deduplication check ──
  const deduplicated = isRepeat && !isCooldownExpired(calibration.lastSurfacedAt);

  // ── Route decision ──
  let decision: ScoredEvaluation['decision'];
  if (deduplicated || finalScore < calibration.suppressThreshold) {
    decision = 'suppress';
  } else if (finalScore < calibration.observeThreshold) {
    decision = 'observe';
  } else if (finalScore < calibration.recommendThreshold) {
    decision = 'recommend';
  } else {
    decision = 'propose';
  }

  return {
    evaluation,
    score: finalScore,
    scoreBreakdown: {
      rawScore,
      levelMultiplier: levelMult,
      noveltyBoost,
      fatiguePenalty,
      finalScore,
    },
    decision,
    deduplicated,
    displayRank: 0, // Assigned after sorting
  };
}

function isCooldownExpired(lastSurfacedAt: string | null): boolean {
  if (!lastSurfacedAt) return true;
  const elapsed = (Date.now() - new Date(lastSurfacedAt).getTime()) / 1000;
  return elapsed >= PATTERN_COOLDOWN_SECONDS;
}

// ============================================================================
// SESSION GATING — Enforce per-session limits
// ============================================================================

function applySessionGate(
  scored: ScoredEvaluation[],
  calibration: UserCalibration,
): { surfaced: ScoredEvaluation[]; suppressed: ScoredEvaluation[] } {
  const remaining = MAX_PER_SESSION - calibration.sessionSurfacedCount;
  const surfaced: ScoredEvaluation[] = [];
  const suppressed: ScoredEvaluation[] = [];

  // Track pattern names surfaced in this batch for intra-batch dedup
  const batchPatterns = new Set<string>();

  for (const s of scored) {
    if (s.decision === 'suppress') {
      suppressed.push(s);
      continue;
    }

    // Session limit
    if (surfaced.length >= remaining) {
      s.decision = 'suppress';
      suppressed.push(s);
      continue;
    }

    // Intra-batch dedup: only one evaluation per base pattern name
    const baseName = s.evaluation.patternId.split('__')[0];
    if (batchPatterns.has(baseName)) {
      // Allow if it's a higher level (e.g., keep proposal, drop observation)
      const existing = surfaced.find(
        e => e.evaluation.patternId.split('__')[0] === baseName
      );
      if (existing && levelRank(s.evaluation.level) <= levelRank(existing.evaluation.level)) {
        s.decision = 'suppress';
        s.deduplicated = true;
        suppressed.push(s);
        continue;
      }
      // Replace the lower-level one
      if (existing) {
        existing.decision = 'suppress';
        existing.deduplicated = true;
        const idx = surfaced.indexOf(existing);
        if (idx >= 0) {
          surfaced.splice(idx, 1);
          suppressed.push(existing);
        }
      }
    }

    batchPatterns.add(baseName);
    surfaced.push(s);
  }

  return { surfaced, suppressed };
}

function levelRank(level: string): number {
  switch (level) {
    case 'proposal': return 3;
    case 'recommendation': return 2;
    case 'observation': return 1;
    default: return 0;
  }
}

// ============================================================================
// CALIBRATION PERSISTENCE — Neo4j + Supabase
// ============================================================================

/**
 * Load user calibration from Neo4j, or create default if first time.
 */
async function loadOrCreateCalibration(
  userId: string,
  canvasId: string,
): Promise<UserCalibration> {
  try {
    const result = await neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId, userId: $userId})
      OPTIONAL MATCH (c)-[:HAS_CALIBRATION]->(cal:UserCalibration)
      RETURN cal
    `, { canvasId, userId }, 'READ');

    const raw = result[0]?.cal;

    if (raw) {
      return {
        canvasId,
        userId,
        totalSurfaced: toNum(raw.totalSurfaced),
        totalActed: toNum(raw.totalActed),
        totalDismissed: toNum(raw.totalDismissed),
        totalExpired: toNum(raw.totalExpired),
        engagementRatio: toNum(raw.engagementRatio),
        suppressThreshold: toNum(raw.suppressThreshold),
        observeThreshold: toNum(raw.observeThreshold),
        recommendThreshold: toNum(raw.recommendThreshold),
        sessionSurfacedCount: toNum(raw.sessionSurfacedCount),
        recentPatterns: safeParse(raw.recentPatterns, []),
        lastSurfacedAt: raw.lastSurfacedAt || null,
        observationAffinity: toNum(raw.observationAffinity),
        recommendationAffinity: toNum(raw.recommendationAffinity),
        proposalAffinity: toNum(raw.proposalAffinity),
        createdAt: raw.createdAt || new Date().toISOString(),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      };
    }
  } catch (err) {
    logger.warn({ canvasId, userId }, '📊 [Scorer] Failed to load calibration — using defaults');
  }

  return {
    canvasId,
    userId,
    ...DEFAULT_CALIBRATION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Persist calibration to Neo4j.
 */
async function saveCalibration(cal: UserCalibration): Promise<void> {
  try {
    await neo4jQuery(`
      MATCH (c:Canvas {id: $canvasId, userId: $userId})
      MERGE (c)-[:HAS_CALIBRATION]->(cal:UserCalibration {canvasId: $canvasId})
      SET cal.totalSurfaced = $totalSurfaced,
          cal.totalActed = $totalActed,
          cal.totalDismissed = $totalDismissed,
          cal.totalExpired = $totalExpired,
          cal.engagementRatio = $engagementRatio,
          cal.suppressThreshold = $suppressThreshold,
          cal.observeThreshold = $observeThreshold,
          cal.recommendThreshold = $recommendThreshold,
          cal.sessionSurfacedCount = $sessionSurfacedCount,
          cal.recentPatterns = $recentPatternsJson,
          cal.lastSurfacedAt = $lastSurfacedAt,
          cal.observationAffinity = $observationAffinity,
          cal.recommendationAffinity = $recommendationAffinity,
          cal.proposalAffinity = $proposalAffinity,
          cal.updatedAt = $updatedAt
    `, {
      canvasId: cal.canvasId,
      userId: cal.userId,
      totalSurfaced: cal.totalSurfaced,
      totalActed: cal.totalActed,
      totalDismissed: cal.totalDismissed,
      totalExpired: cal.totalExpired,
      engagementRatio: cal.engagementRatio,
      suppressThreshold: cal.suppressThreshold,
      observeThreshold: cal.observeThreshold,
      recommendThreshold: cal.recommendThreshold,
      sessionSurfacedCount: cal.sessionSurfacedCount,
      recentPatternsJson: JSON.stringify(cal.recentPatterns),
      lastSurfacedAt: cal.lastSurfacedAt,
      observationAffinity: cal.observationAffinity,
      recommendationAffinity: cal.recommendationAffinity,
      proposalAffinity: cal.proposalAffinity,
      updatedAt: cal.updatedAt,
    }, 'WRITE');
  } catch (err: any) {
    logger.error({ err: err.message, canvasId: cal.canvasId },
      '📊 [Scorer] Failed to save calibration');
  }
}

// ============================================================================
// USER FEEDBACK — Recalibrate based on user actions
// ============================================================================

/**
 * Record user feedback on a surfaced evaluation.
 * This is the learning signal that calibrates the system over time.
 *
 * @param userId    — The tenant
 * @param canvasId  — The canvas
 * @param evaluationId — The evaluation that received feedback
 * @param action    — What the user did
 */
export async function recordFeedback(
  userId: string,
  canvasId: string,
  evaluationId: string,
  action: 'acted' | 'dismissed' | 'deferred' | 'expanded',
): Promise<UserCalibration> {
  const cal = await loadOrCreateCalibration(userId, canvasId);

  // ── Update counters ──
  switch (action) {
    case 'acted':
      cal.totalActed++;
      cal.totalSurfaced++; // Counted on surface, but ensure consistency
      break;
    case 'dismissed':
      cal.totalDismissed++;
      break;
    case 'deferred':
      // No counter change — user acknowledged but didn't act
      break;
    case 'expanded':
      // User wanted more detail — counts as positive engagement
      cal.totalActed += 0.5; // Partial credit
      break;
  }

  // ── Recalculate engagement ratio ──
  const totalInteractions = cal.totalActed + cal.totalDismissed + cal.totalExpired;
  if (totalInteractions > 0) {
    cal.engagementRatio = cal.totalActed / totalInteractions;
  }

  // ── Adapt thresholds based on engagement ──
  recalibrateThresholds(cal);

  // ── Update level affinities ──
  // (In a real system, we'd track which level the evaluation was.
  //  For now we adjust globally.)
  if (action === 'acted' || action === 'expanded') {
    // User is engaged — lower thresholds slightly (show more)
    cal.suppressThreshold = Math.max(0.10, cal.suppressThreshold - 0.01);
    cal.observeThreshold = Math.max(0.25, cal.observeThreshold - 0.01);
    cal.recommendThreshold = Math.max(0.45, cal.recommendThreshold - 0.01);
  } else if (action === 'dismissed') {
    // User is not interested — raise thresholds slightly (show less)
    cal.suppressThreshold = Math.min(0.50, cal.suppressThreshold + 0.02);
    cal.observeThreshold = Math.min(0.60, cal.observeThreshold + 0.02);
    cal.recommendThreshold = Math.min(0.80, cal.recommendThreshold + 0.02);
  }

  cal.updatedAt = new Date().toISOString();
  await saveCalibration(cal);

  logger.info({
    canvasId, action,
    engagementRatio: cal.engagementRatio.toFixed(3),
    suppressThreshold: cal.suppressThreshold.toFixed(3),
  }, '📊 [Scorer] Calibration updated from user feedback');

  return cal;
}

/**
 * Recalibrate thresholds based on accumulated engagement data.
 *
 * Strategy:
 *   - High engagement (>0.6) → lower thresholds → show more
 *   - Medium engagement (0.3-0.6) → keep thresholds stable
 *   - Low engagement (<0.3) → raise thresholds → show less
 *
 * The system converges on the user's natural appetite without
 * explicit configuration. A "quiet" user gets fewer, higher-quality
 * evaluations. An "active" user gets more, including proposals.
 */
function recalibrateThresholds(cal: UserCalibration): void {
  const ratio = cal.engagementRatio;

  if (cal.totalSurfaced < 5) {
    // Not enough data yet — keep defaults
    return;
  }

  if (ratio > 0.6) {
    // High engagement — user wants more
    cal.suppressThreshold = lerp(cal.suppressThreshold, 0.15, 0.1);
    cal.observeThreshold = lerp(cal.observeThreshold, 0.30, 0.1);
    cal.recommendThreshold = lerp(cal.recommendThreshold, 0.50, 0.1);

    // Boost proposal affinity
    cal.proposalAffinity = Math.min(1.0, cal.proposalAffinity + 0.05);
  } else if (ratio < 0.3) {
    // Low engagement — user wants less, only high-value
    cal.suppressThreshold = lerp(cal.suppressThreshold, 0.40, 0.1);
    cal.observeThreshold = lerp(cal.observeThreshold, 0.55, 0.1);
    cal.recommendThreshold = lerp(cal.recommendThreshold, 0.70, 0.1);

    // Reduce observation affinity (user doesn't care about small insights)
    cal.observationAffinity = Math.max(0.1, cal.observationAffinity - 0.05);
  }
  // Middle range (0.3-0.6): thresholds drift toward center naturally
}

// ============================================================================
// SESSION MANAGEMENT
// ============================================================================

/**
 * Reset session counters. Call when the user opens a canvas.
 * This allows fresh evaluations to appear in the new session.
 */
export async function resetSession(
  userId: string,
  canvasId: string,
): Promise<void> {
  const cal = await loadOrCreateCalibration(userId, canvasId);
  cal.sessionSurfacedCount = 0;
  cal.updatedAt = new Date().toISOString();
  await saveCalibration(cal);

  logger.info({ canvasId }, '📊 [Scorer] Session reset');
}

/**
 * Expire old evaluations that were surfaced but never interacted with.
 * Call periodically (e.g., every 24h or at session start).
 *
 * @param maxAgeHours — How old an unseen evaluation must be to expire
 */
export async function expireStaleEvaluations(
  userId: string,
  canvasId: string,
  maxAgeHours = 48,
): Promise<number> {
  const cal = await loadOrCreateCalibration(userId, canvasId);

  try {
    const result = await neo4jQuery<any>(`
      MATCH (c:Canvas {id: $canvasId})-[:HAS_EVALUATION]->(ev:Evaluation)
      WHERE ev.status = 'surfaced'
        AND ev.surfacedAt < datetime() - duration('PT${maxAgeHours}H')
      SET ev.status = 'expired', ev.expiredAt = datetime()
      RETURN count(ev) AS expired
    `, { canvasId }, 'WRITE');

    const expiredCount = result[0]?.expired || 0;

    if (expiredCount > 0) {
      cal.totalExpired += expiredCount;
      // Recalibrate based on expiration (counts as non-engagement)
      const totalInteractions = cal.totalActed + cal.totalDismissed + cal.totalExpired;
      if (totalInteractions > 0) {
        cal.engagementRatio = cal.totalActed / totalInteractions;
      }
      recalibrateThresholds(cal);
      await saveCalibration(cal);

      logger.info({ canvasId, expiredCount },
        '📊 [Scorer] Expired stale evaluations');
    }

    return expiredCount;
  } catch (err: any) {
    logger.error({ err: err.message }, '📊 [Scorer] Failed to expire evaluations');
    return 0;
  }
}

// ============================================================================
// UPDATE LEVEL AFFINITIES — More granular feedback
// ============================================================================

/**
 * Update affinity for a specific evaluation level.
 * Called when we know which level the user interacted with.
 *
 * @param level  — Which level was interacted with
 * @param positive — Was the interaction positive (acted/expanded)?
 */
export async function updateLevelAffinity(
  userId: string,
  canvasId: string,
  level: 'observation' | 'recommendation' | 'proposal',
  positive: boolean,
): Promise<void> {
  const cal = await loadOrCreateCalibration(userId, canvasId);
  const delta = positive ? 0.05 : -0.05;

  switch (level) {
    case 'observation':
      cal.observationAffinity = clamp(cal.observationAffinity + delta);
      break;
    case 'recommendation':
      cal.recommendationAffinity = clamp(cal.recommendationAffinity + delta);
      break;
    case 'proposal':
      cal.proposalAffinity = clamp(cal.proposalAffinity + delta);
      break;
  }

  cal.updatedAt = new Date().toISOString();
  await saveCalibration(cal);
}

// ============================================================================
// DIAGNOSTICS — Inspect the scoring system
// ============================================================================

/**
 * Get the current calibration profile for a canvas.
 * Useful for debugging and admin dashboards.
 */
export async function getCalibration(
  userId: string,
  canvasId: string,
): Promise<UserCalibration> {
  return loadOrCreateCalibration(userId, canvasId);
}

/**
 * Manually override calibration thresholds.
 * Escape hatch for power users or admin tools.
 */
export async function overrideThresholds(
  userId: string,
  canvasId: string,
  thresholds: {
    suppressThreshold?: number;
    observeThreshold?: number;
    recommendThreshold?: number;
  },
): Promise<UserCalibration> {
  const cal = await loadOrCreateCalibration(userId, canvasId);

  if (thresholds.suppressThreshold !== undefined) {
    cal.suppressThreshold = clamp(thresholds.suppressThreshold);
  }
  if (thresholds.observeThreshold !== undefined) {
    cal.observeThreshold = clamp(thresholds.observeThreshold);
  }
  if (thresholds.recommendThreshold !== undefined) {
    cal.recommendThreshold = clamp(thresholds.recommendThreshold);
  }

  cal.updatedAt = new Date().toISOString();
  await saveCalibration(cal);
  return cal;
}

/**
 * Simulate scoring without persisting. For testing & previews.
 */
export function simulateScore(
  evaluation: AIEvaluation,
  calibration?: Partial<UserCalibration>,
): ScoredEvaluation {
  const cal: UserCalibration = {
    canvasId: 'sim',
    userId: 'sim',
    ...DEFAULT_CALIBRATION,
    ...calibration,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return scoreOne(evaluation, cal, 0);
}

// ============================================================================
// HELPERS
// ============================================================================

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(current: number, target: number, speed: number): number {
  return current + (target - current) * speed;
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
  if (Array.isArray(json)) return json;
  if (typeof json !== 'string') return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function emptyResult(cal: UserCalibration, t0: number): ScoringResult {
  return {
    all: [],
    surfaced: [],
    suppressed: [],
    calibration: cal,
    stats: {
      inputCount: 0,
      surfacedCount: 0,
      suppressedCount: 0,
      deduplicatedCount: 0,
      observeCount: 0,
      recommendCount: 0,
      proposeCount: 0,
      avgScore: 0,
      durationMs: Date.now() - t0,
    },
  };
}