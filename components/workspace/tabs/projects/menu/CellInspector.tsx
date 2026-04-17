// components/workspace/tabs/projects/CellInspector.tsx
/**
 * Cell Inspector — Side panel for viewing cell/row content
 *
 * Two modes:
 *   - Cell mode: shows single cell value with formatting
 *   - Row mode: shows all columns of the row as key-value pairs
 *
 * Features: search filter, wrap lines toggle, copy buttons
 * Inspired by Supabase Studio's "Row N" side panel.
 */

'use client';

import React, { useState, useMemo } from 'react';
import styles from './CellInspector.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CellInspectorData {
  mode: 'cell' | 'row';
  rowIndex: number;
  columnKey?: string;      // only in cell mode
  cellValue?: any;         // only in cell mode
  row: Record<string, any>;
  columns: Array<{ name: string; type: string }>;
}

interface CellInspectorProps {
  data: CellInspectorData;
  onClose: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function formatValue(value: any): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  return String(value);
}

function copyText(text: string, label: string) {
  navigator.clipboard?.writeText(text);
  // We don't import toast here to keep the component lightweight —
  // the visual feedback is the button text change
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function CellInspector({ data, onClose }: CellInspectorProps) {
  const [search, setSearch] = useState('');
  const [wrapLines, setWrapLines] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (text: string, key: string) => {
    copyText(text, key);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  // Filter row entries by search
  const rowEntries = useMemo(() => {
    const { __rowIndex, ...rest } = data.row;
    const entries = Object.entries(rest);
    if (!search.trim()) return entries;
    const q = search.toLowerCase();
    return entries.filter(([key, val]) =>
      key.toLowerCase().includes(q) || formatValue(val).toLowerCase().includes(q)
    );
  }, [data.row, search]);

  const title = data.mode === 'cell'
    ? `Row ${data.rowIndex} › ${data.columnKey}`
    : `Row ${data.rowIndex}`;

  return (
    <div className={styles.ciPanel}>
      {/* ── Header ── */}
      <div className={styles.ciHeader}>
        <span className={styles.ciTitle}>{title}</span>
        <div className={styles.ciHeaderActions}>
          <label className={styles.ciWrapToggle}>
            <span className={styles.ciWrapLabel}>Wrap lines</span>
            <button
              className={`${styles.ciToggleBtn} ${wrapLines ? styles.ciToggleBtnOn : ''}`}
              onClick={() => setWrapLines(!wrapLines)}
            >
              <span className={styles.ciToggleKnob} />
            </button>
          </label>
          <button className={styles.ciCloseBtn} onClick={onClose}>✕</button>
        </div>
      </div>

      {/* ── Search ── */}
      <div className={styles.ciSearch}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.5">
          <circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" />
        </svg>
        <input
          className={styles.ciSearchInput}
          type="text"
          placeholder="Search text..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {search && (
          <button className={styles.ciSearchClear} onClick={() => setSearch('')}>✕</button>
        )}
      </div>

      {/* ── Content ── */}
      <div className={styles.ciContent}>
        {data.mode === 'cell' ? (
          /* ── Cell mode: single value ── */
          <div className={styles.ciCellView}>
            <div className={styles.ciCellHeader}>
              <span className={styles.ciCellColName}>{data.columnKey}</span>
              <button
                className={styles.ciCopyBtn}
                onClick={() => handleCopy(formatValue(data.cellValue), 'cell')}
              >
                {copiedKey === 'cell' ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <pre className={`${styles.ciCellValue} ${wrapLines ? styles.ciWrap : ''}`}>
              {formatValue(data.cellValue)}
            </pre>
          </div>
        ) : (
          /* ── Row mode: all columns ── */
          <div className={styles.ciRowView}>
            {rowEntries.length === 0 ? (
              <div className={styles.ciEmpty}>
                No matching fields
              </div>
            ) : (
              rowEntries.map(([key, val]) => {
                const colDef = data.columns.find(c => c.name === key);
                const formatted = formatValue(val);
                return (
                  <div key={key} className={styles.ciField}>
                    <div className={styles.ciFieldHeader}>
                      <span className={styles.ciFieldName}>{key}</span>
                      {colDef && <span className={styles.ciFieldType}>{colDef.type}</span>}
                      <button
                        className={styles.ciCopyBtn}
                        onClick={() => handleCopy(formatted, key)}
                      >
                        {copiedKey === key ? '✓' : (
                          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <rect x="5" y="5" width="8" height="8" rx="1" /><path d="M3 11V3a1 1 0 011-1h8" />
                          </svg>
                        )}
                      </button>
                    </div>
                    <pre className={`${styles.ciFieldValue} ${wrapLines ? styles.ciWrap : ''}`}>
                      {formatted}
                    </pre>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div className={styles.ciFooter}>
        <button
          className={styles.ciFooterBtn}
          onClick={() => {
            const { __rowIndex, ...rest } = data.row;
            handleCopy(JSON.stringify(rest, null, 2), 'full-row');
          }}
        >
          {copiedKey === 'full-row' ? 'Copied!' : 'Copy full row as JSON'}
        </button>
      </div>
    </div>
  );
}
