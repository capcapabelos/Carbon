// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/graph/GraphToolbar.tsx — v2
// Floating toolbar with Layout dropdown + Hide/Show links toggle
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect } from 'react';
import styles from './graph.module.css';

export type LayoutType = 'hierarchy' | 'vertical_hierarchy' | 'level' | 'force' | 'color' | 'grid' | 'vertical' | 'horizontal';

interface Props {
  onAddObjects: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onRemove?: () => void;
  hasSelection?: boolean;
  onLayout: (type: LayoutType) => void;
  linksVisible: boolean;
  onToggleLinks: () => void;
}

const LAYOUTS: { id: LayoutType; label: string; shortcut: string; icon: React.ReactNode }[] = [
  {
    id: 'hierarchy', label: 'Hierarchy', shortcut: 'L',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="2.5" r="1.5"/><circle cx="4" cy="8" r="1.5"/><circle cx="12" cy="8" r="1.5"/><circle cx="2" cy="13.5" r="1.5"/><circle cx="6" cy="13.5" r="1.5"/><circle cx="10" cy="13.5" r="1.5"/><circle cx="14" cy="13.5" r="1.5"/><path d="M8 4v2.5M4 9.5v2.5M12 9.5v2.5M5.5 6.5L8 4M10.5 6.5L8 4M2.5 12L4 9.5M5.5 12L4 9.5M10.5 12L12 9.5M13.5 12L12 9.5" opacity={0.4}/></svg>,
  },
  {
    id: 'vertical_hierarchy', label: 'Vertical hierarchy', shortcut: 'V',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="2.5" cy="8" r="1.5"/><circle cx="8" cy="4" r="1.5"/><circle cx="8" cy="12" r="1.5"/><circle cx="13.5" cy="2" r="1.5"/><circle cx="13.5" cy="6.5" r="1.5"/><circle cx="13.5" cy="9.5" r="1.5"/><circle cx="13.5" cy="14" r="1.5"/><path d="M4 8h2.5M9.5 4h2.5M9.5 12h2.5" opacity={0.4}/></svg>,
  },
  {
    id: 'level', label: 'Level', shortcut: 'L',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="2" r="1.5"/><circle cx="4" cy="8" r="1.5"/><circle cx="12" cy="8" r="1.5"/><circle cx="8" cy="14" r="1.5"/><path d="M8 3.5V6M4 9.5V12M12 9.5V12M6.5 6.5L8 3.5M9.5 6.5L8 3.5M6.5 12L8 14M9.5 12L8 14" opacity={0.4}/></svg>,
  },
  {
    id: 'force', label: 'Force-directed', shortcut: 'U',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3" cy="5" r="1.5"/><circle cx="13" cy="3" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="13" cy="12" r="1.5"/><path d="M4.5 5.5L6.5 7M11.5 3.5L9.5 7M4.5 12.5L6.5 9M11.5 11.5L9.5 9" opacity={0.4}/></svg>,
  },
  {
    id: 'color', label: 'Color', shortcut: 'G',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="4" cy="4" r="1.5" fill="rgba(45,114,210,0.3)"/><circle cx="8" cy="4" r="1.5" fill="rgba(45,114,210,0.3)"/><circle cx="4" cy="12" r="1.5" fill="rgba(239,68,68,0.3)"/><circle cx="8" cy="12" r="1.5" fill="rgba(239,68,68,0.3)"/><circle cx="12" cy="8" r="1.5" fill="rgba(34,197,94,0.3)"/></svg>,
  },
  {
    id: 'grid', label: 'Grid', shortcut: 'G',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3" cy="3" r="1.5"/><circle cx="8" cy="3" r="1.5"/><circle cx="13" cy="3" r="1.5"/><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="8" cy="13" r="1.5"/></svg>,
  },
  {
    id: 'vertical', label: 'Vertical', shortcut: 'V',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="2" r="1.5"/><circle cx="8" cy="5.5" r="1.5"/><circle cx="8" cy="9" r="1.5"/><circle cx="8" cy="12.5" r="1.5"/></svg>,
  },
  {
    id: 'horizontal', label: 'Horizontal', shortcut: 'H',
    icon: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="2" cy="8" r="1.5"/><circle cx="5.5" cy="8" r="1.5"/><circle cx="9" cy="8" r="1.5"/><circle cx="12.5" cy="8" r="1.5"/></svg>,
  },
];

export default function GraphToolbar({ onAddObjects, onUndo, onRedo, onRemove, hasSelection, onLayout, linksVisible, onToggleLinks }: Props) {
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);

  // Close layout menu on outside click
  useEffect(() => {
    if (!showLayoutMenu) return;
    const h = (e: MouseEvent) => {
      if (layoutRef.current && !layoutRef.current.contains(e.target as Node)) setShowLayoutMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showLayoutMenu]);

  return (
    <div className={styles.toolbar}>
      {/* Add objects */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn} onClick={onAddObjects}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="#2d72d2" strokeWidth="1.5">
            <circle cx="9" cy="9" r="7" /><path d="M9 6v6M6 9h6" />
          </svg>
          Add objects
        </button>
        <button className={styles.toolbarBtn}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="7" cy="7" r="4" /><path d="M14 14l-3.5-3.5" />
            <circle cx="13" cy="5" r="2.5" />
          </svg>
          Search Around
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Selection + Layout + Group */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="9" cy="9" r="7" fill="rgba(45,114,210,0.1)" />
          </svg>
          Selection
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>

        {/* Layout with dropdown */}
        <div ref={layoutRef} style={{ position: 'relative' }}>
          <button
            className={`${styles.toolbarBtn} ${showLayoutMenu ? styles.toolbarBtnActive : ''}`}
            onClick={() => setShowLayoutMenu(prev => !prev)}
          >
            <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 3h4v4H3zM11 3h4v4h-4zM7 11h4v4H7z" />
              <path d="M5 7v2M13 7v2M9 7v2" strokeDasharray="1.5 1.5" />
            </svg>
            Layout
            <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
          </button>

          {showLayoutMenu && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, marginTop: 6,
              width: 220, background: '#fff', borderRadius: 10,
              border: '1px solid #e5e7eb', boxShadow: '0 8px 30px rgba(0,0,0,0.12)',
              padding: '4px 0', zIndex: 100,
            }}>
              {/* Header */}
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 12px 6px', fontSize: 12, fontWeight: 600, color: '#1d1d1f',
              }}>
                Layout all nodes
                <div style={{ display: 'flex', gap: 2 }}>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Expand up">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="#8b949e" strokeWidth="1.5"><path d="M2 7l3-4 3 4"/></svg>
                  </button>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title="Expand down">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="#8b949e" strokeWidth="1.5"><path d="M2 3l3 4 3-4"/></svg>
                  </button>
                  <button style={{ width: 20, height: 20, borderRadius: 4, border: '1px solid #e5e7eb', background: '#f8f9fa', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#8b949e' }}>
                    A
                  </button>
                </div>
              </div>
              <div style={{ height: 1, background: '#e5e7eb', margin: '2px 0' }} />
              {/* Layout options */}
              {LAYOUTS.map(layout => (
                <button
                  key={layout.id}
                  onClick={() => { onLayout(layout.id); setShowLayoutMenu(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '8px 12px', border: 'none', background: 'transparent',
                    cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5,
                    color: '#1d1d1f', textAlign: 'left',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#f3f4f6')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <span style={{ width: 18, height: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, opacity: 0.6 }}>
                    {layout.icon}
                  </span>
                  <span style={{ flex: 1 }}>{layout.label}</span>
                  <span style={{ fontSize: 11, color: '#c9d1d9', fontWeight: 500 }}>{layout.shortcut}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button className={styles.toolbarBtn}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="6" cy="9" r="3" /><circle cx="12" cy="9" r="3" />
          </svg>
          Group
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Annotate + Remove + Toggle Links */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M4 14l2-6L14 4l-4 8-6 2z" />
          </svg>
          Annotate
          <svg className={styles.toolbarDropdownArrow} viewBox="0 0 10 10" fill="currentColor"><path d="M2 3.5l3 3 3-3" /></svg>
        </button>
        <button className={styles.toolbarBtn} onClick={onRemove} style={{ opacity: hasSelection ? 1 : 0.4 }}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="9" cy="9" r="7" /><path d="M6 6l6 6M12 6l-6 6" />
          </svg>
          Remove
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Toggle Links */}
      <div className={styles.toolbarGroup}>
        <button
          className={`${styles.toolbarBtn} ${!linksVisible ? styles.toolbarBtnActive : ''}`}
          onClick={onToggleLinks}
          title={linksVisible ? 'Hide links' : 'Show links'}
        >
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            {linksVisible ? (
              <>
                <circle cx="5" cy="9" r="2.5" /><circle cx="13" cy="9" r="2.5" />
                <path d="M7.5 9h3" />
              </>
            ) : (
              <>
                <circle cx="5" cy="9" r="2.5" opacity={0.4} /><circle cx="13" cy="9" r="2.5" opacity={0.4} />
                <path d="M7.5 9h3" strokeDasharray="2 2" opacity={0.4} />
                <path d="M3 3l12 12" stroke="#ef4444" strokeWidth="1.8" />
              </>
            )}
          </svg>
          {linksVisible ? 'Hide links' : 'Show links'}
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      {/* Undo + Redo */}
      <div className={styles.toolbarGroup}>
        <button className={styles.toolbarBtn} onClick={onUndo} style={{ opacity: 0.4 }}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M4 7h7a4 4 0 110 8H8" /><path d="M7 4L4 7l3 3" />
          </svg>
          Undo
        </button>
        <button className={styles.toolbarBtn} onClick={onRedo} style={{ opacity: 0.4 }}>
          <svg className={styles.toolbarBtnIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M14 7H7a4 4 0 100 8h3" /><path d="M11 4l3 3-3 3" />
          </svg>
          Redo
        </button>
      </div>

      <div className={styles.toolbarDivider} />

      <button className={styles.toolbarBtnSquare}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
      </button>
    </div>
  );
}