// ============================================================================
// components/dashboard/map/graph/toolbar/GraphToolSidebar.tsx
// Vertical tool sidebar — right edge of canvas
// ============================================================================
//
// ANATOMY (from Palantir's right sidebar):
//
//   ┌───┐
//   │ 🔍 │  Search / Filter
//   │ 🛡 │  Inspect / Details
//   │ 🔨 │  Operations
//   ├───┤
//   │ ⊞ │  Grid / Layout
//   │ ↔ │  Expand / Collapse
//   │ ⟿ │  Path Finding
//   ├───┤
//   │ « │  Collapse sidebar
//   └───┘
//
// ============================================================================

'use client';

import React, { useState } from 'react';
import styles from './Graphtoolbar.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type SidebarTool =
  | 'search' | 'filter' | 'inspect'
  | 'operations' | 'layout' | 'path'
  | 'expand' | 'screenshot';

export interface GraphToolSidebarProps {
  /** Currently active sidebar tool (null = none expanded) */
  activeTool: SidebarTool | null;
  onToolChange: (tool: SidebarTool | null) => void;

  /** External triggers */
  onSearchFocus: () => void;
  onFilterOpen: () => void;
  onInspectToggle: () => void;
  onPathFindStart: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onScreenshot: () => void;

  /** Indicators */
  searchResultCount: number;
  activeFilterCount: number;
  pathActive: boolean;

  /** Sidebar collapsed (show only the collapse toggle) */
  collapsed: boolean;
  onToggleCollapse: () => void;

  darkMode: boolean;
}

// ============================================================================
// TOOL DEFINITIONS
// ============================================================================

interface SidebarToolDef {
  id: SidebarTool;
  label: string;
  icon: React.ReactNode;
  section: 'primary' | 'layout' | 'utility';
}

const SIDEBAR_TOOLS: SidebarToolDef[] = [
  {
    id: 'search',
    label: 'Search',
    section: 'primary',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" />
      </svg>
    ),
  },
  {
    id: 'filter',
    label: 'Filters',
    section: 'primary',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
      </svg>
    ),
  },
  {
    id: 'inspect',
    label: 'Inspect',
    section: 'primary',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
  },
  {
    id: 'operations',
    label: 'Operations',
    section: 'primary',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
      </svg>
    ),
  },
  {
    id: 'layout',
    label: 'Layout',
    section: 'layout',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    id: 'path',
    label: 'Path Finder',
    section: 'layout',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="5" cy="19" r="3" /><circle cx="19" cy="5" r="3" />
        <path d="M5 16V9a4 4 0 0 1 4-4h6" />
      </svg>
    ),
  },
  {
    id: 'expand',
    label: 'Expand/Collapse',
    section: 'layout',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
        <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
      </svg>
    ),
  },
  {
    id: 'screenshot',
    label: 'Screenshot',
    section: 'utility',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
        <circle cx="12" cy="13" r="4" />
      </svg>
    ),
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export function GraphToolSidebar({
  activeTool, onToolChange,
  onSearchFocus, onFilterOpen, onInspectToggle,
  onPathFindStart, onExpandAll, onCollapseAll, onScreenshot,
  searchResultCount, activeFilterCount, pathActive,
  collapsed, onToggleCollapse,
  darkMode,
}: GraphToolSidebarProps) {

  const handleClick = (tool: SidebarToolDef) => {
    switch (tool.id) {
      case 'search': onSearchFocus(); break;
      case 'filter': onFilterOpen(); break;
      case 'inspect': onInspectToggle(); break;
      case 'path': onPathFindStart(); break;
      case 'expand': onExpandAll(); break;
      case 'screenshot': onScreenshot(); break;
      default:
        onToolChange(activeTool === tool.id ? null : tool.id);
    }
  };

  const sections = {
    primary: SIDEBAR_TOOLS.filter(t => t.section === 'primary'),
    layout: SIDEBAR_TOOLS.filter(t => t.section === 'layout'),
    utility: SIDEBAR_TOOLS.filter(t => t.section === 'utility'),
  };

  return (
    <div className={`${styles.sidebar} ${darkMode ? styles.dark : styles.light} ${collapsed ? styles.sidebarCollapsed : ''}`}>

      {!collapsed && (
        <>
          {/* ═══ PRIMARY SECTION ═══ */}
          <div className={styles.sidebarSection}>
            {sections.primary.map(tool => (
              <button
                key={tool.id}
                className={`${styles.sidebarBtn} ${activeTool === tool.id ? styles.sidebarBtnActive : ''}`}
                onClick={() => handleClick(tool)}
                title={tool.label}
              >
                <span className={styles.sidebarIcon}>{tool.icon}</span>
                {/* Badges */}
                {tool.id === 'search' && searchResultCount > 0 && (
                  <span className={styles.sidebarBadge}>{searchResultCount}</span>
                )}
                {tool.id === 'filter' && activeFilterCount > 0 && (
                  <span className={styles.sidebarBadge}>{activeFilterCount}</span>
                )}
              </button>
            ))}
          </div>

          <div className={styles.sidebarDivider} />

          {/* ═══ LAYOUT SECTION ═══ */}
          <div className={styles.sidebarSection}>
            {sections.layout.map(tool => (
              <button
                key={tool.id}
                className={`${styles.sidebarBtn} ${
                  tool.id === 'path' && pathActive ? styles.sidebarBtnActive : ''
                } ${activeTool === tool.id ? styles.sidebarBtnActive : ''}`}
                onClick={() => handleClick(tool)}
                title={tool.label}
              >
                <span className={styles.sidebarIcon}>{tool.icon}</span>
              </button>
            ))}
          </div>

          <div className={styles.sidebarDivider} />

          {/* ═══ UTILITY SECTION ═══ */}
          <div className={styles.sidebarSection}>
            {sections.utility.map(tool => (
              <button
                key={tool.id}
                className={styles.sidebarBtn}
                onClick={() => handleClick(tool)}
                title={tool.label}
              >
                <span className={styles.sidebarIcon}>{tool.icon}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* ═══ COLLAPSE TOGGLE (always visible) ═══ */}
      <div className={styles.sidebarSpacer} />
      <button
        className={styles.sidebarCollapseBtn}
        onClick={onToggleCollapse}
        title={collapsed ? 'Expand tools' : 'Collapse tools'}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          {collapsed
            ? <polyline points="9 18 15 12 9 6" />
            : <polyline points="15 18 9 12 15 6" />
          }
        </svg>
      </button>
    </div>
  );
}