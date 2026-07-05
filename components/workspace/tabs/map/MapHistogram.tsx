// components/workspace/tabs/map/MapHistogram.tsx
// ═══════════════════════════════════════════════════════════════════
// Histogram tab of the Map left panel (Foundry-style). Aggregates over the
// map's plotted object set: Object types, Link count (a numeric measure
// fetched in one batched call), then one collapsible section per property
// of each type present, with value/count rows + bars and Show more/all.
// Reuses the Object Explorer aggregation engine via ./histogram.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { fmtNum } from '@/components/workspace/tabs/objectexplorer/aggregate';
import type { MapPoint } from './useMapData';
import { buildHistogram, type HistPropDef, type HistSection } from './histogram';
import styles from './map.module.css';

// Property defs cached per object type id (shared across re-opens).
const defsCache = new Map<string, HistPropDef[]>();

const DEFAULT_ROWS = 5;
const MORE_ROWS = 20;

interface Props {
  points: MapPoint[];
}

interface TypeOpt { id: string; name: string }

export default function MapHistogram({ points }: Props) {
  const [defsVersion, setDefsVersion] = useState(0);
  const [linkCounts, setLinkCounts] = useState<Record<string, number>>({});
  const [filterTypeId, setFilterTypeId] = useState<string | null>(null);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openSet, setOpenSet] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState<Record<string, number>>({});
  const sigRef = useRef('');
  const typeMenuRef = useRef<HTMLDivElement>(null);
  const sectionsRef = useRef<HTMLDivElement | null>(null);
  const histNodeRef = useRef<HTMLDivElement | null>(null);

  // Keep the wheel inside the histogram: scroll the section list manually so it
  // never reaches the shell page or the map (zoom). A NON-passive native
  // listener is required — React's onWheel is passive, so preventDefault is
  // ignored there. Mirrors the canvas ColorGroupEditor pattern.
  const handleWheel = useCallback((e: WheelEvent) => {
    const el = sectionsRef.current;
    if (!el) return;
    e.stopPropagation();
    e.preventDefault();
    const factor = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
    el.scrollTop += e.deltaY * factor;
  }, []);
  const setHistRef = useCallback((node: HTMLDivElement | null) => {
    if (histNodeRef.current) histNodeRef.current.removeEventListener('wheel', handleWheel);
    histNodeRef.current = node;
    if (node) node.addEventListener('wheel', handleWheel, { passive: false });
  }, [handleWheel]);

  // Unique object types present (for the "All" filter + defs fetch).
  const typeOpts = useMemo<TypeOpt[]>(() => {
    const m = new Map<string, string>();
    for (const p of points) if (!m.has(p.objectTypeId)) m.set(p.objectTypeId, p.typeName || 'Unknown');
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  }, [points]);

  // Fetch property defs for every type present (cached per id).
  useEffect(() => {
    const missing = typeOpts.map((t) => t.id).filter((id) => !defsCache.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      await Promise.all(missing.map(async (id) => {
        try {
          const res = await fetch(`/api/model?objectTypeId=${id}`);
          if (!res.ok) return;
          const data = await res.json();
          const defs: HistPropDef[] = (data.properties || [])
            .filter((p: any) => p.enabled !== false)
            .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
          defsCache.set(id, defs);
        } catch { /* ignore */ }
      }));
      if (!cancelled) setDefsVersion((v) => v + 1);
    })();
    return () => { cancelled = true; };
  }, [typeOpts]);

  // Per-object link counts for the plotted set (batched, keyed by the id-set).
  const idKey = useMemo(() => points.map((p) => p.id).sort().join(','), [points]);
  useEffect(() => {
    const ids = points.map((p) => p.id);
    if (ids.length === 0) { setLinkCounts({}); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/model/objects/link-counts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ objectIds: ids }),
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setLinkCounts(data.counts || {});
        }
      } catch { /* ignore → counts default to 0 */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey]);

  const defsByType = useMemo(() => {
    const o: Record<string, HistPropDef[]> = {};
    for (const t of typeOpts) o[t.id] = defsCache.get(t.id) || [];
    return o;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeOpts, defsVersion]);

  const filteredPoints = useMemo(
    () => (filterTypeId ? points.filter((p) => p.objectTypeId === filterTypeId) : points),
    [points, filterTypeId]);

  const sections = useMemo(
    () => buildHistogram(filteredPoints, defsByType, linkCounts),
    [filteredPoints, defsByType, linkCounts]);

  // Re-seed open + shown whenever the SET of sections changes (type filter
  // switch, points change, defs finish loading) — each section opens per its
  // defaultOpen and no stale keys linger. Manual toggles persist while the
  // section set is stable (same signature).
  useEffect(() => {
    const sig = sections.map((s) => s.key).join('|');
    if (sig === sigRef.current) return;
    sigRef.current = sig;
    setOpenSet(new Set(sections.filter((s) => s.defaultOpen).map((s) => s.key)));
    setShown({});
  }, [sections]);

  // Drop the type filter if the selected type is no longer present (layer removed).
  useEffect(() => {
    if (filterTypeId && !typeOpts.some((t) => t.id === filterTypeId)) setFilterTypeId(null);
  }, [filterTypeId, typeOpts]);

  const visibleSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sections.filter((s) => s.title.toLowerCase().includes(q)) : sections;
  }, [sections, query]);

  useEffect(() => {
    if (!typeMenuOpen) return;
    const h = (e: MouseEvent) => { if (typeMenuRef.current && !typeMenuRef.current.contains(e.target as Node)) setTypeMenuOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [typeMenuOpen]);

  const toggleSection = (key: string) =>
    setOpenSet((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const filterLabel = filterTypeId ? (typeOpts.find((t) => t.id === filterTypeId)?.name || 'All') : 'All';

  return (
    <div className={styles.hist} ref={setHistRef}>
      {/* Top bar: filter · type · settings */}
      <div className={styles.histTopBar}>
        <div className={styles.histFilter}>
          {renderIconByName('search', 13)}
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter histogram…" spellCheck={false} />
        </div>
        <div className={styles.histTypeWrap} ref={typeMenuRef}>
          <button type="button" className={styles.histTypeBtn} onClick={() => setTypeMenuOpen((o) => !o)}>
            <span>{filterLabel}</span>
            <ChevronDown />
          </button>
          {typeMenuOpen && (
            <div className={styles.histTypeMenu}>
              <button type="button" className={`${styles.histTypeItem} ${!filterTypeId ? styles.histTypeItemActive : ''}`} onClick={() => { setFilterTypeId(null); setTypeMenuOpen(false); }}>All</button>
              {typeOpts.map((t) => (
                <button key={t.id} type="button" className={`${styles.histTypeItem} ${filterTypeId === t.id ? styles.histTypeItemActive : ''}`} onClick={() => { setFilterTypeId(t.id); setTypeMenuOpen(false); }}>{t.name}</button>
              ))}
            </div>
          )}
        </div>
        <button type="button" className={styles.histGear} title="Histogram settings" aria-label="Histogram settings">
          {renderIconByName('cog', 14)}
        </button>
      </div>

      {/* Sections */}
      <div className={styles.histSections} ref={sectionsRef}>
        {visibleSections.map((s) => (
          <SectionView
            key={s.key}
            s={s}
            open={openSet.has(s.key)}
            shown={shown[s.key] ?? DEFAULT_ROWS}
            onToggle={() => toggleSection(s.key)}
            onShowMore={() => setShown((p) => ({ ...p, [s.key]: Math.min((p[s.key] ?? DEFAULT_ROWS) + MORE_ROWS, s.rows.length) }))}
            onShowAll={() => setShown((p) => ({ ...p, [s.key]: s.rows.length }))}
          />
        ))}
        {visibleSections.length === 0 && <div className={styles.tabPlaceholder}>No matching histograms</div>}
      </div>
    </div>
  );
}

function SectionView({ s, open, shown, onToggle, onShowMore, onShowAll }: {
  s: HistSection; open: boolean; shown: number; onToggle: () => void; onShowMore: () => void; onShowAll: () => void;
}) {
  const max = useMemo(() => Math.max(1, ...s.rows.map((r) => r.count)), [s.rows]);
  const rows = s.rows.slice(0, shown);
  const hasMore = s.rows.length > shown;
  const stats = statLine(s);

  return (
    <div className={styles.histSection}>
      <button type="button" className={styles.histSecHeader} onClick={onToggle}>
        <span className={`${styles.histChevron} ${open ? styles.histChevronOpen : ''}`}><ChevronRight /></span>
        <span className={styles.histSecTitle}>{s.title}</span>
        {s.info && <span className={styles.histInfo} title="Number of links per object">{renderIconByName('info-sign', 11)}</span>}
        {stats && <span className={styles.histSecStats}>{stats}</span>}
        <span className={styles.histSecMenu} aria-hidden>···</span>
      </button>

      {open && (
        <div className={styles.histSecBody}>
          <div className={styles.histColRow}>
            <span className={styles.histColValue}>VALUE</span>
            <span className={styles.histColCount}>COUNT <span className={styles.histColArrow}>▾</span></span>
            <span className={styles.histColNoBin}>{(s.numeric || s.isDate) && s.noBinning ? 'NO BINNING' : ''}</span>
          </div>
          {rows.map((r, i) => {
            const pct = Math.max(2, Math.round((r.count / max) * 100));
            return (
              <div key={`${r.label}-${i}`} className={styles.histRow}>
                <span className={styles.histRowLabel} title={r.label}>{r.label || '—'}</span>
                <span className={styles.histRowCount}>
                  <span className={styles.histRowCountSel}>{fmtNum(r.count)}</span>
                  <span className={styles.histRowCountTot}> / {fmtNum(r.count)}</span>
                </span>
                <span className={styles.histBarTrack}><span className={styles.histBar} style={{ width: `${pct}%` }} /></span>
              </div>
            );
          })}
          {s.rows.length === 0 && <div className={styles.histEmptyRow}>No values</div>}
          {(hasMore || shown > DEFAULT_ROWS) && (
            <div className={styles.histFooter}>
              <span className={styles.histFooterLinks}>
                {hasMore && <button type="button" onClick={onShowMore}>Show more</button>}
                {hasMore && <button type="button" onClick={onShowAll}>Show all</button>}
                {!hasMore && shown > DEFAULT_ROWS && <button type="button" onClick={() => onShowAll()} style={{ visibility: 'hidden' }}>·</button>}
              </span>
              <span className={styles.histFooterCount}>{rows.length} of {fmtNum(s.rows.length)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function statLine(s: HistSection): string {
  if (s.kind === 'object-type') return '';
  const parts = [`n ${fmtNum(s.n)}`];
  if (s.numeric) parts.push(`sum ${fmtNum(s.sum ?? 0)}`, `avg ${fmtNum(s.avg ?? 0)}`);
  else parts.push(`uniq ${fmtNum(s.uniq)}`);
  return parts.join(', ');
}

function ChevronDown() {
  return <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6.5l4 4 4-4" /></svg>;
}
function ChevronRight() {
  return <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>;
}
