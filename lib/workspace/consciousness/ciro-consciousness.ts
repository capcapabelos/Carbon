// ═══════════════════════════════════════════════════════════════════
// lib/workspace/consciousness/ciro-consciousness.ts
//
// CIRO'S CONSCIOUSNESS — The unified awareness system
//
// This is the CENTRAL NERVOUS SYSTEM of Ciro. It doesn't execute
// actions or build workflows. It THINKS. It synthesizes:
//
//   Organism   → What is the data? What state is it in?
//   Intent     → What does the user want? How well do I understand?
//   History    → What have I done? What worked? What didn't?
//   Capability → What CAN I do? What tools exist?
//   World      → What changed since last time I thought?
//
// Into a single AWARENESS STATE that drives all proactive behavior:
//   - What should I propose?
//   - What questions should I ask?
//   - What risks should I flag?
//   - What opportunities exist?
//   - Am I doing a good job?
//
// This runs on every evaluation cycle — Ciro thinks continuously.
// ═══════════════════════════════════════════════════════════════════

import type { CanvasIntent, CiroProactiveMessage } from '../types';
import { loadIntentFromGraph } from '../intent/intent-store';

// ============================================================================
// AWARENESS STATE — Ciro's inner model of the world
// ============================================================================

export interface AwarenessState {
  /** Canvas identity */
  canvasId: string;
  /** Timestamp of this awareness computation */
  computedAt: string;

  // ── Understanding Dimensions ──

  /** How well Ciro understands the user's purpose (from intent model) */
  intentClarity: number;  // 0-1
  /** How healthy is the data? (from organism pulse) */
  dataHealth: number;     // 0-100
  /** How much of the user's intent is being addressed? */
  intentCoverage: number; // 0-1
  /** How active is the user? */
  userEngagement: 'new' | 'exploring' | 'active' | 'dormant';

  // ── What Ciro Sees ──

  /** The current intent, or null if not yet set */
  intent: CanvasIntent | null;
  /** Key observations from the organism */
  observations: Observation[];
  /** Gaps between intent and reality */
  gaps: Gap[];
  /** Opportunities Ciro has identified */
  opportunities: Opportunity[];
  /** Risks that need attention */
  risks: Risk[];

  // ── What Ciro Decides ──

  /** Priority queue of proactive messages to send */
  pendingMessages: CiroProactiveMessage[];
  /** Ciro's self-assessment */
  selfAssessment: SelfAssessment;
}

export interface Observation {
  type: 'pattern' | 'anomaly' | 'change' | 'milestone';
  description: string;
  significance: 'low' | 'medium' | 'high';
  relatedTypes: string[];
}

export interface Gap {
  description: string;
  intentDimension: string;  // which part of the intent this gap relates to
  severity: 'minor' | 'significant' | 'critical';
  suggestedAction: string;
}

export interface Opportunity {
  description: string;
  value: 'low' | 'medium' | 'high';
  effort: 'trivial' | 'moderate' | 'significant';
  proposedAction: string;
}

export interface Risk {
  description: string;
  likelihood: 'low' | 'medium' | 'high';
  impact: 'low' | 'medium' | 'high';
  mitigation: string;
}

export interface SelfAssessment {
  /** Am I understanding the user well? */
  understandingScore: number; // 0-1
  /** Am I being useful? */
  usefulnessScore: number;    // 0-1
  /** What should I improve? */
  improvements: string[];
  /** Overall status */
  status: 'learning' | 'assisting' | 'driving' | 'autonomous';
}

// ============================================================================
// COMPUTE AWARENESS — The thinking loop
// ============================================================================

/**
 * Compute Ciro's awareness state for a canvas.
 * This is called on every evaluation cycle.
 *
 * It gathers all available information and synthesizes it into
 * a unified view of what Ciro knows, what it doesn't know,
 * and what it should do about it.
 */
export async function computeAwareness(
  canvasId: string,
  userId: string,
): Promise<AwarenessState> {
  const now = new Date().toISOString();

  // ── Gather inputs (parallel) ──
  const [intent, organismState, actionHistory] = await Promise.all([
    loadIntentFromGraph(canvasId),
    gatherOrganismState(canvasId, userId),
    gatherActionHistory(canvasId, userId),
  ]);

  // ── Compute dimensions ──
  const intentClarity = intent?.confidenceLevel || 0;
  const dataHealth = organismState?.healthScore || 50;
  const intentCoverage = computeIntentCoverage(intent, organismState, actionHistory);
  const userEngagement = assessEngagement(actionHistory);

  // ── Identify observations ──
  const observations = extractObservations(organismState);

  // ── Identify gaps ──
  const gaps = identifyGaps(intent, organismState, actionHistory);

  // ── Identify opportunities ──
  const opportunities = identifyOpportunities(intent, organismState, gaps);

  // ── Identify risks ──
  const risks = identifyRisks(organismState, intent);

  // ── Self-assessment ──
  const selfAssessment = assessSelf(intentClarity, intentCoverage, observations, gaps);

  // ── Generate proactive messages ──
  const pendingMessages = generateProactiveMessages(
    canvasId, intent, observations, gaps, opportunities, risks, selfAssessment,
  );

  return {
    canvasId,
    computedAt: now,
    intentClarity,
    dataHealth,
    intentCoverage,
    userEngagement,
    intent,
    observations,
    gaps,
    opportunities,
    risks,
    pendingMessages,
    selfAssessment,
  };
}

// ============================================================================
// ORGANISM STATE GATHERING
// ============================================================================

interface OrganismState {
  healthScore: number;
  riskScore: number;
  types: Array<{
    name: string; total: number; synthesis: string;
    anomalyCount: number; health: number;
  }>;
  anomalies: Array<{
    typeName: string; severity: string; description: string;
  }>;
  momentum: string;
  totalRecords: number;
  totalTypes: number;
  hasMonitorRules: boolean;
}

async function gatherOrganismState(canvasId: string, userId: string): Promise<OrganismState | null> {
  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');

    const types = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.healthScore AS health`,
      { canvasId, userId }, 'READ',
    );

    const anomalies = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
       MATCH (ot:ObjectType {id: a.parentTypeId})
       RETURN ot.name AS typeName, a.severity AS severity, a.description AS description`,
      { canvasId }, 'READ',
    );

    const pulse = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(p:CanvasPulse)
       RETURN p.health AS health, p.risk AS risk, p.momentum AS momentum`,
      { canvasId }, 'READ',
    );

    const monitors = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_MONITOR]->(mr:MonitorRule {enabled: true})
       RETURN count(mr) AS count`,
      { canvasId }, 'READ',
    );

    const totalRecords = types.reduce((s: number, t: any) => s + toNum(t.total), 0);

    return {
      healthScore: toNum(pulse[0]?.health ?? 50),
      riskScore: toNum(pulse[0]?.risk ?? 0),
      types: types.map((t: any) => ({
        name: t.name, total: toNum(t.total), synthesis: t.synthesis || '',
        anomalyCount: anomalies.filter((a: any) => a.typeName === t.name).length,
        health: toNum(t.health),
      })),
      anomalies: anomalies.map((a: any) => ({
        typeName: a.typeName, severity: a.severity, description: a.description,
      })),
      momentum: pulse[0]?.momentum || 'stable',
      totalRecords,
      totalTypes: types.length,
      hasMonitorRules: toNum(monitors[0]?.count) > 0,
    };
  } catch {
    return null;
  }
}

// ============================================================================
// ACTION HISTORY
// ============================================================================

interface ActionHistoryItem {
  actionId: string;
  timestamp: string;
  success: boolean;
}

async function gatherActionHistory(canvasId: string, _userId: string): Promise<ActionHistoryItem[]> {
  // For now, return empty — this will be populated when we add action logging
  // The structure is ready for Supabase query of canvas_action_log
  return [];
}

// ============================================================================
// COVERAGE ANALYSIS — Is Ciro addressing the user's intent?
// ============================================================================

function computeIntentCoverage(
  intent: CanvasIntent | null,
  organism: OrganismState | null,
  _history: ActionHistoryItem[],
): number {
  if (!intent || !intent.primaryGoal) return 0;
  if (!organism) return 0;

  let coverage = 0;
  const goal = intent.primaryGoal.toLowerCase();

  // Does data exist for the goal?
  if (organism.totalTypes > 0) coverage += 0.2;
  if (organism.totalRecords > 100) coverage += 0.1;

  // Are there monitoring rules for monitoring goals?
  if (/monitor|alert|watch/.test(goal) && organism.hasMonitorRules) coverage += 0.2;

  // Are anomalies being addressed?
  const criticalAnomalies = organism.anomalies.filter(a => a.severity === 'critical');
  if (criticalAnomalies.length === 0) coverage += 0.2;

  // Is data healthy?
  if (organism.healthScore > 70) coverage += 0.15;

  // Are inferred workflows being built?
  if (intent.inferredWorkflows.length > 0) coverage += 0.15;

  return Math.min(coverage, 1);
}

// ============================================================================
// ENGAGEMENT ASSESSMENT
// ============================================================================

function assessEngagement(history: ActionHistoryItem[]): AwarenessState['userEngagement'] {
  if (history.length === 0) return 'new';
  if (history.length < 5) return 'exploring';
  // Check recency
  const lastAction = history[0]?.timestamp;
  if (lastAction) {
    const hoursSince = (Date.now() - new Date(lastAction).getTime()) / 3600000;
    if (hoursSince > 168) return 'dormant'; // > 1 week
  }
  return 'active';
}

// ============================================================================
// OBSERVATION EXTRACTION — What does Ciro notice?
// ============================================================================

function extractObservations(organism: OrganismState | null): Observation[] {
  if (!organism) return [];
  const obs: Observation[] = [];

  // Critical anomalies
  const critical = organism.anomalies.filter(a => a.severity === 'critical');
  for (const a of critical) {
    obs.push({
      type: 'anomaly',
      description: a.description,
      significance: 'high',
      relatedTypes: [a.typeName],
    });
  }

  // Health trends
  if (organism.momentum === 'declining') {
    obs.push({
      type: 'change',
      description: 'Data health has been declining recently',
      significance: 'medium',
      relatedTypes: [],
    });
  }

  // Large datasets without monitoring
  for (const t of organism.types) {
    if (t.total > 1000 && t.anomalyCount > 0 && !organism.hasMonitorRules) {
      obs.push({
        type: 'pattern',
        description: `${t.name} has ${t.total.toLocaleString()} records with ${t.anomalyCount} known issues but no monitoring`,
        significance: 'medium',
        relatedTypes: [t.name],
      });
    }
  }

  return obs;
}

// ============================================================================
// GAP IDENTIFICATION — What's missing between intent and reality?
// ============================================================================

function identifyGaps(
  intent: CanvasIntent | null,
  organism: OrganismState | null,
  _history: ActionHistoryItem[],
): Gap[] {
  const gaps: Gap[] = [];

  if (!intent?.primaryGoal) {
    gaps.push({
      description: 'No defined purpose — Ciro doesn\'t know what the user is trying to achieve',
      intentDimension: 'primary_goal',
      severity: 'critical',
      suggestedAction: 'Start onboarding dialog to understand the user\'s goals',
    });
    return gaps; // Can't identify more gaps without a goal
  }

  const goal = intent.primaryGoal.toLowerCase();

  // Monitoring goal but no monitor rules
  if (/monitor|alert|watch|notify/.test(goal) && organism && !organism.hasMonitorRules) {
    gaps.push({
      description: 'User wants monitoring but no monitoring rules are active',
      intentDimension: 'monitoring',
      severity: 'significant',
      suggestedAction: 'Propose creating monitoring rules based on intent',
    });
  }

  // Critical anomalies unaddressed
  if (organism) {
    const critical = organism.anomalies.filter(a => a.severity === 'critical');
    if (critical.length > 0) {
      gaps.push({
        description: `${critical.length} critical issues exist that haven't been resolved`,
        intentDimension: 'data_health',
        severity: 'significant',
        suggestedAction: 'Investigate and resolve critical anomalies',
      });
    }
  }

  // Low confidence — Ciro needs to ask questions
  if (intent.confidenceLevel < 0.5) {
    gaps.push({
      description: 'Ciro\'s understanding of the user\'s purpose is still limited',
      intentDimension: 'overall_understanding',
      severity: 'significant',
      suggestedAction: 'Ask clarifying questions from the open questions list',
    });
  }

  return gaps;
}

// ============================================================================
// OPPORTUNITY IDENTIFICATION
// ============================================================================

function identifyOpportunities(
  intent: CanvasIntent | null,
  organism: OrganismState | null,
  gaps: Gap[],
): Opportunity[] {
  const opps: Opportunity[] = [];

  if (!organism) return opps;

  // Opportunity: set up monitoring if data is valuable
  if (!organism.hasMonitorRules && organism.totalRecords > 500) {
    opps.push({
      description: 'Set up automated monitoring for data quality and anomaly detection',
      value: 'high',
      effort: 'trivial',
      proposedAction: 'workspace.generator.create_monitor_rule',
    });
  }

  // Opportunity: generate report if data is rich
  if (organism.totalTypes >= 2 && organism.totalRecords > 100) {
    opps.push({
      description: 'Generate a comprehensive data report to share with the team',
      value: 'medium',
      effort: 'trivial',
      proposedAction: 'workspace.generator.generate_report',
    });
  }

  // Opportunity: find hidden segments
  for (const t of organism.types) {
    if (t.total > 500) {
      opps.push({
        description: `Discover hidden patterns in ${t.name} (${t.total.toLocaleString()} records)`,
        value: 'medium',
        effort: 'moderate',
        proposedAction: 'workspace.reasoner.find_hidden_segments',
      });
      break; // Only suggest for the largest type
    }
  }

  return opps;
}

// ============================================================================
// RISK IDENTIFICATION
// ============================================================================

function identifyRisks(organism: OrganismState | null, intent: CanvasIntent | null): Risk[] {
  const risks: Risk[] = [];

  if (!organism) return risks;

  // Risk: declining health
  if (organism.momentum === 'declining') {
    risks.push({
      description: 'Data health is declining — issues may be accumulating',
      likelihood: 'high',
      impact: 'medium',
      mitigation: 'Run a completeness audit and address the top issues',
    });
  }

  // Risk: critical anomalies
  const critCount = organism.anomalies.filter(a => a.severity === 'critical').length;
  if (critCount > 2) {
    risks.push({
      description: `${critCount} critical data issues require immediate attention`,
      likelihood: 'high',
      impact: 'high',
      mitigation: 'Investigate each critical anomaly with anomaly_explain',
    });
  }

  // Risk: no monitoring on important data
  if (intent?.urgencyProfile?.includes('immediate') && !organism.hasMonitorRules) {
    risks.push({
      description: 'User needs immediate alerts but no monitoring is configured',
      likelihood: 'medium',
      impact: 'high',
      mitigation: 'Set up monitoring rules for critical conditions',
    });
  }

  return risks;
}

// ============================================================================
// SELF-ASSESSMENT — How is Ciro doing?
// ============================================================================

function assessSelf(
  intentClarity: number,
  intentCoverage: number,
  observations: Observation[],
  gaps: Gap[],
): SelfAssessment {
  const understandingScore = intentClarity;
  const usefulnessScore = intentCoverage;

  const improvements: string[] = [];

  if (intentClarity < 0.3) {
    improvements.push('Need to understand the user\'s goals better — start onboarding');
  } else if (intentClarity < 0.6) {
    improvements.push('Understanding is partial — ask specific questions to fill gaps');
  }

  if (gaps.filter(g => g.severity === 'critical').length > 0) {
    improvements.push('Critical gaps exist — prioritize resolving them');
  }

  if (observations.length === 0) {
    improvements.push('No observations to report — data may not have been analyzed yet');
  }

  // Status determination
  let status: SelfAssessment['status'];
  if (intentClarity < 0.2) status = 'learning';
  else if (intentClarity < 0.5) status = 'assisting';
  else if (intentCoverage < 0.7) status = 'driving';
  else status = 'autonomous';

  return { understandingScore, usefulnessScore, improvements, status };
}

// ============================================================================
// PROACTIVE MESSAGE GENERATION
// ============================================================================

function generateProactiveMessages(
  canvasId: string,
  intent: CanvasIntent | null,
  observations: Observation[],
  gaps: Gap[],
  opportunities: Opportunity[],
  risks: Risk[],
  selfAssessment: SelfAssessment,
): CiroProactiveMessage[] {
  const messages: CiroProactiveMessage[] = [];
  const now = new Date().toISOString();

  // ── Onboarding message if no intent ──
  if (!intent?.primaryGoal) {
    messages.push({
      id: `msg_onboard_${Date.now()}`,
      trigger: 'onboarding',
      priority: 'high',
      content: '',  // Will be filled by onboarding.ts
      choices: [
        { label: 'Help me understand my data', value: 'explore' },
        { label: 'I have a specific goal', value: 'goal' },
        { label: 'Just monitor for issues', value: 'monitor' },
      ],
      createdAt: now,
      seen: false,
      actedOn: false,
    });
    return messages; // Don't overwhelm with more messages during onboarding
  }

  // ── Open question ──
  if (intent.openQuestions.length > 0 && selfAssessment.understandingScore < 0.7) {
    messages.push({
      id: `msg_question_${Date.now()}`,
      trigger: 'intent_question',
      priority: 'medium',
      content: intent.openQuestions[0],
      createdAt: now,
      seen: false,
      actedOn: false,
    });
  }

  // ── Critical risk ──
  const critRisks = risks.filter(r => r.impact === 'high');
  for (const risk of critRisks.slice(0, 1)) {
    messages.push({
      id: `msg_risk_${Date.now()}`,
      trigger: 'pattern_detected',
      priority: 'urgent',
      content: risk.description,
      proposedAction: {
        actionId: 'workspace.reasoner.anomaly_explain',
        params: { anomalyDescription: risk.description },
        reasoning: risk.mitigation,
      },
      createdAt: now,
      seen: false,
      actedOn: false,
    });
  }

  // ── High-value opportunity ──
  const highOpps = opportunities.filter(o => o.value === 'high' && o.effort !== 'significant');
  for (const opp of highOpps.slice(0, 1)) {
    messages.push({
      id: `msg_opp_${Date.now()}`,
      trigger: 'proposal',
      priority: 'medium',
      content: opp.description,
      proposedAction: {
        actionId: opp.proposedAction,
        params: {},
        reasoning: `This is a ${opp.value}-value, ${opp.effort}-effort opportunity.`,
      },
      createdAt: now,
      seen: false,
      actedOn: false,
    });
  }

  return messages;
}

// ============================================================================
// HELPERS
// ============================================================================

function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}