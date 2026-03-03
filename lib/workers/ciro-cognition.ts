// ═══════════════════════════════════════════════════════════════════
// lib/workers/ciro-cognition.ts — Ciro's Background Thinking v2.0
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 — Full Cognitive Loop:
//   Enhanced proactive messages with action correlations, hypothesis
//   confirmations, recurring concern detection, language-aware tone.
//   Better synthesis prompt with hypothesis validation + action context.
//   Scope-change triggers. First-session synthesis.
//
// HEARTBEAT (per active canvas):
//   1. PERCEIVE   — Neo4j selective perception (full scope)
//   2. DIFF       — detect world delta vs mind's last state
//   3. SYNTHESIZE — LLM interprets delta → updates understanding
//   4. MONITOR    — evaluate user-defined alert rules
//   5. SURFACE    — generate proactive messages from mind + delta
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger as log } from '@/lib/logger';
import { neo4jQuery } from '@/lib/db/neo4j';
import {
  loadOrInitMind,
  saveMind,
  resolveHypothesis,
  type CiroMind,
} from '@/lib/ai/ciro-mind';
import { executePerception, type PerceivedIntelligence } from '@/lib/ai/ciro-perception';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'ciro-cognition';

const CADENCE = {
  ACTIVE_MS:  10 * 60 * 1000,
  DORMANT_MS: 30 * 60 * 1000,
  IDLE_MS:    60 * 60 * 1000,
} as const;

const LIMITS = {
  CONCURRENCY:             3,
  MAX_PROACTIVE_PER_CYCLE: 4,
  MAX_URGENT_CONCERNS:     8,
  MAX_OPPORTUNITIES:       8,
  MAX_KNOWN_GAPS:          15,
  MAX_KNOWN_PATTERNS:      10,
  MIN_DRIFT_FOR_SYNTHESIS: 0.05,
} as const;

const PUBSUB_CHANNEL = 'ciro:proactive';

// ============================================================================
// TYPES
// ============================================================================

export interface CognitionJobData {
  canvasId: string;
  userId: string;
  trigger: 'scheduled' | 'activity' | 'data_change' | 'manual';
}

export interface WorldDelta {
  significant: boolean;
  driftScore: number;
  healthChanges: Array<{ entity: string; before: number; after: number; delta: number }>;
  newAnomalies: Array<{ entity: string; description: string; severity: string }>;
  resolvedAnomalies: string[];
  objectCountChanges: Array<{ entity: string; before: number; after: number }>;
  scopeChanges: { added: string[]; removed: string[] };
}

interface ProactiveMessage {
  id: string;
  trigger: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  content: string;
  choices?: string[];
  proposedAction?: string;
}

// ============================================================================
// QUEUE MANAGEMENT
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: 1800, count: 50 },
        removeOnFail: { age: 86400, count: 100 },
        attempts: 1,
      },
    });
  }
  return queue;
}

export async function enqueueCognitionCheck(data: CognitionJobData): Promise<string> {
  const q = getQueue();
  const jobId = `ciro-think-${data.canvasId}-${Date.now()}`;
  const job = await q.add('think', data, {
    jobId,
    priority: data.trigger === 'manual' ? 1 : data.trigger === 'activity' ? 2 : 3,
    deduplication: { id: `think-${data.canvasId}` },
  });
  log.info({ jobId: job.id, canvasId: data.canvasId, trigger: data.trigger },
    '🧠 [Cognition] Enqueued');
  return job.id || jobId;
}

export async function startCognitionLoop(
  canvasId: string, userId: string, intervalMs: number = CADENCE.ACTIVE_MS,
): Promise<void> {
  const q = getQueue();
  const repeatId = `ciro-loop-${canvasId}`;
  try {
    const existing = await q.getRepeatableJobs();
    const match = existing.find(j => j.id === repeatId);
    if (match) await q.removeRepeatableByKey(match.key);
  } catch {}
  await q.add('think',
    { canvasId, userId, trigger: 'scheduled' } as CognitionJobData,
    { repeat: { every: intervalMs }, jobId: repeatId, priority: 4 },
  );
  log.info({ canvasId, intervalMin: Math.round(intervalMs / 60_000) },
    '🧠 [Cognition] Heartbeat started');
}

export async function stopCognitionLoop(canvasId: string): Promise<void> {
  const q = getQueue();
  try {
    const existing = await q.getRepeatableJobs();
    const match = existing.find(j => j.id === `ciro-loop-${canvasId}`);
    if (match) {
      await q.removeRepeatableByKey(match.key);
      log.info({ canvasId }, '🧠 [Cognition] Heartbeat stopped');
    }
  } catch (err) {
    log.warn({ canvasId, err }, '🧠 [Cognition] Could not stop heartbeat');
  }
}

// ============================================================================
// THE HEARTBEAT
// ============================================================================

async function heartbeat(job: Job<CognitionJobData>): Promise<void> {
  const { canvasId, userId, trigger } = job.data;
  const t0 = Date.now();
  log.info({ canvasId, trigger }, '🧠 [Cognition] Heartbeat...');

  let mind: CiroMind;
  try {
    mind = await loadOrInitMind(canvasId, userId);
  } catch (err: any) {
    log.error({ canvasId, err: err.message }, '🧠 [Cognition] Failed to load mind');
    return;
  }

  // ── 1. PERCEIVE ──
  let perception: PerceivedIntelligence | null = null;
  try {
    perception = await perceiveForSynthesis(userId, canvasId);
  } catch (err: any) {
    log.error({ canvasId, err: err.message }, '🧠 [Cognition] Perception failed');
    return;
  }
  if (!perception || perception.scope.types.length === 0) {
    log.debug({ canvasId }, '🧠 [Cognition] Empty perception — skipping');
    return;
  }

  // ── 2. DIFF ──
  const delta = detectWorldDelta(mind, perception);

  // ── 3. SYNTHESIZE — also force on 'manual' trigger (first-session, goal change) ──
  if (delta.significant || trigger === 'manual') {
    try {
      await synthesizeUnderstanding(mind, perception, delta);
      log.info({ canvasId, drift: delta.driftScore.toFixed(2) },
        '🧠 [Cognition] Understanding synthesized');
    } catch (err: any) {
      log.warn({ canvasId, err: err.message },
        '🧠 [Cognition] Synthesis failed — mind unchanged');
    }
  } else {
    refreshAwarenessFromPerception(mind, perception);
  }

  // ── 4. MONITOR ──
  let alertsFired = 0;
  try {
    alertsFired = await checkMonitorRules(canvasId, mind);
  } catch (err: any) {
    log.warn({ canvasId, err: err.message }, '🧠 [Cognition] Monitor check failed');
  }

  // ── 5. SURFACE ──
  const messages = generateProactiveInsights(mind, delta, alertsFired);

  // ── 6. BEYOND SCOPE — Look for lens expansion candidates ──
  try {
    const candidates = await perceiveBeyondScope(userId, canvasId);
    const worthy = candidates.filter(c =>
      c.connectionCount >= 2 ||
      (c.connectionCount >= 1 && c.totalObjects > 100),
    );
    if (worthy.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
      const top = worthy[0];
      const isEs = mind.conversationMemory.userPreferences.language === 'es';
      messages.push({
        id: `proactive-${Date.now()}-lens`,
        trigger: 'lens_suggestion',
        priority: 'low',
        content: isEs
          ? `${top.name} está conectado a ${top.connectedTo.join(', ')} pero fuera del scope. Con ${top.totalObjects} registros, podría dar más contexto. ¿Ampliamos?`
          : `${top.name} is connected to ${top.connectedTo.join(', ')} but outside your scope. With ${top.totalObjects} records, it could add context. Expand scope?`,
        choices: isEs
          ? ['Sí, ampliar scope', 'No, mantener actual']
          : ['Yes, expand scope', 'No, keep current'],
        proposedAction: `canvas.scope.expand:${top.typeId}`,
      });
      mind.awareness.nextProactiveAction =
        `Consider expanding scope to include ${top.name} (connected to ${top.connectedTo.join(', ')})`;
    }
  } catch (err: any) {
    log.debug({ canvasId, err: err.message }, '🧠 [Cognition] Beyond-scope check skipped');
  }

  if (messages.length > 0) {
    await storeProactiveMessages(canvasId, userId, messages);
    await publishToFrontend(canvasId, userId, mind, messages);
  }

  // ── Reset interaction counter ──
  mind.interactionsSinceHeartbeat = 0;

  // ── SAVE ──
  mind.updatedAt = new Date().toISOString();
  try {
    await saveMind(mind);
  } catch (err: any) {
    log.error({ canvasId, err: err.message }, '🧠 [Cognition] Mind save failed');
  }

  const elapsed = Date.now() - t0;
  log.info({
    canvasId, trigger, elapsed,
    drift: delta.driftScore.toFixed(2),
    synthesized: delta.significant || trigger === 'manual',
    alerts: alertsFired,
    proactive: messages.length,
    sentiment: mind.awareness.overallSentiment,
  }, `🧠 [Cognition] Done in ${elapsed}ms`);
}

// ============================================================================
// 1. PERCEIVE
// ============================================================================

async function perceiveForSynthesis(
  userId: string, canvasId: string,
): Promise<PerceivedIntelligence> {
  const widePlan = {
    deepFocus: [] as string[],
    peripheral: [] as string[],
    facets: ['anomalies', 'population', 'schema', 'relationships'] as any[],
    includeTopology: true,
    includePulse: false,
    reasoning: 'Background synthesis — full scope',
  };
  const scopeTypes = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.name AS name ORDER BY r.role ASC`,
    { canvasId }, 'READ',
  );
  widePlan.deepFocus = scopeTypes.map((t: any) => t.name);
  return executePerception(userId, canvasId, widePlan);
}

/**
 * Peek at entities ADJACENT to scope but not included.
 * Finds ObjectTypes connected by RELATES_TO/DEPENDS_ON/INFERRED_FK
 * to in-scope types but not in CANVAS_SCOPE themselves.
 */
async function perceiveBeyondScope(
  userId: string, canvasId: string,
): Promise<Array<{
  typeId: string;
  name: string;
  connectionCount: number;
  connectedTo: string[];
  totalObjects: number;
  healthScore: number;
}>> {
  return neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(inScope:ObjectType)
     MATCH (inScope)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(outside:ObjectType {userId: $userId})
     WHERE NOT (c)-[:CANVAS_SCOPE]->(outside)
     WITH outside, collect(DISTINCT inScope.name) AS connections
     RETURN outside.id AS typeId,
            outside.name AS name,
            size(connections) AS connectionCount,
            connections AS connectedTo,
            COALESCE(outside.totalObjects, 0) AS totalObjects,
            COALESCE(outside.healthScore, 0) AS healthScore
     ORDER BY connectionCount DESC
     LIMIT 5`,
    { canvasId, userId }, 'READ',
  );
}

// ============================================================================
// 2. DIFF
// ============================================================================

export function detectWorldDelta(
  mind: CiroMind, perception: PerceivedIntelligence,
): WorldDelta {
  const delta: WorldDelta = {
    significant: false, driftScore: 0,
    healthChanges: [], newAnomalies: [], resolvedAnomalies: [],
    objectCountChanges: [], scopeChanges: { added: [], removed: [] },
  };

  const knownEntities = new Set(Object.keys(mind.attention.attentionWeights));
  const perceivedEntities = new Set(perception.scope.types.map(t => t.name));

  for (const name of perceivedEntities) {
    if (!knownEntities.has(name)) delta.scopeChanges.added.push(name);
  }
  for (const name of knownEntities) {
    if (!perceivedEntities.has(name)) delta.scopeChanges.removed.push(name);
  }

  const gapSeverityMap = new Map(
    mind.understanding.knownGaps.map(g => [g.relatedEntity, g.severity]),
  );
  for (const type of perception.scope.types) {
    const health = type.healthScore || 0;
    const wasKnownBad = gapSeverityMap.has(type.name);
    if (wasKnownBad && health > 0.8) {
      delta.healthChanges.push({ entity: type.name, before: 0.5, after: health, delta: health - 0.5 });
    } else if (!wasKnownBad && health < 0.5) {
      delta.healthChanges.push({ entity: type.name, before: 0.8, after: health, delta: health - 0.8 });
    }
  }

  const knownGapDescs = new Set(mind.understanding.knownGaps.map(g => g.gap.toLowerCase()));
  for (const anomaly of perception.scope.anomalies) {
    const desc = (anomaly.description || anomaly.anomalyType || '').toLowerCase();
    const isKnown = Array.from(knownGapDescs).some(k => desc.includes(k) || k.includes(desc));
    if (!isKnown) {
      delta.newAnomalies.push({
        entity: anomaly.parentTypeName,
        description: anomaly.description || anomaly.anomalyType,
        severity: anomaly.severity,
      });
    }
  }

  const currentAnomalyKeys = new Set(
    perception.scope.anomalies.map(a => `${a.parentTypeName}:${a.anomalyType}`),
  );
  for (const gap of mind.understanding.knownGaps) {
    const stillPresent = Array.from(currentAnomalyKeys).some(
      k => k.toLowerCase().includes(gap.relatedEntity.toLowerCase()),
    );
    if (!stillPresent && gap.severity !== 'low') {
      delta.resolvedAnomalies.push(gap.gap);
    }
  }

  let drift = 0;
  drift += delta.scopeChanges.added.length * 0.15;
  drift += delta.scopeChanges.removed.length * 0.15;
  drift += delta.healthChanges.filter(h => h.delta < -0.1).length * 0.2;
  drift += delta.healthChanges.filter(h => h.delta > 0.1).length * 0.1;
  drift += delta.newAnomalies.filter(a => a.severity === 'critical').length * 0.3;
  drift += delta.newAnomalies.filter(a => a.severity === 'high').length * 0.15;
  drift += delta.newAnomalies.filter(a => a.severity === 'medium').length * 0.05;
  drift += delta.resolvedAnomalies.length * 0.05;
  delta.driftScore = Math.min(1, drift);
  delta.significant = delta.driftScore >= LIMITS.MIN_DRIFT_FOR_SYNTHESIS;

  return delta;
}

// ============================================================================
// 3. SYNTHESIZE
// ============================================================================

async function synthesizeUnderstanding(
  mind: CiroMind, perception: PerceivedIntelligence, delta: WorldDelta,
): Promise<void> {
  const prompt = buildSynthesisPrompt(mind, perception, delta);
  const result = await callLLMForSynthesis(prompt);
  if (!result) return;

  // Apply results
  if (result.domainModel) mind.understanding.domainModel = result.domainModel;

  if (result.entitySemantics) {
    for (const [entity, meaning] of Object.entries(result.entitySemantics)) {
      mind.understanding.entitySemantics[entity] = meaning as string;
    }
  }

  if (result.newPatterns?.length) {
    const now = new Date().toISOString();
    for (const p of result.newPatterns) {
      const exists = mind.understanding.knownPatterns.some(
        kp => kp.pattern.toLowerCase() === p.pattern.toLowerCase(),
      );
      if (!exists) {
        mind.understanding.knownPatterns.push({
          pattern: p.pattern, confidence: p.confidence || 0.6,
          evidence: p.evidence || '', detectedAt: now,
        });
      }
    }
    mind.understanding.knownPatterns = mind.understanding.knownPatterns
      .slice(-LIMITS.MAX_KNOWN_PATTERNS);
  }

  if (result.knownGaps?.length) {
    const now = new Date().toISOString();
    mind.understanding.knownGaps = result.knownGaps.map((g: any) => ({
      gap: g.gap, severity: g.severity || 'medium',
      relatedEntity: g.relatedEntity || '', since: g.since || now,
    })).slice(0, LIMITS.MAX_KNOWN_GAPS);
  }

  if (result.sentiment) mind.awareness.overallSentiment = result.sentiment;
  if (result.urgentConcerns) {
    mind.awareness.urgentConcerns = result.urgentConcerns.slice(0, LIMITS.MAX_URGENT_CONCERNS);
  }
  if (result.opportunities) {
    mind.awareness.opportunities = result.opportunities.slice(0, LIMITS.MAX_OPPORTUNITIES);
  }
  if (result.nextAction) mind.awareness.nextProactiveAction = result.nextAction;

  // Validate hypotheses from LLM analysis
  if (result.hypothesisUpdates?.length) {
    for (const update of result.hypothesisUpdates) {
      if (update.id && update.status && update.status !== 'active') {
        resolveHypothesis(mind, update.id,
          update.status === 'confirmed', update.evidence || 'Background synthesis');
      }
    }
  }

  // Autonomous hypothesis generation from data patterns
  if (result.newHypotheses?.length) {
    const { proposeHypothesis } = await import('@/lib/ai/ciro-mind');
    for (const h of result.newHypotheses.slice(0, 2)) {
      if (h.statement && h.evidence) {
        proposeHypothesis(mind, h.statement, h.evidence, h.proposedAction || null);
      }
    }
  }

  // Generate investigation plans for hypotheses that have proposed actions
  if (result.investigationPlans?.length) {
    const { createInvestigation } = await import('@/lib/ai/ciro-mind');
    for (const plan of result.investigationPlans.slice(0, 1)) {
      if (plan.question && plan.steps?.length >= 2) {
        // Don't duplicate existing active investigations
        const exists = mind.investigations.some(i =>
          (i.status === 'planned' || i.status === 'in_progress') &&
          i.question.toLowerCase() === plan.question.toLowerCase(),
        );
        if (!exists) {
          createInvestigation(mind, plan.question, plan.steps, plan.hypothesisId || undefined);
        }
      }
    }
  }
}

function buildSynthesisPrompt(
  mind: CiroMind, perception: PerceivedIntelligence, delta: WorldDelta,
): string {
  const typeLines = perception.scope.types.map(t => {
    const anomCount = perception.scope.anomalies
      .filter(a => a.parentTypeName === t.name).length;
    return `${t.name}: ${t.totalObjects} records, health ${((t.healthScore || 0) * 100).toFixed(0)}%, ${anomCount} anomalies${t.synthesis ? `. ${t.synthesis}` : ''}`;
  }).join('\n');

  const deltaLines: string[] = [];
  if (delta.scopeChanges.added.length > 0)
    deltaLines.push(`New entities: ${delta.scopeChanges.added.join(', ')}`);
  if (delta.newAnomalies.length > 0)
    deltaLines.push(`New issues: ${delta.newAnomalies.map(a => `${a.entity}: ${a.description} (${a.severity})`).join('; ')}`);
  if (delta.resolvedAnomalies.length > 0)
    deltaLines.push(`Resolved: ${delta.resolvedAnomalies.join('; ')}`);
  if (delta.healthChanges.length > 0)
    deltaLines.push(`Health: ${delta.healthChanges.map(h => `${h.entity}: ${(h.before * 100).toFixed(0)}%→${(h.after * 100).toFixed(0)}%`).join(', ')}`);

  const currentDomain = mind.understanding.domainModel || 'Unknown domain';
  const currentGaps = mind.understanding.knownGaps
    .map(g => `${g.relatedEntity}: ${g.gap} (${g.severity})`).slice(0, 5).join('; ');

  // Hypotheses with full context for validation
  const activeHyps = mind.hypotheses.filter(h => h.status === 'active');
  const hypLines = activeHyps.map(h =>
    `[${h.id}] "${h.statement}" — for: ${h.evidenceFor.join('; ') || 'none'}, against: ${h.evidenceAgainst.join('; ') || 'none'}${h.proposedAction ? `. Try: ${h.proposedAction}` : ''}`
  ).join('\n');

  // Recent actions for correlation analysis
  const recentActions = mind.actionLog.slice(-3).map(a =>
    `${a.actionId} on ${a.target}: ${a.resultSummary}${a.userReaction ? ` (user: ${a.userReaction})` : ''}`
  ).join('\n');

  return `You are the background synthesis engine for a data intelligence system. Analyze the current world state, recent changes, and active hypotheses to update understanding.

<current_world>
${typeLines}
</current_world>

<changes_since_last_check>
${deltaLines.length > 0 ? deltaLines.join('\n') : 'No significant changes.'}
Drift: ${delta.driftScore.toFixed(2)}
</changes_since_last_check>

<current_understanding>
Domain: ${currentDomain}
Known gaps: ${currentGaps || 'None'}
</current_understanding>

${activeHyps.length > 0 ? `<active_hypotheses>
${hypLines}
For each, determine if current data CONFIRMS or INVALIDATES it. Only update with clear evidence.
</active_hypotheses>` : ''}

${recentActions ? `<recent_actions>
${recentActions}
Consider whether these correlate with resolved anomalies or health changes.
</recent_actions>` : ''}

<hypothesis_generation>
Based on data patterns, anomalies, and gaps, propose 0-2 NEW hypotheses about this domain.
A good hypothesis:
  - Explains WHY an anomaly or pattern exists (root cause), not just restates it
  - Is testable with available data or actions
  - Suggests a concrete action to validate it
Only propose if evidence is compelling. Empty array is fine. Do NOT restate known gaps as hypotheses.
${activeHyps.length > 0 ? `Current active hypotheses (do NOT duplicate): ${activeHyps.map(h => h.statement).join('; ')}` : ''}
</hypothesis_generation>

<investigation_planning>
If a hypothesis needs multi-step validation, propose an investigation plan with 2-4 ordered steps.
Each step should have a description, an optional actionId, a target entity, and what you expect to find.
Only propose ONE plan per cycle. Only propose if the hypothesis is strong enough to warrant investigation.
</investigation_planning>

Respond ONLY with JSON (no markdown, no backticks):
{
  "domainModel": "One sentence: what this data represents",
  "entitySemantics": { "EntityName": "Domain meaning" },
  "newPatterns": [{ "pattern": "observation", "confidence": 0.7, "evidence": "why" }],
  "knownGaps": [{ "gap": "description", "severity": "critical|high|medium|low", "relatedEntity": "name" }],
  "sentiment": "critical_concern|cautious|stable|cautious_optimism|confident",
  "urgentConcerns": ["specific concern"],
  "opportunities": ["specific opportunity"],
  "nextAction": "What to proactively suggest",
  "hypothesisUpdates": [{ "id": "hyp_id", "status": "confirmed|invalidated", "evidence": "reason" }],
  "newHypotheses": [{ "statement": "Root cause theory", "evidence": "What data supports this", "proposedAction": "actionId or description to validate" }],
  "investigationPlans": [{ "question": "What we're trying to answer", "hypothesisId": "hyp_id or null", "steps": [{ "description": "what to do", "actionId": "optional action", "actionTarget": "entity", "expectedOutcome": "what we expect" }] }]
}`;
}

async function callLLMForSynthesis(prompt: string): Promise<any> {
  // Gemini first — cheaper for background
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_SYNTHESIS_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 600 },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
      }
    } catch (err) {
      log.warn({ err }, '🧠 [Cognition] Gemini synthesis failed');
    }
  }

  // Fallback: Claude
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (apiKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: process.env.CIRO_SYNTHESIS_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 600, temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.[0]?.text || '';
        return JSON.parse(text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
      }
    } catch (err) {
      log.warn({ err }, '🧠 [Cognition] Claude synthesis failed');
    }
  }

  return null;
}

// ============================================================================
// AWARENESS REFRESH (lightweight, no LLM)
// ============================================================================

function refreshAwarenessFromPerception(
  mind: CiroMind, perception: PerceivedIntelligence,
): void {
  const types = perception.scope.types;
  if (types.length === 0) return;

  const avgHealth = types.reduce((s, t) => s + (t.healthScore || 0), 0) / types.length;
  const criticalAnomalies = perception.scope.anomalies
    .filter(a => a.severity === 'critical' || a.severity === 'high');

  if (avgHealth < 0.3 || criticalAnomalies.length >= 5) {
    mind.awareness.overallSentiment = 'critical_concern';
  } else if (avgHealth < 0.5 || criticalAnomalies.length >= 2) {
    mind.awareness.overallSentiment = 'cautious';
  } else if (avgHealth < 0.7) {
    mind.awareness.overallSentiment = 'stable';
  } else if (avgHealth < 0.9) {
    mind.awareness.overallSentiment = 'cautious_optimism';
  } else {
    mind.awareness.overallSentiment = 'confident';
  }

  mind.awareness.urgentConcerns = criticalAnomalies
    .slice(0, LIMITS.MAX_URGENT_CONCERNS)
    .map(a => `${a.parentTypeName}: ${a.description || a.anomalyType}`);
}

// ============================================================================
// 4. MONITOR
// ============================================================================

async function checkMonitorRules(canvasId: string, mind: CiroMind): Promise<number> {
  const rules = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:HAS_MONITOR]->(mr:MonitorRule {enabled: true})
     RETURN mr.id AS id, mr.name AS name,
            mr.conditionJson AS condition, mr.severity AS severity`,
    { canvasId }, 'READ',
  );
  if (rules.length === 0) return 0;

  let fired = 0;
  for (const rule of rules) {
    const condition = safeParse(rule.condition);
    if (evaluateCondition(condition, mind)) {
      await neo4jQuery(
        `MATCH (mr:MonitorRule {id: $ruleId})
         SET mr.lastTriggered = datetime(),
             mr.triggerCount = COALESCE(mr.triggerCount, 0) + 1`,
        { ruleId: rule.id }, 'WRITE',
      );
      log.info({ canvasId, ruleId: rule.id, ruleName: rule.name },
        `🔔 [Cognition] Monitor triggered: ${rule.name}`);
      fired++;
    }
  }
  return fired;
}

function evaluateCondition(condition: any, mind: CiroMind): boolean {
  if (!condition?.metric || condition.threshold === undefined) return false;

  let val: number | null = null;
  switch (condition.metric) {
    case 'anomaly_count': case 'gap_count':
      val = mind.understanding.knownGaps.length; break;
    case 'data_health': {
      const map: Record<string, number> = {
        critical_concern: 0.2, cautious: 0.4, stable: 0.6,
        cautious_optimism: 0.8, confident: 0.95,
      };
      val = map[mind.awareness.overallSentiment] || 0.5;
      break;
    }
    case 'risk_count':
      val = mind.awareness.urgentConcerns.length; break;
    default: return false;
  }
  if (val === null) return false;

  switch (condition.operator) {
    case 'gt': case 'exceeds': return val > condition.threshold;
    case 'lt': case 'drops_below': return val < condition.threshold;
    case 'eq': return val === condition.threshold;
    default: return false;
  }
}

// ============================================================================
// 5. SURFACE — Enhanced proactive insights
// ============================================================================

export function generateProactiveInsights(
  mind: CiroMind, delta: WorldDelta, _alertsFired: number,
): ProactiveMessage[] {
  const messages: ProactiveMessage[] = [];
  const now = Date.now();
  const isEs = mind.conversationMemory.userPreferences.language === 'es';

  // ── Critical new anomalies ──
  const criticalNew = delta.newAnomalies.filter(a => a.severity === 'critical');
  if (criticalNew.length > 0) {
    const wasWatching = criticalNew.some(a =>
      (mind.attention.attentionWeights[a.entity] || 0) > 0.3);
    const intro = isEs
      ? (wasWatching ? 'Algo que estaba vigilando empeoró' : 'Nuevo problema crítico')
      : (wasWatching ? 'Something I was watching just got worse' : 'New critical issue');
    messages.push({
      id: `proactive-${now}-critical`, trigger: 'new_critical_anomaly', priority: 'critical',
      content: `${intro}: ${criticalNew.map(a => `${a.entity} — ${a.description}`).join('; ')}`,
      proposedAction: 'workspace.analysis.audit',
    });
  }

  // ── Health degradation ──
  const degrading = delta.healthChanges.filter(h => h.delta < -0.15);
  if (degrading.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    messages.push({
      id: `proactive-${now}-health`, trigger: 'health_degradation', priority: 'high',
      content: isEs
        ? `Salud deteriorándose: ${degrading.map(h => `${h.entity} bajó a ${(h.after * 100).toFixed(0)}%`).join(', ')}.`
        : `Health declining: ${degrading.map(h => `${h.entity} dropped to ${(h.after * 100).toFixed(0)}%`).join(', ')}.`,
      proposedAction: 'workspace.analysis.distribution',
    });
  }

  // ── Issues resolved + action correlation ──
  if (delta.resolvedAnomalies.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    // Find a recent action that may have caused the resolution
    const correlatingAction = mind.actionLog.slice(-3).find(a => {
      const isRecent = Date.now() - new Date(a.timestamp).getTime() < 24 * 60 * 60 * 1000;
      return isRecent && delta.resolvedAnomalies.some(r =>
        r.toLowerCase().includes(a.target.toLowerCase()));
    });

    const correlation = correlatingAction
      ? (isEs
          ? ` Puede ser resultado del ${correlatingAction.actionId} que ejecutamos.`
          : ` This may be the result of the ${correlatingAction.actionId} we ran.`)
      : '';

    messages.push({
      id: `proactive-${now}-resolved`, trigger: 'anomaly_resolved', priority: 'low',
      content: isEs
        ? `Buenas noticias: ${delta.resolvedAnomalies.length} problema${delta.resolvedAnomalies.length > 1 ? 's resueltos' : ' resuelto'}.${correlation}`
        : `Good news: ${delta.resolvedAnomalies.length} issue${delta.resolvedAnomalies.length > 1 ? 's' : ''} resolved.${correlation}`,
    });
  }

  // ── Hypothesis confirmed ──
  const recentlyConfirmed = mind.hypotheses.filter(h =>
    h.status === 'confirmed' && h.resolvedAt &&
    Date.now() - new Date(h.resolvedAt).getTime() < 30 * 60 * 1000,
  );
  if (recentlyConfirmed.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    const hyp = recentlyConfirmed[0];
    const latestEvidence = hyp.evidenceFor[hyp.evidenceFor.length - 1] || '';
    messages.push({
      id: `proactive-${now}-hypothesis`, trigger: 'hypothesis_confirmed', priority: 'medium',
      content: isEs
        ? `Confirmé algo que sospechaba: ${hyp.statement}. ${latestEvidence}`
        : `I confirmed something I suspected: ${hyp.statement}. ${latestEvidence}`,
      proposedAction: hyp.proposedAction || undefined,
    });
  }

  // ── Fresh hypothesis proposed (autonomous) ──
  const freshHypotheses = mind.hypotheses.filter(h =>
    h.status === 'active' &&
    Date.now() - new Date(h.createdAt).getTime() < 30 * 60 * 1000,
  );
  if (freshHypotheses.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    const hyp = freshHypotheses[0];
    messages.push({
      id: `proactive-${now}-newhyp`, trigger: 'hypothesis_proposed', priority: 'medium',
      content: isEs
        ? `Noté algo: ${hyp.statement}. Mi evidencia: ${hyp.evidenceFor[0] || ''}. ${hyp.proposedAction ? `¿Quieres que lo verifique con ${hyp.proposedAction}?` : '¿Quieres que investigue más?'}`
        : `I noticed something: ${hyp.statement}. Evidence: ${hyp.evidenceFor[0] || ''}. ${hyp.proposedAction ? `Want me to verify with ${hyp.proposedAction}?` : 'Want me to investigate further?'}`,
      proposedAction: hyp.proposedAction || undefined,
      choices: isEs
        ? ['Sí, investiga', 'Cuéntame más', 'No por ahora']
        : ['Yes, investigate', 'Tell me more', 'Not now'],
    });
  }

  // ── New investigation plan proposed ──
  const freshInvestigations = mind.investigations.filter(i =>
    i.status === 'planned' &&
    Date.now() - new Date(i.createdAt).getTime() < 30 * 60 * 1000,
  );
  if (freshInvestigations.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    const inv = freshInvestigations[0];
    const stepCount = inv.steps.length;
    const firstStep = inv.steps[0];
    messages.push({
      id: `proactive-${now}-investigation`, trigger: 'investigation_proposed', priority: 'medium',
      content: isEs
        ? `Tengo un plan para investigar: "${inv.question}". Son ${stepCount} pasos, empezando por: ${firstStep.description}. ¿Arrancamos?`
        : `I have a plan to investigate: "${inv.question}". ${stepCount} steps, starting with: ${firstStep.description}. Shall we begin?`,
      proposedAction: firstStep.actionId || undefined,
      choices: isEs
        ? ['Sí, empieza', 'Cuéntame el plan completo', 'No por ahora']
        : ['Yes, start', 'Show me the full plan', 'Not now'],
    });
  }

  // ── New entities in scope ──
  if (delta.scopeChanges.added.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    messages.push({
      id: `proactive-${now}-scope`, trigger: 'scope_expanded', priority: 'medium',
      content: isEs
        ? `Scope ampliado con ${delta.scopeChanges.added.join(', ')}. Empiezo a construir comprensión.`
        : `Scope expanded with ${delta.scopeChanges.added.join(', ')}. Building understanding.`,
    });
  }

  // ── Recurring concern ──
  const entityFreqs = new Map<string, number>();
  for (const topic of mind.conversationMemory.topicsDiscussed) {
    for (const entity of topic.entities) {
      entityFreqs.set(entity, (entityFreqs.get(entity) || 0) + topic.frequency);
    }
  }
  const hotEntities = Array.from(entityFreqs.entries())
    .filter(([, freq]) => freq >= 5)
    .sort(([, a], [, b]) => b - a);

  if (hotEntities.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    const [entity, freq] = hotEntities[0];
    const alreadyMentioned = messages.some(m => m.content.includes(entity));
    if (!alreadyMentioned) {
      messages.push({
        id: `proactive-${now}-recurring`, trigger: 'recurring_concern', priority: 'medium',
        content: isEs
          ? `Has preguntado sobre ${entity} ${freq} veces. ¿Quieres que haga una auditoría profunda?`
          : `You've asked about ${entity} ${freq} times. Want me to run a deep audit?`,
        proposedAction: 'workspace.analysis.audit',
        choices: isEs ? ['Sí, auditoría completa', 'No por ahora'] : ['Yes, full audit', 'Not now'],
      });
    }
  }

  // ── Pending follow-ups ──
  const overdue = mind.conversationMemory.pendingFollowUps
    .filter(f => !f.resolved && f.due === 'background');
  if (overdue.length > 0 && messages.length < LIMITS.MAX_PROACTIVE_PER_CYCLE) {
    messages.push({
      id: `proactive-${now}-followup`, trigger: 'pending_followup', priority: 'medium',
      content: isEs
        ? `Tengo ${overdue.length} pendiente${overdue.length > 1 ? 's' : ''}: ${overdue.slice(0, 2).map(f => f.description).join('; ')}`
        : `I have ${overdue.length} pending item${overdue.length > 1 ? 's' : ''}: ${overdue.slice(0, 2).map(f => f.description).join('; ')}`,
    });
  }

  return messages.slice(0, LIMITS.MAX_PROACTIVE_PER_CYCLE);
}

// ============================================================================
// GOAL ABSORPTION
// ============================================================================

export function absorbGoal(mind: CiroMind, statement: string): void {
  mind.understanding.domainModel = statement;
  const questionWords = ['how', 'what', 'which', 'cómo', 'qué', 'cuál'];
  if (questionWords.some(w => statement.toLowerCase().includes(w))) {
    mind.conversationMemory.pendingFollowUps.push({
      description: `Investigate: ${statement}`,
      due: 'background',
      createdAt: new Date().toISOString(),
      resolved: false,
    });
  }
}

// ============================================================================
// STORAGE + PUBSUB
// ============================================================================

async function storeProactiveMessages(
  canvasId: string, userId: string, messages: ProactiveMessage[],
): Promise<void> {
  if (messages.length === 0) return;
  try {
    const { supabaseAdmin } = await import('@/lib/db/client');
    const rows = messages.map(msg => ({
      canvas_id: canvasId,
      user_id: userId,
      message_id: msg.id,
      trigger: msg.trigger,
      priority: msg.priority,
      content: msg.content,
      choices: msg.choices || null,
      proposed_action: msg.proposedAction || null,
      seen: false,
      acted_on: false,
    }));
    const { error } = await supabaseAdmin
      .from('ciro_proactive_messages')
      .insert(rows);
    if (error) {
      log.warn({ canvasId, err: error.message }, '🧠 [Cognition] Message storage failed');
    }
  } catch (err: any) {
    log.warn({ canvasId, err: err.message }, '🧠 [Cognition] Message storage error');
  }
}

async function publishToFrontend(
  canvasId: string, userId: string,
  mind: CiroMind, messages: ProactiveMessage[],
): Promise<void> {
  try {
    const redis = getRedisConnection();
    await redis.publish(`${PUBSUB_CHANNEL}:${userId}`, JSON.stringify({
      type: 'cognition_update',
      canvasId, userId,
      timestamp: new Date().toISOString(),
      summary: {
        sentiment: mind.awareness.overallSentiment,
        urgentConcerns: mind.awareness.urgentConcerns.length,
        opportunities: mind.awareness.opportunities.length,
        pendingMessages: messages.length,
        topMessage: messages[0]?.content || null,
      },
    }));
  } catch {
    // PubSub failure is non-fatal
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startCognitionWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, heartbeat, {
    connection: createRedisConnection(),
    concurrency: LIMITS.CONCURRENCY,
    limiter: { max: 10, duration: 60_000 },
  });

  worker.on('completed', (job) =>
    log.debug({ jobId: job.id }, '🧠 [Cognition] Heartbeat done'));
  worker.on('failed', (job, err) =>
    log.error({ jobId: job?.id, err: err.message }, '🧠 [Cognition] Heartbeat failed'));
  worker.on('error', (err) =>
    log.error({ err }, '🧠 [Cognition] Worker error'));

  log.info('🧠 [Cognition] Worker started');
  return worker;
}

export async function stopCognitionWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startCognitionWorker;

// ============================================================================
// HELPERS
// ============================================================================

function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}