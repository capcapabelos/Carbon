// ═══════════════════════════════════════════════════════════════════
// hooks/useCiroMind.ts — Shared Brain Hook
//
// The nervous system of the cognitive interface. All UI components
// consume this hook to read Ciro's mind state and proactive messages.
//
// Polls:
//   /mind      every 30s → full cognitive state
//   /proactive every 15s → pending proactive messages
//
// Exposes actions:
//   expandScope, dismissProactive, actOnProactive, refreshMind
//
// Pauses polling when tab is hidden (Page Visibility API).
// ═══════════════════════════════════════════════════════════════════

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

// ── Normalized Types (UI-optimized) ──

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
}

export interface ProactiveMessage {
  id: string;
  trigger: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  content: string;
  choices?: string[];
  proposedAction?: string;
  timestamp: number;
}

// ── Sentinel: empty mind state ──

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
};

// ── Normalizer: raw CiroMind → UI shape ──

function normalizeMind(raw: any): CiroMindState {
  if (!raw) return EMPTY_MIND;

  const attention = raw.attention || {};
  const understanding = raw.understanding || {};
  const awareness = raw.awareness || {};

  // Sort weights descending, take top 6
  const weightEntries = Object.entries(attention.attentionWeights || {})
    .map(([entity, weight]) => ({ entity, weight: weight as number }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

  // Normalize investigations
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
  };
}

// ── The Hook ──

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

  // ── Poll mind every 30s ──
  useEffect(() => {
    if (!canvasId) return;
    let cancelled = false;
    const poll = async () => {
      if (!isVisible.current) return;
      try {
        const d = await ciroApi({ action: 'mind' });
        if (!cancelled && d.success && d.mind) setRawMind(d.mind);
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 30_000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [canvasId, ciroApi]);

  // ── Poll proactive every 15s ──
  useEffect(() => {
    if (!canvasId) return;
    let cancelled = false;
    const poll = async () => {
      if (!isVisible.current) return;
      try {
        const d = await ciroApi({ action: 'proactive' });
        if (!cancelled && d.success && d.messages) {
          setProactives(prev => {
            const existing = new Set(prev.map(p => p.id));
            const fresh = (d.messages as any[])
              .filter(m => !existing.has(m.id))
              .map(m => ({ ...m, timestamp: Date.now() }));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        }
      } catch {}
    };
    poll();
    const iv = setInterval(poll, 15_000);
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

    // Lens suggestion: expand scope directly
    if (msg.proposedAction?.startsWith('canvas.scope.expand:')) {
      const typeId = msg.proposedAction.split(':')[1];
      const ok = await expandScope(typeId);
      if (ok) setDismissed(prev => new Set(prev).add(id));
      return ok;
    }

    // Other: send choice as message
    if (choice && sendMessage) sendMessage(choice);
    setDismissed(prev => new Set(prev).add(id));
    return true;
  }, [proactives, expandScope]);

  const refreshMind = useCallback(async () => {
    try {
      const d = await ciroApi({ action: 'mind' });
      if (d.success && d.mind) setRawMind(d.mind);
    } catch {}
  }, [ciroApi]);

  return {
    mind,
    proactives: visibleProactives,
    unreadCount: visibleProactives.length,
    dismissProactive,
    actOnProactive,
    expandScope,
    refreshMind,
  };
}