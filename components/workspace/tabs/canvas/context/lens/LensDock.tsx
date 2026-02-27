// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/context/lens/LensDock.tsx
//
// THE LENS DOCK — Persistent companion panel for the canvas.
//
// Lives to the right of the canvas area. Three tabs:
//
//   SCOPE   — Types currently in the lens. Add/remove/pin.
//             Depth control (focused/connected/ecosystem).
//
//   EXPAND  — "What's missing?" Suggestions from graph topology.
//             Search + add to lens with one click.
//
//   CHANGES — "What changed?" Diff since last projection.
//             Health drops, new anomalies, risk changes.
//
// All operations go through the Lens API:
//   PATCH  → addFocus, removeFocus, setDepth, pinType
//   EXPAND → suggestExpansion()
//   DIFF   → diffLens()
//   SCOPE  → getLensScope() (lightweight)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import styles from './LensDock.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface ScopeType {
  id: string;
  name: string;
  isPrimary: boolean;
  pinned: boolean;
  healthScore: number;
  riskCategory: string;
  objectCount: number;
  hubScore: number;
  flowRole: string;
}

interface ExpansionSuggestion {
  typeId: string;
  typeName: string;
  reason: string;
  strength: number;
  relationType: string;
  sourceTypeName: string;
  metrics: {
    objects: number;
    healthScore: number;
    hubScore: number;
    riskCategory: string;
  };
}

interface DiffChange {
  type: string;
  typeName: string;
  typeId: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  before?: number | string;
  after?: number | string;
}

type DockTab = 'scope' | 'expand' | 'changes';

interface LensDockProps {
  userId: string;
  lensId: string;
  isOpen: boolean;
  onClose: () => void;
  onProjectionUpdate: (projection: any) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function LensDock({
  userId,
  lensId,
  isOpen,
  onClose,
  onProjectionUpdate,
}: LensDockProps) {
  const [tab, setTab] = useState<DockTab>('scope');

  // ── Scope state ──
  const [scope, setScope] = useState<{
    name: string;
    depth: string;
    purpose: string;
    types: ScopeType[];
  } | null>(null);
  const [scopeLoading, setScopeLoading] = useState(false);

  // ── Expand state ──
  const [suggestions, setSuggestions] = useState<ExpansionSuggestion[]>([]);
  const [expandLoading, setExpandLoading] = useState(false);
  const [expandSearch, setExpandSearch] = useState('');

  // ── Changes state ──
  const [changes, setChanges] = useState<DiffChange[]>([]);
  const [changesLoading, setChangesLoading] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  // ── Patch loading (for individual operations) ──
  const [patchingId, setPatchingId] = useState<string | null>(null);

  // ── Load scope on mount / tab switch ──
  const loadScope = useCallback(async () => {
    if (!lensId || !userId) return;
    setScopeLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'scope', lensId }),
      });
      const data = await res.json();
      if (data.types) setScope(data);
    } catch (err) {
      console.error('[LensDock] scope error:', err);
    } finally {
      setScopeLoading(false);
    }
  }, [lensId, userId]);

  const loadExpansions = useCallback(async () => {
    if (!lensId || !userId) return;
    setExpandLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'expand', lensId }),
      });
      const data = await res.json();
      setSuggestions(data.suggestions || []);
    } catch (err) {
      console.error('[LensDock] expand error:', err);
    } finally {
      setExpandLoading(false);
    }
  }, [lensId, userId]);

  const loadChanges = useCallback(async () => {
    if (!lensId || !userId) return;
    setChangesLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'diff', lensId }),
      });
      const data = await res.json();
      setChanges(data.changes || []);
      setHasChanges(data.hasChanges || false);
    } catch (err) {
      console.error('[LensDock] diff error:', err);
    } finally {
      setChangesLoading(false);
    }
  }, [lensId, userId]);

  // ── Load on open / tab change ──
  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'scope') loadScope();
    else if (tab === 'expand') loadExpansions();
    else if (tab === 'changes') loadChanges();
  }, [isOpen, tab, loadScope, loadExpansions, loadChanges]);

  // ── Patch helper: sends patches and updates scope ──
  const sendPatch = useCallback(async (patches: any[]) => {
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'patch', lensId, patches }),
      });
      const projection = await res.json();
      if (projection.lensId) {
        onProjectionUpdate(projection);
      }
      // Refresh scope
      await loadScope();
      return projection;
    } catch (err) {
      console.error('[LensDock] patch error:', err);
    }
  }, [userId, lensId, loadScope, onProjectionUpdate]);

  // ── Actions ──
  const handleAddType = useCallback(async (typeId: string) => {
    setPatchingId(typeId);
    await sendPatch([{ op: 'addFocus', typeId }]);
    // Remove from suggestions
    setSuggestions(prev => prev.filter(s => s.typeId !== typeId));
    setPatchingId(null);
  }, [sendPatch]);

  const handleRemoveType = useCallback(async (typeId: string) => {
    setPatchingId(typeId);
    await sendPatch([{ op: 'removeFocus', typeId }]);
    setPatchingId(null);
  }, [sendPatch]);

  const handlePinType = useCallback(async (typeId: string, pinned: boolean) => {
    await sendPatch([{ op: pinned ? 'unpinType' : 'pinType', typeId }]);
  }, [sendPatch]);

  const handleSetDepth = useCallback(async (depth: string) => {
    await sendPatch([{ op: 'setDepth', depth }]);
  }, [sendPatch]);

  const handleRefresh = useCallback(async () => {
    setScopeLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'project', lensId }),
      });
      const projection = await res.json();
      if (projection.lensId) onProjectionUpdate(projection);
      await loadScope();
    } catch (err) {
      console.error('[LensDock] refresh error:', err);
    } finally {
      setScopeLoading(false);
    }
  }, [userId, lensId, loadScope, onProjectionUpdate]);

  // ── Filtered suggestions ──
  const filteredSuggestions = useMemo(() => {
    if (!expandSearch) return suggestions;
    const q = expandSearch.toLowerCase();
    return suggestions.filter(s =>
      s.typeName.toLowerCase().includes(q) ||
      s.reason.toLowerCase().includes(q) ||
      s.relationType.toLowerCase().includes(q)
    );
  }, [suggestions, expandSearch]);

  if (!isOpen) return null;

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <motion.div
      className={styles.dock}
      initial={{ x: 320, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 320, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 400, damping: 36 }}
    >
      {/* ── Header ── */}
      <div className={styles.dockHeader}>
        <div className={styles.dockTitle}>
          <svg className={styles.dockTitleIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <circle cx="8" cy="8" r="2" />
            <circle cx="3.5" cy="4" r="1.5" />
            <circle cx="12.5" cy="4" r="1.5" />
            <circle cx="3.5" cy="12" r="1.5" />
            <circle cx="12.5" cy="12" r="1.5" />
            <path d="M5 5l1.5 1.5M10 6.5L11 5M5 11l1.5-1.5M10 9.5l1 1.5" />
          </svg>
          <span className={styles.dockTitleText}>{scope?.name || 'Lens'}</span>
          {scope?.depth && (
            <span className={styles.dockTitleDepth}>{scope.depth}</span>
          )}
        </div>
        <button className={styles.dockClose} onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>

      {/* ── Tabs ── */}
      <div className={styles.dockTabs}>
        <button
          className={`${styles.dockTab} ${tab === 'scope' ? styles.dockTabActive : ''}`}
          onClick={() => setTab('scope')}
        >
          Scope
        </button>
        <button
          className={`${styles.dockTab} ${tab === 'expand' ? styles.dockTabActive : ''}`}
          onClick={() => setTab('expand')}
        >
          Expand
          {suggestions.length > 0 && tab !== 'expand' && (
            <span className={styles.dockTabBadge} />
          )}
        </button>
        <button
          className={`${styles.dockTab} ${tab === 'changes' ? styles.dockTabActive : ''}`}
          onClick={() => setTab('changes')}
        >
          Changes
          {hasChanges && tab !== 'changes' && (
            <span className={styles.dockTabBadge} />
          )}
        </button>
      </div>

      {/* ── Body ── */}
      <div className={styles.dockBody}>

        {/* ═══════ SCOPE TAB ═══════ */}
        {tab === 'scope' && (
          <>
            {scopeLoading ? (
              <div className={styles.loading}>
                <div className={styles.spinner} />
                <span className={styles.loadingText}>Loading scope...</span>
              </div>
            ) : scope ? (
              <>
                {/* Depth control */}
                <div className={styles.depthControl}>
                  <div className={styles.depthControlLabel}>Depth</div>
                  <div className={styles.depthButtons}>
                    {(['focused', 'connected', 'ecosystem'] as const).map(d => (
                      <button
                        key={d}
                        className={`${styles.depthBtn} ${scope.depth === d ? styles.depthBtnActive : ''}`}
                        onClick={() => handleSetDepth(d)}
                      >
                        {d === 'focused' ? '◎' : d === 'connected' ? '◉' : '✦'} {d}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Types list */}
                <div className={styles.scopeSection}>
                  <div className={styles.scopeLabel}>
                    Focus types
                    <span className={styles.scopeCount}>{scope.types.length}</span>
                  </div>

                  {scope.types.map(t => {
                    const healthClass =
                      t.healthScore > 0.7 ? styles.typeDotGood :
                      t.healthScore > 0.4 ? styles.typeDotWarn : styles.typeDotBad;
                    const healthColor =
                      t.healthScore > 0.7 ? styles.dkHealth :
                      t.healthScore > 0.4 ? styles.dkWarn : styles.dkRisk;
                    const isPatching = patchingId === t.id;

                    return (
                      <div
                        key={t.id}
                        className={`${styles.typeRow} ${t.isPrimary ? styles.typeRowPrimary : ''}`}
                        style={isPatching ? { opacity: 0.5 } : undefined}
                      >
                        <span className={`${styles.typeDot} ${healthClass}`} />
                        <div className={styles.typeInfo}>
                          <span className={styles.typeName}>{t.name}</span>
                          <span className={styles.typeMeta}>
                            {formatNum(t.objectCount)} obj · {t.flowRole}
                          </span>
                        </div>
                        <span className={styles.typeHealth} style={{
                          color: t.healthScore > 0.7 ? '#34d399' :
                                 t.healthScore > 0.4 ? '#fbbf24' : '#f87171',
                        }}>
                          {(t.healthScore * 100).toFixed(0)}%
                        </span>
                        {t.pinned && (
                          <svg className={styles.pinnedIcon} width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
                            <path d="M9.5 2.5l4 4-1.5 1.5-1-1L8.5 9.5l.5 4-1.5 1.5-3-3L2 14.5l-1-1 2.5-2.5-3-3L2 6.5l4 .5L8.5 4.5l-1-1z" />
                          </svg>
                        )}
                        <div className={styles.typeActions}>
                          <button
                            className={styles.typeActionBtn}
                            onClick={() => handlePinType(t.id, t.pinned)}
                            title={t.pinned ? 'Unpin' : 'Pin'}
                          >
                            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                              <path d="M9.5 2.5l4 4-1.5 1.5-1-1L8.5 9.5l.5 4-1.5 1.5-3-3L2 14.5l-1-1 2.5-2.5-3-3L2 6.5l4 .5L8.5 4.5l-1-1z" />
                            </svg>
                          </button>
                          {!t.isPrimary && (
                            <button
                              className={`${styles.typeActionBtn} ${styles.typeActionBtnDanger}`}
                              onClick={() => handleRemoveType(t.id)}
                              title="Remove from lens"
                            >
                              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                                <path d="M4 8h8" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className={styles.noChanges}>
                <span className={styles.noChangesIcon}>🔎</span>
                <span className={styles.noChangesText}>No lens data available</span>
              </div>
            )}
          </>
        )}

        {/* ═══════ EXPAND TAB ═══════ */}
        {tab === 'expand' && (
          <>
            {expandLoading ? (
              <div className={styles.loading}>
                <div className={styles.spinner} />
                <span className={styles.loadingText}>Analyzing graph...</span>
              </div>
            ) : (
              <>
                <div className={styles.expandSearch}>
                  <svg className={styles.expandSearchIcon} width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
                  </svg>
                  <input
                    className={styles.expandSearchInput}
                    placeholder="Filter suggestions..."
                    value={expandSearch}
                    onChange={e => setExpandSearch(e.target.value)}
                  />
                </div>

                {filteredSuggestions.length === 0 ? (
                  <div className={styles.noChanges}>
                    <span className={styles.noChangesIcon}>✓</span>
                    <span className={styles.noChangesText}>
                      {suggestions.length === 0
                        ? 'No expansion suggestions — your lens covers all connected types'
                        : 'No matches for your search'}
                    </span>
                  </div>
                ) : (
                  filteredSuggestions.map(s => {
                    const isAdding = patchingId === s.typeId;
                    return (
                      <div key={s.typeId} className={styles.suggestRow} style={isAdding ? { opacity: 0.5 } : undefined}>
                        <div className={styles.suggestHeader}>
                          <span className={styles.suggestName}>{s.typeName}</span>
                          <button
                            className={styles.suggestAddBtn}
                            onClick={() => handleAddType(s.typeId)}
                            disabled={isAdding}
                          >
                            {isAdding ? '...' : '+ Add'}
                          </button>
                        </div>
                        <div className={styles.suggestReason}>{s.reason}</div>
                        <div className={styles.suggestMeta}>
                          <span><span className={styles.suggestMetaVal}>{formatNum(s.metrics.objects)}</span> objects</span>
                          <span><span className={styles.suggestMetaVal}>{(s.metrics.healthScore * 100).toFixed(0)}%</span> health</span>
                          <span className={styles.suggestMetaVal}>{s.metrics.riskCategory}</span>
                        </div>
                        <div className={styles.strengthBar}>
                          <div className={styles.strengthTrack}>
                            <div className={styles.strengthFill} style={{ width: `${s.strength * 100}%` }} />
                          </div>
                          <span className={styles.strengthLabel}>{(s.strength * 100).toFixed(0)}%</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </>
        )}

        {/* ═══════ CHANGES TAB ═══════ */}
        {tab === 'changes' && (
          <>
            {changesLoading ? (
              <div className={styles.loading}>
                <div className={styles.spinner} />
                <span className={styles.loadingText}>Checking for changes...</span>
              </div>
            ) : changes.length === 0 ? (
              <div className={styles.noChanges}>
                <span className={styles.noChangesIcon}>✓</span>
                <span className={styles.noChangesText}>
                  No changes since last projection. Your lens is up to date.
                </span>
              </div>
            ) : (
              changes.map((c, i) => (
                <div key={i} className={styles.changeRow}>
                  <span className={`${styles.changeSeverity} ${
                    c.severity === 'critical' ? styles.changeSeverityCritical :
                    c.severity === 'warning' ? styles.changeSeverityWarning :
                    styles.changeSeverityInfo
                  }`} />
                  <div className={styles.changeContent}>
                    <div className={styles.changeType}>{c.typeName}</div>
                    <div className={styles.changeDesc}>{c.description}</div>
                    {c.before !== undefined && c.after !== undefined && (
                      <div className={styles.changeValues}>
                        <span className={styles.changeOld}>
                          {typeof c.before === 'number' ? (c.before * 100).toFixed(0) + '%' : c.before}
                        </span>
                        <span className={styles.changeArrow}>→</span>
                        <span className={styles.changeNew}>
                          {typeof c.after === 'number' ? (c.after * 100).toFixed(0) + '%' : c.after}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </>
        )}
      </div>

      {/* ── Footer ── */}
      <div className={styles.dockFooter}>
        <button className={styles.footerAction} onClick={handleRefresh}>
          ↻ Refresh
        </button>
        <button className={`${styles.footerAction} ${styles.footerActionPrimary}`} onClick={onClose}>
          Done
        </button>
      </div>
    </motion.div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function formatNum(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}