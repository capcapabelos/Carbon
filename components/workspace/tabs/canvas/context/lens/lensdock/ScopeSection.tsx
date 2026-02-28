// ═══════════════════════════════════════════════════════════════════
// lensdock/ScopeSection.tsx — Types in the lens
//
// Depth control (focused/connected/ecosystem).
// Type grid with health indicators, pin/remove actions.
// All operations go through the Lens PATCH API.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import type { ScopeData } from './types';
import { formatNum } from './types';
import styles from './LensDock.module.css';

interface ScopeSectionProps {
  userId: string;
  lensId: string;
  isActive: boolean;
  onProjectionUpdate: (projection: any) => void;
  /** Expose scope data to parent (for header display) */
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

      {/* Types grid */}
      <div className={styles.sectionLabel}>
        Types in scope
        <span className={styles.sectionCount}>{scope.types.length}</span>
      </div>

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