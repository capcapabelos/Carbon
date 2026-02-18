// ═══════════════════════════════════════════════════════════════════
// components/workspace/WorkspaceShell.tsx — v4.0
// ═══════════════════════════════════════════════════════════════════
//
//  Navigation: ToolRail (sidebar) + full-bleed content area.
//  Each tab/module manages its own top navigation bar internally.
//
//  ┌──────────┬────────────────────────────────────────────────────┐
//  │ TOOL     │                                                    │
//  │ RAIL     │   TAB-OWNED NAVIGATION BAR (if any)                │
//  │(BLACK)   ├────────────────────────────────────────────────────┤
//  │ ⬡ logo  │                                                    │
//  │ 📂 files │             ACTIVE VIEW CONTENT                    │
//  │ 🧊 model │       (FilesTab / IntegrationsTab / Graph / etc)   │
//  │ ──       │                                                    │
//  │ 🕐recent │                                                    │
//  │ 🔍search │                                                    │
//  │ 🤖 ai   │                                                    │
//  │ 🔔 notif│                                                    │
//  │ ──       │                                                    │
//  │ 🌙 theme│                                                    │
//  │ ⚙️ sets  │                                                    │
//  │ 👤 user  │                                                    │
//  │ ◀ colaps│                                                    │
//  └──────────┴────────────────────────────────────────────────────┘
//
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, {
  createContext, useContext, useState, useCallback, useMemo,
  useEffect, useRef, type ReactNode,
} from 'react';
import { useUser, UserButton } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  Home, Search, Brain, Bell, Moon, Sun, Settings, X,
  Network, Box, Layers, Plug, Command, Sparkles, Loader2, Globe,
  FolderOpen, Cuboid, Clock,
  PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import dynamic from 'next/dynamic';

// Lazy-load heavy views
const GraphTab    = dynamic(() => import('./tabs/GraphTab'),         { loading: () => <ViewLoader />, ssr: false });
const ObjectTab   = dynamic(() => import('./tabs/ObjectTab'),        { loading: () => <ViewLoader />, ssr: false });
const ExplorerTab = dynamic(() => import('./tabs/ExplorerTab'),      { loading: () => <ViewLoader />, ssr: false });
const GlobeTab    = dynamic(() => import('./tabs/GlobeTab'),         { loading: () => <ViewLoader />, ssr: false });
const WorkflowsTab     = dynamic(() => import('./tabs/WorkflowsTab'),     { loading: () => <ViewLoader />, ssr: false });
const IntegrationsTab  = dynamic(() => import('./tabs/IntegrationsTab'),  { loading: () => <ViewLoader />, ssr: false });
const SettingsTab = dynamic(() => import('./tabs/SettingsTab'),      { loading: () => <ViewLoader />, ssr: false });
const FilesTab    = dynamic(() => import('./tabs/projects/FilesTab'),{ loading: () => <ViewLoader />, ssr: false });
const ModelTab    = dynamic(() => import('./tabs/modelmanager/ModelTab'),         { loading: () => <ViewLoader />, ssr: false });

function ViewLoader() {
  return <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.3 }}>Loading…</div>;
}

// ============================================================================
// TYPES
// ============================================================================

export type TabType =
  | 'home' | 'object' | 'explorer' | 'graph' | 'globe'
  | 'analysis' | 'workflows' | 'integrations' | 'ai-studio'
  | 'settings' | 'files' | 'model';

export interface WorkspaceTab {
  id: string;
  type: TabType;
  label: string;
  color?: string;
  pinned?: boolean;
  closeable?: boolean;
  objectId?: string;
  objectName?: string;
  typeColor?: string;
  typeName?: string;
  query?: string;
  hasChanges?: boolean;
}

/**
 * RecentItem — tracks DEEP views, not generic tabs.
 *
 * Examples:
 *   { iconType: 'folder', label: 'raw', path: 'Files > MyProject > raw', ... }
 *   { iconType: 'source', label: 'S3 Source - DEMO', path: 'Data Connection > S3 Source', ... }
 *   { iconType: 'object', label: 'John Smith', path: 'Explorer > Person', ... }
 *   { iconType: 'project', label: 'Flight Alerts at SFO', path: 'Files > Flight Alerts', ... }
 *   { iconType: 'dataset', label: 'flights', path: 'Files > Flight Alerts > flights', ... }
 */
export type RecentIconType =
  | 'folder' | 'file' | 'project' | 'dataset' | 'notebook'
  | 'source' | 'object' | 'link' | 'app' | 'graph' | 'globe'
  | 'workflow' | 'search' | 'settings' | 'model';

export interface RecentItem {
  /** Unique key for deduplication */
  key: string;
  /** Icon to display in the list */
  iconType: RecentIconType;
  /** Primary label (e.g. folder name, source name, object name) */
  label: string;
  /** Breadcrumb path (e.g. "Files > MyProject > raw") */
  path: string;
  /** When it was visited */
  timestamp: number;
  /** Color for the icon */
  color?: string;
  /** How to navigate back to this view */
  nav: {
    viewType: TabType;
    viewLabel: string;
    objectId?: string;
    objectName?: string;
    typeName?: string;
    typeColor?: string;
    query?: string;
    /** Custom state that the child module can use to restore deep navigation */
    deepState?: Record<string, any>;
  };
}

type PanelType = 'ai' | 'search' | 'notifications' | null;

interface WorkspaceContextType {
  // ── Current view ──
  currentView: WorkspaceTab;
  navigateTo: (cfg: Omit<WorkspaceTab, 'id'> & { id?: string }) => void;
  // ── Recents — child modules call this to track deep views ──
  trackRecent: (item: Omit<RecentItem, 'timestamp'>) => void;
  recents: RecentItem[];
  // ── Quick navigators ──
  openObject: (objectId: string, name: string, typeName?: string, typeColor?: string) => void;
  openExplorer: (query?: string) => void;
  openGraph: () => void;
  openGlobe: () => void;
  openWorkflows: () => void;
  openIntegrations: () => void;
  openFiles: () => void;
  openModel: () => void;
  // ── Panels ──
  activePanel: PanelType;
  setActivePanel: (panel: PanelType) => void;
  togglePanel: (panel: NonNullable<PanelType>) => void;
  // ── Rail ──
  railExpanded: boolean;
  setRailExpanded: (v: boolean) => void;
  // ── Legacy compat (keeps child components working) ──
  tabs: WorkspaceTab[];
  activeTabId: string;
  setActiveTab: (id: string) => void;
  openTab: (tab: Omit<WorkspaceTab, 'id'> & { id?: string }) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (id: string) => void;
  closeAllTabs: () => void;
  pinTab: (id: string) => void;
  unpinTab: (id: string) => void;
  updateTab: (id: string, updates: Partial<WorkspaceTab>) => void;
}

// ============================================================================
// CONTEXT
// ============================================================================

const WorkspaceContext = createContext<WorkspaceContextType | null>(null);

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceShell');
  return ctx;
}

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const RAIL_COLLAPSED = 56;
const RAIL_EXPANDED  = 200;
const PANEL_W = 380;
const RECENTS_W = 320;

const C: Record<string, string> = {
  home: '#007AFF', object: '#06B6D4', explorer: '#6366f1',
  graph: '#06B6D4', globe: '#26A69A', analysis: '#f59e0b',
  workflows: '#BF5AF2', integrations: '#FF9500', 'ai-studio': '#FF2D92',
  settings: '#8E8E93', files: '#4FC3F7', model: '#FF6B6B',
  ai: '#FF2D92', search: '#6366f1', notifications: '#f59e0b',
  recents: '#78909C',
};

const VIEW_ICONS: Record<TabType, any> = {
  home: Home, object: Box, explorer: Search, graph: Network, globe: Globe,
  analysis: Layers, workflows: Network, integrations: Plug, 'ai-studio': Brain,
  settings: Settings, files: FolderOpen, model: Cuboid,
};

const VIEW_LABELS: Record<TabType, string> = {
  home: 'Home', object: 'Object', explorer: 'Explorer', graph: 'Graph',
  globe: 'Globe', analysis: 'Analysis', workflows: 'Canvas',
  integrations: 'Data Connection', 'ai-studio': 'AI Studio',
  settings: 'Settings', files: 'Files', model: 'Model Manager',
};

// ============================================================================
// RECENTS FLYOUT — Popover from sidebar (not a full side-panel)
// ============================================================================

// ── Foundry-style SVG icons for recent items ──

function RecentItemIcon({ iconType, color, size = 14 }: { iconType: RecentIconType; color: string; size?: number }) {
  // Folder — yellow/orange open folder like Foundry
  if (iconType === 'folder') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill={color}>
      <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" />
    </svg>
  );
  // Project — folder with star
  if (iconType === 'project') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none">
      <path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" fill={color} />
      <path d="M9 7l.7 1.5 1.6.2-1.2 1.1.3 1.6L9 10.6l-1.4.8.3-1.6-1.2-1.1 1.6-.2z" fill="#fff" fillOpacity="0.8" />
    </svg>
  );
  // Dataset — table icon (blue-ish in Foundry)
  if (iconType === 'dataset') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <rect x="2" y="3" width="14" height="12" rx="2" />
      <path d="M2 7h14M2 11h14M7 3v12" />
    </svg>
  );
  // Notebook — code notebook
  if (iconType === 'notebook') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <rect x="4" y="2" width="10" height="14" rx="1.5" />
      <path d="M7 5h4M7 8h4M7 11h2" />
      <path d="M2 5h2M2 9h2M2 13h2" />
    </svg>
  );
  // Source — database/plug icon
  if (iconType === 'source') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <ellipse cx="9" cy="5" rx="5" ry="2" />
      <path d="M4 5v8c0 1.1 2.24 2 5 2s5-.9 5-2V5" />
      <path d="M4 9c0 1.1 2.24 2 5 2s5-.9 5-2" />
    </svg>
  );
  // Object — entity dot
  if (iconType === 'object') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none">
      <circle cx="9" cy="9" r="5" fill={color} fillOpacity="0.2" stroke={color} strokeWidth="1.5" />
      <circle cx="9" cy="9" r="2" fill={color} />
    </svg>
  );
  // Link — chain
  if (iconType === 'link') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <path d="M7.5 10.5a3 3 0 004.24 0l2.12-2.12a3 3 0 00-4.24-4.24l-1.06 1.06" />
      <path d="M10.5 7.5a3 3 0 00-4.24 0L4.14 9.62a3 3 0 004.24 4.24l1.06-1.06" />
    </svg>
  );
  // App — grid/window
  if (iconType === 'app') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <rect x="2" y="2" width="14" height="14" rx="2" />
      <path d="M2 6h14M7 6v10" />
    </svg>
  );
  // File — document
  if (iconType === 'file') return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5">
      <path d="M5 2h6l4 4v10a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" />
      <path d="M11 2v4h4" />
    </svg>
  );
  // Workflow
  if (iconType === 'workflow') return <Network size={size} style={{ color }} />;
  // Graph
  if (iconType === 'graph') return <Network size={size} style={{ color }} />;
  // Globe
  if (iconType === 'globe') return <Globe size={size} style={{ color }} />;
  // Search
  if (iconType === 'search') return <Search size={size} style={{ color }} />;
  // Model
  if (iconType === 'model') return <Cuboid size={size} style={{ color }} />;
  // Settings
  if (iconType === 'settings') return <Settings size={size} style={{ color }} />;
  // Fallback
  return <Box size={size} style={{ color }} />;
}

// Default colors per icon type (Foundry palette)
const RECENT_COLORS: Partial<Record<RecentIconType, string>> = {
  folder: '#E8A838', project: '#E8A838', dataset: '#5C7CFA', notebook: '#845EF7',
  source: '#FF9500', object: '#06B6D4', link: '#6366f1', app: '#26A69A',
  file: '#78909C', workflow: '#BF5AF2', graph: '#06B6D4', globe: '#26A69A',
  search: '#6366f1', model: '#FF6B6B', settings: '#8E8E93',
};

function RecentsFlyout({ recents, darkMode, railW, onNavigate, onClose }: {
  recents: RecentItem[]; darkMode: boolean; railW: number;
  onNavigate: (item: RecentItem) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', handler), 10);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', handler); };
  }, [onClose]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const ago = (ts: number) => {
    const d = Date.now() - ts;
    if (d < 60000) return 'just now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
    return `${Math.floor(d / 86400000)}d ago`;
  };

  return (
    <div ref={ref} style={{
      position: 'fixed', left: railW + 6, top: 100,
      width: RECENTS_W, maxHeight: 'calc(100vh - 140px)',
      borderRadius: 12,
      background: darkMode
        ? 'linear-gradient(180deg, #333336, #2c2c2e)'
        : 'linear-gradient(180deg, #fff, #fafafa)',
      border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`,
      boxShadow: darkMode
        ? '0 12px 40px rgba(0,0,0,0.5), 0 0 1px rgba(255,255,255,0.1)'
        : '0 12px 40px rgba(0,0,0,0.12), 0 0 1px rgba(0,0,0,0.04)',
      zIndex: 300, display: 'flex', flexDirection: 'column',
      overflow: 'hidden',
      animation: `wsSlideIn 0.15s ${EASE}`,
    }}>
      {/* Header */}
      <div style={{
        padding: '11px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Clock size={14} style={{ color: C.recents }} />
          <span style={{ fontSize: 13, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>Recents</span>
        </div>
        <button onClick={onClose} style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 22, height: 22, borderRadius: 6, background: 'transparent',
          border: 'none', cursor: 'pointer',
          color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)',
        }}><X size={13} /></button>
      </div>

      {/* List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 6px' }}>
        {recents.length === 0 ? (
          <div style={{ padding: '32px 16px', textAlign: 'center' }}>
            <Clock size={24} style={{ color: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', marginBottom: 8 }} />
            <div style={{ fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)' }}>
              No recent views yet
            </div>
            <div style={{ fontSize: 11, color: darkMode ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)', marginTop: 3 }}>
              Browse folders, open sources, or explore objects — they&apos;ll appear here.
            </div>
          </div>
        ) : (
          recents.map((item) => {
            const color = item.color || RECENT_COLORS[item.iconType] || '#607D8B';
            return (
              <button key={item.key}
                onClick={() => { onNavigate(item); onClose(); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 9, width: '100%',
                  padding: '7px 8px', borderRadius: 7, border: 'none', cursor: 'pointer',
                  background: 'transparent', textAlign: 'left', fontFamily: 'inherit',
                  transition: `background 0.08s ${EASE}`,
                }}
                onMouseEnter={e => e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                {/* Icon — Foundry style per resource type */}
                <div style={{
                  width: 28, height: 28, borderRadius: 7,
                  background: `${color}12`, display: 'flex',
                  alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                }}>
                  <RecentItemIcon iconType={item.iconType} color={color} size={14} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 12, fontWeight: 500,
                    color: darkMode ? '#ddd' : '#1d1d1f',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{item.label}</div>
                  {/* Path as breadcrumb trail */}
                  <div style={{
                    fontSize: 10, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)',
                    marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{item.path}</div>
                </div>
                <span style={{
                  fontSize: 9.5, fontWeight: 500, flexShrink: 0,
                  color: darkMode ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)',
                }}>{ago(item.timestamp)}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// TOOL RAIL — Always black, collapsible
// ============================================================================

function ToolRail({
  darkMode, activePanel, expanded, currentView, showRecents,
  onToggleExpanded, onTogglePanel, onToggleDarkMode,
  onOpenSettings, onOpenFiles, onOpenModel, onOpenHome,
  onOpenGraph, onOpenGlobe, onOpenWorkflows, onOpenIntegrations,
  onToggleRecents,
}: {
  darkMode: boolean; activePanel: PanelType;
  expanded: boolean; currentView: WorkspaceTab; showRecents: boolean;
  onToggleExpanded: () => void;
  onTogglePanel: (p: NonNullable<PanelType>) => void;
  onToggleDarkMode: () => void; onOpenSettings: () => void;
  onOpenFiles: () => void; onOpenModel: () => void;
  onOpenHome: () => void; onOpenGraph: () => void;
  onOpenGlobe: () => void; onOpenWorkflows: () => void;
  onOpenIntegrations: () => void; onToggleRecents: () => void;
}) {
  const { isLoaded, isSignedIn } = useUser();
  const railW = expanded ? RAIL_EXPANDED : RAIL_COLLAPSED;

  const Btn = ({ icon: Icon, label, active, color, onClick, badge }: {
    icon: any; label: string; active?: boolean; color?: string;
    onClick: () => void; badge?: number;
  }) => {
    const [h, setH] = useState(false);
    const ac = color || '#007AFF';
    return (
      <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
        aria-label={label} title={!expanded ? label : undefined}
        style={{
          position: 'relative', display: 'flex', alignItems: 'center',
          gap: 11, width: expanded ? 'calc(100% - 12px)' : 38,
          height: 38, borderRadius: 10, border: 'none', cursor: 'pointer',
          padding: expanded ? '0 12px' : 0, fontFamily: 'inherit',
          justifyContent: expanded ? 'flex-start' : 'center',
          background: active ? `${ac}20` : h ? 'rgba(255,255,255,0.07)' : 'transparent',
          transition: `all 0.2s ${EASE}`, margin: expanded ? '0 6px' : 0,
        }}>
        {active && <div style={{ position: 'absolute', left: expanded ? -6 : -8, width: 3, height: 18, borderRadius: '0 3px 3px 0', background: ac, boxShadow: `0 0 10px ${ac}60` }} />}
        <Icon size={18} style={{ color: active ? ac : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)', transition: `color 0.15s ${EASE}`, flexShrink: 0 }} />
        {expanded && <span style={{ fontSize: 12.5, fontWeight: active ? 600 : 450, letterSpacing: '-0.01em', color: active ? '#fff' : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.45)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', transition: `color 0.15s ${EASE}` }}>{label}</span>}
        {!!badge && badge > 0 && <div style={{ position: expanded ? 'relative' : 'absolute', top: expanded ? undefined : 3, right: expanded ? undefined : 3, marginLeft: expanded ? 'auto' : undefined, minWidth: 15, height: 15, borderRadius: 8, background: '#ef4444', color: '#fff', fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>{badge > 99 ? '99+' : badge}</div>}
      </button>
    );
  };

  const Div = () => <div style={{ width: expanded ? 'calc(100% - 24px)' : 26, height: 1, margin: expanded ? '5px 12px' : '5px 0', background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)' }} />;

  const Label = ({ text }: { text: string }) => {
    if (!expanded) return null;
    return <div style={{ fontSize: 9.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(255,255,255,0.2)', padding: '8px 18px 4px', userSelect: 'none' }}>{text}</div>;
  };

  return (
    <aside style={{
      width: railW, height: '100vh', position: 'fixed', top: 0, left: 0,
      display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center',
      justifyContent: 'space-between', padding: '10px 0 12px', zIndex: 200,
      background: 'linear-gradient(180deg, #2d2d2f 0%, #28282a 100%)',
      borderRight: '1px solid rgba(255,255,255,0.07)',
      boxShadow: '2px 0 20px rgba(0,0,0,0.3), inset -1px 0 0 rgba(255,255,255,0.04)',
      transition: `width 0.25s ${EASE}`, overflow: 'hidden',
    }}>
      {/* Logo */}
      <div style={{ display: 'flex', alignItems: expanded ? 'center' : 'center', flexDirection: expanded ? 'row' : 'column', gap: expanded ? 10 : 0, padding: expanded ? '4px 16px 0' : '4px 0 0', marginBottom: 4 }}>
        <div style={{ width: 32, height: 32, flexShrink: 0 }}>
          <img src="/icons/node.png" alt="StorelyAI" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </div>
      </div>

      <Div />

      {/* Main Navigation */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2, flex: 1, paddingTop: 4, overflowY: 'auto', overflowX: 'hidden' }}>
        <Btn icon={Home}       label="Home"          active={currentView.type === 'home'}         color={C.home}         onClick={onOpenHome} />

        <Div />
        <Label text="Workspace" />
        <Btn icon={FolderOpen}  label="Files"         active={currentView.type === 'files'}        color={C.files}        onClick={onOpenFiles} />
        <Btn icon={Cuboid}      label="Model Manager" active={currentView.type === 'model'}        color={C.model}        onClick={onOpenModel} />

        <Div />
        <Label text="Tools" />
        <Btn icon={Clock}   label="Recents"       active={showRecents}                          color={C.recents}      onClick={onToggleRecents} />
        <Btn icon={Search}  label="Search"        active={activePanel === 'search'}              color={C.search}       onClick={() => onTogglePanel('search')} />
        <Btn icon={Brain}   label="AI Assistant"  active={activePanel === 'ai'}                  color={C.ai}           onClick={() => onTogglePanel('ai')} />
        <Btn icon={Bell}    label="Notifications" active={activePanel === 'notifications'}       color={C.notifications} onClick={() => onTogglePanel('notifications')} badge={0} />
      </div>

      {/* Bottom */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2 }}>
        <Div />
        <Btn icon={darkMode ? Sun : Moon} label={darkMode ? 'Light mode' : 'Dark mode'} onClick={onToggleDarkMode} />
        <Btn icon={Settings} label="Settings" active={currentView.type === 'settings'} onClick={onOpenSettings} />

        {isLoaded && isSignedIn && (
          <div style={{ marginTop: 6, padding: expanded ? '4px 12px' : '4px 0', display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ borderRadius: '50%', padding: 2, background: 'rgba(255,255,255,0.06)', flexShrink: 0 }}>
              <UserButton afterSignOutUrl="/sign-in" />
            </div>
            {expanded && <span style={{ fontSize: 11.5, fontWeight: 450, color: 'rgba(255,255,255,0.4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Account</span>}
          </div>
        )}

        <button onClick={onToggleExpanded} aria-label={expanded ? 'Collapse' : 'Expand'}
          style={{ display: 'flex', alignItems: 'center', justifyContent: expanded ? 'flex-start' : 'center', gap: 10, width: expanded ? 'calc(100% - 12px)' : 38, height: 34, borderRadius: 8, border: 'none', cursor: 'pointer', padding: expanded ? '0 12px' : 0, margin: expanded ? '4px 6px 0' : '4px 0 0', background: 'transparent', color: 'rgba(255,255,255,0.25)', transition: `all 0.15s ${EASE}`, fontFamily: 'inherit' }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.06)'; e.currentTarget.style.color = 'rgba(255,255,255,0.5)'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'rgba(255,255,255,0.25)'; }}>
          {expanded ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          {expanded && <span style={{ fontSize: 11.5, fontWeight: 450 }}>Collapse</span>}
        </button>
      </div>
    </aside>
  );
}

// ============================================================================
// SIDE PANELS: Search, AI, Notifications
// ============================================================================

function PanelHeader({ title, darkMode, onClose }: { title: string; darkMode: boolean; onClose: () => void }) {
  return (
    <div style={{
      height: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0 14px', borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`,
      flexShrink: 0,
    }}>
      <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '-0.01em', color: darkMode ? '#ddd' : '#333' }}>{title}</span>
      <button onClick={onClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.28)' }}><X size={15} /></button>
    </div>
  );
}

function SearchPanel({ darkMode }: { darkMode: boolean }) {
  const { openExplorer, openGraph, openObject, setActivePanel } = useWorkspace();
  const { user } = useUser();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const debRef = useRef<any>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  useEffect(() => {
    clearTimeout(debRef.current);
    if (!q.trim() || !user?.id) { setResults([]); return; }
    debRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/data-map/objects?query=${encodeURIComponent(q.trim())}&limit=8`, { headers: { 'X-User-Id': user.id } });
        const json = await res.json();
        setResults(json.objects || []);
      } catch { setResults([]); }
      setSearching(false);
    }, 250);
    return () => clearTimeout(debRef.current);
  }, [q, user?.id]);

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 11px', borderRadius: 9, background: darkMode ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.028)', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)'}` }}>
        <Search size={15} style={{ color: darkMode ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.28)', flexShrink: 0 }} />
        <input ref={ref} value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && q.trim()) { openExplorer(q.trim()); setActivePanel(null); } }}
          placeholder="Search entities, types…" spellCheck={false}
          style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', fontSize: 13, color: darkMode ? '#ddd' : '#1d1d1f', fontFamily: 'inherit' }} />
        {searching && <Loader2 size={13} style={{ color: '#6366f1', animation: 'spin 1s linear infinite' }} />}
        <kbd style={{ fontSize: 9.5, fontWeight: 600, padding: '2px 5px', borderRadius: 4, background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)', color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)', fontFamily: 'monospace' }}>⏎</kbd>
      </div>
      {results.length > 0 && (
        <>
          <div style={{ fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)', padding: '4px 0 0' }}>Results</div>
          {results.map((obj: any) => (
            <button key={obj.id} onClick={() => { openObject(obj.id, obj.name, obj.typeName, obj.typeColor); setActivePanel(null); }}
              style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px', borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', width: '100%', textAlign: 'left', color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)', fontSize: 12.5, fontWeight: 450, fontFamily: 'inherit' }}
              onMouseEnter={e => e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: obj.typeColor || '#607D8B', flexShrink: 0 }} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{obj.name}</span>
              <span style={{ fontSize: 10, opacity: 0.4, flexShrink: 0 }}>{obj.typeName}</span>
            </button>
          ))}
          {q.trim() && (
            <button onClick={() => { openExplorer(q.trim()); setActivePanel(null); }}
              style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px', borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', width: '100%', textAlign: 'left', color: '#6366f1', fontSize: 12, fontWeight: 550, fontFamily: 'inherit' }}
              onMouseEnter={e => e.currentTarget.style.background = 'rgba(99,102,241,0.06)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <Search size={13} />View all in Explorer →
            </button>
          )}
        </>
      )}
      {!q.trim() && (
        <>
          <div style={{ fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)', padding: '6px 0 2px' }}>Quick actions</div>
          {[
            { label: 'Open Graph View', icon: Network, fn: () => { openGraph(); setActivePanel(null); } },
            { label: 'Open Explorer', icon: Search, fn: () => { openExplorer(); setActivePanel(null); } },
          ].map(a => (
            <button key={a.label} onClick={a.fn} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px', borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', width: '100%', textAlign: 'left', color: darkMode ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)', fontSize: 12.5, fontWeight: 450, fontFamily: 'inherit' }}
              onMouseEnter={e => e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
              <a.icon size={14} />{a.label}
            </button>
          ))}
        </>
      )}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function AIPanel({ darkMode }: { darkMode: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 10, textAlign: 'center', padding: 20 }}>
      <div style={{ width: 48, height: 48, borderRadius: 15, background: `${C.ai}12`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Sparkles size={24} style={{ color: C.ai }} /></div>
      <div style={{ fontSize: 14.5, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>AI Assistant</div>
      <div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)', lineHeight: 1.5, maxWidth: 240 }}>Your AI co-pilot with full Ontology access.</div>
    </div>
  );
}

function NotificationsPanel({ darkMode }: { darkMode: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 10, textAlign: 'center', padding: 20 }}>
      <div style={{ width: 48, height: 48, borderRadius: 15, background: `${C.notifications}12`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Bell size={24} style={{ color: C.notifications }} /></div>
      <div style={{ fontSize: 14.5, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>All caught up</div>
      <div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)', lineHeight: 1.5 }}>Alerts and events will appear here.</div>
    </div>
  );
}

// ============================================================================
// WORKSPACE SHELL — Main Orchestrator
// ============================================================================

const HOME_VIEW: WorkspaceTab = { id: 'home', type: 'home', label: 'Home', pinned: true, closeable: false };

export default function WorkspaceShell({ children }: { children?: ReactNode }) {
  const { darkMode, toggleDarkMode } = useDarkMode();

  // ── Navigation (replaces tabs) ──
  const [currentView, setCurrentView] = useState<WorkspaceTab>(HOME_VIEW);
  const [recents, setRecents] = useState<RecentItem[]>([]);
  const [showRecents, setShowRecents] = useState(false);

  // ── Panels ──
  const [activePanel, setActivePanel] = useState<PanelType>(null);
  const [railExpanded, setRailExpanded] = useState(false);

  const railW = railExpanded ? RAIL_EXPANDED : RAIL_COLLAPSED;

  // ── Load/save recents from localStorage ──
  useEffect(() => {
    try {
      const saved = localStorage.getItem('ws_recents');
      if (saved) setRecents(JSON.parse(saved));
    } catch {}
  }, []);
  useEffect(() => {
    try { localStorage.setItem('ws_recents', JSON.stringify(recents)); } catch {}
  }, [recents]);

  // ── Navigate to a view (NO auto-tracking — modules call trackRecent explicitly) ──
  const navigateTo = useCallback((cfg: Omit<WorkspaceTab, 'id'> & { id?: string }) => {
    const id = cfg.id || `${cfg.type}-${Date.now()}`;
    const next: WorkspaceTab = { ...cfg, id, closeable: cfg.closeable ?? true };
    setCurrentView(next);
  }, []);

  // ── Track a deep view in recents (called by child modules) ──
  const trackRecent = useCallback((item: Omit<RecentItem, 'timestamp'>) => {
    setRecents(prev => {
      const filtered = prev.filter(r => r.key !== item.key);
      return [{ ...item, timestamp: Date.now() }, ...filtered].slice(0, 20);
    });
  }, []);

  // ── Quick navigators ──
  const openObject = useCallback((oid: string, name: string, tn?: string, tc?: string) => {
    navigateTo({ type: 'object', label: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc || '#06B6D4', color: tc || '#06B6D4' });
    // Track objects in recents automatically since they are specific
    trackRecent({
      key: `object:${oid}`,
      iconType: 'object',
      label: name,
      path: `Explorer > ${tn || 'Object'} > ${name}`,
      color: tc || '#06B6D4',
      nav: { viewType: 'object', viewLabel: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc },
    });
  }, [navigateTo, trackRecent]);

  const openExplorer     = useCallback((q?: string) => navigateTo({ id: 'explorer', type: 'explorer', label: q ? `Search: ${q}` : 'Explorer', query: q }), [navigateTo]);
  const openGraph        = useCallback(() => navigateTo({ id: 'graph', type: 'graph', label: 'Graph' }), [navigateTo]);
  const openGlobe        = useCallback(() => navigateTo({ id: 'globe', type: 'globe', label: 'Globe' }), [navigateTo]);
  const openWorkflows    = useCallback(() => navigateTo({ id: 'workflows', type: 'workflows', label: 'Canvas' }), [navigateTo]);
  const openIntegrations = useCallback(() => navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Connection' }), [navigateTo]);
  const openFiles        = useCallback(() => navigateTo({ id: 'files', type: 'files', label: 'Files' }), [navigateTo]);
  const openModel        = useCallback(() => navigateTo({ id: 'model', type: 'model', label: 'Model Manager' }), [navigateTo]);
  const openHome         = useCallback(() => { setCurrentView(HOME_VIEW); }, []);
  const openSettings     = useCallback(() => navigateTo({ id: 'settings', type: 'settings', label: 'Settings' }), [navigateTo]);

  const togglePanel = useCallback((p: NonNullable<PanelType>) => {
    setActivePanel(prev => prev === p ? null : p);
    setShowRecents(false);
  }, []);

  const toggleRecents = useCallback(() => {
    setShowRecents(prev => !prev);
    setActivePanel(null);
  }, []);

  // Navigate from recents — uses the item's nav payload
  const handleRecentNav = useCallback((item: RecentItem) => {
    navigateTo({
      type: item.nav.viewType,
      label: item.nav.viewLabel,
      objectId: item.nav.objectId,
      objectName: item.nav.objectName,
      typeName: item.nav.typeName,
      typeColor: item.nav.typeColor,
      query: item.nav.query,
    });
  }, [navigateTo]);

  // ── Keyboard shortcuts ──
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const m = e.metaKey || e.ctrlKey;
      if (m && e.key === 'k') { e.preventDefault(); togglePanel('search'); }
      if (m && e.key === 'b') { e.preventDefault(); setRailExpanded(p => !p); }
      if (e.key === 'Escape') { setActivePanel(null); setShowRecents(false); }
    };
    document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, [togglePanel]);

  // ── Context ──
  const value = useMemo<WorkspaceContextType>(() => ({
    currentView, navigateTo,
    trackRecent, recents,
    openObject, openExplorer, openGraph, openGlobe,
    openWorkflows, openIntegrations, openFiles, openModel,
    activePanel, setActivePanel, togglePanel,
    railExpanded, setRailExpanded,
    // Legacy compat — openTab maps to navigateTo
    openTab: navigateTo,
    tabs: [currentView],
    activeTabId: currentView.id,
    setActiveTab: () => {},
    closeTab: () => openHome(),
    closeOtherTabs: () => {},
    closeAllTabs: () => openHome(),
    pinTab: () => {},
    unpinTab: () => {},
    updateTab: (id: string, u: Partial<WorkspaceTab>) => {
      setCurrentView(prev => prev.id === id ? { ...prev, ...u } : prev);
    },
  }), [currentView, navigateTo, recents, trackRecent,
    openObject, openExplorer, openGraph, openGlobe, openWorkflows,
    openIntegrations, openFiles, openModel, activePanel, togglePanel,
    railExpanded, openHome]);

  const hasPanel = activePanel !== null;

  return (
    <WorkspaceContext.Provider value={value}>
      <style>{`
        @keyframes wsFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes wsSlideIn { from { transform: translateX(16px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
      `}</style>

      <div style={{
        display: 'flex', height: '100vh', overflow: 'hidden',
        background: 'var(--ws-bg)', color: 'var(--ws-text)',
        fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, sans-serif',
      }}>
        {/* ── Tool Rail ── */}
        <ToolRail
          darkMode={darkMode} activePanel={activePanel}
          expanded={railExpanded} currentView={currentView}
          showRecents={showRecents}
          onToggleExpanded={() => setRailExpanded(p => !p)}
          onTogglePanel={togglePanel} onToggleDarkMode={toggleDarkMode}
          onOpenSettings={openSettings} onOpenFiles={openFiles}
          onOpenModel={openModel} onOpenHome={openHome}
          onOpenGraph={openGraph} onOpenGlobe={openGlobe}
          onOpenWorkflows={openWorkflows} onOpenIntegrations={openIntegrations}
          onToggleRecents={toggleRecents}
        />

        {/* ── Main Content ── */}
        <div style={{
          marginLeft: railW, flex: 1, display: 'flex', flexDirection: 'column',
          height: '100vh',
          transition: `margin-left 0.25s ${EASE}, margin-right 0.25s ${EASE}`,
          marginRight: hasPanel ? PANEL_W : 0,
        }}>
          {/* View content — each tab manages its own navigation bar */}
          <div style={{
            flex: 1,
            overflow: (currentView.type === 'graph' || currentView.type === 'globe') ? 'hidden' : 'auto',
            position: 'relative',
          }}>
            {currentView.type === 'home'         && <div style={{ height: '100%' }}>{children}</div>}
            {currentView.type === 'graph'        && <GraphTab />}
            {currentView.type === 'object'       && <ObjectTab tab={currentView} />}
            {currentView.type === 'explorer'     && <ExplorerTab tab={currentView} />}
            {currentView.type === 'globe'        && <GlobeTab />}
            {currentView.type === 'workflows'    && <WorkflowsTab />}
            {currentView.type === 'integrations' && <IntegrationsTab />}
            {currentView.type === 'settings'     && <SettingsTab />}
            {currentView.type === 'files'        && <FilesTab />}
            {currentView.type === 'model'        && <ModelTab />}
            {currentView.type === 'ai-studio' && (
              <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, opacity: 0.45 }}>
                <div style={{ width: 56, height: 56, borderRadius: 18, background: `${C['ai-studio']}12`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Brain size={28} style={{ color: C['ai-studio'] }} />
                </div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>AI Studio</div>
                <div style={{ fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)' }}>Coming soon</div>
              </div>
            )}
          </div>
        </div>

        {/* ── Side Panel (Search / AI / Notifications) ── */}
        {hasPanel && (
          <div style={{
            position: 'fixed', top: 0, right: 0, width: PANEL_W, height: '100vh',
            background: darkMode
              ? 'linear-gradient(180deg, var(--ws-panel-bg), var(--ws-panel-bg-end))'
              : 'linear-gradient(180deg, var(--ws-panel-bg), var(--ws-panel-bg-end))',
            backdropFilter: 'blur(40px) saturate(180%)',
            borderLeft: `1px solid ${darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`,
            boxShadow: darkMode ? '-4px 0 20px rgba(0,0,0,0.25)' : '-4px 0 20px rgba(0,0,0,0.05)',
            zIndex: 150, display: 'flex', flexDirection: 'column',
            animation: `wsSlideIn 0.2s ${EASE}`,
          }}>
            <PanelHeader
              title={activePanel === 'ai' ? 'AI Assistant' : activePanel === 'search' ? 'Search' : 'Notifications'}
              darkMode={darkMode} onClose={() => setActivePanel(null)} />
            <div style={{ flex: 1, overflow: 'auto' }}>
              {activePanel === 'search'        && <SearchPanel darkMode={darkMode} />}
              {activePanel === 'ai'            && <AIPanel darkMode={darkMode} />}
              {activePanel === 'notifications' && <NotificationsPanel darkMode={darkMode} />}
            </div>
          </div>
        )}

        {/* ── Recents Flyout (popover from rail, not side panel) ── */}
        {showRecents && (
          <RecentsFlyout
            recents={recents}
            darkMode={darkMode}
            railW={railW}
            onNavigate={handleRecentNav}
            onClose={() => setShowRecents(false)}
          />
        )}
      </div>
    </WorkspaceContext.Provider>
  );
}
