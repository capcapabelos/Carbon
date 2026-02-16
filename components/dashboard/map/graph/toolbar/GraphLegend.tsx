// ============================================================================
// components/dashboard/map/graph/toolbar/GraphLegend.tsx
// Floating legend / color table — entity type visualization
// ============================================================================
//
// ANATOMY (matches Palantir's legend panel):
//
//   ┌──────────────────────────────────────┐
//   │ Legend                    [−] [×]    │
//   ├──────────────────────────────────────┤
//   │ ■ Upload Dataset    (49)  ■ Pipeline (25)   │
//   │ ■ Java Transform    (13)  ■ Python   (110)  │
//   │ ■ Data Extract       (6)  ■ View      (4)   │
//   │ ■ Transform Ext      (3)  ■ Restrict  (24)  │
//   │ ■ Data Source         (6)  ■ Object    (28)  │
//   │ ■ Network Policy    (10)                      │
//   ├──────────────────────────────────────┤
//   │ Show All  │  Hide All  │  10 types   │
//   └──────────────────────────────────────┘
//
// ============================================================================

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import styles from './Graphtoolbar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface LegendType {
  id: string;
  name: string;
  color: string;
  icon: string;
  count: number;
  visible: boolean;
}

export interface GraphLegendProps {
  /** Type entries to display */
  types: LegendType[];
  /** Currently active type filter (null = show all) */
  activeFilter: string | null;
  /** Callback when a type is clicked (filter toggle) */
  onFilterType: (typeId: string | null) => void;
  /** Callback when a type's visibility is toggled */
  onToggleTypeVisibility: (typeId: string) => void;
  /** Callback when a type's color is changed */
  onChangeTypeColor?: (typeId: string, color: string) => void;
  /** Show/hide all */
  onShowAll: () => void;
  onHideAll: () => void;
  /** Panel visibility */
  visible: boolean;
  onClose: () => void;
  /** Minimized (just header) */
  minimized: boolean;
  onToggleMinimize: () => void;
  /** Dark mode */
  darkMode: boolean;
  /** Total entity count */
  totalEntities: number;
}

// ============================================================================
// COLOR PALETTE (for quick color picker)
// ============================================================================

const QUICK_COLORS = [
  '#4FC3F7', '#66BB6A', '#FFA726', '#AB47BC', '#EC407A',
  '#26A69A', '#5C6BC0', '#8D6E63', '#78909C', '#FF7043',
  '#9CCC65', '#7E57C2', '#29B6F6', '#FDD835', '#EF5350',
];

// ============================================================================
// COMPONENT
// ============================================================================

export function GraphLegend({
  types, activeFilter, onFilterType,
  onToggleTypeVisibility, onChangeTypeColor,
  onShowAll, onHideAll,
  visible, onClose, minimized, onToggleMinimize,
  darkMode, totalEntities,
}: GraphLegendProps) {

  const [colorPickerOpen, setColorPickerOpen] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState('');

  const filteredTypes = useMemo(() => {
    if (!searchFilter) return types;
    const q = searchFilter.toLowerCase();
    return types.filter(t => t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q));
  }, [types, searchFilter]);

  const visibleCount = types.filter(t => t.visible).length;
  const hiddenCount = types.length - visibleCount;

  const handleSwatchClick = useCallback((typeId: string, e: React.MouseEvent) => {
    if (e.shiftKey && onChangeTypeColor) {
      // Shift+click opens color picker
      setColorPickerOpen(colorPickerOpen === typeId ? null : typeId);
    } else {
      // Normal click = filter
      onFilterType(activeFilter === typeId ? null : typeId);
    }
  }, [activeFilter, onFilterType, onChangeTypeColor, colorPickerOpen]);

  if (!visible) return null;

  return (
    <div className={`${styles.legend} ${darkMode ? styles.dark : styles.light} ${minimized ? styles.legendMinimized : ''}`}>

      {/* ═══ HEADER ═══ */}
      <div className={styles.legendHeader}>
        <span className={styles.legendTitle}>Legend</span>
        <span className={styles.legendCount}>{types.length} types · {totalEntities.toLocaleString()}</span>
        <div className={styles.legendActions}>
          <button
            className={styles.legendActionBtn}
            onClick={onToggleMinimize}
            title={minimized ? 'Expand' : 'Minimize'}
          >
            {minimized ? '□' : '−'}
          </button>
          <button
            className={styles.legendActionBtn}
            onClick={onClose}
            title="Close"
          >
            ×
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* ═══ SEARCH (when many types) ═══ */}
          {types.length > 8 && (
            <div className={styles.legendSearch}>
              <input
                className={styles.legendSearchInput}
                placeholder="Filter types…"
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                spellCheck={false}
              />
            </div>
          )}

          {/* ═══ TYPE GRID ═══ */}
          <div className={styles.legendGrid}>
            {filteredTypes.map(type => (
              <div
                key={type.id}
                className={`${styles.legendItem} ${
                  activeFilter === type.id ? styles.legendItemActive : ''
                } ${!type.visible ? styles.legendItemHidden : ''}`}
              >
                {/* Color swatch */}
                <button
                  className={styles.legendSwatch}
                  style={{ backgroundColor: type.color }}
                  onClick={(e) => handleSwatchClick(type.id, e)}
                  title={`Filter by ${type.name} (Shift+click to change color)`}
                />

                {/* Name + Count */}
                <button
                  className={styles.legendName}
                  onClick={() => onFilterType(activeFilter === type.id ? null : type.id)}
                  title={`${type.name} — ${type.count} entities`}
                >
                  <span className={styles.legendNameText}>{type.name}</span>
                  <span className={styles.legendNameCount}>({type.count})</span>
                </button>

                {/* Visibility toggle */}
                <button
                  className={styles.legendEyeBtn}
                  onClick={() => onToggleTypeVisibility(type.id)}
                  title={type.visible ? 'Hide' : 'Show'}
                >
                  {type.visible ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.legendEyeIcon}>
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.legendEyeIcon}>
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  )}
                </button>

                {/* Inline color picker */}
                {colorPickerOpen === type.id && onChangeTypeColor && (
                  <div className={styles.legendColorPicker}>
                    {QUICK_COLORS.map(c => (
                      <button
                        key={c}
                        className={`${styles.legendColorSwatch} ${type.color === c ? styles.legendColorSwatchActive : ''}`}
                        style={{ backgroundColor: c }}
                        onClick={() => { onChangeTypeColor(type.id, c); setColorPickerOpen(null); }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* ═══ FOOTER ═══ */}
          <div className={styles.legendFooter}>
            <button className={styles.legendFooterBtn} onClick={onShowAll}>
              Show All
            </button>
            <span className={styles.legendFooterDot}>·</span>
            <button className={styles.legendFooterBtn} onClick={onHideAll}>
              Hide All
            </button>
            <div className={styles.legendFooterSpacer} />
            {hiddenCount > 0 && (
              <span className={styles.legendFooterInfo}>
                {hiddenCount} hidden
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}