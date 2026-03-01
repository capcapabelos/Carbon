// ═══════════════════════════════════════════════════════════════════
// lensdock/IntelligenceSection.tsx — Living Intelligence v2.0
//
// Not a log. Not a dashboard. This is a conversation between the
// system and the user about what their data means and what to do.
//
// Proposals → clear step-by-step workflows with named tools
// Recommendations → actionable insight with one-click apply
// Observations → quiet intelligence that builds understanding
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { AIEvaluation } from './types';
import styles from './LensDock.module.css';

// ── Node display names — human-friendly tool labels ──
const NODE_LABELS: Record<string, string> = {
  'n8n-nodes-base.postgres': 'Postgres',
  'n8n-nodes-base.mysql': 'MySQL',
  'n8n-nodes-base.httpRequest': 'HTTP Request',
  'n8n-nodes-base.googleSheets': 'Google Sheets',
  'n8n-nodes-base.airtable': 'Airtable',
  'n8n-nodes-base.slack': 'Slack',
  'n8n-nodes-base.gmail': 'Gmail',
  'n8n-nodes-base.webhook': 'Webhook',
  'n8n-nodes-base.cron': 'Scheduler',
  'n8n-nodes-base.set': 'Transform',
  'n8n-nodes-base.function': 'Code',
  'n8n-nodes-base.if': 'Condition',
  'n8n-nodes-base.switch': 'Router',
  'n8n-nodes-base.merge': 'Merge',
  'n8n-nodes-base.spreadsheetFile': 'Spreadsheet',
  'n8n-nodes-base.moveBinaryData': 'File',
};

const INSUITE_LABELS: Record<string, string> = {
  twinWrite: 'Twin Write',
  twinQuery: 'Twin Query',
  dataTable: 'Data Table',
  alert: 'Alert',
  report: 'Report',
  eventLog: 'Event Log',
  decisionGate: 'Decision Gate',
  canvasTrigger: 'Canvas Trigger',
};

function getToolLabel(nodeName: string): string {
  for (const [key, label] of Object.entries(INSUITE_LABELS)) {
    if (nodeName.toLowerCase().includes(key.toLowerCase())) return label;
  }
  if (NODE_LABELS[nodeName]) return NODE_LABELS[nodeName];
  const parts = nodeName.split('.');
  if (parts.length > 1) {
    const name = parts[parts.length - 1];
    return name.charAt(0).toUpperCase() + name.slice(1);
  }
  return nodeName;
}

function isInSuiteTool(nodeName: string): boolean {
  const lower = nodeName.toLowerCase();
  return Object.keys(INSUITE_LABELS).some(k => lower.includes(k.toLowerCase()));
}

const LEVEL_CONFIG = {
  proposal: { icon: '⚡', label: 'Workflow', accent: 'var(--dk-accent)' },
  recommendation: { icon: '→', label: 'Action', accent: 'var(--dk-teal)' },
  observation: { icon: '○', label: 'Insight', accent: 'var(--dk-text-4)' },
} as const;

interface IntelligenceSectionProps {
  userId: string;
  canvasId: string | null;
  isActive: boolean;
  initialEvaluations?: AIEvaluation[];
  onEvaluationsLoaded?: (count: number) => void;
  onOpenDetail?: (evaluation: AIEvaluation) => void;
}

export default function IntelligenceSection({
  userId,
  canvasId,
  isActive,
  initialEvaluations,
  onEvaluationsLoaded,
  onOpenDetail,
}: IntelligenceSectionProps) {
  const [evaluations, setEvaluations] = useState<AIEvaluation[]>(initialEvaluations || []);
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [lastTiming, setLastTiming] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [applyingId, setApplyingId] = useState<string | null>(null);

  // Stable ref for parent callback — avoids re-triggering effects
  const onEvalsLoadedRef = useRef(onEvaluationsLoaded);
  onEvalsLoadedRef.current = onEvaluationsLoaded;

  const hasLoadedRef = useRef(false);

  useEffect(() => {
    if (initialEvaluations && initialEvaluations.length > 0) {
      setEvaluations(initialEvaluations);
      onEvalsLoadedRef.current?.(initialEvaluations.length);
    }
  }, [initialEvaluations]);

  const loadActive = useCallback(async () => {
    if (!canvasId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/canvas-workflows/evaluate?userId=${userId}&canvasId=${canvasId}`);
      const data = await res.json();
      if (data.success) {
        const evals = data.data.evaluations || [];
        setEvaluations(evals);
        onEvalsLoadedRef.current?.(evals.length);
      }
    } catch (err) {
      console.error('[Intelligence] load error:', err);
    } finally {
      setLoading(false);
    }
  }, [canvasId, userId]);

  // Load once when tab becomes active (not on every re-render)
  useEffect(() => {
    if (isActive && canvasId && !hasLoadedRef.current) {
      hasLoadedRef.current = true;
      loadActive();
    }
    // Reset when tab deactivates so next activation re-fetches
    if (!isActive) hasLoadedRef.current = false;
  }, [isActive, canvasId, loadActive]);

  const handleEvaluate = useCallback(async () => {
    if (!canvasId || !userId || evaluating) return;
    setEvaluating(true);
    try {
      const res = await fetch('/api/canvas-workflows/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, canvasId, action: 'evaluate' }),
      });
      const data = await res.json();
      if (data.success) {
        const evals = data.data.active || [];
        setEvaluations(evals);
        setLastTiming(data.data.timing?.totalMs || null);
        onEvalsLoadedRef.current?.(evals.length);
      }
    } catch (err) {
      console.error('[Intelligence] evaluate error:', err);
    } finally {
      setEvaluating(false);
    }
  }, [canvasId, userId, evaluating]);

  const sendFeedback = useCallback(async (evalId: string, action: string) => {
    if (!canvasId || !userId) return;
    if (action === 'acted') setApplyingId(evalId);
    try {
      await fetch('/api/canvas-workflows/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, canvasId, action: 'feedback',
          evalId, feedbackAction: action,
        }),
      });
      if (action === 'dismissed') {
        setEvaluations(prev => prev.filter(e => e.id !== evalId));
      } else {
        await loadActive();
      }
    } catch (err) {
      console.error('[Intelligence] feedback error:', err);
    } finally {
      setApplyingId(null);
    }
  }, [canvasId, userId, loadActive]);

  const toggleExpand = useCallback((evalId: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(evalId)) next.delete(evalId);
      else next.add(evalId);
      return next;
    });
  }, []);

  const sortedEvals = useMemo(() => {
    const levelOrder = { proposal: 0, recommendation: 1, observation: 2 };
    return [...evaluations].sort((a, b) => {
      const la = levelOrder[a.level] ?? 2;
      const lb = levelOrder[b.level] ?? 2;
      if (la !== lb) return la - lb;
      return (a.displayRank || 0) - (b.displayRank || 0);
    });
  }, [evaluations]);

  const counts = useMemo(() => ({
    proposals: evaluations.filter(e => e.level === 'proposal').length,
    recommendations: evaluations.filter(e => e.level === 'recommendation').length,
    observations: evaluations.filter(e => e.level === 'observation').length,
  }), [evaluations]);

  if (!isActive) return null;

  if (!canvasId) {
    return (
      <div className={styles.intelEmpty}>
        <div className={styles.intelEmptyIcon}>◇</div>
        <div className={styles.intelEmptyTitle}>Intelligence needs a canvas</div>
        <div className={styles.intelEmptyHint}>
          Activate a lens to start analyzing your data. The AI will detect
          patterns, predict issues, and propose workflows.
        </div>
      </div>
    );
  }

  return (
    <div className={styles.intelContainer}>
      {/* ── Header ── */}
      <div className={styles.intelHeader2}>
        <div className={styles.intelHeaderLeft}>
          {evaluations.length > 0 ? (
            <div className={styles.intelCounts}>
              {counts.proposals > 0 && (
                <span className={styles.intelCountChip} data-level="proposal">
                  ⚡ {counts.proposals}
                </span>
              )}
              {counts.recommendations > 0 && (
                <span className={styles.intelCountChip} data-level="recommendation">
                  → {counts.recommendations}
                </span>
              )}
              {counts.observations > 0 && (
                <span className={styles.intelCountChip} data-level="observation">
                  ○ {counts.observations}
                </span>
              )}
            </div>
          ) : (
            <span className={styles.intelIdleText}>Ready to analyze</span>
          )}
        </div>
        <button
          className={styles.intelEvalBtn}
          onClick={handleEvaluate}
          disabled={evaluating}
        >
          {evaluating ? (
            <><span className={styles.intelSpinnerSmall} /> Analyzing...</>
          ) : (
            'Analyze'
          )}
        </button>
      </div>

      {/* ── Analyzing state ── */}
      {evaluating && evaluations.length === 0 && (
        <div className={styles.intelAnalyzing}>
          <div className={styles.intelAnalyzingPulse} />
          <div className={styles.intelAnalyzingLabel}>
            Reading data, detecting patterns, composing workflows...
          </div>
        </div>
      )}

      {/* ── Loading ── */}
      {loading && !evaluating && (
        <div className={styles.intelLoading}>
          <span className={styles.intelSpinnerSmall} />
        </div>
      )}

      {/* ── Empty ── */}
      {evaluations.length === 0 && !loading && !evaluating && (
        <div className={styles.intelEmpty}>
          <div className={styles.intelEmptyIcon}>◇</div>
          <div className={styles.intelEmptyTitle}>No active insights</div>
          <div className={styles.intelEmptyHint}>
            Click Analyze to detect patterns and propose workflows.
          </div>
        </div>
      )}

      {/* ── Evaluation Cards ── */}
      {sortedEvals.length > 0 && !loading && (
        <div className={styles.intelCards}>
          {sortedEvals.map((ev, idx) => {
            const config = LEVEL_CONFIG[ev.level] || LEVEL_CONFIG.observation;
            const isOpen = expanded.has(ev.id);
            const isApplying = applyingId === ev.id;
            const hasWorkflow = ev.suggestedActions && ev.suggestedActions.length > 0;
            const stepCount = ev.suggestedActions?.length || 0;

            return (
              <div
                key={ev.id || `eval-${idx}`}
                className={`${styles.intelCard} ${styles[`intelCard_${ev.level}`] || ''}`}
              >
                {/* ── Header row ── */}
                <div className={styles.intelCardHead}>
                  <span
                    className={styles.intelBadge}
                    data-level={ev.level}
                  >
                    {config.icon} {config.label}
                    {ev.level === 'proposal' && hasWorkflow ? ` · ${stepCount} steps` : ''}
                  </span>
                  {ev.automatable && ev.level === 'proposal' && (
                    <span className={styles.intelAutoBadge}>automatable</span>
                  )}
                  {(ev.recurrenceCount ?? 0) > 1 && (
                    <span className={styles.intelRecurrence}>
                      seen {ev.recurrenceCount}×
                    </span>
                  )}
                </div>

                {/* ── Title ── */}
                <div className={styles.intelTitle}>{ev.title}</div>

                {/* ── Insight ── */}
                {ev.insight && (
                  <div className={styles.intelInsight}>{ev.insight}</div>
                )}

                {/* ── Reasoning (expanded) ── */}
                {ev.reasoning && isOpen && (
                  <div className={styles.intelReasoning}>{ev.reasoning}</div>
                )}

                {/* ── Workflow steps ── */}
                {hasWorkflow && (isOpen || ev.level === 'proposal') && (
                  <div className={styles.wfPipeline}>
                    {ev.suggestedActions!.map((action, si) => {
                      const toolLabel = getToolLabel(action.nodeName);
                      const isSuite = isInSuiteTool(action.nodeName);
                      const isLast = si === ev.suggestedActions!.length - 1;

                      return (
                        <div key={si} className={styles.wfStep}>
                          {/* Connector */}
                          <div className={styles.wfConnector}>
                            <div className={`${styles.wfDot} ${isSuite ? styles.wfDotSuite : ''}`}>
                              {si + 1}
                            </div>
                            {!isLast && <div className={styles.wfLine} />}
                          </div>
                          {/* Content */}
                          <div className={styles.wfBody}>
                            <div className={styles.wfStepHead}>
                              <span className={`${styles.wfTool} ${isSuite ? styles.wfToolSuite : ''}`}>
                                {toolLabel}
                              </span>
                              {action.automatable && (
                                <span className={styles.wfAuto}>auto</span>
                              )}
                            </div>
                            <div className={styles.wfDesc}>
                              {action.description}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ── Action bar ── */}
                <div className={styles.intelBar}>
                  {ev.level === 'proposal' && hasWorkflow && (
                    <button
                      className={styles.intelBtnPrimary}
                      onClick={() => sendFeedback(ev.id, 'acted')}
                      disabled={isApplying}
                    >
                      {isApplying ? 'Executing...' : '▶ Execute workflow'}
                    </button>
                  )}
                  {ev.level === 'recommendation' && hasWorkflow && (
                    <button
                      className={styles.intelBtnPrimary}
                      onClick={() => sendFeedback(ev.id, 'acted')}
                      disabled={isApplying}
                    >
                      {isApplying ? 'Applying...' : '▶ Apply'}
                    </button>
                  )}
                  <button className={styles.intelBtnGhost} onClick={() => {
                    if (!isOpen && onOpenDetail) {
                      onOpenDetail(ev);
                    } else {
                      toggleExpand(ev.id);
                    }
                  }}>
                    {isOpen ? '▾ Less' : '▸ Details'}
                  </button>
                  <button className={styles.intelBtnGhost} onClick={() => sendFeedback(ev.id, 'deferred')}>
                    Later
                  </button>
                  <button
                    className={styles.intelBtnDismiss}
                    onClick={() => sendFeedback(ev.id, 'dismissed')}
                    title="Dismiss"
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Footer ── */}
      {lastTiming && evaluations.length > 0 && (
        <div className={styles.intelFooter}>
          Analyzed in {(lastTiming / 1000).toFixed(1)}s
        </div>
      )}
    </div>
  );
}