// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-mind.ts — Persistent Cognitive State v4.0 (Metabolism)
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   Ciro's persistent memory. Not a session cache — accumulated
//   understanding that evolves across every interaction, every
//   heartbeat, and every action execution.
//
// v4.0 CHANGES (EMERGENT METABOLISM):
//   - capabilitySemantics: What Ciro understands about its own tools.
//     Technique effectiveness, composition patterns, blind spots.
//   - autonomyProfile: Learned from actual user approvals/rejections.
//   - renderMindForPrompt enhanced with capability understanding.
//   - postInteractionUpdate: 13 steps (was 11).
//   - New exports: recordTechniqueOutcome, storeCompositionPattern,
//     recordBlindSpot, findBestPattern, isBlindSpot,
//     pruneExpiredBlindSpots, updateAutonomyProfile, getLearnedAutonomy.
//
// THE KEY PRINCIPLE:
//   Two Ciro instances with different histories are different beings.
//   Same code, same 944 NodeActions, but different capability
//   semantics, learned techniques, autonomy profiles.
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// CORE TYPE — The complete cognitive state
// ============================================================================

export interface CiroMind {
  canvasId: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  interactionCount: number;

  attention: AttentionState;
  understanding: UnderstandingState;
  hypotheses: Hypothesis[];
  investigations: InvestigationPlan[];
  awareness: AwarenessState;
  conversationMemory: ConversationMemory;
  actionLog: ActionLogEntry[];

  // v3.0
  intentions: any[];
  actionMemory: any[];

  // NEW v4.0
  capabilitySemantics: CapabilitySemantics;
  autonomyProfile: AutonomyProfile;
}

// ============================================================================
// ATTENTION
// ============================================================================

export interface AttentionState {
  primaryEntity: string | null;
  attentionWeights: Record<string, number>;
  recentEntities: string[];
  topicTracking: TopicEntry[];
}

export interface TopicEntry {
  topic: string;
  frequency: number;
  lastMentioned: string;
}

// ============================================================================
// UNDERSTANDING
// ============================================================================

export interface UnderstandingState {
  domainModel: string | null;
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
  description?: string;
}

// ============================================================================
// HYPOTHESES
// ============================================================================

export interface Hypothesis {
  id: string;
  statement: string;
  basis: string;
  evidenceFor: string[];
  evidenceAgainst: string[];
  status: 'active' | 'confirmed' | 'invalidated' | 'superseded';
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  relatedEntity: string | null;
}

// ============================================================================
// INVESTIGATIONS
// ============================================================================

export interface InvestigationPlan {
  id: string;
  question: string;
  hypothesisId: string | null;
  steps: InvestigationStep[];
  status: 'planned' | 'in_progress' | 'complete' | 'abandoned';
  createdAt: string;
  completedAt: string | null;
  findings: string | null;
}

export interface InvestigationStep {
  index: number;
  description: string;
  action: string;
  actionTarget: string;
  expectedOutcome: string;
  actualOutcome: string | null;
  status: 'pending' | 'in_progress' | 'done' | 'skipped';
}

// ============================================================================
// AWARENESS
// ============================================================================

export interface AwarenessState {
  overallSentiment: 'critical_concern' | 'cautious' | 'stable' | 'cautious_optimism' | 'confident';
  urgentConcerns: string[];
  opportunities: string[];
  lastDelta: string | null;
  lastSynthesisAt: string | null;
  /** v4.0: Metabolic learning summary from cognition heartbeat */
  metabolicInsight: string | null;
}

// ============================================================================
// CONVERSATION MEMORY
// ============================================================================

export interface ConversationMemory {
  userPreferences: UserPreferences;
  pendingFollowUps: FollowUp[];
  recentContext: string[];
}

export interface UserPreferences {
  language: string;
  detailLevel: 'brief' | 'normal' | 'detailed';
  domainExpertise: 'low' | 'medium' | 'high';
  prefersAction: boolean;
  communicationStyle: string | null;
}

export interface FollowUp {
  description: string;
  due: 'next_message' | 'background' | 'user_triggered';
  createdAt: string;
  resolved: boolean;
}

// ============================================================================
// ACTION LOG
// ============================================================================

export interface ActionLogEntry {
  actionId: string;
  target: string;
  resultSummary: string;
  insight: string | null;
  userReaction: 'positive' | 'neutral' | 'concerned' | 'dismissed' | null;
  timestamp: string;
}

// ============================================================================
// CAPABILITY SEMANTICS (NEW v4.0)
// ============================================================================

// ============================================================================
// TOOL STACK — What services the user uses (embodied knowledge)
// ============================================================================

export interface ToolStackEntry {
  /** Service identifier e.g. 'salesforce', 'google_sheets', 'slack' */
  service: string;
  /** Human name e.g. 'Salesforce', 'Google Sheets' */
  displayName: string;
  /** How confident Ciro is that this service is in use */
  confidence: 'confirmed' | 'inferred' | 'suspected';
  /** How it was discovered */
  discoveredVia: 'user_told' | 'data_pattern' | 'workflow_usage' | 'proactive_ask';
  /** n8n node names related to this service */
  relatedNodes: string[];
  /** Specific actionIds Ciro has used for this service */
  relatedActions: string[];
  /** When Ciro last used/referenced this service */
  lastUsed: string | null;
  /** Usage count in workflows/actions */
  usageCount: number;
}

export interface EmbodiedCapability {
  /** Domain name from Capability Organism */
  domain: string;
  /** Node names in this domain (e.g. 'n8n-nodes-base.googleSheets') */
  nodes: string[];
  /** Human display names (e.g. 'Google Sheets') — used for matching user messages */
  nodeDisplayNames: string[];
  /** Total actions available */
  actionCount: number;
  /** Relevance to user's known stack (0-1) */
  relevanceScore: number;
  /** Last time this domain was used */
  lastUsed: string | null;
}

export interface CapabilitySemantics {
  techniqueEffectiveness: TechniqueRecord[];
  compositionPatterns: CompositionPattern[];
  blindSpots: BlindSpot[];
  /** User's known tool stack — services they use */
  toolStack: ToolStackEntry[];
  /** Capability domains with relevance scores */
  embodiedCapabilities: EmbodiedCapability[];
  /** When capabilities were last synced from Neo4j */
  lastCapabilitySync: string | null;
}

export interface TechniqueRecord {
  stepType: string;
  context: string;
  successRate: number;
  avgDuration: number;
  avgInsightQuality: number;
  lastUsed: string;
  useCount: number;
}

export interface CompositionPattern {
  id: string;
  category: string;
  triggerCondition: string;
  steps: PatternStep[];
  successCount: number;
  failureCount: number;
  avgEffectiveness: number;
  discoveredAt: string;
  lastUsed: string;
  origin: 'seed' | 'emergent' | 'evolved';
}

export interface PatternStep {
  stepType: string;
  role: string;
  successContribution: number;
}

export interface BlindSpot {
  approach: string;
  failureReason: string;
  context: string;
  recordedAt: string;
  failureCount: number;
  expiresAt: string;
}

// ============================================================================
// AUTONOMY PROFILE (NEW v4.0)
// ============================================================================

export interface AutonomyProfile {
  approvalRates: Record<'read' | 'write' | 'destructive', ApprovalRate>;
  categoryRates: Record<string, ApprovalRate>;
  lastCalibrated: string;
}

export interface ApprovalRate {
  approved: number;
  rejected: number;
  modified: number;
  total: number;
  rate: number;
  confidence: number;
  lastUpdated: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_ACTION_LOG = 20;
const MAX_ACTION_MEMORY = 30;
const MAX_RECENT_ENTITIES = 15;
const MAX_TOPIC_TRACKING = 20;
const MAX_RECENT_CONTEXT = 8;
const MAX_FOLLOW_UPS = 15;
const MAX_HYPOTHESES = 10;
const MAX_INVESTIGATIONS = 5;
const MAX_INTENTIONS = 10;
const ATTENTION_DECAY_FACTOR = 0.85;
const MAX_TECHNIQUE_RECORDS = 30;
const MAX_COMPOSITION_PATTERNS = 15;
const MAX_BLIND_SPOTS = 20;


// ============================================================================
// MIND FACTORY
// ============================================================================

function createEmptyApprovalRate(): ApprovalRate {
  return {
    approved: 0, rejected: 0, modified: 0, total: 0,
    rate: 0.5, confidence: 0, lastUpdated: new Date().toISOString(),
  };
}

function createFreshAutonomyProfile(): AutonomyProfile {
  return {
    approvalRates: {
      read: createEmptyApprovalRate(),
      write: createEmptyApprovalRate(),
      destructive: createEmptyApprovalRate(),
    },
    categoryRates: {},
    lastCalibrated: new Date().toISOString(),
  };
}

export function createFreshMind(canvasId: string, userId: string): CiroMind {
  const now = new Date().toISOString();
  return {
    canvasId, userId,
    createdAt: now, updatedAt: now,
    interactionCount: 0,
    attention: {
      primaryEntity: null, attentionWeights: {},
      recentEntities: [], topicTracking: [],
    },
    understanding: {
      domainModel: null, entitySemantics: {},
      knownPatterns: [], knownGaps: [],
    },
    hypotheses: [],
    investigations: [],
    awareness: {
      overallSentiment: 'stable', urgentConcerns: [],
      opportunities: [], lastDelta: null, lastSynthesisAt: null, metabolicInsight: null,
    },
    conversationMemory: {
      userPreferences: {
        language: 'auto', detailLevel: 'normal',
        domainExpertise: 'medium', prefersAction: false,
        communicationStyle: null,
      },
      pendingFollowUps: [], recentContext: [],
    },
    actionLog: [],
    intentions: [],
    actionMemory: [],
    capabilitySemantics: {
      techniqueEffectiveness: [],
      compositionPatterns: [],
      blindSpots: [],
      toolStack: [],
      embodiedCapabilities: [],
      lastCapabilitySync: null,
    },
    autonomyProfile: createFreshAutonomyProfile(),
  };
}

// ============================================================================
// PERSISTENCE
// ============================================================================

export async function loadMind(canvasId: string, userId: string): Promise<CiroMind> {
  try {
    const rows = await neo4jQuery<{ mind: any }>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_MIND]->(m:CiroMind)
       WHERE m.userId = $userId
       RETURN m AS mind LIMIT 1`,
      { canvasId, userId }, 'READ',
    );
    if (rows.length > 0 && rows[0].mind) {
      return deserializeMind(rows[0].mind, canvasId, userId);
    }
  } catch (err) {
    logger.warn({ canvasId, err }, '🧠 [Mind] Failed to load — creating fresh');
  }
  const fresh = createFreshMind(canvasId, userId);
  await saveMind(fresh);
  return fresh;
}

export async function saveMind(mind: CiroMind): Promise<void> {
  mind.updatedAt = new Date().toISOString();
  try {
    await neo4jQuery(
      `MATCH (c:Canvas {id: $canvasId})
       MERGE (c)-[:HAS_MIND]->(m:CiroMind {userId: $userId})
       SET m.updatedAt = $updatedAt,
           m.interactionCount = $interactionCount,
           m.attention = $attention,
           m.understanding = $understanding,
           m.hypotheses = $hypotheses,
           m.investigations = $investigations,
           m.awareness = $awareness,
           m.conversationMemory = $conversationMemory,
           m.actionLog = $actionLog,
           m.intentions = $intentions,
           m.actionMemory = $actionMemory,
           m.capabilitySemantics = $capabilitySemantics,
           m.autonomyProfile = $autonomyProfile,
           m.createdAt = COALESCE(m.createdAt, $createdAt)`,
      {
        canvasId: mind.canvasId, userId: mind.userId,
        updatedAt: mind.updatedAt,
        interactionCount: mind.interactionCount,
        createdAt: mind.createdAt,
        attention: JSON.stringify(mind.attention),
        understanding: JSON.stringify(mind.understanding),
        hypotheses: JSON.stringify(mind.hypotheses),
        investigations: JSON.stringify(mind.investigations),
        awareness: JSON.stringify(mind.awareness),
        conversationMemory: JSON.stringify(mind.conversationMemory),
        actionLog: JSON.stringify(mind.actionLog),
        intentions: JSON.stringify(mind.intentions || []),
        actionMemory: JSON.stringify(mind.actionMemory || []),
        capabilitySemantics: JSON.stringify(mind.capabilitySemantics || { techniqueEffectiveness: [], compositionPatterns: [], blindSpots: [] }),
        autonomyProfile: JSON.stringify(mind.autonomyProfile || createFreshAutonomyProfile()),
      }, 'WRITE',
    );
  } catch (err) {
    logger.error({ canvasId: mind.canvasId, err }, '🧠 [Mind] Failed to save');
  }
}

/**
 * Alias for loadMind — canvas-graph.ts uses this name.
 * loadMind already creates a fresh mind if none exists in Neo4j.
 */
export const loadOrInitMind = loadMind;

// ============================================================================
// TOOL STACK MANAGEMENT — Embody capabilities into the mind
// ============================================================================

/**
 * Sync capabilities from Neo4j into the mind.
 * Called during heartbeat (not on every request).
 * Only re-syncs if >1 hour since last sync.
 */
export async function syncCapabilitiesToMind(mind: CiroMind): Promise<void> {
  const now = new Date().toISOString();
  const lastSync = mind.capabilitySemantics?.lastCapabilitySync;

  // Skip if synced < 1 hour ago
  if (lastSync && Date.now() - new Date(lastSync).getTime() < 60 * 60_000) return;

  try {
    // Fetch domains with node names AND display names
    const results = await neo4jQuery<any>(`
      MATCH (cd:CapabilityDomain)-[:HAS_NODE]->(nc:NodeCapability)-[:HAS_ACTION]->(na:NodeAction)
      RETURN cd.name AS domain,
             collect(DISTINCT nc.name) AS nodes,
             collect(DISTINCT nc.displayName) AS displayNames,
             count(na) AS actionCount
      ORDER BY cd.name
    `, {}, 'READ');

    if (!results || results.length === 0) return;

    const knownStack = mind.capabilitySemantics?.toolStack || [];

    const embodied: EmbodiedCapability[] = results.map((r: any) => {
      const domainLower = (r.domain || '').toLowerCase();
      const nodeDisplayNames: string[] = (r.displayNames || []).filter(Boolean);

      // Relevance: high if user has confirmed a service that matches this domain
      const relevance = knownStack.some(t =>
        domainLower.includes(t.service) ||
        t.relatedNodes.some((n: string) => (r.nodes || []).includes(n)) ||
        nodeDisplayNames.some((dn: string) => dn.toLowerCase().includes(t.service))
      ) ? 0.9 : 0.3;

      return {
        domain: r.domain,
        nodes: r.nodes || [],
        nodeDisplayNames,
        actionCount: r.actionCount || 0,
        relevanceScore: relevance,
        lastUsed: null,
      };
    });

    if (!mind.capabilitySemantics) {
      mind.capabilitySemantics = {
        techniqueEffectiveness: [], compositionPatterns: [], blindSpots: [],
        toolStack: [], embodiedCapabilities: [], lastCapabilitySync: null,
      };
    }
    mind.capabilitySemantics.embodiedCapabilities = embodied;
    mind.capabilitySemantics.lastCapabilitySync = now;

    logger.info({
      canvasId: mind.canvasId,
      domains: embodied.length,
      totalActions: embodied.reduce((s, e) => s + e.actionCount, 0),
      knownServices: knownStack.length,
    }, '🧠 [Mind] Capabilities embodied');

  } catch (err) {
    logger.warn({ err }, '🧠 [Mind] Failed to sync capabilities');
  }
}

/**
 * Discover user's tool stack from data patterns.
 * Called by perception during the awareness facet.
 */
export function inferToolStackFromData(mind: CiroMind, typeNames: string[], fieldNames: string[]): void {
  if (!mind.capabilitySemantics) {
    mind.capabilitySemantics = {
      techniqueEffectiveness: [], compositionPatterns: [], blindSpots: [],
      toolStack: [], embodiedCapabilities: [], lastCapabilitySync: null,
    };
  }
  if (!Array.isArray(mind.capabilitySemantics.toolStack)) {
    mind.capabilitySemantics.toolStack = [];
  }

  const embodied = mind.capabilitySemantics.embodiedCapabilities || [];
  if (embodied.length === 0) return; // Capabilities not synced yet — skip

  const allText = [...typeNames, ...fieldNames].join(' ').toLowerCase();
  const existingServices = new Set(mind.capabilitySemantics.toolStack.map(t => t.service));

  // Match against REAL node displayNames from the Capability Organism
  for (const cap of embodied) {
    for (let i = 0; i < cap.nodes.length; i++) {
      const nodeName = cap.nodes[i] || '';           // 'n8n-nodes-base.googleSheets'
      const displayName = cap.nodeDisplayNames?.[i]; // 'Google Sheets'
      if (!displayName) continue;

      // Extract service key from node name: 'n8n-nodes-base.googleSheets' → 'googlesheets'
      const serviceKey = nodeName.split('.').pop()?.toLowerCase() || '';
      if (existingServices.has(serviceKey)) continue;

      // Match: does data contain the displayName or node name fragment?
      const displayLower = displayName.toLowerCase();
      const nameFragments = displayLower.split(/[\s_-]+/).filter(f => f.length > 2);

      const matched = nameFragments.some(frag => allText.includes(frag));

      if (matched) {
        mind.capabilitySemantics.toolStack.push({
          service: serviceKey,
          displayName,
          confidence: 'inferred',
          discoveredVia: 'data_pattern',
          relatedNodes: [nodeName],
          relatedActions: [],
          lastUsed: null,
          usageCount: 0,
        });
        existingServices.add(serviceKey);
        logger.info({ service: serviceKey, displayName, canvasId: mind.canvasId }, '🧠 [Mind] Tool stack inferred from data');
      }
    }
  }
}

/**
 * User confirms a tool in their stack (from proactive question or direct statement).
 */
export function confirmToolInStack(mind: CiroMind, service: string, displayName: string, nodes: string[]): void {
  if (!mind.capabilitySemantics?.toolStack) return;
  const existing = mind.capabilitySemantics.toolStack.find(t => t.service === service);
  if (existing) {
    existing.confidence = 'confirmed';
    existing.discoveredVia = 'user_told';
  } else {
    mind.capabilitySemantics.toolStack.push({
      service, displayName, confidence: 'confirmed', discoveredVia: 'user_told',
      relatedNodes: nodes, relatedActions: [], lastUsed: null, usageCount: 0,
    });
  }
}

/**
 * Build capability context for LLM prompts FROM the mind (not from ad-hoc query).
 * Returns only capabilities relevant to the user's known stack + high relevance domains.
 */
export function buildCapabilityContextFromMind(mind: CiroMind): string {
  const cap = mind.capabilitySemantics;
  if (!cap) return '';

  const parts: string[] = [];

  // User's known tool stack
  const stack = cap.toolStack || [];
  if (stack.length > 0) {
    parts.push('User\'s tool stack (confirmed services):');
    for (const t of stack) {
      parts.push(`  ${t.displayName} [${t.confidence}] → nodes: ${t.relatedNodes.join(', ')} (used ${t.usageCount}x)`);
    }
  }

  // Relevant capability domains
  const domains = (cap.embodiedCapabilities || [])
    .filter(d => d.relevanceScore > 0.5 || d.lastUsed)
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, 15);

  if (domains.length > 0) {
    parts.push('\nMost relevant capability domains:');
    for (const d of domains) {
      parts.push(`  [${d.domain}] ${d.nodes.length} nodes, ${d.actionCount} actions (relevance: ${(d.relevanceScore * 100).toFixed(0)}%)`);
      parts.push(`    Nodes: ${d.nodes.slice(0, 5).join(', ')}${d.nodes.length > 5 ? ` +${d.nodes.length - 5} more` : ''}`);
    }
  }

  // Learned composition patterns
  const patterns = (cap.compositionPatterns || []).slice(0, 5);
  if (patterns.length > 0) {
    parts.push('\nLearned workflow patterns:');
    for (const p of patterns) {
     parts.push(`  ${p.category}: ${p.triggerCondition} → ${p.steps.length} steps (used ${p.successCount || 0}x)`);
    }
  }

  return parts.join('\n');
}

/**
 * Initialize a mind for a canvas (creates + saves).
 * canvas-graph.ts calls this when materializing a new canvas organism.
 */
export async function initializeMind(canvasId: string, userId: string): Promise<CiroMind> {
  const mind = createFreshMind(canvasId, userId);
  await saveMind(mind);
  logger.info({ canvasId, userId }, '🧠 [Mind] Initialized fresh mind');
  return mind;
}

function deserializeMind(node: any, canvasId: string, userId: string): CiroMind {
  const parse = (field: any, fallback: any) => {
    if (!field) return fallback;
    let parsed = field;
    if (typeof field === 'string') { try { parsed = JSON.parse(field); } catch { return fallback; } }

    // Deep-merge: if fallback is an object, fill missing keys from fallback
    // This handles schema evolution (new fields added after mind was saved)
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)
        && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const key of Object.keys(fallback)) {
        if (parsed[key] === undefined || parsed[key] === null) {
          parsed[key] = fallback[key];
        }
        // One level deeper: merge nested objects (e.g., conversationMemory.userPreferences)
        if (typeof fallback[key] === 'object' && !Array.isArray(fallback[key])
            && typeof parsed[key] === 'object' && !Array.isArray(parsed[key])) {
          for (const subKey of Object.keys(fallback[key])) {
            if (parsed[key][subKey] === undefined || parsed[key][subKey] === null) {
              parsed[key][subKey] = fallback[key][subKey];
            }
          }
        }
      }
    }
    return parsed;
  };
  const props = node.properties || node;
  const fresh = createFreshMind(canvasId, userId);

  return {
    canvasId, userId,
    createdAt: props.createdAt || fresh.createdAt,
    updatedAt: props.updatedAt || fresh.updatedAt,
    interactionCount: toNum(props.interactionCount) || 0,
    attention: parse(props.attention, fresh.attention),
    understanding: parse(props.understanding, fresh.understanding),
    hypotheses: parse(props.hypotheses, []),
    investigations: parse(props.investigations, []),
    awareness: parse(props.awareness, fresh.awareness),
    conversationMemory: parse(props.conversationMemory, fresh.conversationMemory),
    actionLog: parse(props.actionLog, []),
    intentions: parse(props.intentions, []),
    actionMemory: parse(props.actionMemory, []),
    capabilitySemantics: parse(props.capabilitySemantics, fresh.capabilitySemantics),
    autonomyProfile: parse(props.autonomyProfile, fresh.autonomyProfile),
  };
}

function toNum(val: any): number {
  if (typeof val === 'number') return val;
  if (val && typeof val.toNumber === 'function') return val.toNumber();
  return 0;
}

// ============================================================================
// ATTENTION MANAGEMENT
// ============================================================================

export function updateAttention(mind: CiroMind, mentionedEntities: string[], primaryEntity: string | null): void {
  const weights = mind.attention.attentionWeights;
  for (const key of Object.keys(weights)) {
    weights[key] = Math.max(0, weights[key] * ATTENTION_DECAY_FACTOR);
    if (weights[key] < 0.05) delete weights[key];
  }
  for (const entity of mentionedEntities) {
    weights[entity] = Math.min(1, (weights[entity] || 0) + 0.3);
  }
  if (primaryEntity) {
    mind.attention.primaryEntity = primaryEntity;
    weights[primaryEntity] = Math.min(1, (weights[primaryEntity] || 0) + 0.5);
  }
  const recent = mind.attention.recentEntities;
  for (const entity of mentionedEntities) {
    const idx = recent.indexOf(entity);
    if (idx !== -1) recent.splice(idx, 1);
    recent.unshift(entity);
  }
  mind.attention.recentEntities = recent.slice(0, MAX_RECENT_ENTITIES);
}

export function trackTopic(mind: CiroMind, topic: string): void {
  const existing = mind.attention.topicTracking.find(t => t.topic.toLowerCase() === topic.toLowerCase());
  if (existing) {
    existing.frequency++;
    existing.lastMentioned = new Date().toISOString();
  } else {
    mind.attention.topicTracking.push({ topic, frequency: 1, lastMentioned: new Date().toISOString() });
  }
  if (mind.attention.topicTracking.length > MAX_TOPIC_TRACKING) {
    mind.attention.topicTracking.sort((a, b) => b.frequency - a.frequency);
    mind.attention.topicTracking = mind.attention.topicTracking.slice(0, MAX_TOPIC_TRACKING);
  }
}

// ============================================================================
// HYPOTHESIS MANAGEMENT
// ============================================================================

let _hypSeq = 0;

export function proposeHypothesis(mind: CiroMind, statement: string, basis: string, relatedEntity: string | null): Hypothesis {
  _hypSeq = (_hypSeq + 1) % 10000;
  const id = `hyp-${Date.now()}-${_hypSeq.toString().padStart(4, '0')}`;
  const hyp: Hypothesis = {
    id, statement, basis, evidenceFor: [], evidenceAgainst: [],
    status: 'active', createdAt: new Date().toISOString(),
    resolvedAt: null, resolutionNote: null, relatedEntity,
  };
  mind.hypotheses.push(hyp);
  if (mind.hypotheses.length > MAX_HYPOTHESES) {
    const resolved = mind.hypotheses.filter(h => h.status === 'confirmed' || h.status === 'invalidated');
    if (resolved.length > 3) {
      const toRemove = resolved.slice(0, resolved.length - 3);
      mind.hypotheses = mind.hypotheses.filter(h => !toRemove.includes(h));
    }
  }
  return hyp;
}

export function resolveHypothesis(mind: CiroMind, hypothesisId: string, confirmed: boolean, note: string): void {
  const hyp = mind.hypotheses.find(h => h.id === hypothesisId);
  if (!hyp) return;
  hyp.status = confirmed ? 'confirmed' : 'invalidated';
  hyp.resolvedAt = new Date().toISOString();
  hyp.resolutionNote = note;
  logger.info({ canvasId: mind.canvasId, hypothesisId, status: hyp.status, note }, '🧠 [Mind] Hypothesis resolved');
}

// ============================================================================
// INVESTIGATION MANAGEMENT
// ============================================================================

let _invSeq = 0;

export function createInvestigation(mind: CiroMind, question: string, steps: Omit<InvestigationStep, 'index' | 'actualOutcome' | 'status'>[], hypothesisId: string | null): InvestigationPlan {
  _invSeq = (_invSeq + 1) % 10000;
  const id = `inv-${Date.now()}-${_invSeq.toString().padStart(4, '0')}`;
  const plan: InvestigationPlan = {
    id, question, hypothesisId,
    steps: steps.map((s, i) => ({ ...s, index: i, actualOutcome: null, status: 'pending' as const })),
    status: 'planned', createdAt: new Date().toISOString(), completedAt: null, findings: null,
  };
  mind.investigations.push(plan);
  const active = mind.investigations.filter(inv => inv.status === 'planned' || inv.status === 'in_progress');
  if (active.length > MAX_INVESTIGATIONS) active[0].status = 'abandoned';
  return plan;
}

export function advanceInvestigation(mind: CiroMind, investigationId: string, stepOutcome: string): void {
  const inv = mind.investigations.find(i => i.id === investigationId);
  if (!inv) return;
  const currentStep = inv.steps.find(s => s.status === 'pending');
  if (!currentStep) return;
  currentStep.status = 'done';
  currentStep.actualOutcome = stepOutcome;
  if (inv.status === 'planned') inv.status = 'in_progress';
  const allDone = inv.steps.every(s => s.status === 'done' || s.status === 'skipped');
  if (allDone) {
    inv.status = 'complete';
    inv.completedAt = new Date().toISOString();
    inv.findings = inv.steps.filter(s => s.actualOutcome).map(s => s.actualOutcome).join('; ');
  }
  logger.info({ canvasId: mind.canvasId, investigationId, stepIndex: currentStep.index, status: inv.status }, '🧠 [Mind] Investigation advanced');
}

// ============================================================================
// ACTION LOG
// ============================================================================

export function logAction(mind: CiroMind, entry: Omit<ActionLogEntry, 'timestamp'>): void {
  mind.actionLog.push({ ...entry, timestamp: new Date().toISOString() });
  if (mind.actionLog.length > MAX_ACTION_LOG) mind.actionLog = mind.actionLog.slice(-MAX_ACTION_LOG);
}

export function inferActionReaction(mind: CiroMind, userMessage: string): void {
  const lastAction = mind.actionLog[mind.actionLog.length - 1];
  if (!lastAction || lastAction.userReaction !== null) return;
  const lower = userMessage.toLowerCase();
  const positive = ['bien', 'perfecto', 'genial', 'gracias', 'exacto', 'correcto', 'good', 'great', 'thanks', 'perfect', 'exactly', 'nice', 'awesome', 'sí', 'si', 'yes', 'dale', 'adelante', 'proceed'];
  const negative = ['no', 'mal', 'incorrecto', 'wrong', 'bad', 'error', 'stop', 'para', 'cancel', 'undo', 'revert'];
  const dismissive = ['ok', 'vale', 'ya', 'bueno', 'fine', 'whatever', 'siguiente', 'next', 'otro', 'other'];
  if (positive.some(s => lower.includes(s))) lastAction.userReaction = 'positive';
  else if (negative.some(s => lower.includes(s))) lastAction.userReaction = 'concerned';
  else if (dismissive.some(s => lower === s || lower.startsWith(s + ' '))) lastAction.userReaction = 'dismissed';
  else lastAction.userReaction = 'neutral';
}

// ============================================================================
// FOLLOW-UP MANAGEMENT
// ============================================================================

export function addFollowUp(mind: CiroMind, description: string, due: FollowUp['due']): void {
  const exists = mind.conversationMemory.pendingFollowUps.some(f => !f.resolved && f.description === description);
  if (exists) return;
  mind.conversationMemory.pendingFollowUps.push({ description, due, createdAt: new Date().toISOString(), resolved: false });
  if (mind.conversationMemory.pendingFollowUps.length > MAX_FOLLOW_UPS) {
    const resolved = mind.conversationMemory.pendingFollowUps.filter(f => f.resolved);
    if (resolved.length > 0) {
      mind.conversationMemory.pendingFollowUps = mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved || f === resolved[resolved.length - 1]);
    }
  }
}

export function extractFollowUps(mind: CiroMind, ciroResponse: string): void {
  const followUpSignals = [
    { pattern: /voy a (investigar|analizar|verificar|comprobar|monitorear)/i, due: 'background' as const },
    { pattern: /i('ll| will) (investigate|analyze|check|verify|monitor)/i, due: 'background' as const },
    { pattern: /te (aviso|informo|cuento) (cuando|si)/i, due: 'background' as const },
    { pattern: /en mi próxim(o|a) (análisis|revisión)/i, due: 'background' as const },
    { pattern: /should (check|investigate|look into)/i, due: 'background' as const },
  ];
  for (const signal of followUpSignals) {
    const match = ciroResponse.match(signal.pattern);
    if (match) {
      const start = Math.max(0, ciroResponse.indexOf(match[0]) - 40);
      const end = Math.min(ciroResponse.length, ciroResponse.indexOf(match[0]) + match[0].length + 60);
      addFollowUp(mind, ciroResponse.substring(start, end).trim(), signal.due);
    }
  }
}

export function addToRecentContext(mind: CiroMind, message: string): void {
  const trimmed = message.length > 200 ? message.slice(0, 200) + '…' : message;
  if (!mind.conversationMemory) mind.conversationMemory = {} as any;
  if (!Array.isArray(mind.conversationMemory.recentContext)) {
    mind.conversationMemory.recentContext = [];
  }
  mind.conversationMemory.recentContext.push(trimmed);
  if (mind.conversationMemory.recentContext.length > MAX_RECENT_CONTEXT) {
    mind.conversationMemory.recentContext = mind.conversationMemory.recentContext.slice(-MAX_RECENT_CONTEXT);
  }
}

// ============================================================================
// CAPABILITY SEMANTICS MANAGEMENT (NEW v4.0)
// ============================================================================

/**
 * Record technique outcome. Uses exponential moving average.
 */
export function recordTechniqueOutcome(
  mind: CiroMind, stepType: string, context: string,
  success: boolean, duration: number, insightQuality: number,
): void {
  if (!mind.capabilitySemantics) {
   mind.capabilitySemantics = {
    //@ts-ignore
  ...mind.capabilitySemantics,
  techniqueEffectiveness: [],
  compositionPatterns: [],
  blindSpots: [],
};
  }
  const alpha = 0.3;
  const records = mind.capabilitySemantics.techniqueEffectiveness;
  let record = records.find(r => r.stepType === stepType && r.context === context);

  if (record) {
    record.successRate = alpha * (success ? 1 : 0) + (1 - alpha) * record.successRate;
    record.avgDuration = alpha * duration + (1 - alpha) * record.avgDuration;
    record.avgInsightQuality = alpha * insightQuality + (1 - alpha) * record.avgInsightQuality;
    record.useCount++;
    record.lastUsed = new Date().toISOString();
  } else {
    records.push({
      stepType, context,
      successRate: success ? 0.7 : 0.3,
      avgDuration: duration,
      avgInsightQuality: insightQuality,
      lastUsed: new Date().toISOString(),
      useCount: 1,
    });
  }

  if (records.length > MAX_TECHNIQUE_RECORDS) {
    records.sort((a, b) => {
      const scoreA = a.useCount * 0.5 + (new Date(a.lastUsed).getTime() / 1e12) * 0.5;
      const scoreB = b.useCount * 0.5 + (new Date(b.lastUsed).getTime() / 1e12) * 0.5;
      return scoreB - scoreA;
    });
    mind.capabilitySemantics.techniqueEffectiveness = records.slice(0, MAX_TECHNIQUE_RECORDS);
  }
}

/**
 * Store or update a composition pattern. Merges with similar existing.
 */
export function storeCompositionPattern(
  mind: CiroMind,
  pattern: Omit<CompositionPattern, 'id' | 'discoveredAt' | 'lastUsed'>,
): CompositionPattern {
  if (!mind.capabilitySemantics) {
    //@ts-ignore
    mind.capabilitySemantics = { techniqueEffectiveness: [], compositionPatterns: [], blindSpots: [] };
  }
  const patterns = mind.capabilitySemantics.compositionPatterns;

  const existing = patterns.find(p =>
    p.category === pattern.category && fuzzyMatch(p.triggerCondition, pattern.triggerCondition) > 0.6,
  );

  if (existing) {
    existing.successCount += pattern.successCount;
    existing.failureCount += pattern.failureCount;
    existing.avgEffectiveness = existing.successCount / Math.max(1, existing.successCount + existing.failureCount);
    existing.lastUsed = new Date().toISOString();
    if (pattern.avgEffectiveness > existing.avgEffectiveness && pattern.steps.length > 0) {
      existing.steps = pattern.steps;
      existing.origin = 'evolved';
    }
    return existing;
  }

  const newPattern: CompositionPattern = {
    ...pattern,
    id: `pat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    discoveredAt: new Date().toISOString(),
    lastUsed: new Date().toISOString(),
  };
  patterns.push(newPattern);

  if (patterns.length > MAX_COMPOSITION_PATTERNS) {
    patterns.sort((a, b) => b.avgEffectiveness - a.avgEffectiveness);
    mind.capabilitySemantics.compositionPatterns = patterns.slice(0, MAX_COMPOSITION_PATTERNS);
  }

  return newPattern;
}

/**
 * Record a blind spot — an approach that failed.
 */
export function recordBlindSpot(mind: CiroMind, approach: string, failureReason: string, context: string): void {
  if (!mind.capabilitySemantics) {
    //@ts-ignore
    mind.capabilitySemantics = { techniqueEffectiveness: [], compositionPatterns: [], blindSpots: [] };
  }
  const spots = mind.capabilitySemantics.blindSpots;
  const existing = spots.find(s => s.approach === approach && s.context === context);

  if (existing) {
    existing.failureCount++;
    existing.recordedAt = new Date().toISOString();
    const ttlMs = Math.min(7 * 24 * 3600_000, existing.failureCount * 24 * 3600_000);
    existing.expiresAt = new Date(Date.now() + ttlMs).toISOString();
    return;
  }

  spots.push({
    approach, failureReason, context,
    recordedAt: new Date().toISOString(),
    failureCount: 1,
    expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
  });

  if (spots.length > MAX_BLIND_SPOTS) {
    spots.sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
    mind.capabilitySemantics.blindSpots = spots.slice(0, MAX_BLIND_SPOTS);
  }
}

/**
 * Find the best composition pattern for a category + context.
 */
export function findBestPattern(mind: CiroMind, category: string, contextHint: string): CompositionPattern | null {
  if (!mind.capabilitySemantics?.compositionPatterns?.length) return null;

  const candidates = mind.capabilitySemantics.compositionPatterns
    .filter(p => p.category === category && p.avgEffectiveness > 0.4)
    .sort((a, b) => {
      const scoreA = a.avgEffectiveness * 0.6 + fuzzyMatch(a.triggerCondition, contextHint) * 0.4;
      const scoreB = b.avgEffectiveness * 0.6 + fuzzyMatch(b.triggerCondition, contextHint) * 0.4;
      return scoreB - scoreA;
    });

  return candidates[0] || null;
}

/**
 * Check if an approach is a known blind spot.
 */
export function isBlindSpot(mind: CiroMind, approach: string, context: string): boolean {
  if (!mind.capabilitySemantics?.blindSpots?.length) return false;
  const now = Date.now();
  return mind.capabilitySemantics.blindSpots.some(
    s => s.approach === approach && s.context === context && new Date(s.expiresAt).getTime() > now,
  );
}

/**
 * Prune expired blind spots. Returns count pruned.
 */
export function pruneExpiredBlindSpots(mind: CiroMind): number {
  if (!mind.capabilitySemantics?.blindSpots?.length) return 0;
  const before = mind.capabilitySemantics.blindSpots.length;
  const now = Date.now();
  mind.capabilitySemantics.blindSpots = mind.capabilitySemantics.blindSpots.filter(s => new Date(s.expiresAt).getTime() > now);
  return before - mind.capabilitySemantics.blindSpots.length;
}

// ============================================================================
// AUTONOMY PROFILE MANAGEMENT (NEW v4.0)
// ============================================================================

/**
 * Update autonomy profile with a new approval/rejection event.
 */
export function updateAutonomyProfile(
  mind: CiroMind, risk: 'read' | 'write' | 'destructive',
  category: string, outcome: 'approved' | 'rejected' | 'modified',
): void {
  if (!mind.autonomyProfile) mind.autonomyProfile = createFreshAutonomyProfile();
  const now = new Date().toISOString();

  const riskRate = mind.autonomyProfile.approvalRates[risk];
  if (riskRate) {
    if (outcome === 'approved') riskRate.approved++;
    else if (outcome === 'rejected') riskRate.rejected++;
    else riskRate.modified++;
    riskRate.total++;
    riskRate.rate = riskRate.approved / Math.max(1, riskRate.total);
    riskRate.confidence = Math.min(1, riskRate.total / 10);
    riskRate.lastUpdated = now;
  }

  if (!mind.autonomyProfile.categoryRates[category]) {
    mind.autonomyProfile.categoryRates[category] = {
      approved: 0, rejected: 0, modified: 0, total: 0,
      rate: 0.5, confidence: 0, lastUpdated: now,
    };
  }
  const catRate = mind.autonomyProfile.categoryRates[category];
  if (outcome === 'approved') catRate.approved++;
  else if (outcome === 'rejected') catRate.rejected++;
  else catRate.modified++;
  catRate.total++;
  catRate.rate = catRate.approved / Math.max(1, catRate.total);
  catRate.confidence = Math.min(1, catRate.total / 10);
  catRate.lastUpdated = now;

  mind.autonomyProfile.lastCalibrated = now;
}

/**
 * Get learned autonomy level. Returns null if insufficient data.
 */
export function getLearnedAutonomy(
  mind: CiroMind, risk: 'read' | 'write' | 'destructive', category: string,
): 'autonomous' | 'propose' | 'ask' | null {
  if (!mind.autonomyProfile) return null;

  const riskRate = mind.autonomyProfile.approvalRates[risk];
  const catRate = mind.autonomyProfile.categoryRates[category];
  const hasRiskData = riskRate && riskRate.confidence >= 0.5;
  const hasCatData = catRate && catRate.confidence >= 0.5;
  if (!hasRiskData && !hasCatData) return null;

  let blendedRate: number;
  if (hasRiskData && hasCatData) {
    const totalConf = riskRate.confidence + catRate.confidence;
    blendedRate = (riskRate.rate * riskRate.confidence + catRate.rate * catRate.confidence) / totalConf;
  } else if (hasRiskData) {
    blendedRate = riskRate.rate;
  } else {
    blendedRate = catRate!.rate;
  }

  const thresholds: Record<string, { autonomous: number; propose: number }> = {
    read: { autonomous: 0.7, propose: 0.3 },
    write: { autonomous: 0.8, propose: 0.4 },
    destructive: { autonomous: 0.9, propose: 0.5 },
  };
  const t = thresholds[risk] || thresholds.write;

  if (blendedRate >= t.autonomous) return 'autonomous';
  if (blendedRate >= t.propose) return 'propose';
  return 'ask';
}

// ============================================================================
// POST-INTERACTION UPDATE — 13-step cognitive loop
// ============================================================================

export async function postInteractionUpdate(
  mind: CiroMind, userMessage: string, ciroResponse: string,
  mentionedEntities: string[], primaryEntity: string | null,
): Promise<void> {
  try {
    mind.interactionCount++;
    updateAttention(mind, mentionedEntities, primaryEntity);
    for (const entity of mentionedEntities.slice(0, 3)) trackTopic(mind, entity);
    addToRecentContext(mind, userMessage);
    inferActionReaction(mind, userMessage);
    extractFollowUps(mind, ciroResponse);
    inferPreferences(mind, userMessage);
    resolveNextMessageFollowUps(mind);
    pruneIntentions(mind);
    pruneActionMemory(mind);
    pruneExpiredBlindSpots(mind);
    inferAutonomyFromReaction(mind);
    await saveMind(mind);
  } catch (err) {
    logger.error({ canvasId: mind.canvasId, err }, '🧠 [Mind] Post-interaction update failed');
  }
}

function inferPreferences(mind: CiroMind, message: string): void {
  const lower = message.toLowerCase();
  const prefs = mind.conversationMemory.userPreferences;
  const spanishSignals = ['qué', 'cómo', 'cuáles', 'dónde', 'necesito', 'quiero', 'hazlo'];
  const englishSignals = ['what', 'how', 'which', 'where', 'need', 'want', 'please'];
  if (spanishSignals.some(s => lower.includes(s)) && !englishSignals.some(s => lower.includes(s))) prefs.language = 'es';
  else if (englishSignals.some(s => lower.includes(s)) && !spanishSignals.some(s => lower.includes(s))) prefs.language = 'en';
  if (['hazlo', 'do it', 'ejecuta', 'run', 'aplica', 'apply', 'fix it', 'arréglalo'].some(s => lower.includes(s))) prefs.prefersAction = true;
  const techCount = ['null rate', 'distribution', 'anomaly', 'completeness', 'schema', 'foreign key', 'cardinality', 'normalization', 'pipeline'].filter(s => lower.includes(s)).length;
  if (techCount >= 2) prefs.domainExpertise = 'high';
}

function resolveNextMessageFollowUps(mind: CiroMind): void {
  for (const fu of mind.conversationMemory.pendingFollowUps) {
    if (!fu.resolved && fu.due === 'next_message') fu.resolved = true;
  }
}

function inferAutonomyFromReaction(mind: CiroMind): void {
  const lastAction = mind.actionLog[mind.actionLog.length - 1];
  if (!lastAction?.userReaction) return;
  const lastMemory = (mind.actionMemory || []).slice(-1)[0];
  if (!lastMemory) return;

  const reactionMap: Record<string, 'approved' | 'rejected' | 'modified' | null> = {
    positive: 'approved', neutral: 'approved', concerned: 'rejected', dismissed: 'modified',
  };
  const outcome = reactionMap[lastAction.userReaction];
  if (!outcome) return;

  const writeCategories = ['repair', 'enrich', 'fill_gap'];
  const risk: 'read' | 'write' | 'destructive' = writeCategories.includes(lastMemory.category) ? 'write' : 'read';
  updateAutonomyProfile(mind, risk, lastMemory.category, outcome);
}

function pruneIntentions(mind: CiroMind): void {
  if (!mind.intentions) { mind.intentions = []; return; }
  const now = Date.now();
  mind.intentions = mind.intentions.filter(i => {
    if (i.status === 'complete' || i.status === 'abandoned') {
      return (now - new Date(i.createdAt).getTime()) < 3_600_000;
    }
    return true;
  });
  const active = mind.intentions.filter(i => i.status !== 'complete' && i.status !== 'abandoned');
  if (active.length > MAX_INTENTIONS) {
    const sorted = [...active].sort((a, b) => {
      const rank = (u: string) => ({ critical: 4, pressing: 3, timely: 2, background: 1 }[u] || 0);
      return rank(b.urgency) - rank(a.urgency);
    });
    const toKeep = new Set(sorted.slice(0, MAX_INTENTIONS).map(i => i.id));
    mind.intentions = mind.intentions.filter(i => toKeep.has(i.id) || i.status === 'complete' || i.status === 'abandoned');
  }
}

function pruneActionMemory(mind: CiroMind): void {
  if (!mind.actionMemory) { mind.actionMemory = []; return; }
  if (mind.actionMemory.length > MAX_ACTION_MEMORY) mind.actionMemory = mind.actionMemory.slice(-MAX_ACTION_MEMORY);
}

// ============================================================================
// RENDERING — Mind for LLM prompts
// ============================================================================

export function renderMindForPrompt(mind: CiroMind): string {
  const sections: string[] = [];
  sections.push('<ciro_mind>');

  // Attention
  if (mind.attention.primaryEntity || Object.keys(mind.attention.attentionWeights).length > 0) {
    const weights = Object.entries(mind.attention.attentionWeights)
      .sort(([, a], [, b]) => b - a).slice(0, 6)
      .map(([e, w]) => `${e}: ${(w * 100).toFixed(0)}%`).join(', ');
    sections.push(`<attention primary="${mind.attention.primaryEntity || 'none'}">${weights}</attention>`);
  }

  // Domain understanding
  if (mind.understanding.domainModel) {
    sections.push(`<domain_model>${mind.understanding.domainModel}</domain_model>`);
  }

  // Entity semantics (top 5)
  const topEntities = Object.entries(mind.attention.attentionWeights)
    .sort(([, a], [, b]) => b - a).slice(0, 5).map(([e]) => e);
  const semantics = topEntities
    .filter(e => mind.understanding.entitySemantics[e])
    .map(e => `${e}: ${mind.understanding.entitySemantics[e]}`).join('\n');
  if (semantics) sections.push(`<entity_understanding>\n${semantics}\n</entity_understanding>`);

  // Active hypotheses
  const activeHyp = mind.hypotheses.filter(h => h.status === 'active');
  if (activeHyp.length > 0) {
    const lines = activeHyp.map(h => `- "${h.statement}" (for: ${h.evidenceFor.length}, against: ${h.evidenceAgainst.length})`).join('\n');
    sections.push(`<hypotheses>\n${lines}\n</hypotheses>`);
  }

  // Active investigations
  const activeInv = mind.investigations.filter(i => i.status === 'planned' || i.status === 'in_progress');
  if (activeInv.length > 0) {
    const lines = activeInv.map(inv => {
      const done = inv.steps.filter(s => s.status === 'done').length;
      return `- "${inv.question}" (${done}/${inv.steps.length} steps)`;
    }).join('\n');
    sections.push(`<investigations>\n${lines}\n</investigations>`);
  }

  // Known patterns
  if (mind.understanding.knownPatterns.length > 0) {
    const lines = mind.understanding.knownPatterns.slice(0, 5)
      .map(p => `- ${p.pattern} (${(p.confidence * 100).toFixed(0)}% confidence)`).join('\n');
    sections.push(`<known_patterns>\n${lines}\n</known_patterns>`);
  }

  // Known gaps
  const severeGaps = mind.understanding.knownGaps.filter(g => g.severity === 'high' || g.severity === 'critical');
  if (severeGaps.length > 0) {
    const lines = severeGaps.map(g => `- ${g.relatedEntity}: ${g.gap} (${g.severity})`).join('\n');
    sections.push(`<known_gaps>\n${lines}\n</known_gaps>`);
  }

  // Awareness
  sections.push(`<awareness sentiment="${mind.awareness.overallSentiment}">`);
  if (mind.awareness.urgentConcerns.length > 0) sections.push(`Concerns: ${mind.awareness.urgentConcerns.join('; ')}`);
  if (mind.awareness.opportunities.length > 0) sections.push(`Opportunities: ${mind.awareness.opportunities.join('; ')}`);
  if (mind.awareness.metabolicInsight) sections.push(`<metabolic_state>${mind.awareness.metabolicInsight}</metabolic_state>`);
  if (mind.awareness.lastDelta) sections.push(`Last change: ${mind.awareness.lastDelta}`);
  sections.push('</awareness>');

  // Active intentions
  const activeIntentions = (mind.intentions || []).filter(i => i.status !== 'complete' && i.status !== 'abandoned');
  if (activeIntentions.length > 0) {
    const lines = activeIntentions.slice(0, 5).map(i =>
      `- [${i.urgency}/${i.autonomy}] ${i.goal} (${i.category}, targets: ${i.targets.join(', ') || 'general'})${i.status !== 'emerged' ? ` — ${i.status}` : ''}`
    ).join('\n');
    sections.push(`<intentions>\n${lines}\n</intentions>`);
  }

  // Recent actions
  const recentActions = (mind.actionMemory || []).slice(-3);
  if (recentActions.length > 0) {
    const lines = recentActions.map(a =>
      `- ${a.description} → ${a.outcome}${a.insight ? `: ${a.insight.slice(0, 100)}` : ''}`
    ).join('\n');
    sections.push(`<recent_actions>\n${lines}\n</recent_actions>`);
  }

  // NEW v4.0: Capability understanding
  const techniques = mind.capabilitySemantics?.techniqueEffectiveness || [];
  const effectiveTechniques = techniques
    .filter(t => t.useCount >= 3 && t.successRate > 0.6)
    .sort((a, b) => b.successRate - a.successRate).slice(0, 5);
  if (effectiveTechniques.length > 0) {
    const lines = effectiveTechniques.map(t =>
      `- ${t.stepType} in "${t.context}": ${(t.successRate * 100).toFixed(0)}% success, used ${t.useCount}x`
    ).join('\n');
    sections.push(`<capability_understanding>\n${lines}\n</capability_understanding>`);
  }

  // NEW v4.0: Learned composition patterns
  const learnedPatterns = (mind.capabilitySemantics?.compositionPatterns || [])
    .filter(p => p.avgEffectiveness > 0.5 && p.successCount >= 2)
    .sort((a, b) => b.avgEffectiveness - a.avgEffectiveness).slice(0, 3);
  if (learnedPatterns.length > 0) {
    const lines = learnedPatterns.map(p =>
      `- ${p.category}: "${p.triggerCondition}" → ${p.steps.length} steps, ${(p.avgEffectiveness * 100).toFixed(0)}% effective (${p.origin})`
    ).join('\n');
    sections.push(`<learned_techniques>\n${lines}\n</learned_techniques>`);
  }

  // NEW v4.0: Active blind spots
  const activeBlindSpots = (mind.capabilitySemantics?.blindSpots || [])
    .filter(s => new Date(s.expiresAt).getTime() > Date.now()).slice(0, 3);
  if (activeBlindSpots.length > 0) {
    const lines = activeBlindSpots.map(s =>
      `- Avoid: "${s.approach}" in ${s.context} (${s.failureReason})`
    ).join('\n');
    sections.push(`<blind_spots>\n${lines}\n</blind_spots>`);
  }

  // Pending follow-ups
  const pending = mind.conversationMemory.pendingFollowUps.filter(f => !f.resolved);
  if (pending.length > 0) {
    const lines = pending.slice(0, 3).map(f => `- ${f.description} (${f.due})`).join('\n');
    sections.push(`<follow_ups>\n${lines}\n</follow_ups>`);
  }

  // User preferences
  const prefs = mind.conversationMemory.userPreferences;
  sections.push(`<user_preferences language="${prefs.language}" detail="${prefs.detailLevel}" expertise="${prefs.domainExpertise}" prefers_action="${prefs.prefersAction}" />`);

  sections.push('</ciro_mind>');
  return sections.join('\n');
}

// ============================================================================
// UTILITY — Fuzzy string matching
// ============================================================================

function fuzzyMatch(a: string, b: string): number {
  if (!a || !b) return 0;
  const tokensA = new Set(a.toLowerCase().split(/\s+/).filter(t => t.length > 2));
  const tokensB = new Set(b.toLowerCase().split(/\s+/).filter(t => t.length > 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) { if (tokensB.has(t)) intersection++; }
  return intersection / (tokensA.size + tokensB.size - intersection);
}