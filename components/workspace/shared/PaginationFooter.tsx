// components/workspace/shared/PaginationFooter.tsx
//
// Foundry-style row pagination footer used by every dataset preview surface
// in the workspace. Stays elegant and bounded so callers can drop it under
// any table without writing custom controls:
//
//   <PaginationFooter
//     page={page}
//     pageSize={pageSize}
//     totalRows={totalRows}
//     hasMore={hasMore}
//     loading={loadingPage}
//     onPrev={() => setPage(p => Math.max(0, p - 1))}
//     onNext={() => setPage(p => p + 1)}
//   />
//
// The footer renders three zones:
//   • Left:  "Page X of Y" + inline spinner during loads
//   • Right: ‹ Prev / Next › buttons (disabled when at edges or loading)
//
// Styled with inline styles + CSS vars (`--ws-*`) so it inherits dark mode
// from the workspace shell automatically. The spin keyframe is scoped via a
// nested <style> so we never leak global CSS.

'use client';

import React from 'react';

export interface PaginationFooterProps {
  /** 0-indexed current page */
  page: number;
  /** Rows per page (used to compute total pages) */
  pageSize: number;
  /** Total rows in the dataset (used for total page count) */
  totalRows: number;
  /** Whether the API reported more rows after this page */
  hasMore: boolean;
  /** True while a fetch is in flight — disables buttons + shows spinner */
  loading: boolean;
  /** Move one page back. Caller should clamp at 0. */
  onPrev: () => void;
  /** Move one page forward. Caller should respect hasMore. */
  onNext: () => void;
}

export default function PaginationFooter({
  page, pageSize, totalRows, hasMore, loading, onPrev, onNext,
}: PaginationFooterProps) {
  if (totalRows <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const isFirst = page === 0;
  const isLast = !hasMore;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 14px',
        borderTop: '1px solid var(--ws-border-light, #e5e7eb)',
        background: 'var(--ws-bg-elevated, #fff)',
        fontSize: 12,
        color: 'var(--ws-text-secondary, #57606a)',
        flexShrink: 0,
        minHeight: 36,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span>
          Page <strong style={{ color: 'var(--ws-text, #1d1d1f)' }}>{page + 1}</strong> of{' '}
          <strong style={{ color: 'var(--ws-text, #1d1d1f)' }}>{totalPages.toLocaleString()}</strong>
        </span>
        {loading && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ws-text-tertiary, #8b949e)' }}>
            <span
              style={{
                width: 10, height: 10, borderRadius: '50%',
                border: '1.5px solid var(--ws-border, #e5e7eb)',
                borderTopColor: '#2d72d2',
                animation: 'pf-spin 0.7s linear infinite',
                display: 'inline-block',
              }}
            />
            Loading…
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          onClick={onPrev}
          disabled={isFirst || loading}
          aria-label="Previous page"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '5px 10px', borderRadius: 4,
            border: '1px solid var(--ws-border, #e5e7eb)',
            background: 'var(--ws-bg-elevated, #fff)',
            color: isFirst || loading ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)',
            fontSize: 12, fontFamily: 'inherit',
            cursor: isFirst || loading ? 'not-allowed' : 'pointer',
            transition: 'background 0.12s',
          }}
          onMouseEnter={e => { if (!isFirst && !loading) e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'var(--ws-bg-elevated, #fff)'; }}
        >
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M10 12L6 8l4-4" />
          </svg>
          Prev
        </button>
        <button
          onClick={onNext}
          disabled={isLast || loading}
          aria-label="Next page"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '5px 10px', borderRadius: 4,
            border: '1px solid var(--ws-border, #e5e7eb)',
            background: 'var(--ws-bg-elevated, #fff)',
            color: isLast || loading ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)',
            fontSize: 12, fontFamily: 'inherit',
            cursor: isLast || loading ? 'not-allowed' : 'pointer',
            transition: 'background 0.12s',
          }}
          onMouseEnter={e => { if (!isLast && !loading) e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'var(--ws-bg-elevated, #fff)'; }}
        >
          Next
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 4l4 4-4 4" />
          </svg>
        </button>
      </div>
      <style>{`@keyframes pf-spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

/**
 * Helper to format the "Showing X–Y of Z rows" range string used by table
 * headers that want a precise progress indicator. Caller passes the same
 * page/pageSize/totalRows + the count of rows currently in view.
 */
export function formatPaginationRange(page: number, pageSize: number, totalRows: number, currentPageRowCount: number): string {
  if (totalRows <= 0) return '0 rows';
  const start = totalRows === 0 ? 0 : page * pageSize + 1;
  const end = page * pageSize + currentPageRowCount;
  return `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${totalRows.toLocaleString()} rows`;
}
