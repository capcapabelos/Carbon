// components/workspace/tabs/modelmanager/objecttype/DatasetPreview.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './objecttype.module.css';
import PaginationFooter, { formatPaginationRange } from '@/components/workspace/shared/PaginationFooter';

// ── Pagination ──
// Camino Z: datasets can hold millions of rows, so we never fetch them all.
// PREVIEW_PAGE_SIZE controls how many rows we pull per page from
// /api/model/schema (which now supports page + pageSize).
const PREVIEW_PAGE_SIZE = 100;

// ── Types ──

interface Column {
  name: string;
  type: string;
}

interface DatasetPreviewProps {
  datasetId: string;
  onError?: () => void;
}

// ── Type badge color ──
function typeBadgeColor(t: string): string {
  const lower = (t || '').toLowerCase();
  if (/int|long|number|decimal|float|double|serial|bigint/.test(lower)) return '#2d72d2';
  if (/bool/.test(lower)) return '#d97706';
  if (/time|date|timestamp/.test(lower)) return '#7c3aed';
  if (/uuid/.test(lower)) return '#059669';
  return 'var(--ws-text-tertiary, #8b949e)';
}

function formatCell(val: any): string {
  if (val == null) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

// ── Component ──

export default function DatasetPreview({ datasetId, onError }: DatasetPreviewProps) {
  const [columns, setColumns] = useState<Column[]>([]);
  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Pagination state ──
  // `page` resets to 0 whenever the dataset id changes (effect below).
  // `loadingPage` is the inline indicator used while navigating between
  // pages — distinct from `loading` which is the initial big spinner.
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // Reset paging when dataset changes
  useEffect(() => { setPage(0); }, [datasetId]);

  const loadPreview = useCallback(async (pageToLoad: number, isInitial: boolean) => {
    if (isInitial) setLoading(true);
    else setLoadingPage(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/model/schema?datasetId=${datasetId}&includeRows=true&page=${pageToLoad}&pageSize=${PREVIEW_PAGE_SIZE}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to load preview');
      }
      const data = await res.json();

      const cols: Column[] = (data.columns || []).map((c: any) => ({
        name: c.name,
        type: c.type || 'text',
      }));

      setColumns(cols);
      setRows(data.rows || []);
      setTotalRows(data.totalRows ?? data.rowCount ?? 0);
      setHasMore(!!data.hasMore);
    } catch (err: any) {
      console.error('[DatasetPreview] Error:', err);
      setError(err.message || 'Failed to load');
      onError?.();
    } finally {
      setLoading(false);
      setLoadingPage(false);
    }
  }, [datasetId, onError]);

  useEffect(() => {
    // First load (or after dataset change) → big spinner. Page navigations
    // keep the previous rows visible and only show the inline indicator.
    const isInitial = page === 0 && rows.length === 0;
    loadPreview(page, isInitial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, page]);

  const handlePrev = useCallback(() => setPage(p => Math.max(0, p - 1)), []);
  const handleNext = useCallback(() => { if (hasMore) setPage(p => p + 1); }, [hasMore]);

  if (loading) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        gap: 8, padding: 32, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13,
      }}>
        <div className={styles.spinner} style={{ width: 16, height: 16, borderWidth: 2 }} />
        Loading preview…
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        padding: 24, textAlign: 'center',
        color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13,
      }}>
        Could not load preview.
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div style={{
        padding: 24, textAlign: 'center',
        color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13,
      }}>
        No data rows available.
      </div>
    );
  }

  // If columns were not returned by API, derive from first row
  const effectiveCols = columns.length > 0
    ? columns
    : Object.keys(rows[0]).map(k => ({ name: k, type: 'text' }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Info bar */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '6px 12px',
        borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
        fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)',
        position: 'sticky', top: 0, zIndex: 3,
        background: 'var(--ws-bg, #fafbfc)',
        flexShrink: 0,
      }}>
        <span>
          {formatPaginationRange(page, PREVIEW_PAGE_SIZE, totalRows, rows.length)}
        </span>
        <span style={{ fontFamily: "'SF Mono','Menlo',monospace" }}>
          {effectiveCols.length} columns
        </span>
      </div>
      <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>

      {/* Table */}
      <table style={{
        width: '100%', borderCollapse: 'collapse', fontSize: 12,
        fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
        tableLayout: 'auto',
      }}>
        <thead>
          <tr>
            <th style={{
              position: 'sticky', top: 25, zIndex: 2, padding: '6px 10px',
              textAlign: 'left', fontWeight: 600, fontSize: 11, whiteSpace: 'nowrap',
              color: 'var(--ws-text-tertiary, #8b949e)',
              background: 'var(--ws-bg, #fafbfc)',
              borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
              width: 36, fontFamily: 'inherit',
            }}>#</th>
            {effectiveCols.map(col => (
              <th key={col.name} style={{
                position: 'sticky', top: 25, zIndex: 2, padding: '6px 10px',
                textAlign: 'left', fontWeight: 600, fontSize: 11, whiteSpace: 'nowrap',
                color: 'var(--ws-text, #24292f)',
                background: 'var(--ws-bg, #fafbfc)',
                borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                fontFamily: 'inherit',
              }}>
                <div>{col.name}</div>
                <div style={{
                  fontWeight: 400, fontSize: 10, marginTop: 1,
                  color: typeBadgeColor(col.type),
                }}>
                  {col.type}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            // Global row number across pages: 1-100 on page 1, 101-200 on page 2, …
            const globalRowNum = page * PREVIEW_PAGE_SIZE + i + 1;
            return (
            <tr key={i} style={{ transition: 'background 0.08s' }}
              onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            >
              <td style={{
                padding: '5px 10px', whiteSpace: 'nowrap',
                borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
                color: 'var(--ws-text-quaternary, #b1bac4)', fontSize: 10,
              }}>{globalRowNum}</td>
              {effectiveCols.map(col => {
                const val = formatCell(row[col.name]);
                const isNull = row[col.name] == null;
                return (
                  <td key={col.name} style={{
                    padding: '5px 10px', whiteSpace: 'nowrap',
                    maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis',
                    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
                    color: isNull
                      ? 'var(--ws-text-quaternary, #b1bac4)'
                      : 'var(--ws-text, #24292f)',
                    fontStyle: isNull ? 'italic' : 'normal',
                  }}>{val}</td>
                );
              })}
            </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <PaginationFooter
        page={page}
        pageSize={PREVIEW_PAGE_SIZE}
        totalRows={totalRows}
        hasMore={hasMore}
        loading={loadingPage}
        onPrev={handlePrev}
        onNext={handleNext}
      />
    </div>
  );
}
