// ═══════════════════════════════════════════════════════════════════
// lensdock/IntelligenceSection.tsx — AI Evaluations
//
// The brain's face. Shows what the AI has detected, reasoned about,
// and proposes. Users interact via act/dismiss/defer/expand, which
// feeds back into the calibration system for progressive trust.
//
// Observations → Recommendations → Proposals
// Each card: level badge, scores, insight, reasoning, actions, CTAs.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { AIEvaluation } from './types';
import styles from './LensDock.module.css';

interface IntelligenceSectionProps {
  userId: string;
  canvasId: string | null;
  isActive: boolean;
  /** Pre-loaded evaluations from session_start cycle */
  initialEvaluations?: AIEvaluation[];
  onEvaluationsLoaded?: (count: number) => void;
}

export default function IntelligenceSection({
  userId,
  canvasId,
  isActive,
  initialEvaluations,
  onEvaluationsLoaded,
}: IntelligenceSectionProps) {
  const [evaluations, setEvaluations] = useState<AIEvaluation[]>(initialEvaluations || []);
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [lastTiming, setLastTiming] = useState<number | null>(null);
  const [expandedReasoning, setExpandedReasoning] = useState<Set<string>>(new Set());

  // Sync initial evaluations
  useEffect(() => {
    if (initialEvaluations && initialEvaluations.length > 0) {
      setEvaluations(initialEvaluations);
      onEvaluationsLoaded?.(initialEvaluations.length);
    }
  }, [initialEvaluations, onEvaluationsLoaded]);

  // ── Load active evaluations ──
  const loadActive = useCallback(async () => {
    if (!canvasId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/canvas-workflows/evaluate?userId=${userId}&canvasId=${canvasId}`);
      const data = await res.json();
      if (data.success) {
        const evals = data.data.evaluations || [];
        setEvaluations(evals);
        onEvaluationsLoaded?.(evals.length);
      }
    } catch (err) {
      console.error('[IntelligenceSection] load error:', err);
    } finally {
      setLoading(false);
    }
  }, [canvasId, userId, onEvaluationsLoaded]);

  useEffect(() => {
    if (isActive && canvasId) loadActive();
  }, [isActive, canvasId, loadActive]);

  // ── Run manual evaluation ──
  const handleRunEvaluation = useCallback(async () => {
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
        onEvaluationsLoaded?.(evals.length);
      }
    } catch (err) {
      console.error('[IntelligenceSection] evaluate error:', err);
    } finally {
      setEvaluating(false);
    }
  }, [canvasId, userId, evaluating, onEvaluationsLoaded]);

  // ── Feedback ──
  const sendFeedback = useCallback(async (evalId: string, action: string) => {
    if (!canvasId || !userId) return;
    try {
      await fetch('/api/canvas-workflows/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, canvasId, action: 'feedback',
          evalId, feedbackAction: action,
        }),
      });
      await loadActive();
    } catch (err) {
      console.error('[IntelligenceSection] feedback error:', err);
    }
  }, [canvasId, userId, loadActive]);

  const toggleReasoning = useCallback((evalId: string) => {
    setExpandedReasoning(prev => {
      const next = new Set(prev);
      if (next.has(evalId)) next.delete(evalId);
      else {
        next.add(evalId);
        sendFeedback(evalId, 'expanded');
      }
      return next;
    });
  }, [sendFeedback]);

  const sortedEvals = useMemo(() =>
    [...evaluations].sort((a, b) => a.displayRank - b.displayRank),
  [evaluations]);

  if (!isActive) return null;

  // ── No canvas ──
  if (!canvasId) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}>🧠</span>
        <span className={styles.emptyText}>Intelligence requires an active canvas organism</span>
        <span className={styles.emptyHint}>
          Activate a lens to materialize the canvas organism, then the AI can analyze your data space.
        </span>
      </div>
    );
  }

  return (
    <>
      {/* Header: status + run button */}
      <div className={styles.intelHeader}>
        <div className={styles.intelStatus}>
          <span className={`${styles.intelDot} ${evaluations.length > 0 ? styles.intelDotActive : styles.intelDotIdle}`} />
          <span className={styles.intelStatusText}>
            {evaluations.length > 0
              ? `${evaluations.length} active insight${evaluations.length !== 1 ? 's' : ''}`
              : 'No active insights'}
          </span>
          {lastTiming && (
            <span className={styles.intelTimingText}>
              {(lastTiming / 1000).toFixed(1)}s
            </span>
          )}
        </div>
        <button
          className={styles.intelRunBtn}
          onClick={handleRunEvaluation}
          disabled={evaluating}
        >
          {evaluating ? (
            <>
              <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
              Evaluating...
            </>
          ) : (
            <>⟳ Evaluate now</>
          )}
        </button>
      </div>

      {/* Evaluating animation */}
      {evaluating && evaluations.length === 0 && (
        <div className={styles.evaluating}>
          <div className={styles.evaluatingDots}>
            <span className={styles.evaluatingDot} />
            <span className={styles.evaluatingDot} />
            <span className={styles.evaluatingDot} />
          </div>
          <span className={styles.evaluatingText}>AI is analyzing your data space...</span>
          <span className={styles.evaluatingHint}>Detecting patterns, resolving capabilities, scoring insights</span>
        </div>
      )}

      {/* Loading */}
      {loading && !evaluating && (
        <div className={styles.loading}>
          <div className={styles.spinner} />
          <span className={styles.loadingText}>Loading insights...</span>
        </div>
      )}

      {/* Empty */}
      {evaluations.length === 0 && !loading && !evaluating && (
        <div className={styles.empty}>
          <span className={styles.emptyIcon}>✓</span>
          <span className={styles.emptyText}>No active insights right now</span>
          <span className={styles.emptyHint}>
            Click &quot;Evaluate now&quot; to run a manual analysis of your data space.
          </span>
        </div>
      )}

      {/* Evaluation cards */}
      {sortedEvals.length > 0 && !loading && (
        <div className={styles.evalList}>
          {sortedEvals.map((ev, idx) => {
            const levelClass =
              ev.level === 'proposal' ? styles.evalCardProposal :
              ev.level === 'recommendation' ? styles.evalCardRecommendation :
              styles.evalCardObservation;
            const levelBadge =
              ev.level === 'proposal' ? styles.evalLevelProposal :
              ev.level === 'recommendation' ? styles.evalLevelRecommendation :
              styles.evalLevelObservation;
            const isExpanded = expandedReasoning.has(ev.id);

            return (
              <div key={ev.id || `eval-${idx}`} className={`${styles.evalCard} ${levelClass}`}>
                {/* Top row */}
                <div className={styles.evalTop}>
                  <div className={styles.evalTopLeft}>
                    <span className={`${styles.evalLevel} ${levelBadge}`}>{ev.level || 'observation'}</span>
                    {ev.automatable && <span className={styles.autoTag}>Automatable</span>}
                    {(ev.recurrenceCount ?? 0) > 1 && (
                      <span className={styles.evalRecurrence}>×{ev.recurrenceCount} recurrence</span>
                    )}
                  </div>
                  <div className={styles.evalScores}>
                    <span>score <span className={styles.evalScoreVal}>{(ev.score || 0).toFixed(2)}</span></span>
                    <span>conf <span className={styles.evalScoreVal}>{((ev.confidence || 0) * 100).toFixed(0)}%</span></span>
                    <span>impact <span className={styles.evalScoreVal}>{((ev.impact || 0) * 100).toFixed(0)}%</span></span>
                  </div>
                </div>

                {/* Content */}
                {ev.title && <div className={styles.evalTitle}>{ev.title}</div>}
                {ev.insight && <div className={styles.evalInsight}>{ev.insight}</div>}

                {/* Empty fallback — should not happen after backend fix */}
                {!ev.title && !ev.insight && (
                  <div className={styles.evalInsight} style={{ opacity: 0.4, fontStyle: 'italic' }}>
                    Evaluation data unavailable — try refreshing
                  </div>
                )}

                {/* Reasoning (toggle) */}
                {ev.reasoning && (
                  <div className={`${styles.evalReasoning} ${isExpanded ? styles.evalReasoningVisible : ''}`}>
                    {ev.reasoning}
                  </div>
                )}

                {/* Suggested actions */}
                {ev.suggestedActions && ev.suggestedActions.length > 0 && (
                  <div className={styles.evalActions}>
                    {ev.suggestedActions.map((a, i) => (
                      <span key={i} className={styles.evalActionChip}>
                        {a.description}
                        <span className={styles.evalActionNode}>{a.nodeName}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* CTAs */}
                <div className={styles.evalCtas}>
                  {ev.level !== 'observation' && (
                    <button className={`${styles.evalCtaBtn} ${styles.evalCtaPrimary}`} onClick={() => sendFeedback(ev.id, 'acted')}>
                      {ev.level === 'proposal' ? 'Apply workflow' : 'Apply'}
                    </button>
                  )}
                  <button className={`${styles.evalCtaBtn} ${styles.evalCtaSecondary}`} onClick={() => toggleReasoning(ev.id)}>
                    {isExpanded ? 'Less' : 'Details'}
                  </button>
                  <button className={`${styles.evalCtaBtn} ${styles.evalCtaSecondary}`} onClick={() => sendFeedback(ev.id, 'deferred')}>
                    Later
                  </button>
                  <button className={`${styles.evalCtaBtn} ${styles.evalCtaDismiss}`} onClick={() => sendFeedback(ev.id, 'dismissed')}>
                    Dismiss
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}