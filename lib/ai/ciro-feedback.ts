// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-feedback.ts — Feedback Integration v2.0 (Metabolism)
// ═══════════════════════════════════════════════════════════════════
//
// THIS IS WHAT MAKES THE LOOP A LOOP — AND NOW, WHAT MAKES IT LEARN.
//
// v1.0: execute → integrate → evolve → new intentions emerge
// v2.0: execute → integrate → LEARN → evolve → new intentions emerge
//
// v2.0 CHANGES (EMERGENT METABOLISM):
//   Three new learning functions in the integration pipeline:
//
//   10. learnTechniqueEffectiveness — For each step, record how
//       effective this step type was in this context. EMA-smoothed.
//
//   11. extractAndStorePattern — If the action succeeded, abstract
//       the concrete steps into a reusable CompositionPattern.
//
//   12. recordFailureAsBlindSpot — If the action failed, record
//       the approach so Ciro doesn't repeat it.
//
//   These write to mind.capabilitySemantics — the same structure
//   ciro-composer reads when deciding how to compose. This closes
//   the metabolic loop: action → learn → compose better.
//
// THE FEEDBACK FUNCTIONS (now 12):
//   1. Hypothesis resolution    — confirm/invalidate from evidence
//   2. Gap closure              — close, downgrade, or escalate
//   3. Pattern discovery        — new patterns from execution insights
//   4. Attention shift          — move focus based on findings
//   5. Awareness update         — shift sentiment from results
//   6. Investigation advance    — record step outcomes, advance plan
//   7. Follow-up generation     — create new follow-ups from results
//   8. Action memory            — persistent record richer than actionLog
//   9. Intention lifecycle      — mark completed, generate derived
//  10. Technique learning       — step-level effectiveness tracking
//  11. Pattern extraction       — abstract successful actions into recipes
//  12. Blind spot recording     — learn from failures
//
// ═══════════════════════════════════════════════════════════════════

import type {
  CiroMind,
  Hypothesis,
  KnownPattern,
  KnownGap,
  AwarenessState,
} from '@/lib/ai/ciro-mind';
import {
  logAction,
  addFollowUp,
  proposeHypothesis,
  resolveHypothesis,
  advanceInvestigation,
  recordTechniqueOutcome,
  storeCompositionPattern,
  recordBlindSpot,
  updateAutonomyProfile,
} from '@/lib/ai/ciro-mind';
import type { CiroIntention } from '@/lib/ai/ciro-intentions';
import type { ExecutionResult, StepResult } from '@/lib/ai/ciro-executor';
import type { PerceivedIntelligence } from '@/lib/ai/ciro-perception';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface FeedbackReport {
  mindMutations: {
    hypothesesUpdated: string[];
    gapsResolved: string[];
    gapsEscalated: string[];
    patternsDiscovered: string[];
    attentionShifts: Record<string, number>;
    awarenessChange: string | null;
    investigationsAdvanced: string[];
    followUpsCreated: string[];
    followUpsResolved: string[];
    /** NEW v2.0: techniques learned/updated */
    techniquesLearned: string[];
    /** NEW v2.0: composition patterns extracted */
    patternsExtracted: string[];
    /** NEW v2.0: blind spots recorded */
    blindSpotsRecorded: string[];
  };
  narrative: string;
  shouldSurface: boolean;
  proactiveMessage: string | null;
  insight: string;
}

export interface ActionMemoryEntry {
  intentionId: string;
  actionId: string;
  category: string;
  description: string;
  outcome: 'success' | 'partial' | 'failed' | 'blocked';
  insight: string;
  mindImpact: string;
  targets: string[];
  timestamp: string;
  /** NEW v2.0: step-level effectiveness data for metabolic learning */
  stepEffectiveness?: Array<{ stepType: string; success: boolean; durationMs: number }>;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_ACTION_MEMORY = 30;
const MAX_KNOWN_PATTERNS = 10;
const MAX_KNOWN_GAPS = 15;
const MAX_URGENT_CONCERNS = 8;
const MAX_OPPORTUNITIES = 8;

const SENTIMENT_LADDER: AwarenessState['overallSentiment'][] = [
  'critical_concern', 'cautious', 'stable', 'cautious_optimism', 'confident',
];

// ============================================================================
// MAIN ENTRY — Integrate execution results into the mind
// ============================================================================

export function integrateResults(
  mind: CiroMind,
  intention: CiroIntention,
  result: ExecutionResult,
  perception: PerceivedIntelligence | null,
): FeedbackReport {
  const report: FeedbackReport = {
    mindMutations: {
      hypothesesUpdated: [],
      gapsResolved: [],
      gapsEscalated: [],
      patternsDiscovered: [],
      attentionShifts: {},
      awarenessChange: null,
      investigationsAdvanced: [],
      followUpsCreated: [],
      followUpsResolved: [],
      techniquesLearned: [],
      patternsExtracted: [],
      blindSpotsRecorded: [],
    },
    narrative: '',
    shouldSurface: false,
    proactiveMessage: null,
    insight: '',
  };

  const insight = extractPrimaryInsight(result);
  report.insight = insight;

  // ── Original 9 integrations ──
  integrateHypothesis(mind, intention, result, insight, report);
  integrateGaps(mind, intention, result, insight, report);
  integratePatterns(mind, intention, result, insight, report);
  integrateAttention(mind, intention, result, report);
  integrateAwareness(mind, intention, result, insight, report);
  integrateInvestigation(mind, intention, result, insight, report);
  integrateFollowUps(mind, intention, result, insight, report);
  integrateActionLog(mind, intention, result, insight, report);
  integrateIntentionStatus(mind, intention, result);

  // ── NEW v2.0: Metabolic learning (10-12) ──
  learnTechniqueEffectiveness(mind, intention, result, report);
  extractAndStorePattern(mind, intention, result, insight, report);
  recordFailureAsBlindSpot(mind, intention, result, report);

  // ── Build narrative ──
  report.narrative = buildFeedbackNarrative(report);

  // ── Surfacing decision ──
  report.shouldSurface = shouldSurfaceToUser(report, result);
  if (report.shouldSurface) {
    report.proactiveMessage = buildProactiveMessage(report, intention, result);
  }

  logger.info({
    canvasId: mind.canvasId,
    actionId: result.actionId,
    status: result.status,
    hypotheses: report.mindMutations.hypothesesUpdated.length,
    gaps: report.mindMutations.gapsResolved.length,
    patterns: report.mindMutations.patternsDiscovered.length,
    techniques: report.mindMutations.techniquesLearned.length,
    learnedPatterns: report.mindMutations.patternsExtracted.length,
    blindSpots: report.mindMutations.blindSpotsRecorded.length,
    shouldSurface: report.shouldSurface,
  }, '🔄 [Feedback] Results integrated into mind (metabolic)');

  return report;
}

// ============================================================================
// 1. HYPOTHESIS RESOLUTION
// ============================================================================

function integrateHypothesis(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  if (intention.source.type !== 'hypothesis') return;
 const hyp = intention.source.type === 'hypothesis'
 //@ts-ignore
  ? mind.hypotheses.find(h => h.id === intention.source.hypothesisId)
  : undefined;
  if (!hyp || hyp.status !== 'active') return;

  const hasInsight = insight.length > 0;
  if (!hasInsight) {
    hyp.evidenceFor.push(`Action executed (${result.status}) but no clear evidence produced`);
    report.mindMutations.hypothesesUpdated.push(hyp.id);
    return;
  }

  const signals = analyzeInsightSignals(insight);
  if (signals.supports) {
    hyp.evidenceFor.push(truncate(insight, 150));
    if (hyp.evidenceFor.length >= 3 && hyp.evidenceAgainst.length === 0) {
      resolveHypothesis(mind, hyp.id, true, 'Auto-confirmed: sufficient supporting evidence');
    }
  } else if (signals.contradicts) {
    hyp.evidenceAgainst.push(truncate(insight, 150));
    if (hyp.evidenceAgainst.length >= 2 && hyp.evidenceAgainst.length > hyp.evidenceFor.length) {
      resolveHypothesis(mind, hyp.id, false, 'Auto-invalidated: contradicting evidence outweighs support');
    }
  } else {
    hyp.evidenceFor.push(`Partial: ${truncate(insight, 100)}`);
  }
  report.mindMutations.hypothesesUpdated.push(hyp.id);
}

// ============================================================================
// 2. GAP MANAGEMENT
// ============================================================================

function integrateGaps(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  if (intention.source.type !== 'gap') return;
  const gapDesc = intention.source.gap;
  const entity = intention.source.entity;
  const gap = mind.understanding.knownGaps.find(g => g.gap === gapDesc && g.relatedEntity === entity);
  if (!gap) return;

  if (result.status === 'complete') {
    const hasWriteMutation = result.mutations.length > 0;
    if (hasWriteMutation) {
      mind.understanding.knownGaps = mind.understanding.knownGaps.filter(g => g !== gap);
      report.mindMutations.gapsResolved.push(`${entity}: ${gapDesc}`);
      if (insight) {
        addPatternIfNew(mind, `Gap filled in ${entity}: ${truncate(insight, 80)}`, 0.6, insight, report);
      }
    } else {
      if (gap.severity === 'critical') gap.severity = 'high';
      else if (gap.severity === 'high') gap.severity = 'medium';
      report.mindMutations.gapsResolved.push(`${entity}: ${gapDesc} (severity reduced)`);
    }
  } else if (result.status === 'failed') {
    if (gap.severity === 'medium') gap.severity = 'high';
    else if (gap.severity === 'high') gap.severity = 'critical';
    report.mindMutations.gapsEscalated.push(`${entity}: ${gapDesc}`);
    if (gap.severity === 'critical') addUrgentConcern(mind, `Persistent gap in ${entity}: ${gapDesc}`);
  }
}

// ============================================================================
// 3. PATTERN DISCOVERY
// ============================================================================

function integratePatterns(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  if (!insight || result.status === 'failed') return;
  const signals = analyzeInsightSignals(insight);

  if (signals.unexpected && intention.targets.length > 0) {
    addPatternIfNew(mind, `${intention.targets[0]}: ${truncate(insight, 100)}`, 0.5, `Discovered during ${intention.category} action`, report);
  }

  if (intention.category === 'diagnose' && signals.causal) {
    addPatternIfNew(mind, `Root cause in ${intention.targets[0] || ''}: ${truncate(insight, 100)}`, 0.75, `Diagnosed via execution`, report);
  }

  if (intention.category === 'audit' && result.status === 'complete') {
    for (const stepResult of result.stepResults) {
      if (stepResult.type === 'llm_reasoning' && stepResult.status === 'success') {
        const text = typeof stepResult.output === 'string' ? stepResult.output : '';
        if (text.length > 50) {
          addPatternIfNew(mind, `Audit finding: ${truncate(text, 100)}`, 0.6, `From audit of ${intention.targets.join(', ')}`, report);
          break;
        }
      }
    }
  }
}

// ============================================================================
// 4. ATTENTION SHIFT
// ============================================================================

function integrateAttention(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  report: FeedbackReport,
): void {
  const weights = mind.attention.attentionWeights;

  for (const target of intention.targets) {
    const current = weights[target] || 0;
    const boost = result.status === 'complete' ? 0.15 : result.status === 'partial' ? 0.10 : 0.05;
    const newWeight = Math.min(1, current + boost);
    if (newWeight !== current) {
      weights[target] = newWeight;
      report.mindMutations.attentionShifts[target] = newWeight - current;
    }
  }

  const mentionedEntities = extractEntitiesFromResults(result, mind);
  for (const entity of mentionedEntities) {
    if (!intention.targets.includes(entity) && !weights[entity]) {
      weights[entity] = 0.2;
      report.mindMutations.attentionShifts[entity] = 0.2;
    }
  }

  if (intention.category === 'diagnose') {
    const rootCauseEntity = findRootCauseEntity(result, mind);
    if (rootCauseEntity && rootCauseEntity !== intention.targets[0]) {
      weights[rootCauseEntity] = Math.min(1, (weights[rootCauseEntity] || 0) + 0.3);
      mind.attention.primaryEntity = rootCauseEntity;
      report.mindMutations.attentionShifts[rootCauseEntity] =
        (report.mindMutations.attentionShifts[rootCauseEntity] || 0) + 0.3;
    }
  }
}

// ============================================================================
// 5. AWARENESS UPDATE
// ============================================================================

function integrateAwareness(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  const prevSentiment = mind.awareness.overallSentiment;

  if (result.status === 'complete' && intention.category !== 'monitor') shiftSentiment(mind, 1);
  else if (result.status === 'failed') shiftSentiment(mind, -1);

  const signals = analyzeInsightSignals(insight);
  if (signals.critical && insight) addUrgentConcern(mind, truncate(insight, 120));
  if (signals.opportunity && insight) addOpportunity(mind, truncate(insight, 120));

  if (result.status === 'complete' && intention.category === 'diagnose') {
    const entity = intention.targets[0] || '';
    mind.awareness.urgentConcerns = mind.awareness.urgentConcerns.filter(
      c => !c.toLowerCase().includes(entity.toLowerCase()),
    );
  }

  if (mind.awareness.overallSentiment !== prevSentiment) {
    report.mindMutations.awarenessChange = `${prevSentiment} → ${mind.awareness.overallSentiment}`;
  }
}

// ============================================================================
// 6. INVESTIGATION ADVANCEMENT
// ============================================================================

function integrateInvestigation(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  if (intention.source.type !== 'investigation') return;
 const inv = intention.source.type === 'investigation'
 //@ts-ignore
  ? mind.investigations.find(i => i.id === intention.source.investigationId)
  : undefined;
  if (!inv) return;

  const outcome = result.status === 'complete'
    ? truncate(insight || result.summary, 200)
    : `Step ${result.status}: ${result.terminationReason || result.summary}`;

  advanceInvestigation(mind, inv.id, outcome);
  report.mindMutations.investigationsAdvanced.push(inv.id);

  if (inv.status === 'complete') {
    const outcomes = inv.steps.filter(s => s.status === 'done' && s.actualOutcome).map(s => s.actualOutcome);
    if (outcomes.length > 0) {
      proposeHypothesis(mind,
        `Investigation "${inv.question}" concluded: ${truncate(outcomes.join('; '), 120)}`,
        `Based on ${outcomes.length} investigation steps`, null,
      );
    }
  }
}

// ============================================================================
// 7. FOLLOW-UP MANAGEMENT
// ============================================================================

function integrateFollowUps(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  if (intention.source.type === 'follow_up') {
    const desc = intention.source.description;
    const fu = mind.conversationMemory.pendingFollowUps.find(f => !f.resolved && f.description === desc);
    if (fu) { fu.resolved = true; report.mindMutations.followUpsResolved.push(desc); }
  }

  if (result.status === 'partial' || result.status === 'blocked') {
    addFollowUp(mind, `Complete action: ${intention.goal} (${result.status})`, 'background');
    report.mindMutations.followUpsCreated.push(`Complete: ${intention.goal}`);
  }

  if (insight) {
    const timeSignals = ['will change', 'may evolve', 'monitor', 'watch',
      'cambiará', 'podría evolucionar', 'monitorear', 'vigilar',
      'should check', 'needs follow-up', 'requiere seguimiento'];
    if (timeSignals.some(s => insight.toLowerCase().includes(s))) {
      addFollowUp(mind, `Monitor: ${truncate(insight, 100)}`, 'background');
      report.mindMutations.followUpsCreated.push(`Monitor: ${truncate(insight, 60)}`);
    }
  }
}

// ============================================================================
// 8. ACTION LOG + ACTION MEMORY
// ============================================================================

function integrateActionLog(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  logAction(mind, {
    actionId: result.actionId,
    target: intention.targets.join(', ') || 'general',
    resultSummary: truncate(result.summary, 200),
    insight: insight ? truncate(insight, 150) : null,
    userReaction: null,
  });

  if (!mind.actionMemory) mind.actionMemory = [];

  // v2.0: Collect step-level effectiveness data
  const stepEffectiveness = result.stepResults.map(sr => ({
    stepType: sr.type,
    success: sr.status === 'success',
    durationMs: sr.durationMs || 0,
  }));

  mind.actionMemory.push({
    intentionId: intention.id,
    actionId: result.actionId,
    category: intention.category,
    description: intention.goal,
    outcome: result.status === 'blocked' ? 'blocked' : result.status as any,
    insight: insight ? truncate(insight, 200) : '',
    mindImpact: buildMindImpactSummary(report),
    targets: intention.targets,
    timestamp: new Date().toISOString(),
    stepEffectiveness,
  });

  if (mind.actionMemory.length > MAX_ACTION_MEMORY) {
    mind.actionMemory = mind.actionMemory.slice(-MAX_ACTION_MEMORY);
  }
}

// ============================================================================
// 9. INTENTION LIFECYCLE
// ============================================================================

function integrateIntentionStatus(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
): void {
  if (!mind.intentions) return;
  const stored = mind.intentions.find(i => i.id === intention.id);
  if (!stored) return;

  switch (result.status) {
    case 'complete': stored.status = 'complete'; break;
    case 'partial': stored.status = 'complete'; break;
    case 'failed': stored.status = 'abandoned'; break;
    case 'blocked': stored.status = 'proposed'; break;
  }
}

// ============================================================================
// 10. TECHNIQUE LEARNING (NEW v2.0 — METABOLIC)
// ============================================================================

/**
 * For each step in the executed action, record its effectiveness.
 * This builds mind.capabilitySemantics.techniqueEffectiveness over time.
 *
 * After ~10 actions, Ciro knows: "cypher_read queries on anomaly
 * investigation contexts have 85% success rate and take ~200ms.
 * llm_reasoning on high-volume entities gives 70% insight quality."
 *
 * This data drives:
 * - ciro-composer: prefers techniques with high success rates
 * - ciro-perception: perceiveCapabilities biased by effectiveness
 * - renderMindForPrompt: LLM sees <capability_understanding>
 */
function learnTechniqueEffectiveness(
  mind: CiroMind, intention: CiroIntention,
  result: ExecutionResult, report: FeedbackReport,
): void {
  // Build context string from intention category + entity characteristics
  const context = buildTechniqueContext(intention, mind);

  for (const step of result.stepResults) {
    const success = step.status === 'success';
    const duration = step.durationMs || 0;

    // Estimate insight quality: did this step produce useful output?
    const insightQuality = estimateInsightQuality(step);

    recordTechniqueOutcome(mind, step.type, context, success, duration, insightQuality);

    report.mindMutations.techniquesLearned.push(
      `${step.type}/${context}: ${success ? 'success' : 'fail'} (${duration}ms, quality=${insightQuality.toFixed(2)})`,
    );
  }
}

/**
 * Build a semantic context string for technique recording.
 * This is what makes "cypher_read for investigating high-volume entities"
 * different from "cypher_read for auditing schema completeness".
 */
function buildTechniqueContext(intention: CiroIntention, mind: CiroMind): string {
  const parts: string[] = [intention.category];

  // Add entity volume hint
  const primaryTarget = intention.targets[0];
  if (primaryTarget) {
    // Check if this is a high-volume entity from attention context
    const entityInfo = mind.understanding.entitySemantics[primaryTarget];
    if (entityInfo) {
      // Extract volume/complexity hints from semantics
      if (entityInfo.toLowerCase().includes('high volume') || entityInfo.toLowerCase().includes('large')) {
        parts.push('high-volume');
      }
    }
    // Simplify: just add entity type category
    parts.push('entity-focus');
  } else {
    parts.push('general');
  }

  // Add source type for more specificity
  if (intention.source.type === 'hypothesis') parts.push('hypothesis-testing');
  else if (intention.source.type === 'gap') parts.push('gap-filling');
  else if (intention.source.type === 'anomaly') parts.push('anomaly-analysis');
  else if (intention.source.type === 'user_request') parts.push('user-driven');

  return parts.join('/');
}

/**
 * Estimate how useful a step's output was (0-1).
 * Heuristic: output length + type-specific signals.
 */
function estimateInsightQuality(step: StepResult): number {
  if (step.status !== 'success') return 0;

  const output = step.output;
  if (!output) return 0.1;

  // For Cypher results: quality correlates with having actual data
  if (step.type === 'cypher_read' || step.type === 'cypher_write') {
    if (Array.isArray(output)) {
      if (output.length === 0) return 0.2; // Query worked but no results
      if (output.length > 50) return 0.9;  // Rich result set
      return 0.5 + Math.min(0.4, output.length * 0.02);
    }
    return 0.4;
  }

  // For LLM reasoning: quality correlates with length and specificity
  if (step.type === 'llm_reasoning' || step.type === 'llm_artifact') {
    const text = typeof output === 'string' ? output : JSON.stringify(output);
    if (text.length < 20) return 0.2;
    if (text.length > 500) return 0.8;
    return 0.3 + Math.min(0.5, text.length / 1000);
  }

  // For data transformations: quality correlates with records processed and validation
  if (step.type === 'data_transformation') {
    const processed = output?.totalProcessed || 0;
    const errors = output?.batchErrors || 0;
    if (processed === 0) return 0.1;
    if (errors > 0) return 0.4; // Partial success
    if (processed > 100) return 0.9;
    return 0.5 + Math.min(0.4, processed / 500);
  }

  // For workflow triggers: quality correlates with pipeline completion
  if (step.type === 'workflow_trigger') {
    const total = output?.pipelineLength || 1;
    const succeeded = output?.nodesSucceeded || 0;
    if (succeeded === 0) return 0.1;
    const completionRate = succeeded / total;
    return 0.3 + completionRate * 0.6; // 30%-90% based on pipeline completion
  }

  // For external enrichment: quality correlates with enrichment coverage
  if (step.type === 'external_enrichment') {
    const total = output?.totalRecords || 1;
    const enriched = output?.enriched || 0;
    if (enriched === 0) return 0.1;
    const coverage = enriched / total;
    const writeSuccess = output?.written > 0 ? 0.1 : 0;
    return 0.3 + coverage * 0.5 + writeSuccess; // 30%-90%
  }

  // Default
  return 0.5;
}

// ============================================================================
// 11. PATTERN EXTRACTION (NEW v2.0 — METABOLIC)
// ============================================================================

/**
 * If the action succeeded, abstract its steps into a reusable
 * CompositionPattern. This is how Ciro learns new "recipes".
 *
 * A pattern is NOT the literal Cypher queries — it's an abstract
 * sequence like:
 *   "For investigating anomalies: 1. distribution query on target,
 *    2. anomaly detection query, 3. LLM interpretation"
 *
 * The abstraction makes patterns applicable to different entities.
 * ciro-composer's findLearnedPattern() matches against these.
 */
function extractAndStorePattern(
  mind: CiroMind, intention: CiroIntention, result: ExecutionResult,
  insight: string, report: FeedbackReport,
): void {
  // Only extract patterns from successful executions
  if (result.status !== 'complete' && result.status !== 'partial') return;

  // Need at least 2 steps to form a meaningful pattern
  const successfulSteps = result.stepResults.filter(s => s.status === 'success');
  if (successfulSteps.length < 2) return;

  // Don't extract patterns from trivial actions
  if (!insight || insight.length < 30) return;

  // Build abstract steps
  const patternSteps = successfulSteps.map((step, idx) => {
    const isLast = idx === successfulSteps.length - 1;
    return {
      stepType: step.type,
      role: abstractStepRole(step, intention, isLast),
      // Last step gets more credit (usually the reasoning/synthesis step)
      successContribution: isLast ? 0.4 : (0.6 / Math.max(1, successfulSteps.length - 1)),
    };
  });

  // Build trigger condition (when should this pattern be used?)
  const triggerCondition = buildTriggerCondition(intention, mind);

  const isPartial = result.status === 'partial';

  storeCompositionPattern(mind, {
    category: intention.category,
    triggerCondition,
    steps: patternSteps,
    successCount: isPartial ? 0 : 1,
    failureCount: isPartial ? 1 : 0,
    avgEffectiveness: isPartial ? 0.4 : 0.7, // Start optimistic but not extreme
    origin: 'emergent',
  });

  report.mindMutations.patternsExtracted.push(
    `${intention.category}: ${patternSteps.length} steps (${triggerCondition})`,
  );
}

/**
 * Abstract a concrete step into a reusable role description.
 * "MATCH (ot:ObjectType)..." → "distribution query on target"
 */
function abstractStepRole(step: StepResult, intention: CiroIntention, isLast: boolean): string {
  const target = intention.targets[0] || 'target entity';

  switch (step.type) {
    case 'cypher_read': {
      // Try to infer what kind of query this was
      const desc = (step.description || '').toLowerCase();
      if (desc.includes('distribution') || desc.includes('distribución')) return `distribution query on ${target}`;
      if (desc.includes('anomal')) return `anomaly detection on ${target}`;
      if (desc.includes('segment') || desc.includes('group')) return `segmentation query on ${target}`;
      if (desc.includes('relation') || desc.includes('link')) return `relationship analysis on ${target}`;
      if (desc.includes('schema') || desc.includes('field')) return `schema inspection of ${target}`;
      if (desc.includes('count') || desc.includes('total')) return `population count of ${target}`;
      return `analytical query on ${target}`;
    }
    case 'cypher_write':
      return `data modification on ${target}`;
    case 'llm_reasoning':
      if (isLast) return 'synthesize findings and generate insight';
      return 'intermediate reasoning step';
    case 'llm_artifact':
      return 'generate deliverable artifact';
    case 'perception':
      return 're-perceive current state';
    case 'external':
      return 'external integration call';
    case 'data_transformation': {
      const tDesc = (step.description || '').toLowerCase();
      if (tDesc.includes('normaliz')) return `normalize data in ${target}`;
      if (tDesc.includes('dedup') || tDesc.includes('merge')) return `deduplicate records in ${target}`;
      if (tDesc.includes('fill') || tDesc.includes('enrich')) return `fill missing data in ${target}`;
      if (tDesc.includes('deriv') || tDesc.includes('comput')) return `derive fields in ${target}`;
      if (tDesc.includes('classif') || tDesc.includes('segment')) return `reclassify data in ${target}`;
      if (tDesc.includes('purg') || tDesc.includes('delet')) return `purge records from ${target}`;
      return `transform data in ${target}`;
    }
    case 'workflow_trigger': {
      const wfOut = step.output;
      const pipeLen = wfOut?.pipelineLength || 0;
      const wfName = wfOut?.workflowName || step.description || 'workflow';
      return `pipeline "${wfName}" (${pipeLen} nodes) on ${target}`;
    }
    case 'external_enrichment': {
      const eOut = step.output;
      const eType = eOut?.enrichmentType || 'enrichment';
      return `${eType} enrichment on ${target}`;
    }
    default:
      return step.type;
  }
}

/**
 * Build a human-readable trigger condition for when this pattern applies.
 */
function buildTriggerCondition(intention: CiroIntention, mind: CiroMind): string {
  const parts: string[] = [];

  // Source type
  switch (intention.source.type) {
    case 'hypothesis': parts.push('hypothesis needs validation'); break;
    case 'gap': parts.push('data gap needs filling'); break;
    case 'anomaly': parts.push('anomaly needs investigation'); break;
    case 'user_request': parts.push('user requested action'); break;
    case 'investigation': parts.push('investigation step pending'); break;
    case 'drift': parts.push('metric drift detected'); break;
    default: parts.push(intention.source.type);
  }

  // Target characteristics
  if (intention.targets.length > 0) {
    parts.push(`on ${intention.targets.length === 1 ? 'single entity' : 'multiple entities'}`);
  }

  // Urgency context
  if (intention.urgency === 'critical' || intention.urgency === 'pressing') {
    parts.push('(urgent)');
  }

  return parts.join(' ');
}

// ============================================================================
// 12. BLIND SPOT RECORDING (NEW v2.0 — METABOLIC)
// ============================================================================

/**
 * If the action failed, record the approach as a blind spot.
 * Ciro won't try the same approach in the same context again
 * (until the blind spot expires).
 *
 * Blind spots prevent Ciro from repeating mistakes:
 * "Last time I tried an LLM reasoning step on this type of
 *  entity with incomplete schema, it hallucinated. I'll use
 *  a Cypher-based approach instead."
 */
function recordFailureAsBlindSpot(
  mind: CiroMind, intention: CiroIntention,
  result: ExecutionResult, report: FeedbackReport,
): void {
  if (result.status !== 'failed') return;

  // Identify which step failed
  //@ts-ignore
  const failedStep = result.stepResults.find(s => s.status === 'error' || s.status === 'timeout');
  if (!failedStep) return;

  // Build approach description
  const approach = `${failedStep.type} for ${intention.category}`;

  // Build context
  const context = buildTechniqueContext(intention, mind);

  // Build failure reason
  //@ts-ignore
  const reason = failedStep.error
  //@ts-ignore
    ? truncate(failedStep.error, 100)
    : result.terminationReason || 'Unknown failure';

  recordBlindSpot(mind, approach, reason, context);

  report.mindMutations.blindSpotsRecorded.push(
    `${approach} in ${context}: ${truncate(reason, 60)}`,
  );
}

// ============================================================================
// INSIGHT ANALYSIS — Heuristic signals from LLM output
// ============================================================================

interface InsightSignals {
  supports: boolean;
  contradicts: boolean;
  unexpected: boolean;
  critical: boolean;
  opportunity: boolean;
  causal: boolean;
}

function analyzeInsightSignals(insight: string): InsightSignals {
  if (!insight) return { supports: false, contradicts: false, unexpected: false, critical: false, opportunity: false, causal: false };
  const lower = insight.toLowerCase();
  return {
    supports: SUPPORT_SIGNALS.some(s => lower.includes(s)),
    contradicts: CONTRADICT_SIGNALS.some(s => lower.includes(s)),
    unexpected: UNEXPECTED_SIGNALS.some(s => lower.includes(s)),
    critical: CRITICAL_SIGNALS.some(s => lower.includes(s)),
    opportunity: OPPORTUNITY_SIGNALS.some(s => lower.includes(s)),
    causal: CAUSAL_SIGNALS.some(s => lower.includes(s)),
  };
}

const SUPPORT_SIGNALS = [
  'confirms', 'confirma', 'supports', 'consistent', 'coherente',
  'as expected', 'como se esperaba', 'validates', 'valida',
  'evidence suggests', 'la evidencia sugiere', 'indeed', 'en efecto',
  'correlates with', 'se correlaciona',
];
const CONTRADICT_SIGNALS = [
  'contradicts', 'contradice', 'inconsistent', 'however', 'sin embargo',
  'does not support', 'no respalda', 'unexpected', 'surprisingly',
  'contrary', 'contrario', 'no evidence', 'sin evidencia', 'refutes', 'refuta', 'disproves',
];
const UNEXPECTED_SIGNALS = [
  'unexpected', 'inesperado', 'surprising', 'sorprendente',
  'unusual', 'inusual', 'anomalous', 'atípico', 'notable', 'remarkable',
  'interestingly', 'curiosamente', 'discovered', 'descubierto', 'found that', 'se encontró',
];
const CRITICAL_SIGNALS = [
  'critical', 'crítico', 'severe', 'severo', 'urgent', 'urgente',
  'immediate', 'inmediato', 'risk', 'riesgo', 'danger', 'peligro',
  'failing', 'fallando', 'degrading', 'degradando', 'broken', 'roto',
  'missing entirely', 'falta completamente',
];
const OPPORTUNITY_SIGNALS = [
  'opportunity', 'oportunidad', 'potential', 'potencial',
  'could improve', 'podría mejorar', 'recommend', 'recomiend',
  'benefit from', 'se beneficiaría', 'optimization', 'optimización',
  'quick win', 'mejora rápida', 'easy fix', 'solución fácil',
];
const CAUSAL_SIGNALS = [
  'root cause', 'causa raíz', 'because', 'porque', 'due to', 'debido a',
  'caused by', 'causado por', 'stems from', 'proviene de',
  'the reason', 'la razón', 'leads to', 'conduce a',
  'results in', 'resulta en', 'originates', 'se origina',
];

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function extractPrimaryInsight(result: ExecutionResult): string {
  for (const step of result.stepResults) {
    if ((step.type === 'llm_reasoning' || step.type === 'llm_artifact')
        && step.status === 'success'
        && typeof step.output === 'string'
        && step.output.length > 20) {
      return step.output;
    }
  }
  if (result.insights.length > 0) return result.insights[0];
  return result.summary;
}

function extractEntitiesFromResults(result: ExecutionResult, mind: CiroMind): string[] {
  const known = new Set([
    ...Object.keys(mind.attention.attentionWeights),
    ...Object.keys(mind.understanding.entitySemantics),
  ]);
  const found: string[] = [];
  const searchText = result.summary + ' ' + result.insights.join(' ');
  const lower = searchText.toLowerCase();
  for (const entity of known) {
    if (lower.includes(entity.toLowerCase()) && !found.includes(entity)) found.push(entity);
  }
  return found;
}

function findRootCauseEntity(result: ExecutionResult, mind: CiroMind): string | null {
  for (const step of result.stepResults) {
    if (step.type !== 'llm_reasoning' || step.status !== 'success') continue;
    const text = typeof step.output === 'string' ? step.output : '';
    if (!text) continue;
    const lower = text.toLowerCase();
    if (!CAUSAL_SIGNALS.some(s => lower.includes(s))) continue;
    for (const entity of Object.keys(mind.attention.attentionWeights)) {
      if (lower.includes(entity.toLowerCase())) return entity;
    }
  }
  return null;
}

function addPatternIfNew(
  mind: CiroMind, pattern: string, confidence: number,
  evidence: string, report: FeedbackReport,
): void {
  const exists = mind.understanding.knownPatterns.some(
    p => p.pattern.toLowerCase().includes(pattern.toLowerCase().slice(0, 30))
      || pattern.toLowerCase().includes(p.pattern.toLowerCase().slice(0, 30)),
  );
  if (exists) return;
  mind.understanding.knownPatterns.push({ pattern, confidence, evidence, detectedAt: new Date().toISOString() });
  if (mind.understanding.knownPatterns.length > MAX_KNOWN_PATTERNS) {
    mind.understanding.knownPatterns.sort((a, b) => b.confidence - a.confidence);
    mind.understanding.knownPatterns = mind.understanding.knownPatterns.slice(0, MAX_KNOWN_PATTERNS);
  }
  report.mindMutations.patternsDiscovered.push(pattern);
}

function addUrgentConcern(mind: CiroMind, concern: string): void {
  if (mind.awareness.urgentConcerns.some(c => c.toLowerCase() === concern.toLowerCase())) return;
  mind.awareness.urgentConcerns.push(concern);
  if (mind.awareness.urgentConcerns.length > MAX_URGENT_CONCERNS) {
    mind.awareness.urgentConcerns = mind.awareness.urgentConcerns.slice(-MAX_URGENT_CONCERNS);
  }
}

function addOpportunity(mind: CiroMind, opportunity: string): void {
  if (mind.awareness.opportunities.some(o => o.toLowerCase() === opportunity.toLowerCase())) return;
  mind.awareness.opportunities.push(opportunity);
  if (mind.awareness.opportunities.length > MAX_OPPORTUNITIES) {
    mind.awareness.opportunities = mind.awareness.opportunities.slice(-MAX_OPPORTUNITIES);
  }
}

function shiftSentiment(mind: CiroMind, direction: number): void {
  const current = SENTIMENT_LADDER.indexOf(mind.awareness.overallSentiment);
  if (current === -1) return;
  const next = Math.max(0, Math.min(SENTIMENT_LADDER.length - 1, current + direction));
  mind.awareness.overallSentiment = SENTIMENT_LADDER[next];
}

function buildMindImpactSummary(report: FeedbackReport): string {
  const parts: string[] = [];
  const m = report.mindMutations;
  if (m.hypothesesUpdated.length > 0) parts.push(`${m.hypothesesUpdated.length} hypothesis updated`);
  if (m.gapsResolved.length > 0) parts.push(`${m.gapsResolved.length} gap resolved`);
  if (m.gapsEscalated.length > 0) parts.push(`${m.gapsEscalated.length} gap escalated`);
  if (m.patternsDiscovered.length > 0) parts.push(`${m.patternsDiscovered.length} pattern discovered`);
  if (Object.keys(m.attentionShifts).length > 0) parts.push('attention shifted');
  if (m.awarenessChange) parts.push(`sentiment: ${m.awarenessChange}`);
  if (m.investigationsAdvanced.length > 0) parts.push('investigation advanced');
  if (m.techniquesLearned.length > 0) parts.push(`${m.techniquesLearned.length} techniques learned`);
  if (m.patternsExtracted.length > 0) parts.push(`${m.patternsExtracted.length} pattern extracted`);
  if (m.blindSpotsRecorded.length > 0) parts.push(`${m.blindSpotsRecorded.length} blind spot recorded`);
  return parts.join(', ') || 'no mind impact';
}

function buildFeedbackNarrative(report: FeedbackReport): string {
  const parts: string[] = [];
  const m = report.mindMutations;
  if (m.hypothesesUpdated.length > 0) parts.push(`Updated ${m.hypothesesUpdated.length} hypothesis with new evidence.`);
  if (m.gapsResolved.length > 0) parts.push(`Resolved gaps: ${m.gapsResolved.join('; ')}.`);
  if (m.gapsEscalated.length > 0) parts.push(`Escalated gaps: ${m.gapsEscalated.join('; ')}.`);
  if (m.patternsDiscovered.length > 0) parts.push(`Discovered ${m.patternsDiscovered.length} new pattern.`);
  if (m.awarenessChange) parts.push(`Awareness shifted: ${m.awarenessChange}.`);
  if (m.investigationsAdvanced.length > 0) parts.push(`Advanced ${m.investigationsAdvanced.length} investigation.`);
  if (m.followUpsCreated.length > 0) parts.push(`Created ${m.followUpsCreated.length} new follow-up.`);
  if (m.techniquesLearned.length > 0) parts.push(`Learned from ${m.techniquesLearned.length} technique executions.`);
  if (m.patternsExtracted.length > 0) parts.push(`Extracted ${m.patternsExtracted.length} reusable composition pattern.`);
  if (m.blindSpotsRecorded.length > 0) parts.push(`Recorded ${m.blindSpotsRecorded.length} blind spot to avoid.`);
  return parts.join(' ') || 'No significant mind mutations from this execution.';
}

// ============================================================================
// SURFACING DECISION
// ============================================================================

function shouldSurfaceToUser(report: FeedbackReport, result: ExecutionResult): boolean {
  const m = report.mindMutations;
  if (m.gapsEscalated.length > 0) return true;
  if (m.hypothesesUpdated.length > 0) return true;
  if (m.patternsDiscovered.length > 0) return true;
  if (m.awarenessChange?.includes('critical_concern')) return true;
  if (m.investigationsAdvanced.length > 0) return true;
  if (result.status === 'blocked') return true;
  return false;
}

function buildProactiveMessage(
  report: FeedbackReport, intention: CiroIntention, result: ExecutionResult,
): string {
  const parts: string[] = [];

  if (result.status === 'blocked') {
    return `I'd like to ${intention.goal}, but it requires a data modification. Can I proceed?`;
  }
  if (report.mindMutations.patternsDiscovered.length > 0) {
    parts.push(`I found something while investigating: ${report.mindMutations.patternsDiscovered[0]}`);
  }
  if (report.mindMutations.gapsEscalated.length > 0) {
    parts.push(`A data gap I was trying to fill got worse: ${report.mindMutations.gapsEscalated[0]}`);
  }
  if (report.mindMutations.hypothesesUpdated.length > 0 && report.insight) {
    parts.push(truncate(report.insight, 200));
  }
  if (report.mindMutations.investigationsAdvanced.length > 0 && report.insight) {
    parts.push(truncate(report.insight, 200));
  }
  if (parts.length === 0 && report.insight) {
    parts.push(truncate(report.insight, 200));
  }
  return parts.join(' ') || `I completed an action: ${intention.goal}`;
}

function truncate(text: string, maxLen: number): string {
  if (!text) return '';
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + '...';
}