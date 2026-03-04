// ═══════════════════════════════════════════════════════════════════
// hooks/useCiroMind.ts — v3.0 Cognitive Nervous System
//
// MIGRATION v2.0 → v3.0:
//   - NEW: MetabolicState (technique effectiveness, patterns, blind spots)
//   - NEW: ActiveIntention (what Ciro is trying to do right now)
//   - NEW: Rich message content blocks (thinking, tasks, artifacts, approvals)
//   - NEW: approveAction / rejectAction for approval gates
//   - NEW: executeIntention for proactive action execution
//   - REMOVED: Separate proactive message polling → merged into mind poll
//   - CHANGED: Single 20s poll replaces dual 30s/15s polling
//
// The hook normalizes raw CiroMind → UI-optimized shapes.
// All UI components consume this single hook.
// ═══════════════════════════════════════════════════════════════════

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

// ════════════════════════════════════════════════════════════════
// TYPES — UI-optimized shapes
// ════════════════════════════════════════════════════════════════

// ── Mind State ──

export interface CiroAttention {
  primary: string | null;
  inquiry: string | null;
  weights: Array<{ entity: string; weight: number }>;
}

export interface CiroUnderstanding {
  domainModel: string;
  patterns: Array<{ pattern: string; confidence: number }>;
  gaps: Array<{ gap: string; severity: string; entity: string }>;
}

export interface CiroHypothesis {
  id: string;
  statement: string;
  status: 'active' | 'confirmed' | 'invalidated';
  evidenceFor: number;
  evidenceAgainst: number;
  proposedAction: string | null;
}

export interface CiroInvestigation {
  id: string;
  question: string;
  status: 'planned' | 'in_progress' | 'complete' | 'abandoned';
  stepsTotal: number;
  stepsDone: number;
  currentStep: string | null;
  nextStep: { description: string; actionId: string | null } | null;
}

export type Sentiment = 'critical_concern' | 'cautious' | 'stable'
  | 'cautious_optimism' | 'confident';

// ── NEW: Metabolic State (what Ciro has learned) ──

export interface MetabolicState {
  /** Total technique invocations across all action types */
  techniqueUses: number;
  /** Average success rate 0-1 */
  avgSuccess: number;
  /** Number of proven composition patterns (>2 successes, >0.7 effectiveness) */
  provenPatterns: number;
  /** Number of identified blind spots */
  blindSpots: number;
  /** Last executed action description */
  lastAction: string | null;
  /** Top performing techniques */
  topTechniques: Array<{ name: string; effectiveness: number; uses: number }>;
}

// ── NEW: Active Intention (what Ciro wants to do) ──

export interface ActiveIntention {
  id: string;
  goal: string;
  category: string;
  urgency: 'low' | 'moderate' | 'pressing' | 'critical';
  targets: string[];
  status: 'pending' | 'composing' | 'executing' | 'blocked' | 'complete';
}

// ── NEW: Rich Message Content Blocks ──

export type ContentBlock =
  | { type: 'text'; content: string }
  | { type: 'thinking'; content: string }
  | { type: 'tasks'; tasks: TaskStep[] }
  | { type: 'artifact'; artifact: ArtifactData }
  | { type: 'approval'; approval: ApprovalData }
  | { type: 'metabolic_insight'; insight: MetabolicInsight }
  | { type: 'investigation'; investigation: CiroInvestigation }
  | { type: 'hypothesis'; hypothesis: CiroHypothesis }
  | { type: 'report'; title: string; content: string; format?: 'text' | 'markdown' }
  | { type: 'pipeline'; workflowName: string; nodes: PipelineNode[]; totalDurationMs?: number }
  | { type: 'data_preview'; title: string; samples: Array<{ before: any; after: any }>; totalProcessed?: number; totalSelected?: number; rollbackAvailable?: boolean };

export interface TaskStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'complete' | 'failed' | 'blocked' | 'skipped';
  type: string; // cypher_read, llm_reasoning, external_enrichment, etc.
  duration?: number;
  approval?: ApprovalData;
}

export interface ArtifactData {
  type: 'health_report' | 'enrichment_result' | 'transformation_result'
    | 'workflow_result' | 'data_table' | 'chart';
  title: string;
  data: any;
}

export interface ApprovalData {
  stepId: string;
  description: string;
  enrichmentType?: string;
  recordCount?: number;
  sourceFields?: string[];
  destinationFields?: string[];
  preview?: Array<{ original: any; enriched: any }>;
  riskLevel?: string;
}

export interface MetabolicInsight {
  learned: string;
  techniqueUsed: string;
  patternConfidence: number;
}

export interface PipelineNode {
  name: string;
  strategy: 'twin' | 'llm' | 'external';
  status: 'success' | 'failed' | 'skipped';
  durationMs?: number;
  outputKeys?: string[];
}

// ── Proactive Messages ──

export interface ProactiveMessage {
  id: string;
  trigger: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  content: string;
  choices?: string[];
  proposedAction?: string;
  timestamp: number;
}

// ── Full Mind State ──

export interface CiroMindState {
  loaded: boolean;
  sentiment: Sentiment;
  concerns: string[];
  opportunities: string[];
  nextAction: string | null;
  attention: CiroAttention;
  understanding: CiroUnderstanding;
  hypotheses: CiroHypothesis[];
  investigations: CiroInvestigation[];
  pendingFollowUps: number;
  metabolic: MetabolicState;
  activeIntentions: ActiveIntention[];
}

// ════════════════════════════════════════════════════════════════
// SENTINELS
// ════════════════════════════════════════════════════════════════

const EMPTY_METABOLIC: MetabolicState = {
  techniqueUses: 0, avgSuccess: 0, provenPatterns: 0,
  blindSpots: 0, lastAction: null, topTechniques: [],
};

const EMPTY_MIND: CiroMindState = {
  loaded: false,
  sentiment: 'stable',
  concerns: [],
  opportunities: [],
  nextAction: null,
  attention: { primary: null, inquiry: null, weights: [] },
  understanding: { domainModel: '', patterns: [], gaps: [] },
  hypotheses: [],
  investigations: [],
  pendingFollowUps: 0,
  metabolic: EMPTY_METABOLIC,
  activeIntentions: [],
};

// ════════════════════════════════════════════════════════════════
// NORMALIZER — raw CiroMind → UI shapes
// ════════════════════════════════════════════════════════════════

function normalizeMind(raw: any): CiroMindState {
  if (!raw) return EMPTY_MIND;

  const attention = raw.attention || {};
  const understanding = raw.understanding || {};
  const awareness = raw.awareness || {};

  // Attention weights — top 6 descending
  const weightEntries = Object.entries(attention.attentionWeights || {})
    .map(([entity, weight]) => ({ entity, weight: weight as number }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

  // Investigations
  const investigations: CiroInvestigation[] = (raw.investigations || []).map((inv: any) => {
    const steps = inv.steps || [];
    const done = steps.filter((s: any) => s.status === 'done').length;
    const running = steps.find((s: any) => s.status === 'running');
    const next = steps.find((s: any) => s.status === 'pending');
    return {
      id: inv.id,
      question: inv.question,
      status: inv.status,
      stepsTotal: steps.length,
      stepsDone: done,
      currentStep: running?.description || null,
      nextStep: next ? { description: next.description, actionId: next.actionId || null } : null,
    };
  });

  // Pending follow-ups
  const pendingFollowUps = (raw.conversationMemory?.pendingFollowUps || [])
    .filter((f: any) => !f.resolved).length;

  // ── NEW: Metabolic state from capabilitySemantics ──
  const semantics = raw.capabilitySemantics || {};
  const techniqueEff = semantics.techniqueEffectiveness || {};
  const patterns = semantics.compositionPatterns || {};

  let totalUses = 0;
  let totalSuccess = 0;
  const techniques: Array<{ name: string; effectiveness: number; uses: number }> = [];

  for (const [technique, data] of Object.entries(techniqueEff as Record<string, any>)) {
    if (data && typeof data === 'object') {
      for (const [context, stats] of Object.entries(data as Record<string, any>)) {
        if (stats && typeof stats.uses === 'number') {
          totalUses += stats.uses;
          totalSuccess += (stats.successes || 0);
          techniques.push({
            name: `${technique}/${context}`,
            effectiveness: stats.effectiveness || 0,
            uses: stats.uses,
          });
        }
      }
    }
  }

  // Proven patterns — patterns that have been used >2 times successfully
  let provenCount = 0;
  for (const [, data] of Object.entries(patterns as Record<string, any>)) {
    if (data && typeof data === 'object') {
      for (const [, p] of Object.entries(data as Record<string, any>)) {
        if (p && p.uses > 2 && (p.effectiveness || 0) > 0.7) provenCount++;
      }
    }
  }

  const blindSpots = (semantics.blindSpots || []).length;

  const metabolic: MetabolicState = {
    techniqueUses: totalUses,
    avgSuccess: totalUses > 0 ? totalSuccess / totalUses : 0,
    provenPatterns: provenCount,
    blindSpots,
    lastAction: semantics.lastAction || null,
    topTechniques: techniques
      .sort((a, b) => b.effectiveness - a.effectiveness)
      .slice(0, 5),
  };

  // ── NEW: Active intentions ──
  const rawIntentions = raw.activeIntentions || raw.pendingIntentions || [];
  const activeIntentions: ActiveIntention[] = rawIntentions
    .slice(0, 3)
    .map((i: any) => ({
      id: i.id || `int-${Date.now()}`,
      goal: i.goal || i.description || '',
      category: i.category || 'unknown',
      urgency: i.urgency || 'moderate',
      targets: i.targets || [],
      status: i.status || 'pending',
    }));

  return {
    loaded: true,
    sentiment: awareness.overallSentiment || 'stable',
    concerns: (awareness.urgentConcerns || []).slice(0, 5),
    opportunities: (awareness.opportunities || []).slice(0, 3),
    nextAction: awareness.nextProactiveAction || null,
    attention: {
      primary: attention.primaryEntity || null,
      inquiry: attention.activeInquiry || null,
      weights: weightEntries,
    },
    understanding: {
      domainModel: understanding.domainModel || '',
      patterns: (understanding.knownPatterns || []).slice(0, 5).map((p: any) => ({
        pattern: p.pattern, confidence: p.confidence,
      })),
      gaps: (understanding.knownGaps || []).slice(0, 5).map((g: any) => ({
        gap: g.gap, severity: g.severity, entity: g.relatedEntity,
      })),
    },
    hypotheses: (raw.hypotheses || []).slice(0, 5).map((h: any) => ({
      id: h.id,
      statement: h.statement,
      status: h.status,
      evidenceFor: (h.evidenceFor || []).length,
      evidenceAgainst: (h.evidenceAgainst || []).length,
      proposedAction: h.proposedAction || null,
    })),
    investigations,
    pendingFollowUps,
    metabolic,
    activeIntentions,
  };
}

// ════════════════════════════════════════════════════════════════
// CONTENT BLOCK PARSER
// ════════════════════════════════════════════════════════════════

/**
 * Parse a Ciro API response into rich content blocks.
 * The API can return structured data alongside text.
 */
export function parseContentBlocks(response: any): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  // Text content
  if (response.content || response.response) {
    blocks.push({ type: 'text', content: response.content || response.response });
  }

  // Thinking / reasoning trace
  if (response.thinking || response.reasoningTrace) {
    blocks.push({ type: 'thinking', content: response.thinking || response.reasoningTrace });
  }

  // Task execution steps
  if (response.executionResult?.stepResults) {
    const tasks: TaskStep[] = response.executionResult.stepResults.map((sr: any, i: number) => ({
      id: sr.resultKey || `step-${i}`,
      label: sr.description || sr.interpretation || `Step ${i + 1}`,
      status: sr.status === 'success' ? 'complete' :
        sr.status === 'blocked' ? 'blocked' :
        sr.status === 'failed' ? 'failed' :
        sr.status === 'skipped' ? 'skipped' : 'pending',
      type: sr.type || 'unknown',
      duration: sr.durationMs || undefined,
      approval: sr.status === 'blocked' && sr.output ? {
        stepId: sr.resultKey || `step-${i}`,
        description: sr.interpretation || sr.description || '',
        enrichmentType: sr.output?.enrichmentType,
        recordCount: sr.output?.totalRecords || sr.output?.recordCount,
        sourceFields: sr.output?.sourceFields,
        destinationFields: sr.output?.destinationFields,
        preview: sr.output?.preview?.results || sr.output?.preview,
        riskLevel: sr.output?.riskLevel,
      } : undefined,
    }));
    blocks.push({ type: 'tasks', tasks });
  }

  // Artifacts from execution output
  if (response.executionResult) {
    const er = response.executionResult;

    // Health report artifact
    if (er.healthReport || er.artifact?.type === 'health_report') {
      blocks.push({
        type: 'artifact',
        artifact: {
          type: 'health_report',
          title: 'Workspace Health',
          data: er.healthReport || er.artifact.data,
        },
      });
    }

    // Enrichment result artifact
    if (er.enrichmentOutput || er.artifact?.type === 'enrichment_result') {
      blocks.push({
        type: 'artifact',
        artifact: {
          type: 'enrichment_result',
          title: `Enrichment: ${er.enrichmentOutput?.enrichmentType || 'data'}`,
          data: er.enrichmentOutput || er.artifact.data,
        },
      });
    }

    // Transformation result artifact
    if (er.transformationOutput || er.artifact?.type === 'transformation_result') {
      blocks.push({
        type: 'artifact',
        artifact: {
          type: 'transformation_result',
          title: 'Data Transformation',
          data: er.transformationOutput || er.artifact.data,
        },
      });
    }

    // Workflow result artifact
    if (er.workflowOutput || er.artifact?.type === 'workflow_result') {
      blocks.push({
        type: 'artifact',
        artifact: {
          type: 'workflow_result',
          title: `Pipeline: ${er.workflowOutput?.workflowName || 'workflow'}`,
          data: er.workflowOutput || er.artifact.data,
        },
      });
    }
  }

  // Metabolic insight
  if (response.metabolicInsight || response.feedbackSummary) {
    const mi = response.metabolicInsight || response.feedbackSummary;
    blocks.push({
      type: 'metabolic_insight',
      insight: {
        learned: mi.learned || mi.patternLearned || mi.summary || '',
        techniqueUsed: mi.techniqueUsed || mi.technique || '',
        patternConfidence: mi.patternConfidence || mi.confidence || 0,
      },
    });
  }

  // ── NEW: Investigation progress ──
  if (response.investigation) {
    const inv = response.investigation;
    const steps = inv.steps || [];
    const done = steps.filter((s: any) => s.status === 'done').length;
    const running = steps.find((s: any) => s.status === 'running');
    const next = steps.find((s: any) => s.status === 'pending');
    blocks.push({
      type: 'investigation',
      investigation: {
        id: inv.id,
        question: inv.question,
        status: inv.status,
        stepsTotal: steps.length,
        stepsDone: done,
        currentStep: running?.description || null,
        nextStep: next ? { description: next.description, actionId: next.actionId || null } : null,
      },
    });
  }

  // ── NEW: Hypothesis ──
  if (response.hypothesis) {
    const h = response.hypothesis;
    blocks.push({
      type: 'hypothesis',
      hypothesis: {
        id: h.id,
        statement: h.statement,
        status: h.status || 'active',
        evidenceFor: (h.evidenceFor || []).length,
        evidenceAgainst: (h.evidenceAgainst || []).length,
        proposedAction: h.proposedAction || null,
      },
    });
  }

  // ── NEW: LLM Artifact (report/summary) ──
  if (response.executionResult?.artifactContent || response.report) {
    const r = response.executionResult?.artifactContent || response.report;
    blocks.push({
      type: 'report',
      title: r.title || response.executionResult?.artifactTitle || 'Report',
      content: typeof r === 'string' ? r : r.content || r.text || '',
      format: r.format || 'text',
    });
  }

  // ── NEW: Pipeline trace from workflow_trigger ──
  if (response.executionResult?.workflowOutput?.nodeResults) {
    const wo = response.executionResult.workflowOutput;
    const nodes = wo.nodeResults.map((nr: any) => ({
      name: nr.nodeName || nr.name || 'node',
      strategy: nr.strategy || 'llm',
      status: nr.success === false ? 'failed' : nr.skipped ? 'skipped' : 'success',
      durationMs: nr.durationMs,
      outputKeys: nr.outputKeys || [],
    }));
    blocks.push({
      type: 'pipeline',
      workflowName: wo.workflowName || 'Pipeline',
      nodes,
      totalDurationMs: wo.pipelineDurationMs,
    });
  }

  // ── NEW: Data preview (transform preview + rollback) ──
  if (response.executionResult?.transformationOutput?.preview) {
    const to = response.executionResult.transformationOutput;
    blocks.push({
      type: 'data_preview',
      title: 'Data Transformation',
      samples: (to.preview || []).map((p: any) => ({
        before: p.before || p.original,
        after: p.after || p.transformed,
      })),
      totalProcessed: to.totalProcessed,
      totalSelected: to.totalSelected,
      rollbackAvailable: !!to.rollbackCypher,
    });
  }

  return blocks;
}

// ════════════════════════════════════════════════════════════════
// THE HOOK
// ════════════════════════════════════════════════════════════════

export function useCiroMind(
  userId: string,
  canvasId: string | null,
  ciroApi: (payload: any) => Promise<any>,
) {
  const [rawMind, setRawMind] = useState<any>(null);
  const [proactives, setProactives] = useState<ProactiveMessage[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const isVisible = useRef(true);

  // ── Page Visibility ──
  useEffect(() => {
    const handler = () => { isVisible.current = !document.hidden; };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, []);

  // ── Single unified poll every 20s (was dual 30s/15s) ──
  useEffect(() => {
    if (!canvasId) return;
    let cancelled = false;

    const poll = async () => {
      if (!isVisible.current) return;
      try {
        // Fetch mind + proactive in parallel
        const [mindRes, proactiveRes] = await Promise.allSettled([
          ciroApi({ action: 'mind' }),
          ciroApi({ action: 'proactive' }),
        ]);

        if (cancelled) return;

        if (mindRes.status === 'fulfilled' && mindRes.value.success && mindRes.value.mind) {
          setRawMind(mindRes.value.mind);
        }

        if (proactiveRes.status === 'fulfilled' && proactiveRes.value.success && proactiveRes.value.messages) {
          setProactives(prev => {
            const existing = new Set(prev.map(p => p.id));
            const fresh = (proactiveRes.value.messages as any[])
              .filter(m => !existing.has(m.id))
              .map(m => ({ ...m, timestamp: Date.now() }));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        }
      } catch { /* silently fail */ }
    };

    poll();
    const iv = setInterval(poll, 20_000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [canvasId, ciroApi]);

  // ── Normalize ──
  const mind = useMemo(() => normalizeMind(rawMind), [rawMind]);

  const visibleProactives = useMemo(() =>
    proactives.filter(p => !dismissed.has(p.id)),
  [proactives, dismissed]);

  // ── Actions ──

  const dismissProactive = useCallback((id: string) => {
    setDismissed(prev => new Set(prev).add(id));
  }, []);

  const expandScope = useCallback(async (typeId: string): Promise<boolean> => {
    try {
      const d = await ciroApi({ action: 'expand_scope', typeId });
      return d.success === true;
    } catch { return false; }
  }, [ciroApi]);

  const actOnProactive = useCallback(async (
    id: string,
    choice?: string,
    sendMessage?: (text: string) => void,
  ) => {
    const msg = proactives.find(p => p.id === id);
    if (!msg) return;

    if (msg.proposedAction?.startsWith('canvas.scope.expand:')) {
      const typeId = msg.proposedAction.split(':')[1];
      const ok = await expandScope(typeId);
      if (ok) setDismissed(prev => new Set(prev).add(id));
      return ok;
    }

    if (choice && sendMessage) sendMessage(choice);
    setDismissed(prev => new Set(prev).add(id));
    return true;
  }, [proactives, expandScope]);

  const refreshMind = useCallback(async () => {
    try {
      const d = await ciroApi({ action: 'mind' });
      if (d.success && d.mind) setRawMind(d.mind);
    } catch { /* silently fail */ }
  }, [ciroApi]);

  // ── NEW: Approve/reject an action step ──
  const approveAction = useCallback(async (
    actionId: string, stepId: string,
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'approve_step',
        actionId, stepId, decision: 'approve',
      });
      if (d.success) refreshMind();
      return d.success === true;
    } catch { return false; }
  }, [ciroApi, refreshMind]);

  const rejectAction = useCallback(async (
    actionId: string, stepId: string,
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'approve_step',
        actionId, stepId, decision: 'reject',
      });
      return d.success === true;
    } catch { return false; }
  }, [ciroApi]);

  // ── NEW: Execute a proactive intention ──
  const executeIntention = useCallback(async (
    intentionId: string,
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'execute_intention',
        intentionId,
      });
      if (d.success) refreshMind();
      return d.success === true;
    } catch { return false; }
  }, [ciroApi, refreshMind]);

  // ── NEW: Rollback a data transformation ──
  const rollbackTransformation = useCallback(async (
    actionId: string,
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'rollback_transformation',
        actionId,
      });
      if (d.success) refreshMind();
      return d.success === true;
    } catch { return false; }
  }, [ciroApi, refreshMind]);

  // ── NEW: Continue an investigation (trigger next step) ──
  const continueInvestigation = useCallback(async (
    investigationId: string,
    stepDescription?: string,
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'continue_investigation',
        investigationId,
        stepDescription,
      });
      if (d.success) refreshMind();
      return d.success === true;
    } catch { return false; }
  }, [ciroApi, refreshMind]);

  // ── NEW: Verify or explore a hypothesis ──
  const actOnHypothesis = useCallback(async (
    hypothesisId: string,
    action: 'verify' | 'explore',
  ): Promise<boolean> => {
    try {
      const d = await ciroApi({
        action: 'hypothesis_action',
        hypothesisId,
        hypothesisAction: action,
      });
      if (d.success) refreshMind();
      return d.success === true;
    } catch { return false; }
  }, [ciroApi, refreshMind]);

  return {
    mind,
    proactives: visibleProactives,
    unreadCount: visibleProactives.length,
    // Actions
    dismissProactive,
    actOnProactive,
    expandScope,
    refreshMind,
    approveAction,
    rejectAction,
    executeIntention,
    rollbackTransformation,
    continueInvestigation,
    actOnHypothesis,
    // Utilities
    parseContentBlocks,
  };
}