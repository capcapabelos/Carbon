// components/workspace/tabs/studio/outputfolder/DataSourceSelector.tsx
/**
 * Data Source Selector — Dataset picker for training data.
 *
 * Picks from the user's real datasets (/api/datasets).
 * Fully autonomous component with inline styles.
 */

'use client';

import React, { useState, useCallback, useEffect, CSSProperties } from 'react';
import { renderDatasetIcon } from '@/lib/icons/dataset';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectedDataSource {
  id: string;
  name: string;
  type: string;
  sourceType: 'dataset';
  count: number;
  meta?: Record<string, any>;
}

interface DataSourceSelectorProps {
  userId: string;
  selected: SelectedDataSource[];
  onSelectionChange: (sources: SelectedDataSource[]) => void;
  /** When true, only one dataset can be selected at a time (ML mode) */
  singleSelect?: boolean;
}

interface DatasetInfo {
  id: string; name: string; display_name: string; service: string;
  row_count: number; column_count: number; status: string; updated_at: string;
}

// ============================================================================
// INLINE STYLES
// ============================================================================

const S: Record<string, CSSProperties> = {
  root: {
    display: 'flex', flexDirection: 'column',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 8,
    background: 'var(--ws-bg-elevated, #1a1c20)', overflow: 'hidden',
  },
  header: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '10px 14px',
    borderBottom: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(0,0,0,0.15)',
  },
  headerLabel: {
    fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.45)',
    textTransform: 'uppercase' as const, letterSpacing: '0.5px',
  },
  headerCount: {
    padding: '1px 7px', fontSize: 10, fontWeight: 600,
    color: '#2D8659', background: 'rgba(45,134,89,0.12)', borderRadius: 8,
  },
  searchBar: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 14px', borderBottom: '1px solid rgba(255,255,255,0.04)',
  },
  searchInput: {
    flex: 1, background: 'none', border: 'none', outline: 'none',
    color: 'var(--ws-text, #e0e0e0)', fontSize: 12.5, fontFamily: 'inherit',
  },
  list: {
    flex: 1, overflowY: 'auto' as const, padding: '4px 0',
    minHeight: 200, maxHeight: 340,
  },
  item: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '10px 14px', cursor: 'pointer',
    transition: 'background 0.08s', borderBottom: '1px solid rgba(255,255,255,0.025)',
  },
  itemActive: {
    background: 'rgba(45,134,89,0.06)',
  },
  check: {
    width: 18, height: 18, borderRadius: 4, flexShrink: 0,
    borderWidth: '1.5px', borderStyle: 'solid', borderColor: 'var(--ws-border-strong, rgba(255,255,255,0.15))',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    transition: 'all 0.12s',
  },
  checkActive: {
    background: '#2D8659', borderColor: '#2D8659',
  },
  itemIcon: {
    flexShrink: 0, display: 'flex', alignItems: 'center',
  },
  itemInfo: {
    flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0,
  },
  itemName: {
    fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text, #e0e0e0)',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
  },
  itemMeta: {
    fontSize: 11, color: 'rgba(255,255,255,0.25)', lineHeight: '1.3',
  },
  loading: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    gap: 10, padding: '48px 16px', fontSize: 12,
    color: 'rgba(255,255,255,0.35)',
  },
  empty: {
    padding: '48px 16px', textAlign: 'center' as const,
    fontSize: 12.5, color: 'rgba(255,255,255,0.25)', lineHeight: '1.6',
  },
  summary: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '10px 14px',
    borderTop: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(45,134,89,0.04)',
  },
  summaryCount: {
    fontSize: 12, fontWeight: 600, color: '#2D8659',
  },
  summaryDetail: {
    flex: 1, fontSize: 11.5, color: 'rgba(255,255,255,0.3)',
  },
  summaryClear: {
    padding: '3px 10px', fontSize: 11, fontFamily: 'inherit', fontWeight: 500,
    color: 'rgba(255,255,255,0.35)', background: 'none',
    border: '1px solid rgba(255,255,255,0.08)', borderRadius: 4,
    cursor: 'pointer',
  },
  spinner: {
    width: 16, height: 16, borderRadius: '50%',
    border: '2px solid rgba(255,255,255,0.06)',
    borderTopColor: '#2D8659',
    animation: 'dss-spin 0.6s linear infinite',
  },
};

const SPINNER_CSS = `@keyframes dss-spin { to { transform: rotate(360deg); } }`;

// ============================================================================
// COMPONENT
// ============================================================================

export default function DataSourceSelector({ userId, selected, onSelectionChange, singleSelect }: DataSourceSelectorProps) {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [search, setSearch] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // ── Fetch datasets ──
  const fetchDatasets = useCallback(async () => {
    if (isLoaded || isLoading) return;
    setIsLoading(true);
    try {
      const r = await fetch(`/api/datasets?userId=${userId}&limit=200`);
      if (r.ok) {
        const d = await r.json();
        setDatasets((d.datasets || []).filter((ds: any) => ds.status !== 'trashed'));
      }
    } catch { /* silent */ }
    finally { setIsLoading(false); setIsLoaded(true); }
  }, [userId, isLoaded, isLoading]);

  useEffect(() => { if (!isLoaded) fetchDatasets(); }, [isLoaded, fetchDatasets]);

  // ── Selection ──
  const toggle = useCallback((item: SelectedDataSource) => {
    const exists = selected.find(s => s.id === item.id);
    if (exists) onSelectionChange(selected.filter(s => s.id !== item.id));
    else onSelectionChange(singleSelect ? [item] : [...selected, item]);
  }, [selected, onSelectionChange, singleSelect]);

  const isSel = (id: string) => selected.some(s => s.id === id);

  const filtered = search
    ? datasets.filter(d => d.name.toLowerCase().includes(search.toLowerCase()) || d.display_name?.toLowerCase().includes(search.toLowerCase()))
    : datasets;

  const totalRows = selected.reduce((sum, s) => sum + s.count, 0);

  return (
    <div style={S.root}>
      <style>{SPINNER_CSS}</style>

      {/* ── Header ── */}
      <div style={S.header}>
        <span style={{ display: 'flex' }}>{renderDatasetIcon(15)}</span>
        <span style={S.headerLabel}>Datasets</span>
        {selected.length > 0 && <span style={S.headerCount}>{selected.length}</span>}
      </div>

      {/* ── Search ── */}
      <div style={S.searchBar}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3 }}>
          <circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" />
        </svg>
        <input style={S.searchInput} placeholder="Search datasets…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {/* ── List ── */}
      <div style={S.list}>
        {isLoading ? (
          <div style={S.loading}><div style={S.spinner} /> Loading datasets…</div>
        ) : filtered.length === 0 ? (
          <div style={S.empty}>
            {search ? `No datasets matching "${search}"` : 'No datasets found. Upload data from the Files tab.'}
          </div>
        ) : filtered.map(ds => {
          const sel = isSel(ds.id);
          const hovered = hoveredId === ds.id;
          return (
            <div
              key={ds.id}
              style={{ ...S.item, ...(sel ? S.itemActive : {}), ...(hovered && !sel ? { background: 'rgba(255,255,255,0.02)' } : {}) }}
              onMouseEnter={() => setHoveredId(ds.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => toggle({
                id: ds.id,
                name: ds.display_name || ds.name,
                type: 'dataset',
                sourceType: 'dataset',
                count: ds.row_count || 0,
                meta: { columns: ds.column_count, service: ds.service },
              })}
            >
              <div style={{ ...S.check, ...(sel ? S.checkActive : {}) }}>
                {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
              </div>
              <div style={S.itemIcon}>{renderDatasetIcon(18)}</div>
              <div style={S.itemInfo}>
                <span style={S.itemName}>{ds.display_name || ds.name}</span>
                <span style={S.itemMeta}>{(ds.row_count || 0).toLocaleString()} rows · {ds.column_count || 0} columns · {ds.service}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Selection summary ── */}
      {selected.length > 0 && (
        <div style={S.summary}>
          <span style={S.summaryCount}>{selected.length} dataset{selected.length > 1 ? 's' : ''}</span>
          <span style={S.summaryDetail}>{totalRows.toLocaleString()} rows total</span>
          <button style={S.summaryClear} onClick={() => onSelectionChange([])}>Clear</button>
        </div>
      )}
    </div>
  );
}
