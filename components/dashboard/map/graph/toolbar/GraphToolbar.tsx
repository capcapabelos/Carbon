// ============================================================================
// components/dashboard/map/graph/toolbar/GraphToolbar.tsx — v2.0.
// ============================================================================
//
// v2.0: Integrated search, type filter, entity+link count, refresh
// Replaces the external SearchBar — everything is now inside the toolbar
//
// ============================================================================

'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import styles from './Graphtoolbar.module.css';
import { SearchButton } from './buttons';

// ============================================================================
// TYPES
// ============================================================================

export type ToolId =
  | 'pointer' | 'select-box' | 'expand' | 'search'
  | 'remove' | 'grid-snap' | 'layout-flow'
  | 'undo' | 'redo';

export type ArrangeMode =
  | 'force' | 'hierarchical' | 'radial' | 'clustered' | 'auto';

interface OntologyTypeMinimal {
  id: string;
  display_name: string;
  color: string | null;
  icon: string | null;
  instance_count: number;
  is_system: boolean;
}

export interface GraphToolbarProps {
  activeTool: ToolId;
  onToolChange: (tool: ToolId) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  gridSnap: boolean;
  onToggleGridSnap: () => void;
  graphSearch: string;
  onGraphSearchChange: (query: string) => void;
  arrangeMode: ArrangeMode;
  onArrangeModeChange: (mode: ArrangeMode) => void;
  legendVisible: boolean;
  onToggleLegend: () => void;
  colorRulesVisible: boolean;
  onToggleColorRules: () => void;
  presets: string[];
  activePreset: string | null;
  onPresetChange: (preset: string) => void;
  onPresetPrev: () => void;
  onPresetNext: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onRemoveSelected: () => void;
  onFitView: () => void;
  onResetLayout: () => void;
  darkMode: boolean;
  entityCount: number;
  selectedCount: number;
  // v2.0
  linkCount?: number;
  typeFilter?: string | null;
  onTypeFilterChange?: (typeId: string | null) => void;
  ontologyTypes?: OntologyTypeMinimal[];
  onRefresh?: () => void;
  refreshing?: boolean;
}

// ============================================================================
// TOOL DEFINITIONS
// ============================================================================

const TOOLS_PRIMARY = [
  {
    id: 'pointer' as ToolId, label: 'Pointer', shortcut: 'V',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z" /><path d="M13 13l6 6" /></svg>,
  },
  {
    id: 'select-box' as ToolId, label: 'Box Select', shortcut: 'B',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="1" strokeDasharray="4 2" /></svg>,
  },
  {
    id: 'expand' as ToolId, label: 'Expand', shortcut: 'E',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="3" /><path d="M12 5v-2M12 21v-2M5 12H3M21 12h-2" /><path d="M7.05 7.05L5.63 5.63M18.36 18.36l-1.41-1.41M7.05 16.95l-1.42 1.41M18.36 5.64l-1.41 1.41" /></svg>,
  },
];

const ARRANGE_MODES: { id: ArrangeMode; label: string; icon: string }[] = [
  { id: 'auto', label: 'Auto', icon: '⚡' },
  { id: 'force', label: 'Force-directed', icon: '◎' },
  { id: 'hierarchical', label: 'Hierarchical', icon: '⊞' },
  { id: 'radial', label: 'Radial', icon: '◉' },
  { id: 'clustered', label: 'Clustered', icon: '⬡' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export function GraphToolbar({
  activeTool, onToolChange,
  canUndo, canRedo, onUndo, onRedo,
  gridSnap, onToggleGridSnap,
  graphSearch, onGraphSearchChange,
  arrangeMode, onArrangeModeChange,
  legendVisible, onToggleLegend,
  colorRulesVisible, onToggleColorRules,
  presets, activePreset, onPresetChange, onPresetPrev, onPresetNext,
  onExpandAll, onCollapseAll, onRemoveSelected, onFitView, onResetLayout,
  darkMode, entityCount, selectedCount,
  linkCount = 0, typeFilter = null, onTypeFilterChange,
  ontologyTypes = [], onRefresh, refreshing = false,
}: GraphToolbarProps) {

  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [typeFilterOpen, setTypeFilterOpen] = useState(false);
  const arrangeRef = useRef<HTMLDivElement>(null);
  const presetRef = useRef<HTMLDivElement>(null);
  const typeFilterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (arrangeOpen && arrangeRef.current && !arrangeRef.current.contains(e.target as Node)) setArrangeOpen(false);
      if (presetOpen && presetRef.current && !presetRef.current.contains(e.target as Node)) setPresetOpen(false);
      if (typeFilterOpen && typeFilterRef.current && !typeFilterRef.current.contains(e.target as Node)) setTypeFilterOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [arrangeOpen, presetOpen, typeFilterOpen]);

  const userTypes = useMemo(() =>
    ontologyTypes.filter(t => !t.is_system && t.instance_count > 0),
    [ontologyTypes]
  );

  const activeTypeName = useMemo(() => {
    if (!typeFilter) return null;
    return ontologyTypes.find(t => t.id === typeFilter)?.display_name || typeFilter;
  }, [typeFilter, ontologyTypes]);

  return (
    <div className={`${styles.toolbar} ${darkMode ? styles.dark : styles.light}`}>

      {/* ═══ SEARCH (collapsible icon → input) ═══ */}
      <SearchButton
        value={graphSearch}
        onChange={onGraphSearchChange}
        darkMode={darkMode}
        placeholder="Filter entities…"
      />

      <div className={styles.sep} />

      {/* ═══ PRIMARY TOOLS ═══ */}
      <div className={styles.group}>
        {TOOLS_PRIMARY.map(tool => (
          <button
            key={tool.id}
            className={`${styles.toolBtn} ${activeTool === tool.id ? styles.toolActive : ''}`}
            onClick={() => onToolChange(tool.id)}
            title={`${tool.label}${tool.shortcut ? ` (${tool.shortcut})` : ''}`}
          >
            <span className={styles.toolIcon}>{tool.icon}</span>
          </button>
        ))}
      </div>

      <div className={styles.sep} />

      {/* ═══ UNDO / REDO ═══ */}
      <div className={styles.group}>
        <button className={`${styles.toolBtn} ${!canUndo ? styles.toolDisabled : ''}`} onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z)">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 10h13a4 4 0 0 1 0 8H9" /><polyline points="7 14 3 10 7 6" /></svg></span>
        </button>
        <button className={`${styles.toolBtn} ${!canRedo ? styles.toolDisabled : ''}`} onClick={onRedo} disabled={!canRedo} title="Redo (⌘⇧Z)">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M21 10H8a4 4 0 0 0 0 8h6" /><polyline points="17 14 21 10 17 6" /></svg></span>
        </button>
      </div>

      <div className={styles.sep} />

      {/* ═══ EDIT TOOLS ═══ */}
      <div className={styles.group}>
        <button className={`${styles.toolBtn} ${gridSnap ? styles.toolActive : ''}`} onClick={onToggleGridSnap} title="Grid Snap">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="18" height="18" rx="1" /><line x1="3" y1="9" x2="21" y2="9" /><line x1="3" y1="15" x2="21" y2="15" /><line x1="9" y1="3" x2="9" y2="21" /><line x1="15" y1="3" x2="15" y2="21" /></svg></span>
        </button>
        <button className={styles.toolBtn} onClick={onFitView} title="Fit View">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg></span>
        </button>
        <button className={`${styles.toolBtn} ${selectedCount === 0 ? styles.toolDisabled : ''}`} onClick={onRemoveSelected} disabled={selectedCount === 0} title="Remove Selected (Del)">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg></span>
        </button>
      </div>

      <div className={styles.sep} />

      {/* ═══ LAYOUT DROPDOWN ═══ */}
      <div className={styles.group}>
        <div ref={arrangeRef} className={styles.dropdownWrap}>
          <button className={`${styles.toolBtn} ${styles.dropdownBtn}`} onClick={() => setArrangeOpen(!arrangeOpen)} title="Layout Mode">
            <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="2" y="2" width="6" height="6" rx="1" /><rect x="16" y="2" width="6" height="6" rx="1" /><rect x="9" y="16" width="6" height="6" rx="1" /><path d="M5 8v3a2 2 0 002 2h10a2 2 0 002-2V8" /><line x1="12" y1="13" x2="12" y2="16" /></svg></span>
            <span className={styles.dropdownLabel}>{ARRANGE_MODES.find(m => m.id === arrangeMode)?.label || 'Layout'}</span>
            <span className={styles.dropdownCaret}>▾</span>
          </button>
          {arrangeOpen && (
            <div className={styles.dropdown}>
              {ARRANGE_MODES.map(m => (
                <button key={m.id} className={`${styles.dropdownItem} ${arrangeMode === m.id ? styles.dropdownItemActive : ''}`}
                  onClick={() => { onArrangeModeChange(m.id); setArrangeOpen(false); }}>
                  <span className={styles.dropdownItemIcon}>{m.icon}</span>{m.label}
                </button>
              ))}
              <div className={styles.dropdownDivider} />
              <button className={styles.dropdownItem} onClick={() => { onResetLayout(); setArrangeOpen(false); }}>
                <span className={styles.dropdownItemIcon}>↺</span>Reset Layout
              </button>
            </div>
          )}
        </div>
      </div>

      <div className={styles.spacer} />

      {/* ═══ RIGHT GROUP ═══ */}
      <div className={styles.group}>
        <button className={styles.toolBtn} onClick={onExpandAll} title="Expand All">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></svg></span>
        </button>
        <button className={styles.toolBtn} onClick={onCollapseAll} title="Collapse All">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" /><line x1="14" y1="10" x2="21" y2="3" /><line x1="3" y1="21" x2="10" y2="14" /></svg></span>
        </button>

        <div className={styles.miniSep} />

        <button className={`${styles.toolBtn} ${legendVisible ? styles.toolActive : ''}`} onClick={onToggleLegend} title="Toggle Legend">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="4" rx="1" /><line x1="14" y1="5" x2="21" y2="5" /><rect x="3" y="10" width="7" height="4" rx="1" /><line x1="14" y1="12" x2="21" y2="12" /><rect x="3" y="17" width="7" height="4" rx="1" /><line x1="14" y1="19" x2="21" y2="19" /></svg></span>
        </button>
        <button className={`${styles.toolBtn} ${colorRulesVisible ? styles.toolActive : ''}`} onClick={onToggleColorRules} title="Color Rules">
          <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="10" /><path d="M12 2a10 10 0 0 1 0 20" fill="currentColor" opacity="0.15" /><circle cx="12" cy="12" r="4" /></svg></span>
        </button>

        <div className={styles.miniSep} />

        {/* v2.0: Type Filter */}
        {onTypeFilterChange && userTypes.length > 0 && (
          <div ref={typeFilterRef} className={styles.dropdownWrap}>
            <button
              className={`${styles.toolBtn} ${styles.dropdownBtn} ${typeFilter ? styles.toolActive : ''}`}
              onClick={() => setTypeFilterOpen(!typeFilterOpen)} title="Filter by type"
            >
              <span className={styles.toolIcon}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg></span>
              <span className={styles.dropdownLabel}>{activeTypeName || 'Type'}</span>
              <span className={styles.dropdownCaret}>▾</span>
            </button>
            {typeFilterOpen && (
              <div className={`${styles.dropdown} ${styles.dropdownRight}`}>
                <button className={`${styles.dropdownItem} ${!typeFilter ? styles.dropdownItemActive : ''}`}
                  onClick={() => { onTypeFilterChange(null); setTypeFilterOpen(false); }}>
                  <span className={styles.dropdownItemIcon}>○</span>All types
                </button>
                <div className={styles.dropdownDivider} />
                {userTypes.map(t => (
                  <button key={t.id} className={`${styles.dropdownItem} ${typeFilter === t.id ? styles.dropdownItemActive : ''}`}
                    onClick={() => { onTypeFilterChange(t.id); setTypeFilterOpen(false); }}>
                    <span className={styles.typeFilterDot} style={{ background: t.color || '#607D8B' }} />
                    <span className={styles.typeFilterName}>{t.display_name}</span>
                    <span className={styles.typeFilterCount}>{t.instance_count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className={styles.miniSep} />

        {/* v2.0: Resource overview */}
        <div className={styles.resourceOverview}>
          <span className={styles.resourceCount}>{entityCount.toLocaleString()}</span>
          <span className={styles.resourceLabel}>entities</span>
          {linkCount > 0 && (
            <>
              <span className={styles.resourceDot}>·</span>
              <span className={styles.resourceCount}>{linkCount.toLocaleString()}</span>
              <span className={styles.resourceLabel}>links</span>
            </>
          )}
          {selectedCount > 0 && (
            <span className={styles.resourceSelected}>{selectedCount} sel</span>
          )}
        </div>

        {/* v2.0: Refresh */}
        {onRefresh && (
          <button className={styles.toolBtn} onClick={onRefresh} title="Refresh data">
            <span className={`${styles.toolIcon} ${refreshing ? styles.spinning : ''}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}