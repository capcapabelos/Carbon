// components/workspace/tabs/twin/TwinFloatingToolbar.tsx
// Floating canvas toolbar — mirrors GraphEditor's GraphToolbar pattern.
'use client';

import React, { useState, useRef, useEffect } from 'react';
import styles from './twin.module.css';

export type TwinLayoutType = 'force' | 'hierarchy' | 'grid' | 'horizontal' | 'vertical';

interface Props {
  onExpandAll: () => void;
  onCollapseAll: () => void;
  isShowAll: boolean;
  onRefresh: () => void;
  onFit: () => void;
  onLayout?: (type: TwinLayoutType) => void;
  onToggleQuery: () => void;
  showQuery: boolean;
  onToggleKnowledge: () => void;
  onToggleSidebar: () => void;
  onAddNodes?: () => void;
  sidebarOpen: boolean;
  hasSelection?: boolean;
  onUnpinAll?: () => void;
  pinnedCount?: number;
}

const LAYOUTS: { id: TwinLayoutType; label: string; icon: React.ReactNode }[] = [
  {
    id: 'force', label: 'Force-directed',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3" cy="5" r="1.5"/><circle cx="13" cy="3" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="13" cy="12" r="1.5"/><path d="M4.5 5.5L6.5 7M11.5 3.5L9.5 7M4.5 12.5L6.5 9M11.5 11.5L9.5 9" opacity={0.4}/></svg>,
  },
  {
    id: 'hierarchy', label: 'Hierarchy',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="2.5" r="1.5"/><circle cx="4" cy="8" r="1.5"/><circle cx="12" cy="8" r="1.5"/><circle cx="2" cy="13.5" r="1.5"/><circle cx="6" cy="13.5" r="1.5"/><circle cx="10" cy="13.5" r="1.5"/><circle cx="14" cy="13.5" r="1.5"/><path d="M8 4v2.5M4 9.5v2.5M12 9.5v2.5" opacity={0.4}/></svg>,
  },
  {
    id: 'grid', label: 'Grid',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3" cy="3" r="1.5"/><circle cx="8" cy="3" r="1.5"/><circle cx="13" cy="3" r="1.5"/><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="8" cy="13" r="1.5"/></svg>,
  },
  {
    id: 'horizontal', label: 'Horizontal',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="2" cy="8" r="1.5"/><circle cx="5.5" cy="8" r="1.5"/><circle cx="9" cy="8" r="1.5"/><circle cx="12.5" cy="8" r="1.5"/></svg>,
  },
  {
    id: 'vertical', label: 'Vertical',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="2" r="1.5"/><circle cx="8" cy="5.5" r="1.5"/><circle cx="8" cy="9" r="1.5"/><circle cx="8" cy="12.5" r="1.5"/></svg>,
  },
];

export default function TwinFloatingToolbar({
  onExpandAll, onCollapseAll, isShowAll,
  onRefresh, onFit, onLayout, onToggleQuery, showQuery,
  onToggleKnowledge, onToggleSidebar, onAddNodes, sidebarOpen,
  hasSelection, onUnpinAll, pinnedCount = 0,
}: Props) {
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showLayoutMenu) return;
    const h = (e: MouseEvent) => {
      if (layoutRef.current && !layoutRef.current.contains(e.target as Node)) setShowLayoutMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showLayoutMenu]);

  return (
    <div className={styles.floatingToolbar}>
      {/* Expand / Collapse */}
      <div className={styles.floatingToolbarGroup}>
        <button className={styles.floatingToolbarBtn} onClick={isShowAll ? onCollapseAll : onExpandAll}>
          <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            {isShowAll
              ? <><path d="M6 4L9 1l3 3" /><path d="M6 14l3 3 3-3" /><path d="M4 6L1 9l3 3" /><path d="M14 6l3 3-3 3" /></>
              : <><path d="M4 1l3 3-3 3" /><path d="M14 1l-3 3 3 3" /><path d="M1 14l3-3 3 3" /><path d="M11 14l3-3 3 3" /></>}
          </svg>
          {isShowAll ? 'Collapse' : 'Expand'}
        </button>
      </div>

      <div className={styles.floatingToolbarDivider} />

      {/* Layout + Fit + Refresh */}
      <div className={styles.floatingToolbarGroup}>
        {onLayout && (
          <div ref={layoutRef} style={{ position: 'relative' }}>
            <button
              className={`${styles.floatingToolbarBtn} ${showLayoutMenu ? styles.floatingToolbarBtnActive : ''}`}
              onClick={() => setShowLayoutMenu(prev => !prev)}
            >
              <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 3h4v4H3zM11 3h4v4h-4zM7 11h4v4H7z" />
                <path d="M5 7v2M13 7v2M9 7v2" strokeDasharray="1.5 1.5" />
              </svg>
              Layout
              <svg className={styles.floatingToolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
            </button>

            {showLayoutMenu && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, marginTop: 6,
                width: 200, background: 'var(--ws-bg-elevated, #fff)', borderRadius: 10,
                border: '1px solid var(--ws-border, #e5e7eb)', boxShadow: '0 8px 30px var(--ws-shadow-heavy, rgba(0,0,0,0.12))',
                padding: '4px 0', zIndex: 100,
              }}>
                <div style={{
                  padding: '8px 12px 6px', fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)',
                }}>
                  Layout all nodes
                </div>
                <div style={{ height: 1, background: 'var(--ws-border, #e5e7eb)', margin: '2px 0' }} />
                {LAYOUTS.map(layout => (
                  <button
                    key={layout.id}
                    onClick={() => { onLayout(layout.id); setShowLayoutMenu(false); }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '8px 12px', border: 'none', background: 'transparent',
                      cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5,
                      color: 'var(--ws-text, #1d1d1f)', textAlign: 'left',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, #f3f4f6)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, opacity: 0.6 }}>
                      {layout.icon}
                    </span>
                    <span style={{ flex: 1 }}>{layout.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <button className={styles.floatingToolbarBtn} onClick={onFit}>
          <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 6V3a1 1 0 011-1h3M12 2h3a1 1 0 011 1v3M16 12v3a1 1 0 01-1 1h-3M6 16H3a1 1 0 01-1-1v-3" />
          </svg>
          Fit
        </button>

        <button className={styles.floatingToolbarBtn} onClick={onRefresh}>
          <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M3 9a6 6 0 0110.2-4.2L15 3" /><path d="M15 9a6 6 0 01-10.2 4.2L3 15" />
            <path d="M15 3v3h-3M3 15v-3h3" />
          </svg>
          Refresh
        </button>

        {pinnedCount > 0 && onUnpinAll && (
          <button className={styles.floatingToolbarBtn} onClick={onUnpinAll}>
            <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M9 2v7M6 5l3-3 3 3M5 12h8M7 12v4M11 12v4" />
            </svg>
            Unpin ({pinnedCount})
          </button>
        )}
      </div>

      <div className={styles.floatingToolbarDivider} />

      {/* Query + Knowledge */}
      <div className={styles.floatingToolbarGroup}>
        <button
          className={`${styles.floatingToolbarBtn} ${showQuery ? styles.floatingToolbarBtnActive : ''}`}
          onClick={onToggleQuery}
        >
          <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <polyline points="3 13 8 8 3 3" />
            <line x1="10" y1="15" x2="16" y2="15" />
          </svg>
          Query
        </button>
        <button className={styles.floatingToolbarBtn} onClick={onToggleKnowledge}>
          <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M3 4h6l1.5 1.5H16v11H3z" />
            <path d="M6 9.5h6M6 12h4" />
          </svg>
          Knowledge
        </button>
      </div>

      <div className={styles.floatingToolbarDivider} />

      {/* Sidebar config toggle */}
      <button
        className={`${styles.floatingToolbarBtnSquare} ${sidebarOpen ? styles.floatingToolbarBtnActive : ''}`}
        onClick={onToggleSidebar}
        title="Toggle sidebar"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          {sidebarOpen ? <path d="M10 2v12M2 2h12v12H2z" /> : <path d="M6 2v12M2 2h12v12H2z" />}
        </svg>
      </button>

      {onAddNodes && (
        <>
          <div className={styles.floatingToolbarDivider} />
          <button className={styles.floatingToolbarBtn} onClick={onAddNodes} style={{ color: '#2d72d2', fontWeight: 600 }}>
            <svg className={styles.floatingToolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.8">
              <circle cx="9" cy="9" r="7" />
              <path d="M9 6v6M6 9h6" />
            </svg>
            Add Nodes
          </button>
        </>
      )}
    </div>
  );
}
