// ═══════════════════════════════════════════════════════════════════
// lensdock/LensDock.tsx v3.0 — Unified Command Center (Shell)
//
// THIN ORCHESTRATOR. This component only manages:
//   - Overlay backdrop + panel shell
//   - Header (lens name, depth, close)
//   - Tab navigation (5 tabs)
//   - Footer (refresh, done)
//   - ESC key handler
//
// All section logic lives in dedicated components:
//   - ScopeSection        → Types in the lens
//   - ExpandSection       → Graph topology suggestions
//   - ChangesSection      → Diff since last projection
//   - IntelligenceSection → AI evaluations + CTAs
//   - GraphSection        → Interactive force-directed graph
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { DockTab, ScopeData, AIEvaluation } from './types';
import ScopeSection from './ScopeSection';
import ExpandSection from './ExpandSection';
import ChangesSection from './ChangesSection';
import IntelligenceSection from './IntelligenceSection';
import GraphSection from './graph/GraphSection';
import { EvalDetailView } from './details';
import styles from './LensDock.module.css';

// ============================================================================
// PROPS
// ============================================================================

interface LensDockProps {
  userId: string;
  lensId: string;
  canvasId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onProjectionUpdate: (projection: any) => void;
  /** Initial tab to open (e.g., 'intelligence' after first eval) */
  initialTab?: DockTab;
  /** Pre-loaded evaluations from session_start cycle */
  initialEvaluations?: AIEvaluation[];
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function LensDock({
  userId,
  lensId,
  canvasId,
  isOpen,
  onClose,
  onProjectionUpdate,
  initialTab = 'scope',
  initialEvaluations,
}: LensDockProps) {
  const [tab, setTab] = useState<DockTab>(initialTab);

  // ── Detail view state — when set, overlays the body ──
  const [detailEval, setDetailEval] = useState<AIEvaluation | null>(null);

  // ── State bubbled from sections for header/badges ──
  const [scopeData, setScopeData] = useState<ScopeData | null>(null);
  const [suggestCount, setSuggestCount] = useState(0);
  const [hasChanges, setHasChanges] = useState(false);
  const [evalCount, setEvalCount] = useState(initialEvaluations?.length || 0);

  // ── Reset tab and close detail on open ──
  useEffect(() => {
    if (isOpen) {
      if (initialTab) setTab(initialTab);
      setDetailEval(null);
    }
  }, [isOpen, initialTab]);

  // ── ESC key handler — back from detail first, then close ──
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailEval) {
          setDetailEval(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose, detailEval]);

  // ── Refresh scope ──
  const handleRefresh = useCallback(async () => {
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'project', lensId }),
      });
      const projection = await res.json();
      if (projection.lensId) onProjectionUpdate(projection);
    } catch (err) {
      console.error('[LensDock] refresh error:', err);
    }
  }, [userId, lensId, onProjectionUpdate]);

  if (!isOpen) return null;

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          className={styles.panel}
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          transition={{ type: 'spring', stiffness: 500, damping: 38 }}
        >
          {/* ── Header ── */}
          <div className={styles.header}>
            <div className={styles.headerLeft}>
              <svg className={styles.lensIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <circle cx="12" cy="12" r="3" />
                <circle cx="5" cy="6" r="2" />
                <circle cx="19" cy="6" r="2" />
                <circle cx="5" cy="18" r="2" />
                <circle cx="19" cy="18" r="2" />
                <path d="M7 7.5l2 2M16 9.5l-1-1.5M7 16.5l2-2M16 14.5l1 1.5" />
              </svg>
              <span className={styles.lensName}>{scopeData?.name || 'Command Center'}</span>
              {scopeData?.depth && (
                <span className={styles.lensDepthBadge}>{scopeData.depth}</span>
              )}
            </div>
            <div className={styles.headerRight}>
              <span className={styles.headerHint}>ESC to close</span>
              <button className={styles.closeBtn} onClick={onClose}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
          </div>

          {/* ── Tabs (hidden when detail view is open) ── */}
          {!detailEval && (
            <div className={styles.tabs}>
              <TabButton
                label="Scope"
                tab="scope"
                active={tab}
                onSelect={setTab}
                count={scopeData?.types.length}
              />
              <TabButton
                label="Expand"
                tab="expand"
                active={tab}
                onSelect={setTab}
                badge={suggestCount > 0 && tab !== 'expand'}
              />
              <TabButton
                label="Changes"
                tab="changes"
                active={tab}
                onSelect={setTab}
                badge={hasChanges && tab !== 'changes'}
              />
              <TabButton
                label="Intelligence"
                tab="intelligence"
                active={tab}
                onSelect={setTab}
                count={evalCount > 0 ? evalCount : undefined}
              />
              <TabButton
                label="Graph"
                tab="graph"
                active={tab}
                onSelect={setTab}
              />
            </div>
          )}

          {/* ── Body ── */}
          <div
            className={styles.body}
            style={
              detailEval
                ? { padding: '16px 24px', overflow: 'hidden' }
                : tab === 'graph' ? { padding: 0, overflow: 'hidden' } : undefined
            }
          >
            {detailEval ? (
              /* ── Detail view overlays body ── */
              <EvalDetailView
                evaluation={detailEval}
                userId={userId}
                canvasId={canvasId!}
                onBack={() => setDetailEval(null)}
              />
            ) : (
              /* ── Normal tab content ── */
              <>
                <ScopeSection
                  userId={userId}
                  lensId={lensId}
                  isActive={tab === 'scope'}
                  onProjectionUpdate={onProjectionUpdate}
                  onScopeLoaded={setScopeData}
                />
                <ExpandSection
                  userId={userId}
                  lensId={lensId}
                  isActive={tab === 'expand'}
                  onProjectionUpdate={onProjectionUpdate}
                  onSuggestionsLoaded={setSuggestCount}
                />
                <ChangesSection
                  userId={userId}
                  lensId={lensId}
                  isActive={tab === 'changes'}
                  onChangesLoaded={setHasChanges}
                />
                <IntelligenceSection
                  userId={userId}
                  canvasId={canvasId}
                  isActive={tab === 'intelligence'}
                  initialEvaluations={initialEvaluations}
                  onEvaluationsLoaded={setEvalCount}
                  onOpenDetail={setDetailEval}
                />
                <GraphSection
                  userId={userId}
                  canvasId={canvasId}
                  lensId={lensId}
                  isActive={tab === 'graph'}
                />
              </>
            )}
          </div>

          {/* ── Footer (hidden in detail view) ── */}
          {!detailEval && (
            <div className={styles.footer}>
              <div className={styles.footerLeft}>
                {scopeData && <span>{scopeData.types.length} types · {scopeData.depth} depth</span>}
                {canvasId && <span>· organism active</span>}
              </div>
              <div className={styles.footerRight}>
                <button className={styles.footerBtn} onClick={handleRefresh}>↻ Refresh</button>
                <button className={`${styles.footerBtn} ${styles.footerBtnPrimary}`} onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// ============================================================================
// TAB BUTTON — Shared tab button with badge/count support
// ============================================================================

function TabButton({
  label,
  tab,
  active,
  onSelect,
  count,
  badge,
}: {
  label: string;
  tab: DockTab;
  active: DockTab;
  onSelect: (t: DockTab) => void;
  count?: number;
  badge?: boolean;
}) {
  return (
    <button
      className={`${styles.tab} ${active === tab ? styles.tabActive : ''}`}
      onClick={() => onSelect(tab)}
    >
      {label}
      {count !== undefined && (
        <span className={`${styles.tabCount} ${active === tab ? styles.tabCountActive : ''}`}>
          {count}
        </span>
      )}
      {badge && <span className={styles.tabBadge} />}
    </button>
  );
}