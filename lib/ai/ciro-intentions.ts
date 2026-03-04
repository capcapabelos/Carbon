// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-intentions.ts — Intention Emergence v2.0 (Metabolism)
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   The bridge between understanding and action. Intentions emerge
//   from the mind's own state — not from user requests.
//
// v2.0 CHANGES (EMERGENT METABOLISM):
//   1. resolveAutonomy() is profile-first: if mind.autonomyProfile
//      has sufficient data (confidence >= 0.5), use actual approval
//      rates instead of heuristic scoring. Falls back to heuristics
//      only for fresh minds with < 5 data points per signal.
//
//   2. Emergence is capability-aware: when scanning for intentions,
//      Ciro checks if it has learned techniques for the potential
//      action. Known effective technique → higher urgency. Known
//      blind spot → lower urgency or propose instead of autonomous.
//
// INTEGRATION:
//   ciro-cognition.ts calls emergeIntentions() during heartbeat.
//   route.ts calls it during chat for action_request intents.
//   Both feed intentions into ciro-composer.ts for action design.
//
// ═══════════════════════════════════════════════════════════════════

import type {
  CiroMind,
  Hypothesis,
  KnownGap,
  KnownPattern,
  FollowUp,
  InvestigationPlan,
  InvestigationStep,
  ActionLogEntry,
  AwarenessState,
} from '@/lib/ai/ciro-mind';
import { getLearnedAutonomy } from '@/lib/ai/ciro-mind';
import type { PerceivedIntelligence } from '@/lib/ai/ciro-perception';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface CiroIntention {
  id: string;
  source: IntentionSource;
  goal: string;
  reasoning: string;
  urgency: IntentionUrgency;
  autonomy: IntentionAutonomy;
  impliedRisk: ActionRisk;
  targets: string[];
  category: IntentionCategory;
  createdAt: string;
  status: IntentionStatus;
}

export type IntentionUrgency = 'background' | 'timely' | 'pressing' | 'critical';
export type IntentionAutonomy = 'autonomous' | 'propose' | 'ask';
export type ActionRisk = 'read' | 'write' | 'destructive';
export type IntentionStatus =
  | 'emerged' | 'composing' | 'proposed' | 'approved'
  | 'executing' | 'complete' | 'abandoned';

export type IntentionCategory =
  | 'investigate' | 'diagnose' | 'fill_gap' | 'audit'
  | 'monitor' | 'exploit' | 'advance' | 'follow_up'
  | 'report' | 'user_action';

export type IntentionSource =
  | { type: 'hypothesis'; hypothesisId: string; statement: string }
  | { type: 'gap'; gap: string; severity: KnownGap['severity']; entity: string }
  | { type: 'anomaly'; anomalyType: string; severity: string; entity: string }
  | { type: 'pattern'; pattern: string; confidence: number }
  | { type: 'investigation'; investigationId: string; stepIndex: number; question: string }
  | { type: 'follow_up'; description: string; due: FollowUp['due'] }
  | { type: 'user_request'; message: string }
  | { type: 'drift'; entity: string; metric: string; delta: number }
  | { type: 'opportunity'; opportunity: string }
  | { type: 'proactive'; trigger: string };

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_INTENTIONS_PER_CYCLE = 6;
export const MAX_ACTIVE_INTENTIONS = 10;
const PATTERN_EXPLOIT_THRESHOLD = 0.7;
const HYPOTHESIS_EVIDENCE_THRESHOLD = 0;
const DRIFT_INTENTION_THRESHOLD = 0.08;

let _intentionSeq = 0;
function intentionId(): string {
  _intentionSeq = (_intentionSeq + 1) % 10000;
  return `int-${Date.now()}-${_intentionSeq.toString().padStart(4, '0')}`;
}

// ============================================================================
// EMERGENCE — The core function. Deterministic. Zero LLM.
// ============================================================================

export function emergeIntentions(
  mind: CiroMind,
  perception: PerceivedIntelligence,
): CiroIntention[] {
  const intentions: CiroIntention[] = [];
  const now = new Date().toISOString();

  // ── 8 emergence scanners (unchanged) ──
  emergFromHypotheses(mind, perception, intentions, now);
  emergFromGaps(mind, perception, intentions, now);
  emergFromInvestigations(mind, intentions, now);
  emergFromFollowUps(mind, intentions, now);
  emergFromAnomalies(mind, perception, intentions, now);
  emergFromOpportunities(mind, intentions, now);
  emergFromDrift(mind, perception, intentions, now);
  emergFromPatterns(mind, intentions, now);

  const ranked = deduplicateAndRank(intentions);

  // ── Resolve autonomy (v2.0: profile-first) ──
  for (const intention of ranked) {
    intention.autonomy = resolveAutonomy(intention, mind);
  }

  // ── v2.0: Capability-aware urgency adjustment ──
  for (const intention of ranked) {
    adjustUrgencyByCapability(intention, mind);
  }

  const capped = ranked.slice(0, MAX_INTENTIONS_PER_CYCLE);

  if (capped.length > 0) {
    logger.info({
      canvasId: mind.canvasId,
      count: capped.length,
      categories: capped.map(i => i.category),
      urgencies: capped.map(i => i.urgency),
    }, '💡 [Intentions] Emerged');
  }

  return capped;
}

export function intentionFromUserRequest(
  message: string,
  mind: CiroMind,
  targets: string[],
): CiroIntention {
  const category = inferCategoryFromMessage(message);
  const risk = inferRiskFromCategory(category);

  const intention: CiroIntention = {
    id: intentionId(),
    source: { type: 'user_request', message },
    goal: message,
    reasoning: 'Direct user request',
    urgency: 'pressing',
    autonomy: 'autonomous',
    impliedRisk: risk,
    targets,
    category,
    createdAt: new Date().toISOString(),
    status: 'emerged',
  };

  if (risk === 'destructive') intention.autonomy = 'propose';
  return intention;
}

// ============================================================================
// EMERGENCE SCANNERS — One per mind subsystem
// ============================================================================

function emergFromHypotheses(mind: CiroMind, perception: PerceivedIntelligence, out: CiroIntention[], now: string): void {
  const active = mind.hypotheses.filter(h => h.status === 'active');
  for (const hyp of active) {
    const hasActiveInv = mind.investigations.some(
      inv => inv.hypothesisId === hyp.id && (inv.status === 'planned' || inv.status === 'in_progress'),
    );
    if (hasActiveInv) continue;
    const ageMs = Date.now() - new Date(hyp.createdAt).getTime();
    if (ageMs < 60_000) continue;

    const needsEvidence = hyp.evidenceFor.length <= HYPOTHESIS_EVIDENCE_THRESHOLD && hyp.evidenceAgainst.length === 0;
    const isContested = hyp.evidenceFor.length > 0 && hyp.evidenceAgainst.length > 0;
    const targets = extractTargetsFromText(hyp.statement, mind, perception);

    if (needsEvidence) {
      out.push({
        id: intentionId(),
        source: { type: 'hypothesis', hypothesisId: hyp.id, statement: hyp.statement },
        goal: `Validate hypothesis: ${hyp.statement}`,
        reasoning: `Hypothesis has ${hyp.evidenceFor.length} supporting and ${hyp.evidenceAgainst.length} against — needs investigation`,
        urgency: 'timely', impliedRisk: 'read', autonomy: 'autonomous',
        targets, category: 'investigate', createdAt: now, status: 'emerged',
      });
    } else if (isContested) {
      out.push({
        id: intentionId(),
        source: { type: 'hypothesis', hypothesisId: hyp.id, statement: hyp.statement },
        goal: `Resolve contested hypothesis: ${hyp.statement}`,
        reasoning: `Conflicting evidence (${hyp.evidenceFor.length} for, ${hyp.evidenceAgainst.length} against)`,
        urgency: 'pressing', impliedRisk: 'read', autonomy: 'autonomous',
        targets, category: 'investigate', createdAt: now, status: 'emerged',
      });
    }
  }
}

function emergFromGaps(mind: CiroMind, perception: PerceivedIntelligence, out: CiroIntention[], now: string): void {
  const severe = mind.understanding.knownGaps.filter(g => g.severity === 'high' || g.severity === 'critical');
  for (const gap of severe) {
    const targeted = mind.investigations.some(
      inv => (inv.status === 'planned' || inv.status === 'in_progress') &&
        inv.question.toLowerCase().includes(gap.relatedEntity.toLowerCase()),
    );
    if (targeted) continue;
    out.push({
      id: intentionId(),
      source: { type: 'gap', gap: gap.gap, severity: gap.severity, entity: gap.relatedEntity },
      goal: `Fill data gap: ${gap.gap} in ${gap.relatedEntity}`,
      reasoning: `${gap.severity} severity gap persisting since ${gap.since}`,
      urgency: gap.severity === 'critical' ? 'critical' : 'pressing',
      impliedRisk: 'read', autonomy: 'autonomous',
      targets: [gap.relatedEntity], category: 'fill_gap', createdAt: now, status: 'emerged',
    });
  }
}

function emergFromInvestigations(mind: CiroMind, out: CiroIntention[], now: string): void {
  for (const inv of mind.investigations) {
    if (inv.status !== 'planned' && inv.status !== 'in_progress') continue;
    const nextStep = inv.steps.find(s => s.status === 'pending');
    if (!nextStep) continue;
    out.push({
      id: intentionId(),
      source: { type: 'investigation', investigationId: inv.id, stepIndex: nextStep.index, question: inv.question },
      goal: `Investigation step ${nextStep.index + 1}/${inv.steps.length}: ${nextStep.description}`,
      reasoning: `Continuing "${inv.question}" — ${inv.steps.filter(s => s.status === 'done').length}/${inv.steps.length} done`,
      urgency: 'timely', impliedRisk: 'read', autonomy: 'autonomous',
      targets: nextStep.actionTarget ? [nextStep.actionTarget] : [],
      category: 'advance', createdAt: now, status: 'emerged',
    });
  }
}

function emergFromFollowUps(mind: CiroMind, out: CiroIntention[], now: string): void {
  const pending = mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved);
  for (const fu of pending) {
    if (fu.due !== 'background') continue;
    const ageMs = Date.now() - new Date(fu.createdAt).getTime();
    if (ageMs < 300_000) continue;
    out.push({
      id: intentionId(),
      source: { type: 'follow_up', description: fu.description, due: fu.due },
      goal: `Follow up: ${fu.description}`,
      reasoning: `Committed ${formatAge(ageMs)} ago`,
      urgency: 'timely', impliedRisk: 'read', autonomy: 'autonomous',
      targets: extractTargetsFromText(fu.description, mind, null),
      category: 'follow_up', createdAt: now, status: 'emerged',
    });
  }
}

function emergFromAnomalies(mind: CiroMind, perception: PerceivedIntelligence, out: CiroIntention[], now: string): void {
  if (!perception.scope?.anomalies) return;
  const critical = perception.scope.anomalies.filter((a: any) => a.severity === 'critical' || a.severity === 'high');
  const known = new Set(mind.awareness.urgentConcerns.map(c => c.toLowerCase()));

  for (const anomaly of critical) {
    const desc = (anomaly.description || anomaly.anomalyType || '').toLowerCase();
    const entity = anomaly.parentTypeName || '';
    const isKnown = known.has(desc) || Array.from(known).some(c => c.includes(entity.toLowerCase()) && c.includes(desc.slice(0, 20)));
    if (isKnown) continue;
    out.push({
      id: intentionId(),
      source: { type: 'anomaly', anomalyType: anomaly.anomalyType || 'unknown', severity: anomaly.severity, entity },
      goal: `Diagnose ${anomaly.severity} anomaly in ${entity}: ${anomaly.description || anomaly.anomalyType}`,
      reasoning: `New ${anomaly.severity} anomaly detected in perception`,
      urgency: anomaly.severity === 'critical' ? 'critical' : 'pressing',
      impliedRisk: 'read', autonomy: 'autonomous',
      targets: entity ? [entity] : [], category: 'diagnose', createdAt: now, status: 'emerged',
    });
  }
}

function emergFromOpportunities(mind: CiroMind, out: CiroIntention[], now: string): void {
  if (mind.awareness.overallSentiment === 'critical_concern') return;
  for (const opp of mind.awareness.opportunities.slice(0, 2)) {
    const recent = mind.actionLog.slice(-5).some(a => a.target.toLowerCase().includes(opp.toLowerCase().slice(0, 20)));
    if (recent) continue;
    out.push({
      id: intentionId(),
      source: { type: 'opportunity', opportunity: opp },
      goal: `Explore opportunity: ${opp}`,
      reasoning: 'Identified opportunity in awareness state',
      urgency: 'background', impliedRisk: 'read', autonomy: 'autonomous',
      targets: extractTargetsFromText(opp, mind, null),
      category: 'exploit', createdAt: now, status: 'emerged',
    });
  }
}

function emergFromDrift(mind: CiroMind, perception: PerceivedIntelligence, out: CiroIntention[], now: string): void {
  if (!perception.scope?.types) return;
  for (const type of perception.scope.types) {
    if (!type.name) continue;
    const health = typeof type.healthScore === 'number' ? type.healthScore : 0;
    const semantics = mind.understanding.entitySemantics[type.name] || '';
    const prevMatch = semantics.match(/health[:\s]+(\d+)/i);
    if (!prevMatch) continue;
    const prevHealth = parseInt(prevMatch[1], 10) / 100;
    const delta = prevHealth - health;
    if (delta >= DRIFT_INTENTION_THRESHOLD) {
      out.push({
        id: intentionId(),
        source: { type: 'drift', entity: type.name, metric: 'healthScore', delta },
        goal: `Monitor health degradation in ${type.name}: dropped ${(delta * 100).toFixed(0)}pp`,
        reasoning: `Health dropped from ${(prevHealth * 100).toFixed(0)}% to ${(health * 100).toFixed(0)}%`,
        urgency: delta >= 0.2 ? 'pressing' : 'timely',
        impliedRisk: 'read', autonomy: 'autonomous',
        targets: [type.name], category: 'monitor', createdAt: now, status: 'emerged',
      });
    }
  }
}

function emergFromPatterns(mind: CiroMind, out: CiroIntention[], now: string): void {
  const highConf = mind.understanding.knownPatterns.filter(p => p.confidence >= PATTERN_EXPLOIT_THRESHOLD);
  for (const pattern of highConf) {
    const acted = mind.actionLog.slice(-10).some(a => a.target.toLowerCase().includes(pattern.pattern.toLowerCase().slice(0, 15)));
    if (acted) continue;
    const covered = mind.hypotheses.some(h => h.status === 'active' && h.statement.toLowerCase().includes(pattern.pattern.toLowerCase().slice(0, 15)));
    if (covered) continue;
    out.push({
      id: intentionId(),
      source: { type: 'pattern', pattern: pattern.pattern, confidence: pattern.confidence },
      goal: `Leverage pattern: ${pattern.pattern}`,
      reasoning: `High-confidence pattern (${(pattern.confidence * 100).toFixed(0)}%)`,
      urgency: 'background', impliedRisk: 'read', autonomy: 'autonomous',
      targets: extractTargetsFromText(pattern.evidence, mind, null),
      category: 'exploit', createdAt: now, status: 'emerged',
    });
  }
}

// ============================================================================
// AUTONOMY RESOLUTION — v2.0: Profile-first, heuristic-fallback
// ============================================================================

/**
 * Determine the autonomy level for an intention.
 *
 * v2.0: TWO-PHASE resolution:
 *   Phase 1: Check mind.autonomyProfile for learned behavior.
 *            If confidence >= 0.5 (~5 data points), use actual rates.
 *   Phase 2: If insufficient data, fall back to heuristic scoring.
 *
 * This means fresh minds use heuristics, but after ~10 interactions
 * Ciro calibrates to the specific user's actual preferences.
 */
export function resolveAutonomy(
  intention: CiroIntention,
  mind: CiroMind,
): IntentionAutonomy {

  // User requests are always autonomous (they explicitly asked)
  if (intention.source.type === 'user_request') {
    return intention.impliedRisk === 'destructive' ? 'propose' : 'autonomous';
  }

  // ── Phase 1: Learned autonomy from profile (NEW v2.0) ──
  const learned = getLearnedAutonomy(mind, intention.impliedRisk, intention.category);
  if (learned !== null) {
    // Profile has sufficient data — trust it
    logger.debug({
      canvasId: mind.canvasId,
      category: intention.category,
      risk: intention.impliedRisk,
      learned,
    }, '💡 [Intentions] Autonomy from learned profile');
    return learned;
  }

  // ── Phase 2: Heuristic scoring (original logic, fallback) ──
  let score = riskBaseScore(intention.impliedRisk);

  // Signal 1: User preferences
  const prefs = mind.conversationMemory.userPreferences;
  if (prefs.prefersAction) score += 0.15;
  if (prefs.domainExpertise === 'high') score += 0.10;
  if (prefs.domainExpertise === 'low') score -= 0.10;

  // Signal 2: Source confidence
  score += sourceConfidenceBonus(intention, mind);

  // Signal 3: Historical approval (from actionLog, coarser than profile)
  score += approvalPatternBonus(intention, mind);

  // Signal 4: Mind momentum
  if (mind.awareness.overallSentiment === 'critical_concern' && intention.impliedRisk === 'read') {
    score += 0.10;
  }
  if (mind.awareness.overallSentiment === 'confident') {
    score += 0.05;
  }

  if (score >= 0.7) return 'autonomous';
  if (score >= 0.4) return 'propose';
  return 'ask';
}

function riskBaseScore(risk: ActionRisk): number {
  switch (risk) {
    case 'read': return 0.8;
    case 'write': return 0.35;
    case 'destructive': return 0.1;
  }
}

function sourceConfidenceBonus(intention: CiroIntention, mind: CiroMind): number {
  const src = intention.source;
  switch (src.type) {
    case 'hypothesis': {
      const hyp = mind.hypotheses.find(h => h.id === src.hypothesisId);
      if (!hyp) return 0;
      return Math.min(0.15, hyp.evidenceFor.length * 0.05) + (hyp.evidenceAgainst.length > 0 ? -0.05 : 0);
    }
    case 'pattern': return (src.confidence - 0.5) * 0.2;
    case 'gap': return src.severity === 'critical' ? 0.10 : 0.05;
    case 'anomaly': return src.severity === 'critical' ? 0.10 : 0.05;
    case 'investigation': return 0.10;
    case 'follow_up': return 0.15;
    case 'drift': return src.delta >= 0.2 ? 0.10 : 0.05;
    case 'opportunity': return 0.0;
    default: return 0;
  }
}

function approvalPatternBonus(intention: CiroIntention, mind: CiroMind): number {
  const recentSimilar = mind.actionLog.filter(a => inferCategoryFromAction(a) === intention.category);
  if (recentSimilar.length === 0) return 0;
  const positive = recentSimilar.filter(a => a.userReaction === 'positive').length;
  const negative = recentSimilar.filter(a => a.userReaction === 'concerned' || a.userReaction === 'dismissed').length;
  return ((positive - negative) / recentSimilar.length) * 0.15;
}

// ============================================================================
// CAPABILITY-AWARE URGENCY (NEW v2.0)
// ============================================================================

/**
 * Adjust intention urgency based on Ciro's learned capabilities.
 *
 * If Ciro has effective techniques for this category → boost urgency
 * (Ciro knows it can handle this well).
 *
 * If Ciro has blind spots for this category → lower urgency or
 * switch to 'propose' (Ciro knows this is risky).
 */
function adjustUrgencyByCapability(intention: CiroIntention, mind: CiroMind): void {
  if (!mind.capabilitySemantics) return;

  const category = intention.category;

  // Check for effective learned techniques
  const techniques = mind.capabilitySemantics.techniqueEffectiveness || [];
  const relevantTechniques = techniques.filter(
    t => t.context.includes(category) && t.useCount >= 3,
  );

  if (relevantTechniques.length > 0) {
    const avgSuccess = relevantTechniques.reduce((s, t) => s + t.successRate, 0) / relevantTechniques.length;

    if (avgSuccess > 0.8) {
      // Ciro is good at this — boost urgency one level
      if (intention.urgency === 'background') intention.urgency = 'timely';
      else if (intention.urgency === 'timely') intention.urgency = 'pressing';
      // Don't boost pressing → critical (that requires real urgency)
    }
  }

  // Check for blind spots
  const blindSpots = mind.capabilitySemantics.blindSpots || [];
  const relevantBlindSpots = blindSpots.filter(
    s => s.context.includes(category) && new Date(s.expiresAt).getTime() > Date.now(),
  );

  if (relevantBlindSpots.length > 0) {
    // Ciro has failed at this before — be cautious
    if (intention.urgency === 'pressing') intention.urgency = 'timely';
    if (intention.autonomy === 'autonomous') intention.autonomy = 'propose';
  }

  // Check for learned composition patterns
  const patterns = mind.capabilitySemantics.compositionPatterns || [];
  const hasPattern = patterns.some(
    p => p.category === category && p.avgEffectiveness > 0.6 && p.successCount >= 2,
  );

  if (hasPattern && intention.autonomy === 'propose' && intention.impliedRisk === 'read') {
    // Ciro has a proven pattern for this read-only action — upgrade to autonomous
    intention.autonomy = 'autonomous';
  }
}

// ============================================================================
// UTILITY — Deduplication, ranking, target extraction
// ============================================================================

function deduplicateAndRank(intentions: CiroIntention[]): CiroIntention[] {
  const seen = new Map<string, CiroIntention>();
  for (const intention of intentions) {
    const key = `${intention.category}::${intention.targets.sort().join(',')}`;
    const existing = seen.get(key);
    if (!existing || urgencyRank(intention.urgency) > urgencyRank(existing.urgency)) {
      seen.set(key, intention);
    }
  }
  return Array.from(seen.values()).sort((a, b) => {
    const ud = urgencyRank(b.urgency) - urgencyRank(a.urgency);
    if (ud !== 0) return ud;
    return categoryPriority(a.category) - categoryPriority(b.category);
  });
}

function urgencyRank(u: IntentionUrgency): number {
  switch (u) { case 'critical': return 4; case 'pressing': return 3; case 'timely': return 2; case 'background': return 1; }
}

function categoryPriority(c: IntentionCategory): number {
  switch (c) {
    case 'user_action': return 0; case 'diagnose': return 1; case 'advance': return 2;
    case 'follow_up': return 3; case 'investigate': return 4; case 'fill_gap': return 5;
    case 'monitor': return 6; case 'audit': return 7; case 'exploit': return 8; case 'report': return 9;
  }
}

function extractTargetsFromText(text: string, mind: CiroMind, perception: PerceivedIntelligence | null): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const known = new Set<string>([
    ...Object.keys(mind.attention.attentionWeights),
    ...Object.keys(mind.understanding.entitySemantics),
    ...mind.attention.recentEntities,
  ]);
  if (perception?.scope?.types) {
    for (const t of perception.scope.types) { if (t.name) known.add(t.name); }
  }
  const matches: string[] = [];
  for (const entity of known) {
    if (lower.includes(entity.toLowerCase())) matches.push(entity);
  }
  return matches;
}

// ============================================================================
// CATEGORY INFERENCE
// ============================================================================

const CATEGORY_SIGNALS: Record<IntentionCategory, string[]> = {
  investigate: ['investig', 'explor', 'check', 'verify', 'valid', 'comprob', 'averig'],
  diagnose: ['diagnos', 'why', 'por qué', 'causa', 'cause', 'root', 'origen', 'problem'],
  fill_gap: ['fill', 'rellena', 'completa', 'missing', 'falta', 'gap', 'enrich', 'enriqu'],
  audit: ['audit', 'review', 'revis', 'quality', 'calidad', 'assess', 'evalua'],
  monitor: ['monitor', 'track', 'watch', 'vigil', 'alert', 'drift'],
  exploit: ['opportun', 'oportunid', 'leverage', 'aprovech', 'optim'],
  advance: ['continu', 'next step', 'siguiente', 'advance', 'avanz'],
  follow_up: ['follow', 'seguimiento', 'pendiente', 'promised', 'prometi'],
  report: ['report', 'informe', 'summary', 'resumen', 'genera', 'export'],
  user_action: ['hazlo', 'do it', 'ejecuta', 'run', 'aplica', 'apply'],
};

function inferCategoryFromMessage(message: string): IntentionCategory {
  const lower = message.toLowerCase();
  for (const [cat, signals] of Object.entries(CATEGORY_SIGNALS)) {
    if (signals.some(s => lower.includes(s))) return cat as IntentionCategory;
  }
  if (['null', 'duplicate', 'anomal', 'distribut', 'analiz', 'analyz'].some(s => lower.includes(s))) return 'audit';
  return 'user_action';
}

function inferCategoryFromAction(action: ActionLogEntry): IntentionCategory {
  const combined = `${action.actionId} ${action.target}`.toLowerCase();
  if (combined.includes('audit') || combined.includes('quality')) return 'audit';
  if (combined.includes('distribution') || combined.includes('analysis')) return 'investigate';
  if (combined.includes('fill') || combined.includes('normalize')) return 'fill_gap';
  if (combined.includes('diagnos') || combined.includes('anomal')) return 'diagnose';
  if (combined.includes('monitor') || combined.includes('alert')) return 'monitor';
  if (combined.includes('report') || combined.includes('export')) return 'report';
  return 'user_action';
}

function inferRiskFromCategory(category: IntentionCategory): ActionRisk {
  switch (category) {
    case 'investigate': case 'diagnose': case 'audit': case 'monitor':
    case 'follow_up': case 'report': case 'advance': return 'read';
    case 'fill_gap': case 'exploit': case 'user_action': return 'write';
    default: return 'read';
  }
}

// ============================================================================
// INTENTION MANAGEMENT
// ============================================================================

export function pruneIntentions(mind: CiroMind): void {
  if (!mind.intentions) { mind.intentions = []; return; }
  const now = Date.now();
  mind.intentions = mind.intentions.filter(i => {
    if (i.status === 'complete' || i.status === 'abandoned') {
      return (now - new Date(i.createdAt).getTime()) < 3_600_000;
    }
    return true;
  });
  const active = mind.intentions.filter(i => i.status !== 'complete' && i.status !== 'abandoned');
  if (active.length > MAX_ACTIVE_INTENTIONS) {
    const sorted = active.sort((a, b) => urgencyRank(b.urgency) - urgencyRank(a.urgency));
    const toKeep = new Set(sorted.slice(0, MAX_ACTIVE_INTENTIONS).map(i => i.id));
    mind.intentions = mind.intentions.filter(i => toKeep.has(i.id) || i.status === 'complete' || i.status === 'abandoned');
  }
}

export function renderIntentionsForPrompt(intentions: CiroIntention[]): string {
  const active = intentions.filter(i => i.status !== 'complete' && i.status !== 'abandoned');
  if (active.length === 0) return '';
  const lines: string[] = ['<ciro_intentions>'];
  for (const i of active.slice(0, 5)) {
    lines.push(`- [${i.urgency}/${i.autonomy}] ${i.goal} (${i.category}, targets: ${i.targets.join(', ') || 'general'})`);
    if (i.status !== 'emerged') lines.push(`  Status: ${i.status}`);
  }
  lines.push('</ciro_intentions>');
  return lines.join('\n');
}

// ============================================================================
// HELPERS
// ============================================================================

function formatAge(ms: number): string {
  if (ms < 60_000) return 'less than a minute';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} minutes`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} hours`;
  return `${Math.floor(ms / 86_400_000)} days`;
}