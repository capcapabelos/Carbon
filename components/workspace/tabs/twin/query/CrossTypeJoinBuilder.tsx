// components/workspace/tabs/twin/query/CrossTypeJoinBuilder.tsx
// ══════════════════════════════════════════════════════════════════
// Cross-Type Join Builder — visual query builder for traversing
// instance-level LINKED_TO relationships across ObjectTypes.
//
// "Which Hangars have Fighters with status = maintenance?"
//   → MATCH (a:Object)-[:LINKED_TO]->(b:Object)
//     WHERE a.objectTypeId = $hangar AND b.objectTypeId = $fighter
//     AND b.status = 'maintenance'
//     RETURN a.name AS Hangar, b.name AS Fighter, ...
//
// Non-intrusive: lives as a small panel toggled from the toolbar.
// Generates Cypher that the user can inspect/edit before running.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import css from './CrossTypeJoinBuilder.module.css';

// ── Types ──

interface JoinType {
  id: string;
  name: string;
  instanceCount: number;
  links: JoinLink[];
}

interface JoinLink {
  targetId: string;
  targetName: string;
  linkCount: number;
  linkTypeNames: string;   // "houses(42), manages(8)"
  avgConfidence: number;
}

interface PropertyFilter {
  id: string;
  side: 'source' | 'target';
  property: string;
  op: string;
  value: string;
}

export interface CrossTypeJoinBuilderProps {
  onGenerate: (cypher: string, params: Record<string, string>) => void;
  onClose: () => void;
}

let filterIdCounter = 0;

export default function CrossTypeJoinBuilder({ onGenerate, onClose }: CrossTypeJoinBuilderProps) {
  const [types, setTypes] = useState<JoinType[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [filters, setFilters] = useState<PropertyFilter[]>([]);
  const [direction, setDirection] = useState<'out' | 'any'>('out');
  const [limit, setLimit] = useState('50');

  // ── Fetch join schema on mount ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'join-schema' }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data.types) setTypes(data.types);
      } catch { /* non-fatal */ }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Derived data ──
  const sourceType = useMemo(() => types.find(t => t.id === sourceId), [types, sourceId]);

  // Reachable targets from source (via REAL_LINK)
  const reachableTargets = useMemo(() => {
    if (!sourceType) return [];
    return sourceType.links;
  }, [sourceType]);

  // Also check reverse links (target → source)
  const reverseTargets = useMemo(() => {
    if (!sourceId) return [];
    return types
      .filter(t => t.links.some(l => l.targetId === sourceId))
      .map(t => {
        const link = t.links.find(l => l.targetId === sourceId)!;
        return {
          targetId: t.id,
          targetName: t.name,
          linkCount: link.linkCount,
          linkTypeNames: link.linkTypeNames,
          avgConfidence: link.avgConfidence,
        };
      });
  }, [types, sourceId]);

  // Known links (directed + optionally reverse)
  const knownTargets = useMemo(() => {
    const map = new Map<string, JoinLink>();
    for (const l of reachableTargets) map.set(l.targetId, l);
    if (direction === 'any') {
      for (const l of reverseTargets) {
        if (!map.has(l.targetId)) map.set(l.targetId, l);
      }
    }
    return map;
  }, [reachableTargets, reverseTargets, direction]);

  // All selectable targets: known links first, then remaining types as fallback
  const allTargets = useMemo(() => {
    if (!sourceId) return [];
    const linked = [...knownTargets.values()];
    // Add remaining types that aren't the source and aren't already linked
    const rest = types
      .filter(t => t.id !== sourceId && !knownTargets.has(t.id))
      .map(t => ({
        targetId: t.id,
        targetName: t.name,
        linkCount: 0,
        linkTypeNames: '',
        avgConfidence: 0,
      }));
    return [...linked, ...rest];
  }, [sourceId, knownTargets, types]);

  const selectedLink = useMemo(() => allTargets.find(l => l.targetId === targetId), [allTargets, targetId]);
  const targetType = useMemo(() => types.find(t => t.id === targetId), [types, targetId]);

  // Reset target when source changes
  useEffect(() => { setTargetId(''); setFilters([]); }, [sourceId]);

  // ── Add/remove filters ──
  const addFilter = useCallback((side: 'source' | 'target') => {
    setFilters(prev => [...prev, {
      id: `f${++filterIdCounter}`,
      side,
      property: 'name',
      op: 'CONTAINS',
      value: '',
    }]);
  }, []);

  const removeFilter = useCallback((id: string) => {
    setFilters(prev => prev.filter(f => f.id !== id));
  }, []);

  const updateFilter = useCallback((id: string, patch: Partial<PropertyFilter>) => {
    setFilters(prev => prev.map(f => f.id === id ? { ...f, ...patch } : f));
  }, []);

  // ── Generate Cypher ──
  const generateCypher = useCallback(() => {
    if (!sourceType || !targetType) return;

    const arrow = direction === 'out' ? '-[:LINKED_TO]->' : '-[:LINKED_TO]-';
    const srcAlias = sourceType.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'src';
    const tgtAlias = targetType.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'tgt';

    let cypher = `// Cross-type join: ${sourceType.name} → ${targetType.name}\n`;
    cypher += `MATCH (${srcAlias}:Object)${arrow}(${tgtAlias}:Object)\n`;
    cypher += `WHERE ${srcAlias}.objectTypeId = $sourceTypeId\n`;
    cypher += `  AND ${tgtAlias}.objectTypeId = $targetTypeId\n`;

    const params: Record<string, string> = {
      sourceTypeId: sourceId,
      targetTypeId: targetId,
    };

    // Property filters
    for (const f of filters) {
      if (!f.property.trim()) continue;
      const alias = f.side === 'source' ? srcAlias : tgtAlias;
      const paramKey = `${f.side}_${f.property.replace(/[^a-zA-Z0-9]/g, '')}`;

      if (f.op === 'IS NULL') {
        cypher += `  AND ${alias}.${f.property} IS NULL\n`;
      } else if (f.op === 'IS NOT NULL') {
        cypher += `  AND ${alias}.${f.property} IS NOT NULL\n`;
      } else if (f.op === 'CONTAINS') {
        cypher += `  AND ${alias}.${f.property} CONTAINS $${paramKey}\n`;
        params[paramKey] = f.value;
      } else {
        cypher += `  AND ${alias}.${f.property} ${f.op} $${paramKey}\n`;
        params[paramKey] = f.value;
      }
    }

    cypher += `RETURN ${srcAlias}.name AS ${sourceType.name.replace(/\s/g, '_')},\n`;
    cypher += `       ${tgtAlias}.name AS ${targetType.name.replace(/\s/g, '_')},\n`;
    cypher += `       ${tgtAlias}.degree AS degree\n`;
    cypher += `ORDER BY ${tgtAlias}.degree DESC\n`;
    cypher += `LIMIT ${parseInt(limit) || 50}`;

    onGenerate(cypher, params);
  }, [sourceType, targetType, sourceId, targetId, filters, direction, limit, onGenerate]);

  // ── Render ──
  if (loading) {
    return (
      <div className={css.panel}>
        <div className={css.header}>
          <span className={css.title}>Cross-Type Join</span>
          <button className={css.closeBtn} onClick={onClose}>×</button>
        </div>
        <div className={css.loadingBody}>
          <div className={css.spinner} />
          Loading schema...
        </div>
      </div>
    );
  }

  return (
    <div className={css.panel}>
      {/* Header */}
      <div className={css.header}>
        <svg className={css.titleIcon} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="4" cy="8" r="2.5" /><circle cx="12" cy="8" r="2.5" />
          <path d="M6.5 8h3" />
        </svg>
        <span className={css.title}>Cross-Type Join</span>
        <span className={css.subtitle}>Traverse instance relationships</span>
        <button className={css.closeBtn} onClick={onClose}>×</button>
      </div>

      <div className={css.body}>
        {/* ── Row 1: Source → Target ── */}
        <div className={css.joinRow}>
          {/* Source */}
          <div className={css.typeSelect}>
            <label className={css.label}>Source type</label>
            <select
              className={css.select}
              value={sourceId}
              onChange={e => setSourceId(e.target.value)}
            >
              <option value="">Select type...</option>
              {types.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.instanceCount})
                </option>
              ))}
            </select>
          </div>

          {/* Arrow / direction toggle */}
          <button
            className={css.arrowBtn}
            onClick={() => setDirection(d => d === 'out' ? 'any' : 'out')}
            title={direction === 'out' ? 'Directed (→) — click for bidirectional' : 'Bidirectional (↔) — click for directed'}
          >
            {direction === 'out' ? (
              <svg width="20" height="12" viewBox="0 0 20 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M1 6h16M14 2l4 4-4 4" />
              </svg>
            ) : (
              <svg width="20" height="12" viewBox="0 0 20 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M4 6h12M4 2l-3 4 3 4M16 2l3 4-3 4" />
              </svg>
            )}
          </button>

          {/* Target */}
          <div className={css.typeSelect}>
            <label className={css.label}>Target type</label>
            <select
              className={css.select}
              value={targetId}
              onChange={e => setTargetId(e.target.value)}
              disabled={!sourceId}
            >
              <option value="">
                {!sourceId ? 'Pick source first' : 'Select type...'}
              </option>
              {allTargets.map(l => (
                <option key={l.targetId} value={l.targetId}>
                  {l.targetName}{l.linkCount > 0 ? ` (${l.linkCount} links)` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* ── Link info badge ── */}
        {selectedLink && (
          <div className={css.linkBadge}>
            <span className={css.linkBadgeLabel}>
              {selectedLink.linkCount} instance links
            </span>
            {selectedLink.linkTypeNames && (
              <span className={css.linkBadgeTypes}>
                {selectedLink.linkTypeNames}
              </span>
            )}
          </div>
        )}

        {/* ── Property filters ── */}
        {sourceId && targetId && (
          <div className={css.filtersSection}>
            <div className={css.filtersSectionHeader}>
              <span className={css.label}>Property filters</span>
              <div className={css.filterAddBtns}>
                <button className={css.filterAddBtn} onClick={() => addFilter('source')}>
                  + {sourceType?.name || 'Source'}
                </button>
                <button className={css.filterAddBtn} onClick={() => addFilter('target')}>
                  + {targetType?.name || 'Target'}
                </button>
              </div>
            </div>

            {filters.map(f => (
              <div key={f.id} className={css.filterRow}>
                <span className={`${css.filterSide} ${f.side === 'source' ? css.filterSideSource : css.filterSideTarget}`}>
                  {f.side === 'source' ? sourceType?.name : targetType?.name}
                </span>
                <input
                  className={css.filterProp}
                  value={f.property}
                  onChange={e => updateFilter(f.id, { property: e.target.value })}
                  placeholder="property"
                  spellCheck={false}
                />
                <select
                  className={css.filterOp}
                  value={f.op}
                  onChange={e => updateFilter(f.id, { op: e.target.value })}
                >
                  <option value="=">=</option>
                  <option value="<>">≠</option>
                  <option value=">">{'>'}</option>
                  <option value="<">{'<'}</option>
                  <option value=">=">≥</option>
                  <option value="<=">≤</option>
                  <option value="CONTAINS">contains</option>
                  <option value="IS NULL">is null</option>
                  <option value="IS NOT NULL">not null</option>
                </select>
                {f.op !== 'IS NULL' && f.op !== 'IS NOT NULL' && (
                  <input
                    className={css.filterVal}
                    value={f.value}
                    onChange={e => updateFilter(f.id, { value: e.target.value })}
                    placeholder="value"
                    spellCheck={false}
                  />
                )}
                <button className={css.filterRemove} onClick={() => removeFilter(f.id)}>×</button>
              </div>
            ))}
          </div>
        )}

        {/* ── Limit ── */}
        {sourceId && targetId && (
          <div className={css.limitRow}>
            <label className={css.label}>Limit</label>
            <input
              className={css.limitInput}
              type="number"
              value={limit}
              onChange={e => setLimit(e.target.value)}
              min="1"
              max="1000"
            />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className={css.footer}>
        <button
          className={css.generateBtn}
          onClick={generateCypher}
          disabled={!sourceId || !targetId}
        >
          Generate Cypher
        </button>
      </div>
    </div>
  );
}
