// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-mind.ts — Ciro's Persistent Cognitive State v2.0
// ═══════════════════════════════════════════════════════════════════
//
// CiroMind is NOT a cache. It's not a summary. It's not a snapshot.
//
// CiroMind is Ciro's accumulated understanding of the data it
// inhabits. The twin holds facts. The mind holds meaning.
//
// v2.0 — Full Cognitive Loop:
//   Every interaction now triggers a complete cognitive update:
//   attention → topics → language → action log → follow-up extraction
//   → preference inference → action reaction → hypothesis proposal
//   → cognition trigger
//
// COGNITIVE SUBSYSTEMS:
//   attention          — what Ciro is watching right now
//   understanding      — accumulated domain knowledge
//   hypotheses         — things Ciro suspects but hasn't confirmed
//   actionLog          — what Ciro did and what happened
//   conversationMemory — how the user communicates + pending follow-ups
//   awareness          — Ciro's strategic read on the situation
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface CiroMind {
  canvasId: string;
  userId: string;
  attention: AttentionState;
  understanding: UnderstandingState;
  hypotheses: Hypothesis[];
  actionLog: ActionLogEntry[];
  conversationMemory: ConversationMemory;
  awareness: AwarenessState;
  /** Active investigation plans — multi-step reasoning sequences. */
  investigations: InvestigationPlan[];
  /** Interaction counter since last cognition heartbeat. */
  interactionsSinceHeartbeat: number;
  createdAt: string;
  updatedAt: string;
}

export interface AttentionState {
  primaryEntity: string | null;
  activeInquiry: string | null;
  recentEntities: string[];
  attentionWeights: Record<string, number>;
}

export interface UnderstandingState {
  domainModel: string;
  entitySemantics: Record<string, string>;
  knownPatterns: KnownPattern[];
  knownGaps: KnownGap[];
}

export interface KnownPattern {
  pattern: string;
  confidence: number;
  evidence: string;
  detectedAt: string;
}

export interface KnownGap {
  gap: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  relatedEntity: string;
  since: string;
}

export interface Hypothesis {
  id: string;
  statement: string;
  status: 'active' | 'confirmed' | 'invalidated';
  evidenceFor: string[];
  evidenceAgainst: string[];
  proposedAction: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ActionLogEntry {
  actionId: string;
  target: string;
  resultSummary: string;
  insight: string | null;
  userReaction: 'positive' | 'neutral' | 'concerned' | 'dismissed' | null;
  timestamp: string;
}

export interface ConversationMemory {
  userPreferences: {
    language: string;
    detailLevel: 'low' | 'medium' | 'high';
    prefersAction: boolean;
    domainExpertise: 'low' | 'moderate' | 'high';
  };
  topicsDiscussed: TopicEntry[];
  pendingFollowUps: FollowUp[];
}

export interface TopicEntry {
  topic: string;
  entities: string[];
  frequency: number;
  lastDiscussed: string;
}

export interface FollowUp {
  description: string;
  due: 'next_message' | 'next_session' | 'background';
  createdAt: string;
  resolved: boolean;
}

export interface AwarenessState {
  overallSentiment: 'critical_concern' | 'cautious' | 'stable' | 'cautious_optimism' | 'confident';
  urgentConcerns: string[];
  opportunities: string[];
  nextProactiveAction: string | null;
}

// ── Investigation Plans ──

export interface InvestigationPlan {
  id: string;
  /** What Ciro is trying to answer */
  question: string;
  /** Linked hypothesis (if any) */
  hypothesisId: string | null;
  /** Ordered steps */
  steps: InvestigationStep[];
  status: 'planned' | 'in_progress' | 'complete' | 'abandoned';
  createdAt: string;
  completedAt: string | null;
}

export interface InvestigationStep {
  index: number;
  description: string;
  actionId: string | null;
  actionTarget: string;
  expectedOutcome: string;
  actualOutcome: string | null;
  status: 'pending' | 'running' | 'done' | 'skipped';
}

// ── Cross-Canvas Awareness ──

export interface SiblingCanvasSummary {
  canvasId: string;
  canvasName: string;
  domainModel: string;
  knownPatterns: string[];
  sentiment: string;
  lastUpdated: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const ATTENTION_DECAY = 0.08;
const MAX_RECENT_ENTITIES = 10;
const ATTENTION_FLOOR = 0.05;
const MENTION_BOOST = 0.25;
const FOCUS_BOOST = 0.4;
const MAX_TOPICS = 30;
const MAX_ACTIONS = 25;
const MAX_HYPOTHESES = 5;
const MAX_FOLLOW_UPS = 15;
/** Interactions before triggering an on-demand cognition check. */
const COGNITION_TRIGGER_THRESHOLD = 5;

// ============================================================================
// DEFAULTS
// ============================================================================

function createEmptyMind(canvasId: string, userId: string): CiroMind {
  const now = new Date().toISOString();
  return {
    canvasId, userId,
    attention: {
      primaryEntity: null, activeInquiry: null,
      recentEntities: [], attentionWeights: {},
    },
    understanding: {
      domainModel: '', entitySemantics: {},
      knownPatterns: [], knownGaps: [],
    },
    hypotheses: [],
    actionLog: [],
    conversationMemory: {
      userPreferences: {
        language: 'auto', detailLevel: 'medium',
        prefersAction: false, domainExpertise: 'moderate',
      },
      topicsDiscussed: [],
      pendingFollowUps: [],
    },
    awareness: {
      overallSentiment: 'stable', urgentConcerns: [],
      opportunities: [], nextProactiveAction: null,
    },
    investigations: [],
    interactionsSinceHeartbeat: 0,
    createdAt: now, updatedAt: now,
  };
}

// ============================================================================
// CRUD
// ============================================================================

export async function initializeMind(
  canvasId: string,
  userId: string,
  seedEntities?: Array<{ name: string; role: 'focus' | 'context' }>,
): Promise<CiroMind> {
  const existing = await loadMind(canvasId, userId);
  if (existing) return existing;

  const mind = createEmptyMind(canvasId, userId);

  if (seedEntities && seedEntities.length > 0) {
    for (const entity of seedEntities) {
      mind.attention.attentionWeights[entity.name] =
        entity.role === 'focus' ? 0.6 : 0.3;
    }
    const focused = seedEntities.filter(e => e.role === 'focus');
    if (focused.length > 0) mind.attention.primaryEntity = focused[0].name;
    mind.attention.recentEntities = seedEntities.map(e => e.name);
  }

  await saveMind(mind);
  logger.info({ canvasId, entities: seedEntities?.length || 0 }, '🧠 [Mind] Initialized');

  // Trigger first cognition heartbeat to fill understanding
  try {
    const { enqueueCognitionCheck } = await import('@/lib/workers/ciro-cognition');
    await enqueueCognitionCheck({ canvasId, userId, trigger: 'manual' });
  } catch {}

  return mind;
}

export async function loadMind(
  canvasId: string, userId: string,
): Promise<CiroMind | null> {
  const result = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:HAS_MIND]->(m:CiroMind)
     RETURN m.canvasId AS canvasId, m.userId AS userId,
            m.attention AS attention, m.understanding AS understanding,
            m.hypotheses AS hypotheses, m.actionLog AS actionLog,
            m.conversationMemory AS conversationMemory,
            m.awareness AS awareness, m.investigations AS investigations,
            m.interactionsSinceHeartbeat AS interactionsSinceHeartbeat,
            toString(m.createdAt) AS createdAt,
            toString(m.updatedAt) AS updatedAt`,
    { canvasId, userId }, 'READ',
  );

  if (result.length === 0) return null;
  const r = result[0];
  const empty = createEmptyMind(canvasId, userId);

  return {
    canvasId: r.canvasId, userId: r.userId,
    attention: safeParse(r.attention, empty.attention),
    understanding: safeParse(r.understanding, empty.understanding),
    hypotheses: safeParse(r.hypotheses, []),
    actionLog: safeParse(r.actionLog, []),
    conversationMemory: safeParse(r.conversationMemory, empty.conversationMemory),
    awareness: safeParse(r.awareness, empty.awareness),
    investigations: safeParse(r.investigations, []),
    interactionsSinceHeartbeat: toNum(r.interactionsSinceHeartbeat),
    createdAt: r.createdAt || new Date().toISOString(),
    updatedAt: r.updatedAt || new Date().toISOString(),
  };
}

export async function saveMind(mind: CiroMind): Promise<void> {
  mind.updatedAt = new Date().toISOString();
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})
       MERGE (c)-[:HAS_MIND]->(m:CiroMind {canvasId: $canvasId})
       ON CREATE SET m.userId = $userId, m.createdAt = datetime(), m.updatedAt = datetime()
       ON MATCH SET m.updatedAt = datetime()
       SET m.attention = $attention, m.understanding = $understanding,
           m.hypotheses = $hypotheses, m.actionLog = $actionLog,
           m.conversationMemory = $conversationMemory, m.awareness = $awareness,
           m.investigations = $investigations,
           m.interactionsSinceHeartbeat = $interactionsSinceHeartbeat`,
      {
        canvasId: mind.canvasId, userId: mind.userId,
        attention: JSON.stringify(mind.attention),
        understanding: JSON.stringify(mind.understanding),
        hypotheses: JSON.stringify(mind.hypotheses),
        actionLog: JSON.stringify(mind.actionLog),
        conversationMemory: JSON.stringify(mind.conversationMemory),
        awareness: JSON.stringify(mind.awareness),
        investigations: JSON.stringify(mind.investigations),
        interactionsSinceHeartbeat: mind.interactionsSinceHeartbeat,
      },
    );
  } finally { await session.close(); }
}

export async function deleteMind(canvasId: string, userId: string): Promise<void> {
  await neo4jQuery(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:HAS_MIND]->(m:CiroMind)
     DETACH DELETE m`,
    { canvasId, userId },
  );
  logger.info({ canvasId }, '🧠 [Mind] Deleted');
}

export async function loadOrInitMind(
  canvasId: string, userId: string,
): Promise<CiroMind> {
  const existing = await loadMind(canvasId, userId);
  if (existing) return existing;

  const scopeEntities = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.name AS name, r.role AS role
     ORDER BY r.role ASC, ot.hubScore DESC`,
    { canvasId }, 'READ',
  );

  const seed = scopeEntities.map((e: any) => ({
    name: e.name,
    role: (e.role === 'focus' ? 'focus' : 'context') as 'focus' | 'context',
  }));

  return initializeMind(canvasId, userId, seed);
}

// ============================================================================
// ATTENTION
// ============================================================================

export function updateAttention(
  mind: CiroMind,
  mentionedEntities: string[],
  primaryFocus: string | null,
  inquiry: string | null,
): void {
  const weights = mind.attention.attentionWeights;

  for (const key of Object.keys(weights)) {
    weights[key] = Math.max(0, weights[key] - ATTENTION_DECAY);
  }
  for (const entity of mentionedEntities) {
    weights[entity] = Math.min(1, (weights[entity] || 0) + MENTION_BOOST);
  }
  if (primaryFocus) {
    weights[primaryFocus] = Math.min(1, (weights[primaryFocus] || 0) + FOCUS_BOOST);
    mind.attention.primaryEntity = primaryFocus;
  } else if (mentionedEntities.length > 0) {
    mind.attention.primaryEntity = mentionedEntities.reduce((best, e) =>
      (weights[e] || 0) > (weights[best] || 0) ? e : best,
    );
  }
  for (const key of Object.keys(weights)) {
    if (weights[key] < ATTENTION_FLOOR) delete weights[key];
  }
  if (inquiry) mind.attention.activeInquiry = inquiry;

  const newRecent = [...mentionedEntities];
  for (const e of mind.attention.recentEntities) {
    if (!newRecent.includes(e)) newRecent.push(e);
  }
  mind.attention.recentEntities = newRecent.slice(0, MAX_RECENT_ENTITIES);
}

// ============================================================================
// TOPIC TRACKING
// ============================================================================

export function trackTopic(
  mind: CiroMind, topic: string, entities: string[],
): void {
  const topics = mind.conversationMemory.topicsDiscussed;
  const now = new Date().toISOString();

  const existing = topics.find(t => t.topic.toLowerCase() === topic.toLowerCase());
  if (existing) {
    existing.frequency += 1;
    existing.lastDiscussed = now;
    for (const e of entities) {
      if (!existing.entities.includes(e)) existing.entities.push(e);
    }
  } else {
    topics.push({ topic, entities, frequency: 1, lastDiscussed: now });
  }

  topics.sort((a, b) => new Date(b.lastDiscussed).getTime() - new Date(a.lastDiscussed).getTime());
  if (topics.length > MAX_TOPICS) {
    mind.conversationMemory.topicsDiscussed = topics.slice(0, MAX_TOPICS);
  }
}

// ============================================================================
// ACTION LOG
// ============================================================================

export function logAction(
  mind: CiroMind, entry: Omit<ActionLogEntry, 'timestamp'>,
): void {
  mind.actionLog.push({ ...entry, timestamp: new Date().toISOString() });
  if (mind.actionLog.length > MAX_ACTIONS) {
    mind.actionLog = mind.actionLog.slice(-MAX_ACTIONS);
  }
}

// ============================================================================
// FOLLOW-UPS
// ============================================================================

export function addFollowUp(
  mind: CiroMind, description: string, due: FollowUp['due'] = 'next_message',
): void {
  mind.conversationMemory.pendingFollowUps.push({
    description, due, createdAt: new Date().toISOString(), resolved: false,
  });
  trimFollowUps(mind);
}

export function resolveImmediateFollowUps(mind: CiroMind): void {
  for (const fu of mind.conversationMemory.pendingFollowUps) {
    if (fu.due === 'next_message' && !fu.resolved) fu.resolved = true;
  }
  trimFollowUps(mind);
}

function trimFollowUps(mind: CiroMind): void {
  const pending = mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved);
  const resolved = mind.conversationMemory.pendingFollowUps.filter(f => f.resolved);
  mind.conversationMemory.pendingFollowUps = [
    ...pending.slice(0, MAX_FOLLOW_UPS),
    ...resolved.slice(-5),
  ];
}

// ============================================================================
// FOLLOW-UP EXTRACTION — Parse Ciro's response for commitments
// ============================================================================

const FOLLOWUP_SIGNALS_ES = [
  'voy a revisar', 'voy a investigar', 'voy a analizar', 'voy a verificar',
  'te aviso', 'te informo', 'cuando tenga', 'en cuanto',
  'lo reviso', 'lo investigo', 'lo analizo',
  'pendiente de', 'queda pendiente',
];

const FOLLOWUP_SIGNALS_EN = [
  "i'll check", "i'll investigate", "i'll analyze", "i'll look into",
  "i'll verify", "i'll review", "i'll get back", "i'll follow up",
  "let me check", "let me investigate", "let me look",
  "i need to check", "i should check",
  'next time', 'when available',
];

/**
 * Extract commitments from Ciro's response text.
 * Looks for phrases where Ciro promises future action.
 */
export function extractFollowUpsFromResponse(
  mind: CiroMind, response: string,
): void {
  if (!response || response.length < 20) return;
  const lower = response.toLowerCase();

  const allSignals = [...FOLLOWUP_SIGNALS_ES, ...FOLLOWUP_SIGNALS_EN];
  for (const signal of allSignals) {
    if (lower.includes(signal)) {
      // Extract the sentence containing the signal
      const sentences = response.split(/[.!?。]\s+/);
      const match = sentences.find(s => s.toLowerCase().includes(signal));
      if (match) {
        const description = match.trim().slice(0, 120);
        // Avoid duplicates
        const isDuplicate = mind.conversationMemory.pendingFollowUps.some(
          f => !f.resolved && f.description.toLowerCase().includes(signal),
        );
        if (!isDuplicate) {
          addFollowUp(mind, description, 'background');
        }
      }
      break; // One follow-up per response is enough
    }
  }
}

// ============================================================================
// USER PREFERENCE INFERENCE
// ============================================================================

const ACTION_SIGNALS = [
  'hazlo', 'do it', 'just fix', 'arréglalo', 'ejecuta', 'run it',
  'aplica', 'apply', 'clean it', 'limpia', 'deduplica', 'normaliza',
];

const DETAIL_HIGH_SIGNALS = [
  'explica', 'explain', 'in detail', 'en detalle', 'why', 'por qué',
  'how exactly', 'cómo exactamente', 'step by step', 'paso a paso',
];

const DETAIL_LOW_SIGNALS = [
  'resumen', 'summary', 'quick', 'rápido', 'just tell me', 'solo dime',
  'brief', 'breve', 'short', 'corto',
];

const EXPERTISE_HIGH_SIGNALS = [
  'schema', 'foreign key', 'null rate', 'distribution', 'percentile',
  'regression', 'correlation', 'outlier', 'cardinality', 'index',
  'normalization', 'denormalization', 'partition', 'etl', 'pipeline',
];

/**
 * Infer user preferences from message patterns.
 * Only updates after consistent signals — slow-moving inference.
 */
export function inferUserPreferences(mind: CiroMind, message: string): void {
  const lower = message.toLowerCase();
  const prefs = mind.conversationMemory.userPreferences;

  // Action preference — strong signals shift immediately
  if (ACTION_SIGNALS.some(s => lower.includes(s))) {
    prefs.prefersAction = true;
  }

  // Detail level — requires pattern, not single message
  if (DETAIL_HIGH_SIGNALS.some(s => lower.includes(s))) {
    if (prefs.detailLevel !== 'high') prefs.detailLevel = 'high';
  } else if (DETAIL_LOW_SIGNALS.some(s => lower.includes(s))) {
    if (prefs.detailLevel !== 'low') prefs.detailLevel = 'low';
  }

  // Domain expertise — technical vocabulary detection
  const techHits = EXPERTISE_HIGH_SIGNALS.filter(s => lower.includes(s)).length;
  if (techHits >= 2) {
    prefs.domainExpertise = 'high';
  } else if (message.length < 30 && !techHits) {
    // Very short, non-technical messages suggest lower expertise
    // But only demote from 'high' to 'moderate', not below
    if (prefs.domainExpertise === 'high') prefs.domainExpertise = 'moderate';
  }
}

// ============================================================================
// ACTION REACTION INFERENCE
// ============================================================================

const POSITIVE_SIGNALS = [
  'genial', 'perfecto', 'great', 'perfect', 'thanks', 'gracias',
  'excelente', 'excellent', 'bien hecho', 'good', 'nice', 'cool',
  'sí', 'yes', 'correcto', 'that works', 'funciona',
];

const NEGATIVE_SIGNALS = [
  'no es', 'that\'s wrong', 'incorrecto', 'incorrect', 'mal',
  'eso no', 'that\'s not', 'nope', 'no funciona', 'doesn\'t work',
  'error', 'equivocado', 'wrong',
];

const DISMISS_SIGNALS = [
  'da igual', 'never mind', 'forget it', 'olvídalo', 'skip',
  'no importa', 'doesn\'t matter', 'déjalo',
];

/**
 * Infer user's reaction to the most recent action.
 * Only acts if there's an action with null userReaction in the last 2 entries.
 */
export function inferActionReaction(mind: CiroMind, message: string): void {
  // Find most recent action without a reaction
  const recentActions = mind.actionLog.slice(-2);
  const unreacted = recentActions.find(a => a.userReaction === null);
  if (!unreacted) return;

  const lower = message.toLowerCase();

  if (POSITIVE_SIGNALS.some(s => lower.includes(s))) {
    unreacted.userReaction = 'positive';
  } else if (NEGATIVE_SIGNALS.some(s => lower.includes(s))) {
    unreacted.userReaction = 'concerned';
  } else if (DISMISS_SIGNALS.some(s => lower.includes(s))) {
    unreacted.userReaction = 'dismissed';
  } else {
    // If user just moves on to a different topic, mark as neutral
    const topic = extractTopic(message);
    const actionTopic = extractTopic(unreacted.resultSummary || unreacted.actionId);
    if (topic !== actionTopic && topic !== 'general inquiry') {
      unreacted.userReaction = 'neutral';
    }
  }
}

// ============================================================================
// HYPOTHESIS SYSTEM
// ============================================================================

/**
 * Propose a hypothesis based on interaction patterns.
 * Called automatically when recurring patterns are detected.
 */
export function proposeHypothesis(
  mind: CiroMind,
  statement: string,
  evidence: string,
  proposedAction: string | null = null,
): void {
  // Don't duplicate
  const exists = mind.hypotheses.some(h =>
    h.status === 'active' && h.statement.toLowerCase() === statement.toLowerCase(),
  );
  if (exists) return;

  // Retire oldest active hypothesis if at limit
  const active = mind.hypotheses.filter(h => h.status === 'active');
  if (active.length >= MAX_HYPOTHESES) {
    const oldest = active.sort((a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )[0];
    oldest.status = 'invalidated';
    oldest.resolvedAt = new Date().toISOString();
    oldest.evidenceAgainst.push('Auto-retired: newer hypotheses took priority');
  }

  mind.hypotheses.push({
    id: `hyp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    statement,
    status: 'active',
    evidenceFor: [evidence],
    evidenceAgainst: [],
    proposedAction,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  });
}

/**
 * Validate or invalidate a hypothesis with new evidence.
 */
export function resolveHypothesis(
  mind: CiroMind,
  hypothesisId: string,
  confirmed: boolean,
  evidence: string,
): void {
  const hyp = mind.hypotheses.find(h => h.id === hypothesisId);
  if (!hyp || hyp.status !== 'active') return;

  hyp.status = confirmed ? 'confirmed' : 'invalidated';
  (confirmed ? hyp.evidenceFor : hyp.evidenceAgainst).push(evidence);
  hyp.resolvedAt = new Date().toISOString();
}

/**
 * Auto-propose hypotheses by scanning conversation patterns.
 *
 * Rule: If the user has discussed the same entity across 3+ different
 * topic categories, something systemic may be going on with that entity.
 */
function proposeHypothesisFromPatterns(mind: CiroMind): void {
  const entityTopicMap = new Map<string, Set<string>>();

  for (const topic of mind.conversationMemory.topicsDiscussed) {
    for (const entity of topic.entities) {
      if (!entityTopicMap.has(entity)) entityTopicMap.set(entity, new Set());
      entityTopicMap.get(entity)!.add(topic.topic);
    }
  }

  for (const [entity, topics] of entityTopicMap) {
    if (topics.size >= 3) {
      // Only propose if no active hypothesis already covers this entity
      const alreadyCovered = mind.hypotheses.some(h =>
        h.status === 'active' && h.statement.toLowerCase().includes(entity.toLowerCase()),
      );
      if (!alreadyCovered) {
        const topicList = Array.from(topics).slice(0, 4).join(', ');
        proposeHypothesis(
          mind,
          `${entity} may have a systemic issue — user investigated it across ${topics.size} different angles`,
          `Discussed in contexts: ${topicList}`,
          `workspace.analysis.audit on ${entity}`,
        );
      }
    }
  }
}

// ============================================================================
// LANGUAGE DETECTION
// ============================================================================

const SPANISH_SIGNALS = [
  'cómo', 'qué', 'dónde', 'cuándo', 'por qué', 'cuánto',
  'mis datos', 'quiero', 'necesito', 'puedes', 'hazme',
  'analiza', 'muéstrame', 'genera', 'informe', 'problema',
  'está', 'están', 'tiene', 'tienen', 'hay',
];

const ENGLISH_SIGNALS = [
  'how', 'what', 'where', 'when', 'why', 'how much',
  'my data', 'i want', 'i need', 'can you', 'make me',
  'analyze', 'show me', 'generate', 'report', 'problem',
  'is', 'are', 'has', 'have', 'there',
];

export function inferLanguage(mind: CiroMind, message: string): void {
  const lower = message.toLowerCase();
  const esScore = SPANISH_SIGNALS.filter(s => lower.includes(s)).length;
  const enScore = ENGLISH_SIGNALS.filter(s => lower.includes(s)).length;
  if (esScore >= 2 && esScore > enScore) {
    mind.conversationMemory.userPreferences.language = 'es';
  } else if (enScore >= 2 && enScore > esScore) {
    mind.conversationMemory.userPreferences.language = 'en';
  }
}

// ============================================================================
// ENTITY EXTRACTION
// ============================================================================

export function extractEntities(
  message: string,
  mind: CiroMind,
  scopeEntityNames: string[],
): { mentioned: string[]; primaryFocus: string | null } {
  const lower = message.toLowerCase();
  const allKnown = new Set([
    ...Object.keys(mind.attention.attentionWeights),
    ...scopeEntityNames,
    ...Object.keys(mind.understanding.entitySemantics),
  ]);

  const mentioned: string[] = [];
  let primaryFocus: string | null = null;
  let bestMatchLength = 0;

  for (const entity of allKnown) {
    if (lower.includes(entity.toLowerCase())) {
      mentioned.push(entity);
      if (entity.length > bestMatchLength) {
        primaryFocus = entity;
        bestMatchLength = entity.length;
      }
    }
  }

  if (mentioned.length === 0) {
    primaryFocus = mind.attention.primaryEntity;
  }

  return { mentioned, primaryFocus };
}

// ============================================================================
// TOPIC EXTRACTION
// ============================================================================

export function extractTopic(message: string): string {
  const lower = message.toLowerCase().trim();

  const topicPatterns: Array<[string[], string]> = [
    [['calidad', 'quality', 'health', 'salud', 'estado'], 'data quality'],
    [['anomalía', 'anomaly', 'problema', 'issue', 'error', 'riesgo', 'risk'], 'anomalies & risks'],
    [['duplica', 'duplicate', 'redundan'], 'duplicates'],
    [['falta', 'missing', 'null', 'vacío', 'gap', 'incomplete'], 'data gaps'],
    [['relación', 'connection', 'link', 'conect', 'topolog'], 'relationships'],
    [['segment', 'grupo', 'group', 'categorí', 'clasif'], 'segments & groups'],
    [['tendencia', 'trend', 'evolución', 'histor', 'cambio', 'drift'], 'trends & changes'],
    [['informe', 'report', 'resumen', 'summary', 'export'], 'reports & exports'],
    [['workflow', 'automa', 'pipeline', 'proceso'], 'workflows & automation'],
    [['limpia', 'clean', 'fix', 'arregla', 'normaliz', 'estandar'], 'data cleaning'],
    [['predic', 'forecast', 'estim'], 'predictions'],
    [['alerta', 'alert', 'monitor', 'vigil', 'notif'], 'alerts & monitoring'],
  ];

  for (const [signals, topic] of topicPatterns) {
    if (signals.some(s => lower.includes(s))) return topic;
  }

  return 'general inquiry';
}

// ============================================================================
// POST-INTERACTION UPDATE — The Full Cognitive Loop
// ============================================================================

/**
 * The main post-interaction update. Called after every Ciro response.
 *
 * This is the heartbeat of Ciro's intelligence accumulation.
 * Every interaction triggers 10 cognitive updates:
 *
 *   1. Entity extraction → attention update
 *   2. Topic extraction → topic tracking
 *   3. Language inference
 *   4. Action logging (if executed)
 *   5. Follow-up resolution (mark 'next_message' as done)
 *   6. Follow-up extraction from Ciro's response
 *   7. User preference inference
 *   8. Action reaction inference
 *   9. Hypothesis proposal from patterns
 *  10. Cognition trigger (every N interactions)
 *
 * IMPORTANT: Fire-and-forget from the chat handler. Non-blocking.
 */
export async function postInteractionUpdate(
  canvasId: string,
  userId: string,
  interaction: {
    userMessage: string;
    ciroResponse: string;
    entitiesDiscussed?: string[];
    scopeEntityNames?: string[];
    actionExecuted?: {
      actionId: string;
      target: string;
      success: boolean;
      resultSummary: string;
    };
  },
): Promise<void> {
  try {
    const mind = await loadOrInitMind(canvasId, userId);

    // ── 1. Extract entities ──
    const entities = interaction.entitiesDiscussed
      || extractEntities(
          interaction.userMessage, mind,
          interaction.scopeEntityNames || [],
        ).mentioned;

    const { primaryFocus } = extractEntities(
      interaction.userMessage, mind,
      interaction.scopeEntityNames || [],
    );

    const topic = extractTopic(interaction.userMessage);

    // ── 2. Attention update ──
    updateAttention(mind, entities, primaryFocus,
      topic !== 'general inquiry' ? topic : null);

    // ── 3. Topic tracking ──
    trackTopic(mind, topic, entities);

    // ── 4. Language inference ──
    inferLanguage(mind, interaction.userMessage);

    // ── 5. Action logging ──
    if (interaction.actionExecuted) {
      logAction(mind, {
        actionId: interaction.actionExecuted.actionId,
        target: interaction.actionExecuted.target,
        resultSummary: interaction.actionExecuted.resultSummary,
        insight: null,
        userReaction: null,
      });
      // Update investigation if this action matches a pending step
      updateInvestigationFromAction(
        mind,
        interaction.actionExecuted.actionId,
        interaction.actionExecuted.target,
        interaction.actionExecuted.resultSummary,
      );
    }

    // ── 6. Resolve immediate follow-ups ──
    resolveImmediateFollowUps(mind);

    // ── 7. Extract follow-ups from Ciro's response ──
    extractFollowUpsFromResponse(mind, interaction.ciroResponse);

    // ── 8. Infer user preferences ──
    inferUserPreferences(mind, interaction.userMessage);

    // ── 9. Infer reaction to previous actions ──
    inferActionReaction(mind, interaction.userMessage);

    // ── 10. Propose hypotheses from patterns ──
    proposeHypothesisFromPatterns(mind);

    // ── 11. Maybe trigger cognition check ──
    mind.interactionsSinceHeartbeat += 1;
    if (mind.interactionsSinceHeartbeat >= COGNITION_TRIGGER_THRESHOLD) {
      mind.interactionsSinceHeartbeat = 0;
      try {
        const { enqueueCognitionCheck } = await import('@/lib/workers/ciro-cognition');
        enqueueCognitionCheck({ canvasId, userId, trigger: 'activity' }).catch(() => {});
      } catch {}
    }

    // ── Save ──
    await saveMind(mind);

    logger.debug({
      canvasId,
      primary: mind.attention.primaryEntity,
      topic,
      entities: entities.length,
      hypotheses: mind.hypotheses.filter(h => h.status === 'active').length,
      followUps: mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved).length,
      interaction: mind.interactionsSinceHeartbeat,
    }, '🧠 [Mind] Post-interaction update complete');

  } catch (err) {
    logger.error({ canvasId, err }, '🧠 [Mind] Post-interaction update failed');
  }
}

// ============================================================================
// INVESTIGATION PLANS — Multi-step reasoning sequences
// ============================================================================

const MAX_INVESTIGATIONS = 3;
const MAX_STEPS_PER_INVESTIGATION = 5;

/**
 * Create a new investigation plan. Typically called from the cognition
 * worker when a hypothesis needs multi-step validation.
 */
export function createInvestigation(
  mind: CiroMind,
  question: string,
  steps: Array<{ description: string; actionId?: string; actionTarget?: string; expectedOutcome: string }>,
  hypothesisId?: string,
): string {
  // Retire oldest if at limit
  const active = mind.investigations.filter(i => i.status === 'planned' || i.status === 'in_progress');
  if (active.length >= MAX_INVESTIGATIONS) {
    const oldest = active.sort((a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )[0];
    oldest.status = 'abandoned';
    oldest.completedAt = new Date().toISOString();
  }

  const id = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  mind.investigations.push({
    id,
    question,
    hypothesisId: hypothesisId || null,
    steps: steps.slice(0, MAX_STEPS_PER_INVESTIGATION).map((s, i) => ({
      index: i,
      description: s.description,
      actionId: s.actionId || null,
      actionTarget: s.actionTarget || '',
      expectedOutcome: s.expectedOutcome,
      actualOutcome: null,
      status: 'pending',
    })),
    status: 'planned',
    createdAt: new Date().toISOString(),
    completedAt: null,
  });

  return id;
}

/**
 * Advance an investigation: mark the current step as done, record outcome.
 * Automatically moves to next step or completes the investigation.
 */
export function advanceInvestigation(
  mind: CiroMind,
  investigationId: string,
  actualOutcome: string,
  skipRemaining?: boolean,
): void {
  const inv = mind.investigations.find(i => i.id === investigationId);
  if (!inv || inv.status === 'complete' || inv.status === 'abandoned') return;

  // Find current step (first pending/running)
  const currentStep = inv.steps.find(s => s.status === 'pending' || s.status === 'running');
  if (!currentStep) {
    inv.status = 'complete';
    inv.completedAt = new Date().toISOString();
    return;
  }

  currentStep.actualOutcome = actualOutcome;
  currentStep.status = 'done';
  inv.status = 'in_progress';

  if (skipRemaining) {
    for (const s of inv.steps) {
      if (s.status === 'pending') s.status = 'skipped';
    }
    inv.status = 'complete';
    inv.completedAt = new Date().toISOString();
    return;
  }

  // Check if all steps done
  const allDone = inv.steps.every(s => s.status === 'done' || s.status === 'skipped');
  if (allDone) {
    inv.status = 'complete';
    inv.completedAt = new Date().toISOString();
  }
}

/**
 * Get the next pending step in an active investigation.
 */
export function getNextInvestigationStep(
  mind: CiroMind,
): { investigation: InvestigationPlan; step: InvestigationStep } | null {
  for (const inv of mind.investigations) {
    if (inv.status === 'planned' || inv.status === 'in_progress') {
      const nextStep = inv.steps.find(s => s.status === 'pending');
      if (nextStep) return { investigation: inv, step: nextStep };
    }
  }
  return null;
}

/**
 * Update investigation when an action is executed that matches a step.
 * Called from postInteractionUpdate after action logging.
 */
function updateInvestigationFromAction(
  mind: CiroMind,
  actionId: string,
  target: string,
  resultSummary: string,
): void {
  for (const inv of mind.investigations) {
    if (inv.status !== 'planned' && inv.status !== 'in_progress') continue;
    for (const step of inv.steps) {
      if (step.status !== 'pending' && step.status !== 'running') continue;
      // Match by actionId or target
      if (
        (step.actionId && step.actionId === actionId) ||
        (step.actionTarget && target.toLowerCase().includes(step.actionTarget.toLowerCase()))
      ) {
        step.actualOutcome = resultSummary;
        step.status = 'done';
        inv.status = 'in_progress';
        // Check completion
        if (inv.steps.every(s => s.status === 'done' || s.status === 'skipped')) {
          inv.status = 'complete';
          inv.completedAt = new Date().toISOString();
        }
        return;
      }
    }
  }
}

// ============================================================================
// CROSS-CANVAS RENDERING
// ============================================================================

/**
 * Render sibling canvas summaries for the prompt.
 * Kept as a separate function so route.ts can call it independently
 * without changing renderMindForPrompt's signature.
 */
export function renderSiblingsForPrompt(siblings: SiblingCanvasSummary[]): string {
  if (!siblings || siblings.length === 0) return '';
  const s: string[] = ['<sibling_canvases>'];
  for (const sib of siblings.slice(0, 5)) {
    s.push(`${sib.canvasName}: ${sib.domainModel || 'No domain model yet'} (${sib.sentiment})`);
    if (sib.knownPatterns.length > 0) {
      s.push(`  Patterns: ${sib.knownPatterns.join('; ')}`);
    }
  }
  s.push('</sibling_canvases>');
  return s.join('\n');
}

// ============================================================================
// RENDER FOR PROMPT — Full cognitive snapshot for the LLM
// ============================================================================

export function renderMindForPrompt(mind: CiroMind): string {
  const s: string[] = [];
  s.push(`<ciro_mind updated="${mind.updatedAt}">`);

  // ── Attention ──
  const focus = mind.attention.primaryEntity;
  const inquiry = mind.attention.activeInquiry;
  const topWeights = Object.entries(mind.attention.attentionWeights)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6)
    .map(([name, weight]) => `${name} (${(weight * 100).toFixed(0)}%)`)
    .join(', ');

  if (focus || inquiry || topWeights) {
    s.push('<attention>');
    if (focus) s.push(`Primary focus: ${focus}`);
    if (inquiry) s.push(`Investigating: ${inquiry}`);
    if (topWeights) s.push(`Awareness: ${topWeights}`);
    s.push('</attention>');
  }

  // ── Understanding ──
  if (mind.understanding.domainModel || Object.keys(mind.understanding.entitySemantics).length > 0) {
    s.push('<understanding>');
    if (mind.understanding.domainModel) s.push(`Domain: ${mind.understanding.domainModel}`);
    for (const [entity, meaning] of Object.entries(mind.understanding.entitySemantics).slice(0, 8)) {
      s.push(`${entity}: ${meaning}`);
    }
    if (mind.understanding.knownGaps.length > 0) {
      s.push(`Known gaps: ${mind.understanding.knownGaps.slice(0, 5).map(g => `${g.relatedEntity}: ${g.gap} (${g.severity})`).join('; ')}`);
    }
    if (mind.understanding.knownPatterns.length > 0) {
      s.push(`Patterns: ${mind.understanding.knownPatterns.slice(0, 3).map(p => `${p.pattern} (${(p.confidence * 100).toFixed(0)}%)`).join('; ')}`);
    }
    s.push('</understanding>');
  }

  // ── Awareness ──
  const aw = mind.awareness;
  if (aw.urgentConcerns.length > 0 || aw.opportunities.length > 0 || aw.overallSentiment !== 'stable') {
    s.push('<awareness>');
    s.push(`Sentiment: ${aw.overallSentiment}`);
    if (aw.urgentConcerns.length > 0) {
      s.push(`Concerns: ${aw.urgentConcerns.slice(0, 4).join('; ')}`);
    }
    if (aw.opportunities.length > 0) {
      s.push(`Opportunities: ${aw.opportunities.slice(0, 3).join('; ')}`);
    }
    if (aw.nextProactiveAction) {
      s.push(`Suggested next: ${aw.nextProactiveAction}`);
    }
    s.push('</awareness>');
  }

  // ── Hypotheses ──
  const activeHyps = mind.hypotheses.filter(h => h.status === 'active');
  const recentResolved = mind.hypotheses
    .filter(h => h.status !== 'active' && h.resolvedAt)
    .sort((a, b) => new Date(b.resolvedAt!).getTime() - new Date(a.resolvedAt!).getTime())
    .slice(0, 2);

  if (activeHyps.length > 0 || recentResolved.length > 0) {
    s.push('<hypotheses>');
    for (const h of activeHyps.slice(0, 3)) {
      s.push(`- [active] ${h.statement} (${h.evidenceFor.length} for, ${h.evidenceAgainst.length} against)${h.proposedAction ? ` → try: ${h.proposedAction}` : ''}`);
    }
    for (const h of recentResolved) {
      s.push(`- [${h.status}] ${h.statement}`);
    }
    s.push('</hypotheses>');
  }

  // ── Active investigations ──
  const activeInvs = mind.investigations.filter(i =>
    i.status === 'planned' || i.status === 'in_progress',
  );
  if (activeInvs.length > 0) {
    s.push('<investigations>');
    for (const inv of activeInvs.slice(0, 2)) {
      const doneCount = inv.steps.filter(st => st.status === 'done').length;
      const nextStep = inv.steps.find(st => st.status === 'pending');
      s.push(`- "${inv.question}" [${doneCount}/${inv.steps.length} steps]`);
      if (nextStep) {
        s.push(`  Next: ${nextStep.description}${nextStep.actionId ? ` (action: ${nextStep.actionId})` : ''}`);
      }
      // Show last completed step's outcome for context
      const lastDone = [...inv.steps].reverse().find(st => st.status === 'done');
      if (lastDone?.actualOutcome) {
        s.push(`  Last result: ${lastDone.actualOutcome}`);
      }
    }
    s.push('</investigations>');
  }

  // ── Recent actions ──
  if (mind.actionLog.length > 0) {
    s.push('<recent_actions>');
    for (const a of mind.actionLog.slice(-5)) {
      const reaction = a.userReaction ? ` [user: ${a.userReaction}]` : '';
      s.push(`- ${a.actionId} on ${a.target}: ${a.resultSummary}${a.insight ? ` → ${a.insight}` : ''}${reaction}`);
    }
    s.push('</recent_actions>');
  }

  // ── Pending follow-ups ──
  const pending = mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved);
  if (pending.length > 0) {
    s.push('<pending_followups>');
    for (const fu of pending.slice(0, 5)) {
      s.push(`- ${fu.description} (due: ${fu.due})`);
    }
    s.push('</pending_followups>');
  }

  // ── User preferences ──
  const prefs = mind.conversationMemory.userPreferences;
  s.push(`<user_context lang="${prefs.language}" detail="${prefs.detailLevel}" expertise="${prefs.domainExpertise}" action_oriented="${prefs.prefersAction}"/>`);

  // ── Recent topics ──
  const recentTopics = mind.conversationMemory.topicsDiscussed.slice(0, 5);
  if (recentTopics.length > 0) {
    s.push(`<recent_topics>${recentTopics.map(t => `${t.topic} (×${t.frequency})`).join(', ')}</recent_topics>`);
  }

  s.push('</ciro_mind>');
  return s.join('\n');
}

// ============================================================================
// HELPERS
// ============================================================================

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function toNum(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}