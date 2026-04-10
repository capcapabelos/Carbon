// components/sources/explore/actions/SchemaTableView.tsx
// Palantir Foundry — Schema-applied table view with typed columns, row numbers, search

'use client';

import React, { useState, useMemo } from 'react';
import styles from './actions.module.css';
import { formatPaginationRange } from '@/components/workspace/shared/PaginationFooter';

// ============================================================================
// TYPES
// ============================================================================

type ColumnType = 'string' | 'integer' | 'number' | 'datetime' | 'boolean';

interface Column {
  name: string;
  type: ColumnType;
}

interface SchemaTableViewProps {
  fileName: string;
  rawContent: string;
  /** If provided, used instead of parsing rawContent */
  columns?: Column[];
  rows?: Record<string, any>[];
  /**
   * Optional pagination metadata. When supplied, the header shows the precise
   * range ("Showing 1–100 of 23,456 rows") and a footer renders elegant
   * Prev / Next controls. When omitted, the legacy "Showing N rows" header is
   * preserved and no footer is rendered — backwards compatible.
   */
  pagination?: {
    page: number;          // 0-indexed
    pageSize: number;
    totalRows: number;
    hasMore: boolean;
    loading: boolean;
    onPrev: () => void;
    onNext: () => void;
  };
}

// ============================================================================
// TYPE ICONS (matching Foundry's »» and ⊙ indicators)
// ============================================================================

function TypeIcon({ type }: { type: ColumnType }) {
  const cls = `${styles.stColType} ${styles[`stColType${type.charAt(0).toUpperCase() + type.slice(1)}`] || ''}`;
  const icons: Record<ColumnType, string> = {
    string: '»»',
    integer: '»»',
    number: '»»',
    datetime: '⊙',
    boolean: '◉',
  };
  return (
    <span className={cls}>
      <span className={styles.stColTypeIcon}>{icons[type]}</span>
      {type}
    </span>
  );
}

// ============================================================================
// DATA PARSER
// ============================================================================

function inferType(values: string[]): ColumnType {
  const samples = values.filter(v => v !== '' && v !== 'null' && v !== 'undefined').slice(0, 20);
  if (samples.length === 0) return 'string';

  const allBool = samples.every(v => v === 'true' || v === 'false');
  if (allBool) return 'boolean';

  const allInt = samples.every(v => /^-?\d+$/.test(v));
  if (allInt) return 'integer';

  const allNum = samples.every(v => /^-?\d+(\.\d+)?$/.test(v));
  if (allNum) return 'number';

  // ISO dates or datetime patterns
  const allDate = samples.every(v =>
    /^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{2}\/\d{2}\/\d{4}/.test(v)
  );
  if (allDate) return 'datetime';

  return 'string';
}

/**
 * Parse the raw_content from data_signals into columns + rows.
 *
 * Handles multiple formats:
 * 1. CSV/TSV text (comma or tab separated)
 * 2. Markdown table profiles from DB workers (## Sample Data / ## Most Recent Data)
 * 3. JSON arrays
 */
function parseContent(raw: string): { columns: Column[]; rows: Record<string, any>[] } {
  const trimmed = raw.trim();

  // ── Try JSON array ──
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === 'object') {
        const colNames = [...new Set(arr.flatMap(r => Object.keys(r)))];
        const columns = colNames.map(name => ({
          name,
          type: inferType(arr.map(r => String(r[name] ?? ''))),
        }));
        return { columns, rows: arr };
      }
    } catch { /* not JSON */ }
  }

  // ── Try CSV/TSV ──
  const lines = trimmed.split('\n').filter(l => l.trim());
  if (lines.length >= 2) {
    // Detect delimiter
    const firstLine = lines[0];
    const commaCount = (firstLine.match(/,/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;
    const delimiter = tabCount > commaCount ? '\t' : ',';

    const headerFields = firstLine.split(delimiter).map(h => h.trim().replace(/^"|"$/g, ''));

    // Check if this looks like a real CSV header (not markdown)
    const looksLikeCSV = headerFields.length >= 2 &&
      headerFields.every(h => /^[a-zA-Z_][\w\s.-]*$/.test(h)) &&
      !firstLine.startsWith('#') && !firstLine.startsWith('*');

    if (looksLikeCSV) {
      const dataLines = lines.slice(1);
      const rows: Record<string, any>[] = [];

      for (const line of dataLines) {
        if (!line.trim() || line.startsWith('#') || line.startsWith('*')) continue;
        const fields = line.split(delimiter).map(f => f.trim().replace(/^"|"$/g, ''));
        const row: Record<string, any> = {};
        headerFields.forEach((h, i) => {
          row[h] = fields[i] ?? '';
        });
        rows.push(row);
      }

      if (rows.length > 0) {
        const columns = headerFields.map(name => ({
          name,
          type: inferType(rows.map(r => String(r[name] ?? ''))),
        }));
        return { columns, rows };
      }
    }
  }

  // ── Try Markdown table profile (from base-polling-worker) ──
  // Looks for ## Sample Data or ## Most Recent Data sections
  const rowSections = [
    ...extractMarkdownRows(raw, '## Most Recent Data'),
    ...extractMarkdownRows(raw, '## Sample Data'),
  ];

  if (rowSections.length > 0) {
    const allKeys = [...new Set(rowSections.flatMap(r => Object.keys(r)))];
    const columns = allKeys.map(name => ({
      name,
      type: inferType(rowSections.map(r => String(r[name] ?? ''))),
    }));
    return { columns, rows: rowSections };
  }

  // ── Fallback: treat each line as a single-column row ──
  return {
    columns: [{ name: 'content', type: 'string' as ColumnType }],
    rows: lines.slice(0, 500).map(l => ({ content: l })),
  };
}

/**
 * Extract rows from markdown sections like:
 * ## Most Recent Data (100 rows)
 * **Row 1:**
 * - id: 1
 * - name: Alice
 */
function extractMarkdownRows(raw: string, sectionHeader: string): Record<string, any>[] {
  const idx = raw.indexOf(sectionHeader);
  if (idx === -1) return [];

  // Find the section content (until next ## or end)
  const rest = raw.substring(idx);
  const nextSection = rest.indexOf('\n## ', 10);
  const section = nextSection >= 0 ? rest.substring(0, nextSection) : rest;

  const rows: Record<string, any>[] = [];
  let currentRow: Record<string, any> | null = null;

  for (const line of section.split('\n')) {
    const trimLine = line.trim();

    // Row header: **Row N:**
    if (/^\*\*Row \d+:\*\*$/.test(trimLine)) {
      if (currentRow && Object.keys(currentRow).length > 0) {
        rows.push(currentRow);
      }
      currentRow = {};
      continue;
    }

    // Key-value: - key: value
    if (currentRow !== null && trimLine.startsWith('- ')) {
      const colonIdx = trimLine.indexOf(':', 2);
      if (colonIdx > 2) {
        const key = trimLine.substring(2, colonIdx).trim();
        const value = trimLine.substring(colonIdx + 1).trim();
        currentRow[key] = value;
      }
    }
  }

  // Push last row
  if (currentRow && Object.keys(currentRow).length > 0) {
    rows.push(currentRow);
  }

  return rows;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function SchemaTableView({
  fileName,
  rawContent,
  columns: propColumns,
  rows: propRows,
  pagination,
}: SchemaTableViewProps) {
  const [selectedRow, setSelectedRow] = useState<number | null>(null);

  // Parse data
  const { columns, rows } = useMemo(() => {
    if (propColumns && propRows) {
      return { columns: propColumns, rows: propRows };
    }
    return parseContent(rawContent);
  }, [rawContent, propColumns, propRows]);

  const visibleColumns = columns;

  return (
    <div className={styles.stContainer}>
      {/* Header bar */}
      <div className={styles.stHeader}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5">
          <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
          <path d="M10 2v3h3" />
        </svg>
        <span className={styles.stHeaderName}>{fileName}</span>

        <span style={{ marginLeft: 12, fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
          {pagination
            ? formatPaginationRange(pagination.page, pagination.pageSize, pagination.totalRows, rows.length)
            : `Showing ${rows.length} rows`}
          {' · '}{columns.length} columns
        </span>

        {pagination && (() => {
          const totalPages = Math.max(1, Math.ceil(pagination.totalRows / pagination.pageSize));
          const isFirst = pagination.page === 0;
          const isLast = !pagination.hasMore;
          const navBtn: React.CSSProperties = {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 22, height: 22, padding: 0, borderRadius: 3,
            border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
            color: 'var(--ws-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
          };
          const navBtnDisabled: React.CSSProperties = {
            ...navBtn, color: 'var(--ws-text-quaternary)', cursor: 'not-allowed',
          };
          return (
            <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
              <span>Page <strong style={{ color: 'var(--ws-text-secondary)' }}>{pagination.page + 1}</strong> of <strong style={{ color: 'var(--ws-text-secondary)' }}>{totalPages.toLocaleString()}</strong></span>
              <button
                onClick={pagination.onPrev}
                disabled={isFirst || pagination.loading}
                aria-label="Previous page"
                style={isFirst || pagination.loading ? navBtnDisabled : navBtn}
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
              </button>
              <button
                onClick={pagination.onNext}
                disabled={isLast || pagination.loading}
                aria-label="Next page"
                style={isLast || pagination.loading ? navBtnDisabled : navBtn}
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            </span>
          );
        })()}
      </div>

      {/* Table */}
      <div className={styles.stTableWrap}>
        {rows.length === 0 ? (
          <div className={styles.dsEmptyState}>
            <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="6" y="6" width="36" height="36" rx="4" />
              <path d="M6 18h36M6 30h36M18 6v36M30 6v36" />
            </svg>
            <div className={styles.dsEmptyTitle}>No data to display</div>
            <div className={styles.dsEmptyDesc}>
              Run a sync to populate this dataset with data from the source.
            </div>
          </div>
        ) : (
          <table className={styles.stTable}>
            <thead>
              <tr>
                <th className={styles.stRowNumHeader}>
                  <div className={styles.stColHeaderInner} />
                </th>
                {visibleColumns.map(col => (
                  <th key={col.name} className={styles.stColHeader} style={{ minWidth: 140 }}>
                    <div className={styles.stColHeaderInner}>
                      <span className={styles.stColName} title={col.name}>{col.name}</span>
                      <TypeIcon type={col.type} />
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIdx) => {
                // When paginating, show the GLOBAL row index (e.g. 101–200 on page 2)
                // so the user always knows where they are in the dataset.
                const globalRowNum = pagination
                  ? pagination.page * pagination.pageSize + rowIdx + 1
                  : rowIdx + 1;
                return (
                <tr
                  key={rowIdx}
                  className={`${styles.stRow} ${selectedRow === rowIdx ? styles.stRowSelected : ''}`}
                  onClick={() => setSelectedRow(rowIdx === selectedRow ? null : rowIdx)}
                >
                  <td className={styles.stRowNumCell}>{globalRowNum}</td>
                  {visibleColumns.map(col => {
                    const val = row[col.name];
                    const display = val == null || val === '' || val === 'null'
                      ? null
                      : String(val);
                    return (
                      <td
                        key={col.name}
                        className={`${styles.stCell} ${display === null ? styles.stCellNull : ''}`}
                        title={display || undefined}
                      >
                        {display ?? 'null'}
                      </td>
                    );
                  })}
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

    </div>
  );
}