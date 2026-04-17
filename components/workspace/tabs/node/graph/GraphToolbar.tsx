// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/GraphToolbar.tsx — v2.1
// Floating toolbar with Layout dropdown + Hide/Show links toggle.
// Dark mode: all inline styles use var(--ws-*) tokens
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect } from 'react';
import styles from './graph.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

export type LayoutType = 'hierarchy' | 'vertical_hierarchy' | 'level' | 'force' | 'color' | 'grid' | 'vertical' | 'horizontal';

/** Min selected artifacts required to enable Layout dropdown options.
 *  Exported so GraphEditor can share the exact same threshold when deciding
 *  whether to run the animated subset-layout vs the legacy full-graph layout. */
export const LAYOUT_MIN_SELECTION = 3;

interface Props {
  onAddObjects: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onRemove?: () => void;
  hasSelection?: boolean;
  /** Total artifacts currently selected (used to gate Layout options) */
  selectedCount?: number;
  onLayout: (type: LayoutType) => void;
  /** When true, toolbar shifts left to make room for the color panel */
  shifted?: boolean;
  onLineage?: () => void;
  lineageActive?: boolean;
  onAnnotate?: () => void;
  annotateActive?: boolean;
  onFlow?: () => void;
  flowActive?: boolean;
  onColor?: () => void;
  colorActive?: boolean;
  /** Sidebar collapsed state — controls toggle icon direction */
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}

const LAYOUTS: { id: LayoutType; label: string; shortcut: string; icon: string }[] = [
  { id: 'hierarchy',          label: 'Hierarchy',          shortcut: 'L', icon: 'layout-hierarchy' },
  { id: 'vertical_hierarchy', label: 'Vertical hierarchy', shortcut: 'V', icon: 'diagram-tree' },
  { id: 'force',              label: 'Force-directed',     shortcut: 'U', icon: 'layout-auto' },
  { id: 'grid',               label: 'Grid',               shortcut: 'G', icon: 'layout-grid' },
  { id: 'horizontal',         label: 'Horizontal',         shortcut: 'H', icon: 'flow-linear' },
];

export default function GraphToolbar({ onAddObjects, onUndo, onRedo, onRemove, hasSelection, selectedCount = 0, onLayout, shifted, onLineage, lineageActive, onAnnotate, annotateActive, onFlow, flowActive, onColor, colorActive, sidebarCollapsed, onToggleSidebar }: Props) {
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const layoutEnabled = selectedCount >= LAYOUT_MIN_SELECTION;

  // Close layout menu on outside click
  useEffect(() => {
    if (!showLayoutMenu) return;
    const h = (e: MouseEvent) => {
      if (layoutRef.current && !layoutRef.current.contains(e.target as Node)) setShowLayoutMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showLayoutMenu]);

  return (<>
    {/* Sidebar toggle — floats on the left, separate from the main toolbar */}
    {onToggleSidebar && (
      <div className={styles.toolbarSidebarToggle}>
        <button
          className={styles.toolbarBtn}
          onClick={onToggleSidebar}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <span className={styles.toolbarBtnChip}>
            {renderIconByName(sidebarCollapsed ? 'double-chevron-right' : 'double-chevron-left', 17, 'currentColor')}
          </span>
        </button>
      </div>
    )}

    <div className={`${styles.toolbar} ${shifted ? styles.toolbarShifted : ''}`}>
      {/* Add objects */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn} onClick={onAddObjects} title="Add objects">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('cube-add', 17, '#2d72d2')}
          </span>
          <span className={styles.toolbarBtnLabel}>Add</span>
        </button>
        <button className={styles.toolbarBtn} title="Search Around">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('search', 17, 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Search</span>
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Selection + Layout + Group */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn} title="Selection">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('select', 17, 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Select</span>
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>

        {/* Layout with dropdown */}
        <div ref={layoutRef} style={{ position: 'relative' }}>
          <button
            className={`${styles.toolbarBtn} ${showLayoutMenu ? styles.toolbarBtnActive : ''}`}
            onClick={() => setShowLayoutMenu(prev => !prev)}
            title="Layout"
          >
            <span className={styles.toolbarBtnChip}>
              {renderIconByName('layout', 17, showLayoutMenu ? '#2d72d2' : 'currentColor')}
            </span>
            <span className={styles.toolbarBtnLabel}>Layout</span>
            <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
          </button>

          {showLayoutMenu && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, marginTop: 6,
              width: 220, background: 'var(--ws-bg-elevated, #fff)', borderRadius: 10,
              border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 8px 30px var(--ws-shadow-heavy, rgba(0,0,0,0.12))',
              padding: '4px 0', zIndex: 100,
            }}>
              {/* Header */}
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 12px 6px', fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
              }}>
                Layout all nodes
                <div style={{ display: 'flex', gap: 2 }}>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Expand up">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><path d="M2 7l3-4 3 4"/></svg>
                  </button>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Expand down">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><path d="M2 3l3 4 3-4"/></svg>
                  </button>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: 'var(--ws-bg-subtle, #f8f9fa)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                    A
                  </button>
                </div>
              </div>
              <div style={{ height: 1, background: 'var(--ws-border, #e5e7eb)', margin: '2px 0' }} />
              {/* Layout options */}
              {LAYOUTS.map(layout => (
                <button
                  key={layout.id}
                  disabled={!layoutEnabled}
                  onClick={() => { if (!layoutEnabled) return; onLayout(layout.id); setShowLayoutMenu(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '8px 12px', border: 'none', background: 'transparent',
                    cursor: layoutEnabled ? 'pointer' : 'not-allowed',
                    fontFamily: 'inherit', fontSize: 12.5,
                    color: layoutEnabled ? 'var(--ws-text, #1d1d1f)' : 'var(--ws-text-tertiary, #8b949e)',
                    textAlign: 'left',
                    opacity: layoutEnabled ? 1 : 0.5,
                  }}
                  onMouseEnter={e => { if (layoutEnabled) e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)'; }}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, opacity: 0.7, color: 'var(--ws-text-secondary, #57606a)' }}>
                    {renderIconByName(layout.icon, 16, 'currentColor')}
                  </span>
                  <span style={{ flex: 1 }}>{layout.label}</span>
                  <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #c9d1d9)', fontWeight: 500 }}>{layout.shortcut}</span>
                </button>
              ))}
            </div>
          )}
        </div>

      </div>

      <div className={styles.toolbarDivider} />

      {/* Annotate + Remove + Toggle Links */}
      <div className={styles.toolbarGroup}>
        <button className={`${styles.toolbarBtn} ${annotateActive ? styles.toolbarBtnActive : ''}`} onClick={onAnnotate} title="Compose">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('annotation', 17, annotateActive ? '#2d72d2' : 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Compose</span>
        </button>
        <button className={styles.toolbarBtn} onClick={onRemove} style={{ opacity: hasSelection ? 1 : 0.4 }} title="Remove">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('trash', 17, 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Remove</span>
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Undo + Redo */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn} onClick={onUndo} style={{ opacity: 0.4 }} title="Undo">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('step-backward', 17, 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Undo</span>
        </button>
        <button className={styles.toolbarBtn} onClick={onRedo} style={{ opacity: 0.4 }} title="Redo">
          <span className={styles.toolbarBtnChip}>
            {renderIconByName('step-forward', 17, 'currentColor')}
          </span>
          <span className={styles.toolbarBtnLabel}>Redo</span>
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      <button className={`${styles.toolbarBtn} ${flowActive ? styles.toolbarBtnActive : ''}`} title="Flows" onClick={onFlow}>
        <span className={styles.toolbarBtnChip}>
          {renderIconByName('flows', 17, flowActive ? '#2d72d2' : 'currentColor')}
        </span>
        <span className={styles.toolbarBtnLabel}>Flows</span>
      </button>

      <button className={`${styles.toolbarBtn} ${colorActive ? styles.toolbarBtnActive : ''}`} title="Color" onClick={onColor}>
        <span className={styles.toolbarBtnChip}>
          {renderIconByName('tint', 17, colorActive ? '#2d72d2' : 'currentColor')}
        </span>
        <span className={styles.toolbarBtnLabel}>Color</span>
      </button>

      <div className={styles.toolbarDivider} />

      <button className={`${styles.toolbarBtnSquare} ${lineageActive ? styles.toolbarBtnSquareActive : ''}`} title="Data Lineage" onClick={onLineage}>
        <span className={styles.toolbarBtnChip}>
          {renderIconByName('data-lineage', 17, lineageActive ? '#2d72d2' : 'currentColor')}
        </span>
        <span className={styles.toolbarBtnLabel}>Lineage</span>
      </button>
    </div>
  </>);
}
