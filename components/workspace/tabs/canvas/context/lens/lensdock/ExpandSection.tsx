// ═══════════════════════════════════════════════════════════════════
// lensdock/ExpandSection.tsx — "What's missing?"
//
// Suggestions from graph topology. Search + add to lens.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { ExpansionSuggestion } from './types';
import { formatNum } from './types';
import styles from './LensDock.module.css';

interface ExpandSectionProps {
  userId: string;
  lensId: string;
  isActive: boolean;
  onProjectionUpdate: (projection: any) => void;
  onSuggestionsLoaded?: (count: number) => void;
}

export default function ExpandSection({
  userId,
  lensId,
  isActive,
  onProjectionUpdate,
  onSuggestionsLoaded,
}: ExpandSectionProps) {
  const [suggestions, setSuggestions] = useState<ExpansionSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [patchingId, setPatchingId] = useState<string | null>(null);

  const loadExpansions = useCallback(async () => {
    if (!lensId || !userId) return;
    setLoading(true);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'expand', lensId }),
      });
      const data = await res.json();
      const list = data.suggestions || [];
      setSuggestions(list);
      onSuggestionsLoaded?.(list.length);
    } catch (err) {
      console.error('[ExpandSection] error:', err);
    } finally {
      setLoading(false);
    }
  }, [lensId, userId, onSuggestionsLoaded]);

  useEffect(() => {
    if (isActive) loadExpansions();
  }, [isActive, loadExpansions]);

  const handleAddType = useCallback(async (typeId: string) => {
    setPatchingId(typeId);
    try {
      const res = await fetch('/api/model/lens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action: 'patch', lensId, patches: [{ op: 'addFocus', typeId }] }),
      });
      const projection = await res.json();
      if (projection.lensId) onProjectionUpdate(projection);
      setSuggestions(prev => prev.filter(s => s.typeId !== typeId));
    } catch (err) {
      console.error('[ExpandSection] add error:', err);
    } finally {
      setPatchingId(null);
    }
  }, [userId, lensId, onProjectionUpdate]);

  const filtered = useMemo(() => {
    if (!search) return suggestions;
    const q = search.toLowerCase();
    return suggestions.filter(s =>
      s.typeName.toLowerCase().includes(q) ||
      s.reason.toLowerCase().includes(q) ||
      s.relationType.toLowerCase().includes(q)
    );
  }, [suggestions, search]);

  if (!isActive) return null;

  if (loading) {
    return (
      <div className={styles.loading}>
        <div className={styles.spinner} />
        <span className={styles.loadingText}>Analyzing graph topology...</span>
      </div>
    );
  }

  return (
    <>
      <div className={styles.expandSearch}>
        <svg className={styles.expandSearchIcon} width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" />
        </svg>
        <input
          className={styles.expandSearchInput}
          placeholder="Filter suggestions..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className={styles.empty}>
          <span className={styles.emptyIcon}>✓</span>
          <span className={styles.emptyText}>
            {suggestions.length === 0
              ? 'No expansion suggestions — your lens covers all connected types'
              : 'No matches for your search'}
          </span>
        </div>
      ) : (
        <div className={styles.suggestGrid}>
          {filtered.map(s => {
            const isAdding = patchingId === s.typeId;
            return (
              <div key={s.typeId} className={styles.suggestCard} style={isAdding ? { opacity: 0.5 } : undefined}>
                <div className={styles.suggestHeader}>
                  <span className={styles.suggestName}>{s.typeName}</span>
                  <button className={styles.suggestAddBtn} onClick={() => handleAddType(s.typeId)} disabled={isAdding}>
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
          })}
        </div>
      )}
    </>
  );
}