// components/dashboard/map/graph/TypeLegendPanel.tsx
// Phase 4 — Type legend sidebar
//
// Shows all entity types with:
//   - Color swatch (clickable to open color picker)
//   - Type name + instance count
//   - Eye toggle for visibility filtering
//   - Show/hide color group filter dropdown
//
// This panel communicates via callbacks — it doesn't own the filter state,
// the parent GraphCanvas manages it.

'use client';

import React, { memo, useState, useCallback, useRef, useEffect } from 'react';
import styles from './Graph.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TypeEntry {
  id: string;
  displayName: string;
  color: string;
  icon: string;
  count: number;
}

interface TypeLegendPanelProps {
  types: TypeEntry[];
  hiddenTypes: Set<string>;
  onToggleType: (typeId: string) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  onColorChange?: (typeId: string, color: string) => void;
  darkMode: boolean;
}

// ============================================================================
// PRESET COLORS
// ============================================================================

const COLOR_PRESETS = [
  '#EF5350', '#EC407A', '#AB47BC', '#7E57C2', '#5C6BC0',
  '#42A5F5', '#29B6F6', '#26C6DA', '#26A69A', '#66BB6A',
  '#9CCC65', '#D4E157', '#FFEE58', '#FFA726', '#FF7043',
  '#8D6E63', '#BDBDBD', '#78909C', '#F48FB1', '#80CBC4',
];

// ============================================================================
// COLOR PICKER POPOVER
// ============================================================================

function ColorPicker({ currentColor, onSelect, onClose }: {
  currentColor: string; onSelect: (c: string) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  return (
    <div ref={ref} className={styles.colorPicker}>
      <div className={styles.colorPickerGrid}>
        {COLOR_PRESETS.map(c => (
          <button
            key={c}
            className={`${styles.colorPickerSwatch} ${c === currentColor ? styles.colorPickerSwatchActive : ''}`}
            style={{ background: c }}
            onClick={() => { onSelect(c); onClose(); }}
          />
        ))}
      </div>
      <div className={styles.colorPickerCustom}>
        <label className={styles.colorPickerLabel}>Custom</label>
        <input
          type="color"
          value={currentColor}
          onChange={e => { onSelect(e.target.value); onClose(); }}
          className={styles.colorPickerInput}
        />
      </div>
    </div>
  );
}

// ============================================================================
// LEGEND ROW
// ============================================================================

const LegendRow = memo(({ entry, isHidden, onToggle, onColorChange }: {
  entry: TypeEntry; isHidden: boolean; onToggle: () => void;
  onColorChange?: (color: string) => void;
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <div className={`${styles.legendRow} ${isHidden ? styles.legendRowHidden : ''}`}>
      {/* Color swatch */}
      <button
        className={styles.legendSwatch}
        style={{ background: entry.color }}
        onClick={() => onColorChange && setPickerOpen(!pickerOpen)}
        title={onColorChange ? 'Change color' : entry.displayName}
      />

      {/* Name + count */}
      <span className={styles.legendName} title={entry.displayName}>
        {entry.displayName}
      </span>
      <span className={styles.legendCount}>({entry.count})</span>

      {/* Visibility toggle */}
      <button className={styles.legendEye} onClick={onToggle} title={isHidden ? 'Show' : 'Hide'}>
        {isHidden ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
            <line x1="1" y1="1" x2="23" y2="23" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="14" height="14">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>

      {/* Color picker popover */}
      {pickerOpen && onColorChange && (
        <ColorPicker
          currentColor={entry.color}
          onSelect={onColorChange}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
});

LegendRow.displayName = 'LegendRow';

// ============================================================================
// MAIN PANEL
// ============================================================================

const TypeLegendPanel = memo(({
  types, hiddenTypes, onToggleType, onShowAll, onHideAll, onColorChange, darkMode,
}: TypeLegendPanelProps) => {
  const [collapsed, setCollapsed] = useState(false);
  const sortedTypes = [...types].sort((a, b) => b.count - a.count);
  const totalEntities = types.reduce((sum, t) => sum + t.count, 0);
  const visibleCount = types.filter(t => !hiddenTypes.has(t.id)).length;

  if (collapsed) {
    return (
      <button className={styles.legendCollapsed} onClick={() => setCollapsed(false)} title="Show type legend">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16">
          <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
          <rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" />
        </svg>
        <span>{types.length}</span>
      </button>
    );
  }

  return (
    <div className={styles.legendPanel}>
      {/* Header */}
      <div className={styles.legendHeader}>
        <span className={styles.legendTitle}>Types</span>
        <span className={styles.legendTotalCount}>{totalEntities} entities</span>
        <button className={styles.legendCollapseBtn} onClick={() => setCollapsed(true)} title="Collapse">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="12" height="12">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
      </div>

      {/* Type rows */}
      <div className={styles.legendList}>
        {sortedTypes.map(entry => (
          <LegendRow
            key={entry.id}
            entry={entry}
            isHidden={hiddenTypes.has(entry.id)}
            onToggle={() => onToggleType(entry.id)}
            onColorChange={onColorChange ? (c) => onColorChange(entry.id, c) : undefined}
          />
        ))}
      </div>

      {/* Footer actions */}
      <div className={styles.legendFooter}>
        <button className={styles.legendFooterBtn} onClick={onShowAll} disabled={visibleCount === types.length}>
          Show all
        </button>
        <span className={styles.legendFooterDot}>·</span>
        <button className={styles.legendFooterBtn} onClick={onHideAll} disabled={visibleCount === 0}>
          Hide all
        </button>
        <span className={styles.legendFooterSpacer} />
        <span className={styles.legendFooterInfo}>{visibleCount}/{types.length} visible</span>
      </div>
    </div>
  );
});

TypeLegendPanel.displayName = 'TypeLegendPanel';
export default TypeLegendPanel;