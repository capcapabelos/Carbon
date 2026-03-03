// ═══════════════════════════════════════════════════════════════════
// CiroMindBar.tsx — Ambient Cognitive Header
//
// The "facial expression" of Ciro. Shows at a glance:
//   Row 0: Title bar (menu, name, close)
//   Row 1: Sentiment + concern/opportunity counts
//   Row 2: Attention radar (entity weights)
//   Row 3: Active cognition (hypotheses, investigations)
//
// All data from useCiroMind. Progressive disclosure:
// compact by default, expands on click.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback } from 'react';
import type { CiroMindState, Sentiment } from './hooks/useCiroMind';
import styles from './CiroMindBar.module.css';

interface CiroMindBarProps {
  mind: CiroMindState;
  activeTypeName?: string | null;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  onCreateSession: () => void;
  onClose: () => void;
  onEntityClick: (name: string) => void;
  onNextStep: (description: string) => void;
}

// ── Sentiment Config ──

const SENTIMENT_MAP: Record<Sentiment, {
  color: string; label: string; pulse: boolean;
}> = {
  critical_concern: { color: '#ef4444', label: 'Critical', pulse: true },
  cautious:         { color: '#f59e0b', label: 'Cautious', pulse: false },
  stable:           { color: '#22c55e', label: 'Stable', pulse: false },
  cautious_optimism:{ color: '#14b8a6', label: 'Optimistic', pulse: false },
  confident:        { color: '#10b981', label: 'Confident', pulse: false },
};

// ── Icons ──

const IconMenu = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>;
const IconPlus = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>;
const IconClose = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const IconPlay = () => <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2l10 6-10 6z"/></svg>;

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

export default function CiroMindBar({
  mind, activeTypeName, showSidebar,
  onToggleSidebar, onCreateSession, onClose,
  onEntityClick, onNextStep,
}: CiroMindBarProps) {
  const [expandedSection, setExpandedSection] = useState<string | null>(null);

  const toggleExpand = useCallback((section: string) => {
    setExpandedSection(prev => prev === section ? null : section);
  }, []);

  const sent = SENTIMENT_MAP[mind.sentiment] || SENTIMENT_MAP.stable;
  const activeHyps = mind.hypotheses.filter(h => h.status === 'active');
  const activeInv = mind.investigations.find(i =>
    i.status === 'planned' || i.status === 'in_progress',
  );
  const hasCognition = activeHyps.length > 0 || !!activeInv;

  return (
    <div className={styles.bar}>
      {/* ── Row 0: Title ── */}
      <div className={styles.titleRow}>
        <div className={styles.titleLeft}>
          <button className={styles.iconBtn} onClick={onToggleSidebar} title="Sessions">
            <IconMenu />
          </button>
          <span className={styles.titleName}>
            {activeTypeName ? `Ciro · ${activeTypeName}` : 'Ciro'}
          </span>
        </div>
        <div className={styles.titleRight}>
          <button className={styles.iconBtn} onClick={onCreateSession} title="New chat">
            <IconPlus />
          </button>
          <button className={styles.iconBtn} onClick={onClose} title="Close">
            <IconClose />
          </button>
        </div>
      </div>

      {/* ── Row 1: Sentiment ── */}
      {mind.loaded && (
        <div className={styles.sentimentRow} onClick={() => toggleExpand('sentiment')}>
          <div className={styles.sentimentMain}>
            <span
              className={`${styles.sentimentDot} ${sent.pulse ? styles.sentimentDotPulse : ''}`}
              style={{ background: sent.color }}
            />
            <span className={styles.sentimentLabel}>{sent.label}</span>
            {mind.concerns.length > 0 && (
              <span className={styles.countBadge} style={{ color: '#f59e0b' }}>
                {mind.concerns.length} concern{mind.concerns.length !== 1 ? 's' : ''}
              </span>
            )}
            {mind.opportunities.length > 0 && (
              <span className={styles.countBadge} style={{ color: '#14b8a6' }}>
                {mind.opportunities.length} opportunit{mind.opportunities.length !== 1 ? 'ies' : 'y'}
              </span>
            )}
          </div>

          {expandedSection === 'sentiment' && (
            <div className={styles.expandedPanel}>
              {mind.concerns.map((c, i) => (
                <div key={`c-${i}`} className={styles.expandedItem}>
                  <span className={styles.expandedDot} style={{ background: '#f59e0b' }} />
                  <span className={styles.expandedText}>{c}</span>
                </div>
              ))}
              {mind.opportunities.map((o, i) => (
                <div key={`o-${i}`} className={styles.expandedItem}>
                  <span className={styles.expandedDot} style={{ background: '#14b8a6' }} />
                  <span className={styles.expandedText}>{o}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Row 2: Attention Radar ── */}
      {mind.loaded && mind.attention.weights.length > 0 && (
        <div className={styles.attentionRow}>
          {mind.attention.inquiry && (
            <span className={styles.inquiryTag}>
              Investigating: {mind.attention.inquiry}
            </span>
          )}
          <div className={styles.entityChips}>
            {mind.attention.weights.slice(0, 4).map(({ entity, weight }) => (
              <button
                key={entity}
                className={`${styles.entityChip} ${
                  entity === mind.attention.primary ? styles.entityChipPrimary : ''
                }`}
                style={{ opacity: Math.max(0.45, weight) }}
                onClick={(e) => { e.stopPropagation(); onEntityClick(entity); }}
                title={`${(weight * 100).toFixed(0)}% attention`}
              >
                {entity}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Row 3: Active Cognition ── */}
      {mind.loaded && hasCognition && (
        <div className={styles.cognitionRow}>
          {activeHyps.length > 0 && (
            <button
              className={styles.cognitionTag}
              onClick={() => toggleExpand('hypotheses')}
            >
              <span className={styles.cognitionEmoji}>⚡</span>
              {activeHyps.length} hypothesis{activeHyps.length !== 1 ? 'es' : ''}
            </button>
          )}
          {activeInv && (
            <span className={styles.cognitionTag}>
              <span className={styles.cognitionEmoji}>📋</span>
              Step {activeInv.stepsDone}/{activeInv.stepsTotal}
              {activeInv.nextStep && (
                <button
                  className={styles.microPlayBtn}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (activeInv.nextStep) onNextStep(activeInv.nextStep.description);
                  }}
                  title="Execute next step"
                >
                  <IconPlay />
                </button>
              )}
            </span>
          )}

          {expandedSection === 'hypotheses' && (
            <div className={styles.expandedPanel}>
              {activeHyps.map(h => (
                <div key={h.id} className={styles.expandedItem}>
                  <span className={styles.expandedDot} style={{ background: '#3b82f6' }} />
                  <span className={styles.expandedText}>
                    {h.statement}
                    <span className={styles.evidenceBadge}>{h.evidenceFor}↑ {h.evidenceAgainst}↓</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Loading shimmer ── */}
      {!mind.loaded && (
        <div className={styles.shimmerRow}>
          <div className={styles.shimmer} style={{ width: '55%' }} />
          <div className={styles.shimmer} style={{ width: '35%' }} />
        </div>
      )}
    </div>
  );
}