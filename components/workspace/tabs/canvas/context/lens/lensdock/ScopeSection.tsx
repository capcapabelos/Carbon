// ═══════════════════════════════════════════════════════════════════
// lensdock/ScopeSection.tsx v2 — Types in the lens + Add focus types
//
// Two modes:
//   DEFAULT: Depth control, scoped types grid with pin/remove
//   ADD MODE: Inline picker showing ALL twin types not yet in scope
//             Search + filter + click-to-add via patchLens(addFocus)
//
// Replicates LensCommandCenter step 1 aesthetic inline.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { ScopeData } from './types';
import { formatNum } from './types';
import styles from './LensDock.module.css';

// ── Twin type shape (from /api/model/twin) ──
interface TwinType {
  id: string;
  name: string;
  objects: number;
  healthScore: number;
  riskCategory: string;
  hubScore: number;
  flowRole: string;
  community: number;
}

interface ScopeSectionProps {
  userId: string;
  lensId: string;
  isActive: boolean;
  onProjectionUpdate: (projection: any) => void;
  onScopeLoaded?: (scope: ScopeData | null) => void;
}

export default function ScopeSection({
  userId,
  lensId,
  isActive,
  onProjectionUpdate,
  onScopeLoaded,
}: ScopeSectionProps) {
  const [scope, setScope] = useState<ScopeData | null>(null);
  const [loading, setLoading] = useState(false);
  const [patchingId, setPatchingId] = useState<string | null>(null);

  // ── Add-type picker state ──
  const [showPicker, setShowPicker] = useState(false);
  const [twinTypes, setTwinTypes] = useState<TwinType[]>([]);
  const [loadingTwin, setLoadingTwin] = useState(false);
  const [search, setSearch] = useState('');
  const [addingId, setAddingId] = useState<string | null>(null);

  // ── Load scope ──
  const loadScope = useCallback(async () => {
    if (!lensId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'scope', lensId }),
      });
      const data = await res.json();
      if (data.types) {
        setScope(data);
        onScopeLoaded?.(data);
      }
    } catch (err) {
      console.error('[ScopeSection] load error:', err);
    } finally {
      setLoading(false);
    }
  }, [lensId, userId, onScopeLoaded]);

  useEffect(() => {
    if (isActive) loadScope();
  }, [isActive, loadScope]);

  // ── Fetch ALL twin types when picker opens ──
  const loadTwinTypes = useCallback(async () => {
    if (twinTypes.length > 0) return;
    setLoadingTwin(true);
    try {
      const res = await fetch(`/api/model/twin?userId=${userId}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.types) setTwinTypes(data.types);
    } catch (err) {
      console.error('[ScopeSection] twin load error:', err);
    } finally {
      setLoadingTwin(false);
    }
  }, [userId, twinTypes.length]);

  const handleOpenPicker = useCallback(() => {
    setShowPicker(true);
    setSearch('');
    loadTwinTypes();
  }, [loadTwinTypes]);

  // ── Filter: twin types NOT already in scope ──
  const availableTypes = useMemo(() => {
    if (!twinTypes.length) return [];
    const scopeIds = new Set((scope?.types || []).map(t => t.id));
    let available = twinTypes.filter(t => !scopeIds.has(t.id));
    if (search) {
      const q = search.toLowerCase();
      available = available.filter(t =>
        t.name.toLowerCase().includes(q) ||
        t.flowRole.toLowerCase().includes(q) ||
        t.riskCategory.toLowerCase().includes(q)
      );
    }
    // Sort: hubs first, then by objects
    return available.sort((a, b) => (b.hubScore || 0) - (a.hubScore || 0) || b.objects - a.objects);
  }, [twinTypes, scope, search]);

  // ── Patch helper ──
  const sendPatch = useCallback(async (patches: any[]) => {
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'patch', lensId, patches }),
      });
      const projection = await res.json();
      if (projection.lensId) onProjectionUpdate(projection);
      await loadScope();
      return projection;
    } catch (err) {
      console.error('[ScopeSection] patch error:', err);
    }
  }, [userId, lensId, loadScope, onProjectionUpdate]);

  const handleSetDepth = useCallback(async (depth: string) => {
    await sendPatch([{ op: 'setDepth', depth }]);
  }, [sendPatch]);

  const handlePinType = useCallback(async (typeId: string, pinned: boolean) => {
    await sendPatch([{ op: pinned ? 'unpinType' : 'pinType', typeId }]);
  }, [sendPatch]);

  const handleRemoveType = useCallback(async (typeId: string) => {
    setPatchingId(typeId);
    await sendPatch([{ op: 'removeFocus', typeId }]);
    setPatchingId(null);
  }, [sendPatch]);

  // ── Add focus type from picker ──
  const handleAddFocusType = useCallback(async (typeId: string) => {
    setAddingId(typeId);
    await sendPatch([{ op: 'addFocus', typeId }]);
    setAddingId(null);
    // Don't close picker — user might want to add more
  }, [sendPatch]);

  if (!isActive) return null;

  if (loading) {
    return (
      <div className={styles.loading}>
        <div className={styles.spinner} />
        <span className={styles.loadingText}>Loading scope...</span>
      </div>
    );
  }

  if (!scope) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon}>🔎</span>
        <span className={styles.emptyText}>No lens data available</span>
      </div>
    );
  }

  return (
    <>
      {/* Depth control */}
      <div className={styles.depthRow}>
        <span className={styles.depthLabel}>Depth</span>
        <div className={styles.depthBtns}>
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

      {/* Types in scope header + Add button */}
      <div className={styles.scopeHeader}>
        <div className={styles.sectionLabel}>
          Types in scope
          <span className={styles.sectionCount}>{scope.types.length}</span>
        </div>
        <button
          className={styles.addFocusBtn}
          onClick={() => showPicker ? setShowPicker(false) : handleOpenPicker()}
        >
          {showPicker ? (
            <>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
              Close
            </>
          ) : (
            <>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="8" cy="8" r="6" />
                <path d="M8 5.5v5M5.5 8h5" />
              </svg>
              Add type
            </>
          )}
        </button>
      </div>

      {/* ══════════ ADD TYPE PICKER (inline, below header) ══════════ */}
      {showPicker && (
        <div className={styles.pickerWrap}>
          {/* Search */}
          <div className={styles.pickerSearch}>
            <svg className={styles.pickerSearchIcon} width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
            </svg>
            <input
              className={styles.pickerSearchInput}
              placeholder="Search types in your digital twin..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              autoFocus
            />
          </div>

          {/* Loading twin */}
          {loadingTwin && (
            <div className={styles.pickerLoading}>
              <div className={styles.spinner} style={{ width: 16, height: 16, borderWidth: 1.5 }} />
              <span>Loading types from twin...</span>
            </div>
          )}

          {/* No results */}
          {!loadingTwin && availableTypes.length === 0 && (
            <div className={styles.pickerEmpty}>
              {search
                ? `No types matching "${search}"`
                : 'All types are already in scope'}
            </div>
          )}

          {/* Available types grid */}
          {!loadingTwin && availableTypes.length > 0 && (
            <div className={styles.pickerGrid}>
              {availableTypes.map(t => {
                const isAdding = addingId === t.id;
                return (
                  <button
                    key={t.id}
                    className={styles.pickerCard}
                    onClick={() => handleAddFocusType(t.id)}
                    disabled={isAdding}
                  >
                    <div className={styles.pickerCardTop}>
                      <span className={styles.pickerCardName}>{t.name}</span>
                      <span className={`${styles.pickerCardRisk} ${
                        t.riskCategory === 'critical' ? styles.riskCritical :
                        t.riskCategory === 'warning' ? styles.riskWarning :
                        styles.riskHealthy
                      }`}>
                        {t.riskCategory}
                      </span>
                    </div>
                    <div className={styles.pickerCardMeta}>
                      <span>{formatNum(t.objects)} obj</span>
                      <span className={styles.pickerCardDot}>·</span>
                      <span>{t.flowRole}</span>
                      <span className={styles.pickerCardDot}>·</span>
                      <span style={{
                        color: t.healthScore > 0.7 ? '#34d399' :
                               t.healthScore > 0.4 ? '#fbbf24' : '#f87171',
                      }}>
                        {(t.healthScore * 100).toFixed(0)}%
                      </span>
                    </div>
                    <div className={styles.pickerCardHub}>
                      <div
                        className={styles.pickerCardHubFill}
                        style={{ width: `${Math.max(4, (t.hubScore || 0) * 100)}%` }}
                      />
                    </div>
                    <div className={styles.pickerCardCta}>
                      {isAdding ? (
                        <span className={styles.pickerCardAdding}>Adding...</span>
                      ) : (
                        <span className={styles.pickerCardAdd}>+ Add to lens</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ══════════ SCOPED TYPES GRID ══════════ */}
      <div className={styles.typesGrid}>
        {scope.types.map(t => {
          const dotClass =
            t.healthScore > 0.7 ? styles.typeDotGood :
            t.healthScore > 0.4 ? styles.typeDotWarn : styles.typeDotBad;
          const isPatching = patchingId === t.id;

          return (
            <div
              key={t.id}
              className={`${styles.typeCard} ${t.isPrimary ? styles.typeCardPrimary : ''}`}
              style={isPatching ? { opacity: 0.5 } : undefined}
            >
              <span className={`${styles.typeDot} ${dotClass}`} />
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
                <svg className={styles.pinnedIcon} width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M9.5 2.5l4 4-1.5 1.5-1-1L8.5 9.5l.5 4-1.5 1.5-3-3L2 14.5l-1-1 2.5-2.5-3-3L2 6.5l4 .5L8.5 4.5l-1-1z" />
                </svg>
              )}
              <div className={styles.typeActions}>
                <button className={styles.typeActionBtn} onClick={() => handlePinType(t.id, t.pinned)} title={t.pinned ? 'Unpin' : 'Pin'}>
                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                    <path d="M9.5 2.5l4 4-1.5 1.5-1-1L8.5 9.5l.5 4-1.5 1.5-3-3L2 14.5l-1-1 2.5-2.5-3-3L2 6.5l4 .5L8.5 4.5l-1-1z" />
                  </svg>
                </button>
                {!t.isPrimary && (
                  <button className={`${styles.typeActionBtn} ${styles.typeActionDanger}`} onClick={() => handleRemoveType(t.id)} title="Remove">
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
  );
}