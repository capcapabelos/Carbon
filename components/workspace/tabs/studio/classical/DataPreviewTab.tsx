// components/workspace/tabs/studio/classical/DataPreviewTab.tsx
/**
 * Data Preview tab for Classical ML runs.
 * Shows the actual dataset in a scrollable table with column stats.
 *
 * Camino Z: paginated server-side via /api/datasets?page=N&pageSize=N. Each
 * page navigation refetches just the rows for the requested page — datasets
 * with millions of rows stay snappy.
 */

'use client';

import React, { useState, useEffect, useCallback, CSSProperties } from 'react';
import PaginationFooter, { formatPaginationRange } from '@/components/workspace/shared/PaginationFooter';

const PREVIEW_PAGE_SIZE = 100;

interface DataPreviewTabProps {
  userId: string;
  metadata: any;
}

interface DatasetRow {
  [key: string]: any;
}

// ── Styles ──

const tableOuter: CSSProperties = {
  flex: 1, minHeight: 0, position: 'relative',
  borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
  borderRadius: 8, overflow: 'hidden',
};

const tableScroll: CSSProperties = {
  position: 'absolute', inset: 0,
  overflowX: 'auto', overflowY: 'auto',
};

const th: CSSProperties = {
  padding: '8px 14px', fontSize: 11, fontWeight: 700,
  textTransform: 'uppercase' as const, letterSpacing: '0.4px',
  color: 'var(--ws-text-tertiary, #9ca3af)',
  background: 'var(--ws-bg-elevated, #f3f4f6)',
  borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)',
  position: 'sticky' as const, top: 0, zIndex: 1,
  whiteSpace: 'nowrap' as const, textAlign: 'left' as const,
};

const td: CSSProperties = {
  padding: '7px 14px', fontSize: 12.5,
  color: 'var(--ws-text, #1f2937)',
  borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)',
  maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis',
  whiteSpace: 'nowrap' as const,
};

const empty: CSSProperties = {
  padding: '60px 20px', textAlign: 'center' as const,
  color: 'var(--ws-text-tertiary, #9ca3af)', fontSize: 13,
};

const loading: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  gap: 10, padding: '60px 20px', fontSize: 13,
  color: 'var(--ws-text-tertiary, #9ca3af)',
};

const statsBar: CSSProperties = {
  display: 'flex', gap: 16, flexWrap: 'wrap' as const,
  padding: '12px 0', fontSize: 12,
  color: 'var(--ws-text-tertiary, #9ca3af)',
};

const targetBadge: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4,
  padding: '1px 8px', borderRadius: 10, fontSize: 10, fontWeight: 600,
  background: 'rgba(139,92,246,0.1)', color: '#8B5CF6',
  marginLeft: 6,
};

const CSS = `
@keyframes dpSpin { to { transform: rotate(360deg); } }
.dp-spinner {
  width: 16px; height: 16px; border-radius: 50%;
  border: 2px solid var(--ws-border, #e5e7eb);
  border-top-color: #8B5CF6;
  animation: dpSpin 0.6s linear infinite;
}
`;

// ── Component ──

export default function DataPreviewTab({ userId, metadata }: DataPreviewTabProps) {
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Pagination state ──
  // `page` resets to 0 whenever the data source changes (effect below).
  // `loadingPage` is the inline indicator used while navigating between pages
  // — distinct from `isLoading` which is the initial big spinner.
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const dataSource = (metadata.data_sources || [])[0];
  const config = metadata.config || {};
  const targetCol = config.target_column || '';
  const timeCol = config.time_column || '';

  // Reset paging when the data source changes
  useEffect(() => { setPage(0); }, [dataSource?.id]);

  const fetchPreview = useCallback(async (pageToLoad: number, isInitial: boolean) => {
    if (!dataSource?.id) return;
    if (isInitial) setIsLoading(true);
    else setLoadingPage(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/datasets?datasetId=${dataSource.id}&userId=${userId}&rows=true&page=${pageToLoad}&pageSize=${PREVIEW_PAGE_SIZE}`
      );
      if (!res.ok) throw new Error('Failed to load data');
      const data = await res.json();
      const dataset = data.dataset;
      if (!dataset) throw new Error('Dataset not found');

      // dataset_rows have { row_index, data, created_at } where data is the JSON object
      const rawRows = data.rows || [];
      const flatRows = rawRows.map((r: any) => r.data || r);
      setRows(flatRows);
      setTotalRows(data.totalRows ?? dataset.row_count ?? flatRows.length);
      setHasMore(!!data.hasMore);

      // Extract columns from schema or first row
      if (dataset.schema && Array.isArray(dataset.schema) && dataset.schema.length > 0) {
        setColumns(dataset.schema.map((col: any) => col.name || col.column_name || String(col)).filter(Boolean));
      } else if (flatRows.length > 0) {
        setColumns(Object.keys(flatRows[0]));
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load');
    } finally {
      setIsLoading(false);
      setLoadingPage(false);
    }
  }, [dataSource?.id, userId]);

  useEffect(() => {
    // First load (or after data source change) → big spinner. Page navigations
    // keep the previous rows visible and only show the inline indicator.
    const isInitial = page === 0 && rows.length === 0;
    fetchPreview(page, isInitial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource?.id, page]);

  const handlePrev = useCallback(() => setPage(p => Math.max(0, p - 1)), []);
  const handleNext = useCallback(() => { if (hasMore) setPage(p => p + 1); }, [hasMore]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '16px 24px 0' }}>
      <style>{CSS}</style>

      {/* Stats bar */}
      <div style={statsBar}>
        <span><strong>{totalRows.toLocaleString()}</strong> rows</span>
        <span><strong>{columns.length}</strong> columns</span>
        {targetCol && <span>Target: <strong>{targetCol}</strong></span>}
        {timeCol && <span>Time: <strong>{timeCol}</strong></span>}
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11, opacity: 0.5 }}>
          {totalRows > 0
            ? formatPaginationRange(page, PREVIEW_PAGE_SIZE, totalRows, rows.length)
            : 'No data'}
        </span>
      </div>

      {/* Data Profile (if available from training) */}
      {metadata.data_profile && (
        <DataProfileSection profile={metadata.data_profile} />
      )}

      {/* Table — fills remaining space with independent h/v scroll */}
      {isLoading ? (
        <div style={loading}><div className="dp-spinner" /> Loading data…</div>
      ) : error ? (
        <div style={empty}>{error}</div>
      ) : rows.length === 0 ? (
        <div style={empty}>No data available. Select a dataset in the training wizard.</div>
      ) : (
        <div style={tableOuter}>
          <div style={tableScroll}>
            <table style={{ borderCollapse: 'separate' as const, borderSpacing: 0, minWidth: 'max-content', width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ ...th, width: 50, textAlign: 'center' as const, position: 'sticky', left: 0, zIndex: 2, background: 'var(--ws-bg-elevated, #f3f4f6)' }}>#</th>
                  {columns.map(col => (
                    <th key={col} style={{ ...th, minWidth: 120 }}>
                      {col}
                      {col === targetCol && <span style={targetBadge}>TARGET</span>}
                      {col === timeCol && <span style={{ ...targetBadge, background: 'rgba(245,158,11,0.1)', color: '#f59e0b' }}>TIME</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  // Global row number across pages — 1-100 on page 1, 101-200 on page 2, …
                  const globalRowNum = page * PREVIEW_PAGE_SIZE + i + 1;
                  return (
                  <tr key={i} style={{ background: i % 2 === 0 ? 'transparent' : 'var(--ws-bg-subtle, rgba(0,0,0,0.015))' }}>
                    <td style={{ ...td, textAlign: 'center' as const, color: 'var(--ws-text-quaternary, #d1d5db)', fontSize: 11, position: 'sticky', left: 0, background: i % 2 === 0 ? 'var(--ws-bg-elevated, #f9fafb)' : 'var(--ws-bg-subtle, #f3f4f6)' }}>{globalRowNum}</td>
                    {columns.map(col => (
                      <td key={col} style={{ ...td, ...(col === targetCol ? { fontWeight: 600, color: '#8B5CF6' } : {}) }}>
                        {row[col] === null || row[col] === undefined ? <span style={{ opacity: 0.25 }}>null</span> : String(row[col])}
                      </td>
                    ))}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Camino Z: pagination footer (only when we have data) */}
      {!isLoading && !error && totalRows > 0 && (
        <PaginationFooter
          page={page}
          pageSize={PREVIEW_PAGE_SIZE}
          totalRows={totalRows}
          hasMore={hasMore}
          loading={loadingPage}
          onPrev={handlePrev}
          onNext={handleNext}
        />
      )}
    </div>
  );
}

// ── Data Profile Section ──

function DataProfileSection({ profile }: { profile: any }) {
  const [expanded, setExpanded] = useState(false);

  const recommendations = profile.recommendations || [];
  const columns = profile.columns || [];

  return (
    <div style={{
      marginBottom: 12, borderRadius: 8, overflow: 'hidden',
      borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--ws-border, #e5e7eb)',
      background: 'var(--ws-bg-elevated, #f3f4f6)',
    }}>
      <button
        onClick={() => setExpanded(!expanded)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 16px', background: 'none', cursor: 'pointer',
          borderWidth: 0, borderStyle: 'none', borderColor: 'transparent',
          fontFamily: 'inherit', fontSize: 12, fontWeight: 600,
          color: 'var(--ws-text-secondary, #6b7280)',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" style={{ transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}>
          <path d="M3 1l5 4-5 4V1z" />
        </svg>
        Data Profile
        <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--ws-text-tertiary, #9ca3af)' }}>
          {columns.length} columns · {profile.rowCount} rows
        </span>
        {recommendations.filter((r: any) => r.type === 'warning').length > 0 && (
          <span style={{ marginLeft: 'auto', padding: '1px 8px', borderRadius: 10, fontSize: 10, fontWeight: 600, background: 'rgba(245,158,11,0.1)', color: '#f59e0b' }}>
            {recommendations.filter((r: any) => r.type === 'warning').length} warnings
          </span>
        )}
      </button>

      {expanded && (
        <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Recommendations */}
          {recommendations.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {recommendations.map((r: any, i: number) => (
                <div key={i} style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '6px 10px', borderRadius: 6, fontSize: 12,
                  background: r.type === 'warning' ? 'rgba(245,158,11,0.06)' : r.type === 'suggestion' ? 'rgba(139,92,246,0.06)' : 'rgba(59,130,246,0.06)',
                  color: r.type === 'warning' ? '#f59e0b' : r.type === 'suggestion' ? '#8B5CF6' : '#3b82f6',
                }}>
                  {r.type === 'warning' ? '⚠' : r.type === 'suggestion' ? '💡' : 'ℹ'}
                  <span>{r.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Column stats table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
              <thead>
                <tr>
                  {['Column', 'Type', 'Nulls', 'Unique', 'Min', 'Max', 'Mean', 'Std'].map(h => (
                    <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--ws-text-quaternary, #d1d5db)', textTransform: 'uppercase' as const, letterSpacing: '0.3px', borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {columns.map((col: any, i: number) => (
                  <tr key={i} style={{ borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: 'var(--ws-border, #e5e7eb)' }}>
                    <td style={{ padding: '5px 10px', fontWeight: 500, color: 'var(--ws-text, #1f2937)' }}>{col.name}</td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)' }}>{col.type}</td>
                    <td style={{ padding: '5px 10px', color: col.nullRate > 0.15 ? '#f59e0b' : 'var(--ws-text-tertiary, #9ca3af)' }}>
                      {col.nullCount > 0 ? `${col.nullCount} (${(col.nullRate * 100).toFixed(0)}%)` : '0'}
                    </td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)' }}>{col.cardinality}</td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)', fontFamily: "'SF Mono', monospace" }}>
                      {col.min !== undefined ? col.min.toFixed(1) : '—'}
                    </td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)', fontFamily: "'SF Mono', monospace" }}>
                      {col.max !== undefined ? col.max.toFixed(1) : '—'}
                    </td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)', fontFamily: "'SF Mono', monospace" }}>
                      {col.mean !== undefined ? col.mean.toFixed(2) : '—'}
                    </td>
                    <td style={{ padding: '5px 10px', color: 'var(--ws-text-tertiary, #9ca3af)', fontFamily: "'SF Mono', monospace" }}>
                      {col.stddev !== undefined ? col.stddev.toFixed(2) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
