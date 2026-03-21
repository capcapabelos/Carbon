// ═══════════════════════════════════════════════════════════════════
// components/workspace/WorkspaceShell.tsx — v7.1
// ═══════════════════════════════════════════════════════════════════
//
//  v7.1 changes:
//   - Pages tab added ('pages' TabType)
//   - New sidebar entry under Files with page/doc icon (#7c3aed)
//   - openPages() helper + context method
//   - Dynamic import for PageTab
//
//  v7.0 changes:
//   - Applications modal (Palantir-style app launcher with categories,
//     search, and detail pane)
//   - 3×3 grid icon in sidebar opens the Applications modal
//   - Favorites system: star an app in the modal to pin it in the sidebar
//     (persisted to localStorage)
//   - Dynamic sidebar: app entries only appear if favorited OR currently
//     active; when the user navigates away from a non-favorited app it
//     disappears from the sidebar
//   - Sidebar restructured: Home, Search, Notifications, Files always
//     visible; Applications button always visible; app shortcuts are
//     dynamic; Recents, dark mode, Ask Ciro, Account at bottom
//
//  v6.7 changes:
//   - Dashboards tab added ('dashboards' TabType)
//   - New sidebar entry under Workspace with dashboard grid icon
//   - openDashboards() helper + context method
//   - Dynamic import for DashboardTab
//
//  v6.6 changes:
//   - Training Studio tab added ('studio' TabType)
//   - New sidebar entry under Workspace with brain/layers icon
//   - openStudio() helper + context method
//   - Dynamic import for StudioTab
//
//  v6.5 changes:
//   - Digital Twin tab added ('twin' TabType)
//   - New sidebar entry under Workspace with concentric-rings icon
//   - openTwin() helper + context method
//   - Dynamic import for TwinTab
//   - Canvas overflow:hidden for twin view (same as graph)
//
//  v6.4 changes:
//   - Data Connection added to sidebar with database icon
//   - Settings replaced with "Ask Ciro" + placeholder icon
//   - AI Assistant panel removed (Ask Ciro is now the AI entry point)
//   - Node graph icon → custom SVG (concentric circles)
//   - Model Manager icon → custom SVG (link/chain)
//
//  v6.3 changes:
//   - Browser history integration: pushState on navigateTo, popstate listener
//     for back/forward button navigation between workspace views
//   - View history stack (sessionStorage) so popstate can restore previous view
//   - Fixed hydration errors: all numeric CSS values converted to strings in Btn/Div
//
//  v6.1 changes:
//    - Persist currentView to sessionStorage on every navigation
//    - Restore on mount → user stays in same module after refresh
//    - deepState is also persisted so modules can read initial state
//
//  IMPORTANT: This only restores the TOP-LEVEL view (e.g. "model",
//  "integrations", "graph"). For deep navigation within a module
//  (e.g. which object type → which object → which tab), each module
//  must persist its own internal state. WorkspaceShell provides
//  deepState as the bridge — modules write to it, and it persists.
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
  Network, Box, Layers, Plug, Command, Sparkles, Loader2,
  FolderOpen, Cuboid, Clock, Database, MessageCircleQuestion,
  PanelLeftClose, PanelLeftOpen, Star,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import dynamic from 'next/dynamic';

const ObjectTab         = dynamic(() => import('./tabs/ObjectTab'),                  { loading: () => <ViewLoader />, ssr: false });
const ExplorerTab       = dynamic(() => import('./tabs/ExplorerTab'),                { loading: () => <ViewLoader />, ssr: false });
const WorkflowsTab      = dynamic(() => import('./tabs/canvas/WorkflowsTab'),              { loading: () => <ViewLoader />, ssr: false });
const IntegrationsTab   = dynamic(() => import('./tabs/IntegrationsTab'),            { loading: () => <ViewLoader />, ssr: false });
const SettingsTab       = dynamic(() => import('./tabs/SettingsTab'),                { loading: () => <ViewLoader />, ssr: false });
const FilesTab          = dynamic(() => import('./tabs/projects/FilesTab'),          { loading: () => <ViewLoader />, ssr: false });
const ModelTab          = dynamic(() => import('./tabs/modelmanager/ModelTab'),      { loading: () => <ViewLoader />, ssr: false });
const NodeTab           = dynamic(() => import('./tabs/node/NodeTab'),               { loading: () => <ViewLoader />, ssr: false });
const TwinTab           = dynamic(() => import('./tabs/twin/TwinTab'),               { loading: () => <ViewLoader />, ssr: false });
const StudioTab         = dynamic(() => import('./tabs/studio/StudioTab'),           { loading: () => <ViewLoader />, ssr: false });
const DashboardTab      = dynamic(() => import('./tabs/dashboards/DashboardTab'),    { loading: () => <ViewLoader />, ssr: false });
const SqlEditorTab      = dynamic(() => import('./tabs/editor/SqlEditorTab'),         { loading: () => <ViewLoader />, ssr: false });
const PageTab           = dynamic(() => import('./tabs/pages/PageTab'),               { loading: () => <ViewLoader />, ssr: false });

import GlobalSearchModal from './GlobalSearchModal';
import ApplicationsModal, { type AppDefinition } from './tabs/applications/ApplicationsTab';

// ============================================================================
// APP DEFINITIONS — all launchable applications
// ============================================================================

const APP_VIEW_MAP: Record<string, TabType> = {
  'model-manager': 'model',
  'node-graph': 'graph',
  'twin': 'twin',
  'canvas': 'workflows',
  'dashboards': 'dashboards',
  'data-connection': 'integrations',
  'training-studio': 'studio',
  'pages': 'pages',
};

// 3×3 grid icon matching the Palantir screenshot
function AppsGridIcon({ size = 18, style }: { size?: number; style?: React.CSSProperties }) {
  const d = size;
  const gap = d / 4.5;
  const r = d / 10;
  const positions = [0, 1, 2];
  const offset = (d - (2 * gap)) / 2;
  return (
    <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} fill="currentColor" style={style}>
      {positions.map(row =>
        positions.map(col => (
          <circle key={`${row}-${col}`} cx={offset + col * gap - offset + d / 2 - gap} cy={offset + row * gap - offset + d / 2 - gap} r={r} />
        ))
      )}
    </svg>
  );
}

// Simpler 3x3 dots icon
function AppsGridDots({ size = 18, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="currentColor" style={style}>
      <circle cx="4" cy="4" r="1.6" />
      <circle cx="9" cy="4" r="1.6" />
      <circle cx="14" cy="4" r="1.6" />
      <circle cx="4" cy="9" r="1.6" />
      <circle cx="9" cy="9" r="1.6" />
      <circle cx="14" cy="9" r="1.6" />
      <circle cx="4" cy="14" r="1.6" />
      <circle cx="9" cy="14" r="1.6" />
      <circle cx="14" cy="14" r="1.6" />
    </svg>
  );
}

// ============================================================================
// FAVORITES PERSISTENCE
// ============================================================================

const FAV_STORAGE_KEY = 'ws_app_favorites';

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

function saveFavorites(favs: string[]) {
  try { localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(favs)); } catch {}
}

function ViewLoader() {
  return <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.3 }}>Loading…</div>;
}

// ============================================================================
// TYPES
// ============================================================================

export type TabType =
  | 'home' | 'object' | 'explorer' | 'graph'
  | 'analysis' | 'workflows' | 'integrations' | 'ai-studio'
  | 'settings' | 'files' | 'model' | 'twin' | 'studio' | 'dashboards'
  | 'sql-editor' | 'pages';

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
  deepState?: Record<string, any>;
}

export type RecentIconType =
  | 'folder' | 'file' | 'project' | 'dataset' | 'notebook'
  | 'source' | 'object' | 'link' | 'app' | 'graph'
  | 'workflow' | 'search' | 'settings' | 'model' | 'twin'
  | 'studio' | 'object_type' | 'dashboard' | 'page';

export interface RecentItem {
  key: string;
  iconType: RecentIconType;
  iconName?: string;
  label: string;
  path: string;
  timestamp: number;
  color?: string;
  nav: {
    viewType: TabType;
    viewLabel: string;
    objectId?: string;
    objectName?: string;
    typeName?: string;
    typeColor?: string;
    query?: string;
    deepState?: Record<string, any>;
  };
}

type PanelType = 'notifications' | null;

interface WorkspaceContextType {
  currentView: WorkspaceTab;
  navigateTo: (cfg: Omit<WorkspaceTab, 'id'> & { id?: string }) => void;
  trackRecent: (item: Omit<RecentItem, 'timestamp'>) => void;
  recents: RecentItem[];
  openObject: (objectId: string, name: string, typeName?: string, typeColor?: string) => void;
  openExplorer: (query?: string) => void;
  openGraph: () => void;
  openWorkflows: () => void;
  openIntegrations: () => void;
  openFiles: () => void;
  openModel: () => void;
  openTwin: () => void;
  openStudio: () => void;
  openDashboards: () => void;
  openPages: () => void;
  activePanel: PanelType;
  setActivePanel: (panel: PanelType) => void;
  togglePanel: (panel: NonNullable<PanelType>) => void;
  railExpanded: boolean;
  setRailExpanded: (v: boolean) => void;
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
// SESSION PERSISTENCE
// ============================================================================

const SESSION_KEY = 'ws_current_view';

function saveViewToSession(view: WorkspaceTab) {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(view)); } catch {}
}

function restoreViewFromSession(): WorkspaceTab | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.type === 'string' && typeof parsed.id === 'string') {
      return parsed as WorkspaceTab;
    }
  } catch {}
  return null;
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
  graph: '#06B6D4', analysis: '#f59e0b',
  workflows: '#BF5AF2', integrations: '#FF9500', 'ai-studio': '#FF2D92',
  settings: '#8E8E93', files: '#4FC3F7', model: '#FF6B6B',
  search: '#6366f1', notifications: '#f59e0b',
  recents: '#78909C', ciro: '#10B981',
  twin: '#c82d2d',
  studio: '#a78bfa',
  dashboards: '#2d72d2',
  pages: '#7c3aed',
};

const VIEW_ICONS: Record<TabType, any> = {
  home: Home, object: Box, explorer: Search, graph: Network,
  analysis: Layers, workflows: Network, integrations: Plug, 'ai-studio': Brain,
  settings: Settings, files: FolderOpen, model: Cuboid, twin: Network,
  studio: Brain,
  dashboards: Layers,
  'sql-editor': Layers,
  pages: Layers,
};

const VIEW_LABELS: Record<TabType, string> = {
  home: 'Home', object: 'Object', explorer: 'Explorer', graph: 'Node',
  analysis: 'Analysis', workflows: 'Canvas',
  integrations: 'Data Connection', 'ai-studio': 'AI Studio',
  settings: 'Settings', files: 'Files', model: 'Model Manager',
  twin: 'Twin',
  studio: 'Training Studio',
  dashboards: 'Dashboards',
  'sql-editor': 'SQL Editor',
  pages: 'Pages',
};

// ============================================================================
// CUSTOM SIDEBAR ICONS
// ============================================================================

function NodeGraphIcon({ size = 18, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
      <circle cx="9" cy="9" r="6" />
      <circle cx="9" cy="9" r="2" fill="rgba(45,114,210,0.15)" />
    </svg>
  );
}

function ModelManagerIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/model.png"
      alt="Data Connection"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(255, 149, 0, 0.20))',
      }}
    />
  );
}

function TwinIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/twin.png"
      alt="Twin"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(200, 45, 45, 0.20))',
      }}
    />
  );
}

function CanvasIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/canvas.png"
      alt="Canvas"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(191, 90, 242, 0.20))',
      }}
    />
  );
}

function DataConnectionIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/data.png"
      alt="Data Connection"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(255, 149, 0, 0.20))',
      }}
    />
  );
}

function FolderIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/folder.png"
      alt="Files"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(79, 195, 247, 0.20))',
      }}
    />
  );
}

function StudioIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/icons/studio.webp"
      alt="Training Studio"
      width={size}
      height={size}
      draggable={false}
      style={{
        objectFit: 'contain',
        filter: 'drop-shadow(0 0 2px rgba(167, 139, 250, 0.20))',
      }}
    />
  );
}

function DashboardsIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="2" y="2" width="8" height="5.5" rx="1.5" />
      <rect x="12" y="2" width="8" height="8.5" rx="1.5" />
      <rect x="2" y="9.5" width="8" height="10.5" rx="1.5" />
      <rect x="12" y="12.5" width="8" height="7.5" rx="1.5" />
    </svg>
  );
}

function SqlEditorIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4h12M3 8h8M3 12h5" />
      <path d="M14 10l-2.5 2.5L14 15" />
      <path d="M16.5 10l-2.5 2.5 2.5 2.5" strokeOpacity="0.5" />
    </svg>
  );
}

// ============================================================================
// RECENTS FLYOUT
// ============================================================================

function RecentItemIcon({ iconType, iconName, color, size = 14 }: { iconType: RecentIconType; iconName?: string; color: string; size?: number }) {
  if (iconType === 'folder') return <svg width={size} height={size} viewBox="0 0 18 18" fill={color}><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>;
  if (iconType === 'project') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" fill={color} /><path d="M9 7l.7 1.5 1.6.2-1.2 1.1.3 1.6L9 10.6l-1.4.8.3-1.6-1.2-1.1 1.6-.2z" fill="#fff" fillOpacity="0.8" /></svg>;
  if (iconType === 'dataset') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
  if (iconType === 'notebook') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><rect x="4" y="2" width="10" height="14" rx="1.5" /><path d="M7 5h4M7 8h4M7 11h2" /><path d="M2 5h2M2 9h2M2 13h2" /></svg>;
  if (iconType === 'source') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><ellipse cx="9" cy="5" rx="5" ry="2" /><path d="M4 5v8c0 1.1 2.24 2 5 2s5-.9 5-2V5" /><path d="M4 9c0 1.1 2.24 2 5 2s5-.9 5-2" /></svg>;
  if (iconType === 'object') return iconName ? renderIconByName(iconName, size, color) : <svg width={size} height={size} viewBox="0 0 18 18" fill="none"><circle cx="9" cy="9" r="5" fill={color} fillOpacity="0.2" stroke={color} strokeWidth="1.5" /><circle cx="9" cy="9" r="2" fill={color} /></svg>;
  if (iconType === 'object_type') return iconName ? renderIconByName(iconName, size, color) : <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" /><path d="M2.5 5.75L9 9.5l6.5-3.75" /><path d="M9 16V9.5" /></svg>;
  if (iconType === 'link') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><path d="M7.5 10.5a3 3 0 004.24 0l2.12-2.12a3 3 0 00-4.24-4.24l-1.06 1.06" /><path d="M10.5 7.5a3 3 0 00-4.24 0L4.14 9.62a3 3 0 004.24 4.24l1.06-1.06" /></svg>;
  if (iconType === 'app') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><rect x="2" y="2" width="14" height="14" rx="2" /><path d="M2 6h14M7 6v10" /></svg>;
  if (iconType === 'file') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><path d="M5 2h6l4 4v10a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" /><path d="M11 2v4h4" /></svg>;
  if (iconType === 'workflow') return <Network size={size} style={{ color }} />;
  if (iconType === 'graph') return <Network size={size} style={{ color }} />;
  if (iconType === 'search') return <Search size={size} style={{ color }} />;
  if (iconType === 'model') return <Cuboid size={size} style={{ color }} />;
  if (iconType === 'settings') return <Settings size={size} style={{ color }} />;
  if (iconType === 'twin') return <img src="/icons/twin.png" alt="Twin" width={size} height={size} style={{ objectFit: 'contain' }} draggable={false} />;
  if (iconType === 'studio') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.4"><path d="M9 2l6 3.5v7L9 16l-6-3.5v-7L9 2z" /><path d="M3 5.5L9 9l6-3.5" /><path d="M9 16V9" /></svg>;
  if (iconType === 'dashboard') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.3"><rect x="2" y="2" width="6" height="4" rx="1" /><rect x="10" y="2" width="6" height="7" rx="1" /><rect x="2" y="8" width="6" height="8" rx="1" /><rect x="10" y="11" width="6" height="5" rx="1" /></svg>;
  if (iconType === 'page') return <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke={color} strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /><path d="M7 9h4M7 12h2" /></svg>;
  return <Box size={size} style={{ color }} />;
}

const RECENT_COLORS: Partial<Record<RecentIconType, string>> = {
  folder: '#E8A838', project: '#E8A838', dataset: '#5C7CFA', notebook: '#845EF7',
  source: '#FF9500', object: '#06B6D4', link: '#6366f1', app: '#26A69A',
  file: '#78909C', workflow: '#BF5AF2', graph: '#06B6D4',
  search: '#6366f1', model: '#FF6B6B', settings: '#8E8E93',
  twin: '#c82d2d',
  studio: '#a78bfa', object_type: '#2d72d2',
  dashboard: '#2d72d2',
  page: '#7c3aed',
};

function RecentsFlyout({ recents, darkMode, railW, onNavigate, onClose }: {
  recents: RecentItem[]; darkMode: boolean; railW: number;
  onNavigate: (item: RecentItem) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const handler = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); }; const t = setTimeout(() => document.addEventListener('mousedown', handler), 10); return () => { clearTimeout(t); document.removeEventListener('mousedown', handler); }; }, [onClose]);
  useEffect(() => { const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', handler); return () => document.removeEventListener('keydown', handler); }, [onClose]);
  const ago = (ts: number) => { const d = Date.now() - ts; if (d < 60000) return 'just now'; if (d < 3600000) return `${Math.floor(d / 60000)}m ago`; if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`; return `${Math.floor(d / 86400000)}d ago`; };

  return (
    <div ref={ref} style={{ position: 'fixed', left: railW + 6, top: 100, width: RECENTS_W, maxHeight: 'calc(100vh - 140px)', borderRadius: 12, background: darkMode ? 'linear-gradient(180deg, #333336, #2c2c2e)' : 'linear-gradient(180deg, #fff, #fafafa)', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`, boxShadow: darkMode ? '0 12px 40px rgba(0,0,0,0.5), 0 0 1px rgba(255,255,255,0.1)' : '0 12px 40px rgba(0,0,0,0.12), 0 0 1px rgba(0,0,0,0.04)', zIndex: 300, display: 'flex', flexDirection: 'column', overflow: 'hidden', animation: `wsSlideIn 0.15s ${EASE}` }}>
      <div style={{ padding: '11px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Clock size={14} style={{ color: C.recents }} /><span style={{ fontSize: 13, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>Recents</span></div>
        <button onClick={onClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: 6, background: 'transparent', border: 'none', cursor: 'pointer', color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)' }}><X size={13} /></button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 6px' }}>
        {recents.length === 0 ? (
          <div style={{ padding: '32px 16px', textAlign: 'center' }}>
            <Clock size={24} style={{ color: darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', marginBottom: 8 }} />
            <div style={{ fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)' }}>No recent views yet</div>
            <div style={{ fontSize: 11, color: darkMode ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)', marginTop: 3 }}>Browse folders, open sources, or explore objects — they&apos;ll appear here.</div>
          </div>
        ) : (
          recents.map((item) => {
            const color = item.color || RECENT_COLORS[item.iconType] || '#607D8B';
            return (
              <button key={item.key} onClick={() => { onNavigate(item); onClose(); }}
                style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 8px', borderRadius: 7, border: 'none', cursor: 'pointer', background: 'transparent', textAlign: 'left', fontFamily: 'inherit', transition: `background 0.08s ${EASE}` }}
                onMouseEnter={e => e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                <div style={{ width: 28, height: 28, borderRadius: 7, background: `${color}12`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><RecentItemIcon iconType={item.iconType} iconName={item.iconName} color={color} size={14} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: darkMode ? '#ddd' : '#1d1d1f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</div>
                  <div style={{ fontSize: 10, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.path}</div>
                </div>
                <span style={{ fontSize: 9.5, fontWeight: 500, flexShrink: 0, color: darkMode ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)' }}>{ago(item.timestamp)}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// APP SIDEBAR ENTRY — div-based row with interactive star (no nested buttons)
// ============================================================================

function AppSidebarEntry({ label, active, color, expanded, isFav, customIcon, onClick, onToggleFav }: {
  label: string; active?: boolean; color?: string; expanded: boolean;
  isFav: boolean; customIcon?: React.ReactNode;
  onClick: () => void; onToggleFav: () => void;
}) {
  const [h, setH] = useState(false);
  const ac = color || '#007AFF';
  const railExpanded = expanded;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      title={!railExpanded ? label : undefined}
      onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter') onClick(); }}
      onMouseEnter={() => setH(true)}
      onMouseLeave={() => setH(false)}
      style={{
        position: 'relative', display: 'flex', alignItems: 'center', gap: '11px',
        width: railExpanded ? 'calc(100% - 12px)' : '38px', height: '38px',
        borderRadius: '10px', border: 'none', cursor: 'pointer', outline: 'none',
        padding: railExpanded ? '0 12px' : '0px', fontFamily: 'inherit',
        justifyContent: railExpanded ? 'flex-start' : 'center',
        background: active ? `${ac}20` : h ? 'rgba(255,255,255,0.07)' : 'transparent',
        transition: `all 0.2s ${EASE}`, margin: railExpanded ? '0 6px' : '0px',
        userSelect: 'none',
      }}
    >
      {active && <div style={{ position: 'absolute', left: railExpanded ? '-6px' : '-8px', width: '3px', height: '18px', borderRadius: '0 3px 3px 0', background: ac, boxShadow: `0 0 10px ${ac}60` }} />}
      {customIcon ? (
        <div style={{ width: 22, height: 22, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: active ? ac : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)', transition: `color 0.15s ${EASE}` }}>{customIcon}</div>
      ) : null}
      {railExpanded && (
        <span style={{
          fontSize: 12.5, fontWeight: active ? 600 : 450, letterSpacing: '-0.01em',
          color: active ? '#fff' : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.45)',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          transition: `color 0.15s ${EASE}`, flex: 1, minWidth: 0,
        }}>{label}</span>
      )}
      {/* Star: visible on hover OR when favorited (expanded only) */}
      {railExpanded && (h || isFav) && (
        <button
          onClick={e => { e.stopPropagation(); onToggleFav(); }}
          title={isFav ? 'Unpin from sidebar' : 'Pin to sidebar'}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 22, height: 22, borderRadius: 6,
            background: 'transparent', border: 'none', cursor: 'pointer',
            color: isFav ? '#f59e0b' : 'rgba(255,255,255,0.2)',
            flexShrink: 0, padding: 0, transition: `color 0.12s ${EASE}`,
          }}
          onMouseEnter={e => { if (!isFav) e.currentTarget.style.color = 'rgba(255,255,255,0.45)'; }}
          onMouseLeave={e => { if (!isFav) e.currentTarget.style.color = 'rgba(255,255,255,0.2)'; }}
        >
          <Star size={12} fill={isFav ? '#f59e0b' : 'none'} stroke={isFav ? '#f59e0b' : 'currentColor'} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

// ============================================================================
// TOOL RAIL
// ============================================================================

function ToolRail({
  darkMode, activePanel, expanded, currentView, showRecents,
  favorites, appDefinitions,
  onToggleExpanded, onTogglePanel, onToggleDarkMode,
  onOpenFiles, onOpenModel, onOpenHome,
  onOpenGraph, onOpenWorkflows, onOpenIntegrations,
  onOpenTwin, onOpenStudio, onOpenDashboards, onOpenSqlEditor,
  onOpenPages,
  onToggleRecents, onOpenGlobalSearch, onOpenAskCiro,
  onOpenAppsModal, onOpenApp,
  onToggleFavorite,
}: {
  darkMode: boolean; activePanel: PanelType;
  expanded: boolean; currentView: WorkspaceTab; showRecents: boolean;
  favorites: string[]; appDefinitions: AppDefinition[];
  onToggleExpanded: () => void;
  onTogglePanel: (p: NonNullable<PanelType>) => void;
  onToggleDarkMode: () => void;
  onOpenFiles: () => void; onOpenModel: () => void;
  onOpenHome: () => void; onOpenGraph: () => void;
  onOpenWorkflows: () => void;
  onOpenIntegrations: () => void;
  onOpenTwin: () => void;
  onOpenStudio: () => void;
  onOpenDashboards: () => void;
  onOpenSqlEditor: () => void;
  onOpenPages: () => void;
  onToggleRecents: () => void;
  onOpenGlobalSearch: () => void;
  onOpenAskCiro: () => void;
  onOpenAppsModal: () => void;
  onOpenApp: (app: AppDefinition) => void;
  onToggleFavorite: (appId: string) => void;
}) {
  const { isLoaded, isSignedIn } = useUser();
  const railW = expanded ? RAIL_EXPANDED : RAIL_COLLAPSED;

  // Map app id → open handler
  const appOpeners: Record<string, () => void> = {
    'model-manager': onOpenModel,
    'node-graph': onOpenGraph,
    'twin': onOpenTwin,
    'canvas': onOpenWorkflows,
    'dashboards': onOpenDashboards,
    'data-connection': onOpenIntegrations,
    'training-studio': onOpenStudio,
    'pages': onOpenPages,
  };

  // Map app id → viewType for active detection
  const appViewTypes: Record<string, TabType> = {
    'model-manager': 'model',
    'node-graph': 'graph',
    'twin': 'twin',
    'canvas': 'workflows',
    'dashboards': 'dashboards',
    'data-connection': 'integrations',
    'training-studio': 'studio',
    'pages': 'pages',
  };

  // Determine which apps to show in sidebar: favorited OR currently active
  const visibleApps = appDefinitions.filter(app => {
    const isFav = favorites.includes(app.id);
    const isActive = currentView.type === appViewTypes[app.id];
    return isFav || isActive;
  });

  // Map app id → icon component
  const appIcons: Record<string, React.ReactNode> = {
    'model-manager': <ModelManagerIcon size={18} />,
    'node-graph': <NodeGraphIcon size={18} />,
    'twin': <TwinIcon size={22} />,
    'canvas': <CanvasIcon size={22} />,
    'dashboards': <DashboardsIcon size={20} />,
    'data-connection': <DataConnectionIcon size={22} />,
    'training-studio': <StudioIcon size={22} />,
    'pages': <svg width={18} height={18} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /><path d="M7 9h4M7 12h2" /></svg>,
  };

  const Btn = ({ icon: Icon, label, active, color, onClick, badge, customIcon }: { icon?: any; label: string; active?: boolean; color?: string; onClick: () => void; badge?: number; customIcon?: React.ReactNode }) => {
    const [h, setH] = useState(false);
    const ac = color || '#007AFF';
    return (
      <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} aria-label={label} title={!expanded ? label : undefined}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '11px', width: expanded ? 'calc(100% - 12px)' : '38px', height: '38px', borderRadius: '10px', border: 'none', cursor: 'pointer', padding: expanded ? '0 12px' : '0px', fontFamily: 'inherit', justifyContent: expanded ? 'flex-start' : 'center', background: active ? `${ac}20` : h ? 'rgba(255,255,255,0.07)' : 'transparent', transition: `all 0.2s ${EASE}`, margin: expanded ? '0 6px' : '0px' }}>
        {active && <div style={{ position: 'absolute', left: expanded ? '-6px' : '-8px', width: '3px', height: '18px', borderRadius: '0 3px 3px 0', background: ac, boxShadow: `0 0 10px ${ac}60` }} />}
        {customIcon ? (
          <div style={{ width: 22, height: 22, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: active ? ac : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)', transition: `color 0.15s ${EASE}` }}>{customIcon}</div>
        ) : Icon ? (
          <Icon size={18} style={{ color: active ? ac : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)', transition: `color 0.15s ${EASE}`, flexShrink: 0 }} />
        ) : null}
        {expanded && <span style={{ fontSize: 12.5, fontWeight: active ? 600 : 450, letterSpacing: '-0.01em', color: active ? '#fff' : h ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.45)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', transition: `color 0.15s ${EASE}` }}>{label}</span>}
        {!!badge && badge > 0 && <div style={{ position: expanded ? 'relative' : 'absolute', top: expanded ? undefined : '3px', right: expanded ? undefined : '3px', marginLeft: expanded ? 'auto' : undefined, minWidth: '15px', height: '15px', borderRadius: '8px', background: '#ef4444', color: '#fff', fontSize: '9px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>{badge > 99 ? '99+' : badge}</div>}
      </button>
    );
  };

  const Div = () => <div style={{ width: expanded ? 'calc(100% - 24px)' : '26px', height: '1px', margin: expanded ? '5px 12px' : '5px 0px', background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)' }} />;
  const Label = ({ text }: { text: string }) => { if (!expanded) return null; return <div style={{ fontSize: 9.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(255,255,255,0.2)', padding: '8px 18px 4px', userSelect: 'none' }}>{text}</div>; };

  return (
    <aside style={{ width: railW, height: '100vh', position: 'fixed', top: 0, left: 0, display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', justifyContent: 'space-between', padding: '10px 0 12px', zIndex: 200, background: 'linear-gradient(180deg, #2d2d2f 0%, #28282a 100%)', borderRight: '1px solid rgba(255,255,255,0.07)', boxShadow: '2px 0 20px rgba(0,0,0,0.3), inset -1px 0 0 rgba(255,255,255,0.04)', transition: `width 0.25s ${EASE}`, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: expanded ? 'center' : 'center', flexDirection: expanded ? 'row' : 'column', gap: expanded ? 10 : 0, padding: expanded ? '4px 16px 0' : '4px 0 0', marginBottom: 4 }}>
        <div style={{ width: 32, height: 32, flexShrink: 0 }}><img src="/icons/node.png" alt="Node" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /></div>
      </div>
      <Div />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2, flex: 1, paddingTop: 4, overflowY: 'auto', overflowX: 'hidden' }}>
        {/* ── Fixed: Home ── */}
        <Btn icon={Home} label="Home" active={currentView.type === 'home'} color={C.home} onClick={onOpenHome} />
        <Btn icon={Search} label="Search…" active={false} color={C.search} onClick={onOpenGlobalSearch} />
        <Btn icon={Bell} label="Notifications" active={activePanel === 'notifications'} color={C.notifications} onClick={() => onTogglePanel('notifications')} badge={0} />
        <Div />
        {/* ── Fixed: Files (always visible, like Palantir's "Files") ── */}
        <Label text="Files" />
        <Btn label="Files" active={currentView.type === 'files'} color={C.files} onClick={onOpenFiles} customIcon={<FolderIcon size={22} />} />
        {/* ── Applications button (3×3 grid icon) ── */}
        <Btn label="Applications" active={false} color="#8E8E93" onClick={onOpenAppsModal} customIcon={<AppsGridDots size={18} />} />
        <Div />
        {/* ── APPLICATIONS section: only favorites + currently active ── */}
        {visibleApps.length > 0 && (
          <>
            {expanded ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 18px 4px', userSelect: 'none' }}>
                <span style={{ fontSize: 9.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(255,255,255,0.2)' }}>Applications</span>
                <button onClick={onOpenAppsModal} style={{ fontSize: 10, fontWeight: 500, color: 'rgba(255,255,255,0.25)', background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', fontFamily: 'inherit' }} onMouseEnter={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.5)')} onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.25)')}>View all</button>
              </div>
            ) : <Label text="" />}
            {visibleApps.map(app => {
              const isActive = currentView.type === appViewTypes[app.id];
              const isFav = favorites.includes(app.id);
              return (
                <AppSidebarEntry
                  key={app.id}
                  label={app.name}
                  active={isActive}
                  color={app.color}
                  expanded={expanded}
                  isFav={isFav}
                  customIcon={appIcons[app.id] || null}
                  onClick={appOpeners[app.id] || (() => onOpenApp(app))}
                  onToggleFav={() => onToggleFavorite(app.id)}
                />
              );
            })}
            <Div />
          </>
        )}
        {/* ── Tools ── */}
        <Label text="Tools" />
        <Btn icon={Clock} label="Recents" active={showRecents} color={C.recents} onClick={onToggleRecents} />
        <Btn label="SQL Editor" active={currentView.type === 'sql-editor'} color="#a6e3a1" onClick={onOpenSqlEditor} customIcon={<SqlEditorIcon size={18} />} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2 }}>
        <Div />
        <Btn icon={darkMode ? Sun : Moon} label={darkMode ? 'Light mode' : 'Dark mode'} onClick={onToggleDarkMode} />
        <Btn icon={MessageCircleQuestion} label="Ask Ciro" color={C.ciro} onClick={onOpenAskCiro} />
        {isLoaded && isSignedIn && (
          <div style={{ marginTop: 6, padding: expanded ? '4px 12px' : '4px 0', display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ borderRadius: '50%', padding: 2, background: 'rgba(255,255,255,0.06)', flexShrink: 0 }}><UserButton afterSignOutUrl="/sign-in" /></div>
            {expanded && <span style={{ fontSize: 11.5, fontWeight: 450, color: 'rgba(255,255,255,0.4)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Account</span>}
          </div>
        )}
        <button onClick={onToggleExpanded} aria-label={expanded ? 'Collapse' : 'Expand'}
          style={{ display: 'flex', alignItems: 'center', justifyContent: expanded ? 'flex-start' : 'center', gap: '10px', width: expanded ? 'calc(100% - 12px)' : '38px', height: '34px', borderRadius: '8px', border: 'none', cursor: 'pointer', padding: expanded ? '0 12px' : '0px', margin: expanded ? '4px 6px 0' : '4px 0px 0px', background: 'transparent', color: 'rgba(255,255,255,0.25)', transition: `all 0.15s ${EASE}`, fontFamily: 'inherit' }}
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
// SIDE PANELS
// ============================================================================

function PanelHeader({ title, darkMode, onClose }: { title: string; darkMode: boolean; onClose: () => void }) {
  return (
    <div style={{ height: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 14px', borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`, flexShrink: 0 }}>
      <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '-0.01em', color: darkMode ? '#ddd' : '#333' }}>{title}</span>
      <button onClick={onClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.28)' }}><X size={15} /></button>
    </div>
  );
}

function NotificationsPanel({ darkMode }: { darkMode: boolean }) {
  return (<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 10, textAlign: 'center', padding: 20 }}><div style={{ width: 48, height: 48, borderRadius: 15, background: `${C.notifications}12`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Bell size={24} style={{ color: C.notifications }} /></div><div style={{ fontSize: 14.5, fontWeight: 600, color: darkMode ? '#ddd' : '#333' }}>All caught up</div><div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)', lineHeight: 1.5 }}>Alerts and events will appear here.</div></div>);
}

// ============================================================================
// WORKSPACE SHELL
// ============================================================================

const HOME_VIEW: WorkspaceTab = { id: 'home', type: 'home', label: 'Home', pinned: true, closeable: false };

export default function WorkspaceShell({ children }: { children?: ReactNode }) {
  const { darkMode, toggleDarkMode } = useDarkMode();

  // ── ALWAYS start with HOME_VIEW to match server render ──
  // Session restore happens in useEffect to avoid hydration mismatch
  const [currentView, setCurrentView] = useState<WorkspaceTab>(HOME_VIEW);
  const [hasMounted, setHasMounted] = useState(false);

  const [recents, setRecents] = useState<RecentItem[]>([]);
  const [showRecents, setShowRecents] = useState(false);
  const [activePanel, setActivePanel] = useState<PanelType>(null);
  const [railExpanded, setRailExpanded] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showAppsModal, setShowAppsModal] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);

  const railW = railExpanded ? RAIL_EXPANDED : RAIL_COLLAPSED;

  useEffect(() => { try { const saved = localStorage.getItem('ws_recents'); if (saved) setRecents(JSON.parse(saved)); } catch {} }, []);
  useEffect(() => { try { localStorage.setItem('ws_recents', JSON.stringify(recents)); } catch {} }, [recents]);
  // Load favorites from localStorage
  useEffect(() => { setFavorites(loadFavorites()); }, []);

  const toggleFavorite = useCallback((appId: string) => {
    setFavorites(prev => {
      const next = prev.includes(appId) ? prev.filter(id => id !== appId) : [...prev, appId];
      saveFavorites(next);
      return next;
    });
  }, []);

  // Build app definitions (with React icons) — memoized
  const appDefinitions = useMemo<AppDefinition[]>(() => [
    { id: 'model-manager', name: 'Model Manager', description: 'Define and manage ontology object types, link types, and data models.', category: 'Models', icon: <ModelManagerIcon size={18} />, color: C.model, viewType: 'model' },
    { id: 'node-graph', name: 'Node', description: 'Visualize and analyze complex relationships between objects and systems.', category: 'Analytics & Operations', icon: <NodeGraphIcon size={18} />, color: C.graph, viewType: 'graph' },
    { id: 'twin', name: 'Twin', description: 'Build and interact with a digital twin of your real-world operations.', category: 'Analytics & Operations', icon: <TwinIcon size={18} />, color: C.twin, viewType: 'twin' },
    { id: 'canvas', name: 'Canvas', description: 'Design and orchestrate automated workflows with a visual editor.', category: 'Application Development', icon: <CanvasIcon size={18} />, color: C.workflows, viewType: 'workflows' },
    { id: 'dashboards', name: 'Dashboards', description: 'Visualize, analyze, and build interactive dashboards from object and time series data.', category: 'Analytics & Operations', icon: <DashboardsIcon size={18} />, color: C.dashboards, viewType: 'dashboards' },
    { id: 'data-connection', name: 'Data Connection', description: 'Connect to external data sources and configure live sync integrations.', category: 'Data Integration', icon: <DataConnectionIcon size={18} />, color: C.integrations, viewType: 'integrations' },
    { id: 'training-studio', name: 'Training Studio', description: 'Train, fine-tune, and evaluate machine learning models.', category: 'AI / ML', icon: <StudioIcon size={18} />, color: C.studio, viewType: 'studio' },
    { id: 'pages', name: 'Page', description: 'Create rich-text documents, embed charts and data widgets, and generate templated reports.', category: 'Analytics & Operations', icon: <svg width={18} height={18} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /><path d="M7 9h4M7 12h2" /></svg>, color: C.pages, viewType: 'pages' },
  ], []);

  // handleOpenApp defined after navigateTo

  // ── Restore from session AFTER mount (avoids hydration mismatch) ──
  useEffect(() => {
    // If returning from OAuth callback, force navigate to integrations
    let restored: WorkspaceTab | null = null;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('oauth_callback')) {
        restored = { id: 'integrations', type: 'integrations', label: 'Data Connection', closeable: true };
      }
    } catch {}

    if (!restored) {
      restored = restoreViewFromSession();
    }

    if (restored && restored.type !== 'home') {
      setCurrentView(restored);
    }
    try {
      const v = restored || HOME_VIEW;
      window.history.replaceState({ wsView: v.type, wsId: v.id }, '', undefined);
    } catch {}
    setHasMounted(true);
  }, []);

  // ── Persist view to session on every change (skip initial HOME) ──
  useEffect(() => {
    if (!hasMounted) return;
    saveViewToSession(currentView);
  }, [currentView, hasMounted]);

  // ── Browser history ──
  const isPopNav = useRef(false);

  const navigateTo = useCallback((cfg: Omit<WorkspaceTab, 'id'> & { id?: string }) => {
    const id = cfg.id || `${cfg.type}-${Date.now()}`;
    const next: WorkspaceTab = { ...cfg, id, closeable: cfg.closeable ?? true };
    setCurrentView(next);

    // Push to browser history (skip if this came from popstate)
    if (!isPopNav.current) {
      try { window.history.pushState({ wsView: next.type, wsId: next.id }, '', undefined); } catch {}
    }
    isPopNav.current = false;
  }, []);

  // popstate: browser back/forward → restore from the state we pushed
  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      const state = e.state;
      if (state?.wsView) {
        // We stored the full view in sessionStorage keyed by id
        const key = `ws_hist_${state.wsId}`;
        try {
          const raw = sessionStorage.getItem(key);
          if (raw) {
            const view = JSON.parse(raw) as WorkspaceTab;
            isPopNav.current = true;
            setCurrentView(view);
            saveViewToSession(view);
            return;
          }
        } catch {}
        // Fallback: navigate to the view type's default
        isPopNav.current = true;
        const fallback: WorkspaceTab = { id: state.wsId || state.wsView, type: state.wsView, label: state.wsLabel || state.wsView, closeable: true };
        setCurrentView(fallback);
        saveViewToSession(fallback);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Store each view in sessionStorage keyed by its history id (for popstate restore)
  useEffect(() => {
    if (!hasMounted) return;
    try {
      const key = `ws_hist_${currentView.id}`;
      sessionStorage.setItem(key, JSON.stringify(currentView));
    } catch {}
  }, [currentView, hasMounted]);

  const trackRecent = useCallback((item: Omit<RecentItem, 'timestamp'>) => {
    setRecents(prev => {
      const filtered = prev.filter(r => r.key !== item.key);
      return [{ ...item, timestamp: Date.now() }, ...filtered].slice(0, 20);
    });
  }, []);

  const openObject = useCallback((oid: string, name: string, tn?: string, tc?: string) => {
    navigateTo({ type: 'object', label: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc || '#06B6D4', color: tc || '#06B6D4' });
    trackRecent({ key: `object:${oid}`, iconType: 'object', label: name, path: `Explorer > ${tn || 'Object'} > ${name}`, color: tc || '#06B6D4', nav: { viewType: 'object', viewLabel: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc } });
  }, [navigateTo, trackRecent]);

  const openExplorer     = useCallback((q?: string) => navigateTo({ id: 'explorer', type: 'explorer', label: q ? `Search: ${q}` : 'Explorer', query: q }), [navigateTo]);
  const openGraph        = useCallback(() => navigateTo({ id: 'graph', type: 'graph', label: 'Node' }), [navigateTo]);
  const openWorkflows    = useCallback(() => navigateTo({ id: 'workflows', type: 'workflows', label: 'Canvas' }), [navigateTo]);
  const openIntegrations = useCallback(() => navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Connection' }), [navigateTo]);
  const openFiles        = useCallback(() => navigateTo({ id: 'files', type: 'files', label: 'Files' }), [navigateTo]);
  const openModel        = useCallback(() => navigateTo({ id: 'model', type: 'model', label: 'Model Manager' }), [navigateTo]);
  const openTwin         = useCallback(() => navigateTo({ id: 'twin', type: 'twin', label: 'Twin' }), [navigateTo]);
  const openStudio       = useCallback(() => navigateTo({ id: 'studio', type: 'studio', label: 'Training Studio' }), [navigateTo]);
  const openDashboards   = useCallback(() => navigateTo({ id: 'dashboards', type: 'dashboards', label: 'Dashboards' }), [navigateTo]);
  const openSqlEditor    = useCallback(() => navigateTo({ id: 'sql-editor', type: 'sql-editor', label: 'SQL Editor' }), [navigateTo]);
  const openPages        = useCallback(() => navigateTo({ id: 'pages', type: 'pages', label: 'Pages' }), [navigateTo]);
  const openHome = useCallback(() => {
  setCurrentView({ ...HOME_VIEW });
  setActivePanel(null);
  setShowRecents(false);
  if (!isPopNav.current) {
    try { window.history.pushState({ wsView: 'home', wsId: 'home' }, '', undefined); } catch {}
  }
  isPopNav.current = false;
}, []);
  const openSettings     = useCallback(() => navigateTo({ id: 'settings', type: 'settings', label: 'Settings' }), [navigateTo]);

  // Open app from Applications modal
  const handleOpenApp = useCallback((app: AppDefinition) => {
    const viewType = app.viewType as TabType;
    navigateTo({ id: app.id, type: viewType, label: app.name });
  }, [navigateTo]);

  // Ask Ciro — placeholder: for now just logs / can be wired to a modal or panel
  const openAskCiro = useCallback(() => {
    // TODO: Wire to Ciro chat modal / panel
    console.log('[WorkspaceShell] Ask Ciro triggered');
  }, []);

  const togglePanel = useCallback((p: NonNullable<PanelType>) => { setActivePanel(prev => prev === p ? null : p); setShowRecents(false); }, []);
  const toggleRecents = useCallback(() => { setShowRecents(prev => !prev); setActivePanel(null); }, []);

  const handleRecentNav = useCallback((item: RecentItem) => {
    navigateTo({ type: item.nav.viewType, label: item.nav.viewLabel, objectId: item.nav.objectId, objectName: item.nav.objectName, typeName: item.nav.typeName, typeColor: item.nav.typeColor, query: item.nav.query, deepState: item.nav.deepState });
  }, [navigateTo]);

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const m = e.metaKey || e.ctrlKey;
      if (m && e.key === 'k') { e.preventDefault(); setShowGlobalSearch(prev => !prev); }
      if (m && e.key === 'b') { e.preventDefault(); setRailExpanded(p => !p); }
      if (e.key === 'Escape') { setActivePanel(null); setShowRecents(false); setShowGlobalSearch(false); }
    };
    document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, []);

  const value = useMemo<WorkspaceContextType>(() => ({
    currentView, navigateTo, trackRecent, recents,
    openObject, openExplorer, openGraph, openWorkflows, openIntegrations, openFiles, openModel, openTwin, openStudio, openDashboards, openPages,
    activePanel, setActivePanel, togglePanel, railExpanded, setRailExpanded,
    openTab: navigateTo, tabs: [currentView], activeTabId: currentView.id,
    setActiveTab: () => {}, closeTab: () => openHome(),
    closeOtherTabs: () => {}, closeAllTabs: () => openHome(),
    pinTab: () => {}, unpinTab: () => {},
    updateTab: (id: string, u: Partial<WorkspaceTab>) => { setCurrentView(prev => prev.id === id ? { ...prev, ...u } : prev); },
  }), [currentView, navigateTo, recents, trackRecent, openObject, openExplorer, openGraph, openWorkflows, openIntegrations, openFiles, openModel, openTwin, openStudio, openDashboards, openPages, activePanel, togglePanel, railExpanded, openHome]);

  const hasPanel = activePanel !== null;

  return (
    <WorkspaceContext.Provider value={value}>
      <style>{`@keyframes wsFadeIn{from{opacity:0}to{opacity:1}}@keyframes wsSlideIn{from{transform:translateX(16px);opacity:0}to{transform:translateX(0);opacity:1}}`}</style>
      <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: 'var(--ws-bg)', color: 'var(--ws-text)', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, sans-serif' }}>
        <ToolRail darkMode={darkMode} activePanel={activePanel} expanded={railExpanded} currentView={currentView} showRecents={showRecents} favorites={favorites} appDefinitions={appDefinitions} onToggleExpanded={() => setRailExpanded(p => !p)} onTogglePanel={togglePanel} onToggleDarkMode={toggleDarkMode} onOpenFiles={openFiles} onOpenModel={openModel} onOpenHome={openHome} onOpenGraph={openGraph} onOpenWorkflows={openWorkflows} onOpenIntegrations={openIntegrations} onOpenTwin={openTwin} onOpenStudio={openStudio} onOpenDashboards={openDashboards} onOpenSqlEditor={openSqlEditor} onOpenPages={openPages} onToggleRecents={toggleRecents} onOpenGlobalSearch={() => setShowGlobalSearch(true)} onOpenAskCiro={openAskCiro} onOpenAppsModal={() => setShowAppsModal(true)} onOpenApp={handleOpenApp} onToggleFavorite={toggleFavorite} />
        <div style={{ marginLeft: railW, flex: 1, display: 'flex', flexDirection: 'column', height: '100vh', transition: `margin-left 0.25s ${EASE}, margin-right 0.25s ${EASE}`, marginRight: hasPanel ? PANEL_W : 0 }}>
          <div style={{ flex: 1, overflow: (currentView.type === 'graph' || currentView.type === 'twin' || currentView.type === 'pages') ? 'hidden' : 'auto', position: 'relative' }}>
            {currentView.type === 'home'         && <div style={{ height: '100%' }}>{children}</div>}
            {currentView.type === 'object'       && <ObjectTab tab={currentView} />}
            {currentView.type === 'explorer'     && <ExplorerTab tab={currentView} />}
            {currentView.type === 'workflows'    && <WorkflowsTab />}
            {currentView.type === 'integrations' && <IntegrationsTab />}
            {currentView.type === 'settings'     && <SettingsTab />}
            {currentView.type === 'files'        && <FilesTab />}
            {currentView.type === 'model'        && <ModelTab />}
            {currentView.type === 'graph'        && <NodeTab />}
            {currentView.type === 'twin'         && <TwinTab />}
            {currentView.type === 'studio'       && <StudioTab />}
            {currentView.type === 'dashboards'   && <DashboardTab />}
            {currentView.type === 'sql-editor'   && <SqlEditorTab />}
            {currentView.type === 'pages'        && <PageTab />}
            {currentView.type === 'ai-studio' && (
              <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, opacity: 0.45 }}>
                <div style={{ width: 56, height: 56, borderRadius: 18, background: `${C['ai-studio']}12`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Brain size={28} style={{ color: C['ai-studio'] }} /></div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>AI Studio</div>
                <div style={{ fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)' }}>Coming soon</div>
              </div>
            )}
          </div>
        </div>
        {hasPanel && (
          <div style={{ position: 'fixed', top: 0, right: 0, width: PANEL_W, height: '100vh', background: darkMode ? 'linear-gradient(180deg, var(--ws-panel-bg), var(--ws-panel-bg-end))' : 'linear-gradient(180deg, var(--ws-panel-bg), var(--ws-panel-bg-end))', backdropFilter: 'blur(40px) saturate(180%)', borderLeft: `1px solid ${darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`, boxShadow: darkMode ? '-4px 0 20px rgba(0,0,0,0.25)' : '-4px 0 20px rgba(0,0,0,0.05)', zIndex: 150, display: 'flex', flexDirection: 'column', animation: `wsSlideIn 0.2s ${EASE}` }}>
            <PanelHeader title="Notifications" darkMode={darkMode} onClose={() => setActivePanel(null)} />
            <div style={{ flex: 1, overflow: 'auto' }}><NotificationsPanel darkMode={darkMode} /></div>
          </div>
        )}
        <GlobalSearchModal open={showGlobalSearch} onClose={() => setShowGlobalSearch(false)} />
        <ApplicationsModal open={showAppsModal} onClose={() => setShowAppsModal(false)} apps={appDefinitions} favorites={favorites} onToggleFavorite={toggleFavorite} onOpenApp={handleOpenApp} darkMode={darkMode} />
        {showRecents && <RecentsFlyout recents={recents} darkMode={darkMode} railW={railW} onNavigate={handleRecentNav} onClose={() => setShowRecents(false)} />}
      </div>
    </WorkspaceContext.Provider>
  );
}