// components/workspace/tabs/context/onboarding/ContextOnboardingModal.tsx
// ═══════════════════════════════════════════════════════════════════
// CONTEXT ONBOARDING MODAL
//
// Appears once per new canvas instance, 1.5s after creation.
// Shows the user's data node landscape and lets them select
// which fragments of their digital twin will power this canvas.
//
// Once consumed (save or dismiss), never shows again for that instance.
// Future context changes go through GraphView.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import styles from './ContextOnboardingModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface DataNodeOption {
  id: string;
  stable_id: string;
  label: string;
  description: string;
  scope: 'atomic' | 'focused' | 'composite' | 'constellation';
  category: string;
  synthesis: string;
  member_count: number;
  type_count: number;
  weight: number;
  coherence: number;
  tags: string[];
  source: string;
  pinned: boolean;
  isSelected: boolean;
  key_metrics: Record<string, any>;
  insights: any[];
}

interface ContextOnboardingModalProps {
  workflowId: string;
  userId: string;
  isOpen: boolean;
  onClose: () => void;
  onSave: (selectedIds: string[]) => void;
  darkMode?: boolean;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const SCOPE_META: Record<string, { color: string; bg: string; icon: string; label: string; desc: string }> = {
  constellation: {
    color: '#ef4444',
    bg: 'rgba(239, 68, 68, 0.08)',
    icon: '◉',
    label: 'Constellations',
    desc: 'Major domains covering your entire landscape',
  },
  composite: {
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.08)',
    icon: '◈',
    label: 'Composites',
    desc: 'Multi-cluster areas combining related topics',
  },
  focused: {
    color: '#a78bfa',
    bg: 'rgba(167, 139, 250, 0.08)',
    icon: '◆',
    label: 'Focused',
    desc: 'Specific topics and segments',
  },
  atomic: {
    color: '#60a5fa',
    bg: 'rgba(96, 165, 250, 0.08)',
    icon: '●',
    label: 'Atomic',
    desc: 'Precise relationships and entities',
  },
};

const CATEGORY_EMOJI: Record<string, string> = {
  type: '📦',
  segment: '📊',
  cluster: '🔷',
  relationship: '🔗',
  process: '⚙️',
  pattern: '🎯',
  risk: '⚠️',
  opportunity: '📈',
  anomaly: '⚡',
  cross_domain: '🌐',
};

// ============================================================================
// MODAL COMPONENT
// ============================================================================

export default function ContextOnboardingModal({
  workflowId,
  userId,
  isOpen,
  onClose,
  onSave,
  darkMode = true,
}: ContextOnboardingModalProps) {
  const [dataNodes, setDataNodes] = useState<DataNodeOption[]>([]);
  const [byScope, setByScope] = useState<Record<string, DataNodeOption[]>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedNode, setExpandedNode] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [stats, setStats] = useState<any>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  // ── Fetch data nodes ──
  useEffect(() => {
    if (!isOpen || !workflowId || !userId) return;

    const fetchNodes = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/canvas-workflows/context?workflowId=${workflowId}&userId=${userId}`,
        );
        const result = await res.json();
        if (!result.success) throw new Error(result.error);

        setDataNodes(result.dataNodes || []);
        setByScope(result.byScope || {});
        setStats(result.stats || null);

        // Pre-select already selected ones
        const preSelected = (result.dataNodes || [])
          .filter((n: DataNodeOption) => n.isSelected)
          .map((n: DataNodeOption) => n.stable_id);
        setSelected(new Set(preSelected));
      } catch (err: any) {
        setError(err.message);
      } finally {
        setIsLoading(false);
      }
    };

    fetchNodes();
  }, [isOpen, workflowId, userId]);

  // ── Toggle selection ──
  const toggleSelect = useCallback((stableId: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(stableId)) next.delete(stableId);
      else next.add(stableId);
      return next;
    });
  }, []);

  // ── Select all in scope ──
  const selectAllInScope = useCallback((scope: string) => {
    const scopeNodes = byScope[scope] || [];
    setSelected(prev => {
      const next = new Set(prev);
      const allSelected = scopeNodes.every(n => next.has(n.stable_id));
      if (allSelected) {
        scopeNodes.forEach(n => next.delete(n.stable_id));
      } else {
        scopeNodes.forEach(n => next.add(n.stable_id));
      }
      return next;
    });
  }, [byScope]);

  // ── Save ──
  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const selectedIds = [...selected];
      const res = await fetch('/api/canvas-workflows/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId,
          userId,
          action: 'save',
          selectedDataNodeIds: selectedIds,
        }),
      });
      const result = await res.json();
      if (!result.success) throw new Error(result.error);

      onSave(selectedIds);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  }, [selected, workflowId, userId, onSave, onClose]);

  // ── Dismiss ──
  const handleDismiss = useCallback(async () => {
    try {
      await fetch('/api/canvas-workflows/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId,
          userId,
          action: 'dismiss',
        }),
      });
    } catch {}
    onClose();
  }, [workflowId, userId, onClose]);

  // ── Filter nodes ──
  const filteredByScope = useMemo(() => {
    if (!searchQuery) return byScope;
    const q = searchQuery.toLowerCase();
    const result: Record<string, DataNodeOption[]> = {};
    for (const [scope, nodes] of Object.entries(byScope)) {
      const filtered = nodes.filter(n =>
        n.label.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q) ||
        n.tags.some(t => t.toLowerCase().includes(q)) ||
        n.category.toLowerCase().includes(q)
      );
      if (filtered.length > 0) result[scope] = filtered;
    }
    return result;
  }, [byScope, searchQuery]);

  // ── ESC to close ──
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    if (isOpen) window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, handleDismiss]);

  // ── Click outside ──
  const handleBackdropClick = useCallback((e: React.MouseEvent) => {
    if (modalRef.current && !modalRef.current.contains(e.target as Node)) {
      handleDismiss();
    }
  }, [handleDismiss]);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        className={`${styles.backdrop} ${darkMode ? styles.dark : styles.light}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={handleBackdropClick}
      >
        <motion.div
          ref={modalRef}
          className={styles.modal}
          initial={{ opacity: 0, y: 40, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* ── Header ── */}
          <div className={styles.header}>
            <div className={styles.headerTop}>
              <div className={styles.headerIcon}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="12" cy="12" r="3" />
                  <circle cx="5" cy="6" r="2" />
                  <circle cx="19" cy="6" r="2" />
                  <circle cx="5" cy="18" r="2" />
                  <circle cx="19" cy="18" r="2" />
                  <path d="M7 7l3 3M14 9l3-3M7 17l3-3M14 15l3 3" />
                </svg>
              </div>
              <button className={styles.closeBtn} onClick={handleDismiss}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
            <h2 className={styles.title}>Feed your canvas</h2>
            <p className={styles.subtitle}>
              Select the data nodes that will power this workspace.
              Your AI will be trained with the context you choose.
            </p>
          </div>

          {/* ── Search ── */}
          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
            </svg>
            <input
              className={styles.searchInput}
              placeholder="Filter data nodes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {selected.size > 0 && (
              <span className={styles.selectedBadge}>
                {selected.size} selected
              </span>
            )}
          </div>

          {/* ── Body ── */}
          <div className={styles.body}>
            {isLoading ? (
              <div className={styles.loadingState}>
                <div className={styles.spinner} />
                <p>Loading your data landscape...</p>
              </div>
            ) : error ? (
              <div className={styles.errorState}>
                <p>⚠️ {error}</p>
                <button className={styles.retryBtn} onClick={() => setError(null)}>
                  Retry
                </button>
              </div>
            ) : dataNodes.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 8v4M12 16h.01" />
                  </svg>
                </div>
                <h3>No data nodes available</h3>
                <p>Your data landscape hasn't been processed yet. Data nodes will appear once your neural graph is ready.</p>
              </div>
            ) : (
              <div className={styles.nodesList}>
                {(['constellation', 'composite', 'focused', 'atomic'] as const).map(scope => {
                  const scopeNodes = filteredByScope[scope];
                  if (!scopeNodes || scopeNodes.length === 0) return null;
                  const meta = SCOPE_META[scope];
                  const allSelected = scopeNodes.every(n => selected.has(n.stable_id));

                  return (
                    <div key={scope} className={styles.scopeGroup}>
                      <div className={styles.scopeHeader}>
                        <div className={styles.scopeLabel}>
                          <span className={styles.scopeIcon} style={{ color: meta.color }}>
                            {meta.icon}
                          </span>
                          <div>
                            <span className={styles.scopeName}>{meta.label}</span>
                            <span className={styles.scopeDesc}>{meta.desc}</span>
                          </div>
                        </div>
                        <button
                          className={`${styles.selectAllBtn} ${allSelected ? styles.selectAllActive : ''}`}
                          onClick={() => selectAllInScope(scope)}
                        >
                          {allSelected ? 'Deselect all' : 'Select all'}
                        </button>
                      </div>

                      <div className={styles.nodesGrid}>
                        {scopeNodes.map(node => (
                          <NodeCard
                            key={node.stable_id}
                            node={node}
                            isSelected={selected.has(node.stable_id)}
                            isExpanded={expandedNode === node.stable_id}
                            onToggle={() => toggleSelect(node.stable_id)}
                            onExpand={() => setExpandedNode(
                              expandedNode === node.stable_id ? null : node.stable_id
                            )}
                            scopeColor={meta.color}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Footer ── */}
          <div className={styles.footer}>
            <div className={styles.footerLeft}>
              {stats && (
                <span className={styles.footerStats}>
                  {stats.total} nodes available · {selected.size} selected
                </span>
              )}
            </div>
            <div className={styles.footerActions}>
              <button
                className={styles.btnSkip}
                onClick={handleDismiss}
              >
                Skip for now
              </button>
              <button
                className={styles.btnSave}
                onClick={handleSave}
                disabled={isSaving || selected.size === 0}
              >
                {isSaving ? (
                  <><div className={styles.spinnerSmall} /> Saving...</>
                ) : (
                  <>
                    Feed canvas
                    {selected.size > 0 && (
                      <span className={styles.btnCount}>{selected.size}</span>
                    )}
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// ============================================================================
// NODE CARD SUB-COMPONENT
// ============================================================================

function NodeCard({
  node,
  isSelected,
  isExpanded,
  onToggle,
  onExpand,
  scopeColor,
}: {
  node: DataNodeOption;
  isSelected: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onExpand: () => void;
  scopeColor: string;
}) {
  const categoryEmoji = CATEGORY_EMOJI[node.category] || '📄';

  return (
    <motion.div
      className={`${styles.nodeCard} ${isSelected ? styles.nodeCardSelected : ''}`}
      layout
      style={{ '--scope-color': scopeColor } as React.CSSProperties}
    >
      {/* Selection checkbox */}
      <button
        className={`${styles.checkbox} ${isSelected ? styles.checkboxChecked : ''}`}
        onClick={onToggle}
        aria-label={isSelected ? 'Deselect' : 'Select'}
      >
        {isSelected && (
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M2 6l3 3 5-5" />
          </svg>
        )}
      </button>

      {/* Content */}
      <div className={styles.nodeContent} onClick={onExpand}>
        <div className={styles.nodeTop}>
          <span className={styles.nodeEmoji}>{categoryEmoji}</span>
          <span className={styles.nodeLabel}>{node.label}</span>
          {node.pinned && <span className={styles.pinBadge}>📌</span>}
        </div>

        <p className={styles.nodeDesc}>{node.description}</p>

        <div className={styles.nodeMeta}>
          <span className={styles.metaChip}>{node.category.replace('_', ' ')}</span>
          <span className={styles.metaDot}>·</span>
          <span className={styles.metaText}>{node.member_count} members</span>
          {node.type_count > 1 && (
            <>
              <span className={styles.metaDot}>·</span>
              <span className={styles.metaText}>{node.type_count} types</span>
            </>
          )}
        </div>

        {/* Tags */}
        {node.tags.length > 0 && (
          <div className={styles.nodeTags}>
            {node.tags.slice(0, 4).map(t => (
              <span key={t} className={styles.nodeTag}>{t}</span>
            ))}
            {node.tags.length > 4 && (
              <span className={styles.nodeTagMore}>+{node.tags.length - 4}</span>
            )}
          </div>
        )}

        {/* Expanded: synthesis preview */}
        <AnimatePresence>
          {isExpanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className={styles.nodeExpanded}
            >
              <div className={styles.synthesisPreview}>
                <span className={styles.synthesisLabel}>Synthesis</span>
                <p>{node.synthesis.slice(0, 300)}{node.synthesis.length > 300 ? '…' : ''}</p>
              </div>

              {/* Key metrics */}
              {Object.keys(node.key_metrics || {}).length > 0 && (
                <div className={styles.miniMetrics}>
                  {Object.entries(node.key_metrics).slice(0, 3).map(([k, v]) => (
                    <span key={k} className={styles.miniMetric}>
                      <strong>{typeof v === 'number' ? v.toLocaleString() : String(v)}</strong>
                      {' '}{k.replace(/_/g, ' ')}
                    </span>
                  ))}
                </div>
              )}

              {/* Weight bar */}
              <div className={styles.weightBar}>
                <span>Relevance</span>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barFill}
                    style={{ width: `${node.weight * 100}%`, backgroundColor: scopeColor }}
                  />
                </div>
                <span>{(node.weight * 100).toFixed(0)}%</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}