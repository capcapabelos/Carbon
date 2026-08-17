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
//   - Lineage overflow:hidden for twin view (same as graph)
//
//  v6.4 changes:
//   - Data Gateway added to sidebar with database icon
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
import { useRouter, useSearchParams } from 'next/navigation';
import { useUser, UserButton, useOrganization } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import {
  Home, Search, Brain, Bell, Moon, Sun, Settings, X,
  Network, Box, Layers, Plug, Command, Loader2,
  FolderOpen, Cuboid, Clock, Database,
  PanelLeftClose, PanelLeftOpen, Star,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import LineageIcon from '@/components/workspace/shared/LineageIcon';
import { prepareIntegrationsDeepLink } from '@/components/workspace/tabs/integrationsNav';
import IoMark from '@/components/brand/IoMark';
import { BRAND_NAME } from '@/lib/brand/wordmark';
import { getAppRootUrl } from '@/lib/workspace/url';
import {
  platformNavTarget,
  platformNavIdForShellView,
  type PlatformShellView,
} from '@/lib/workspace/platformNav';
import { WS_VIEW_PARAM } from '@/lib/workspace/openInWorkspaceShell';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { renderDatasetIcon, DATASET_COLOR } from '@/lib/icons/dataset';
import { BI_COLOR, BI_ICON, BI_LABEL } from '@/lib/icons/bi';
import dynamic from 'next/dynamic';
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';

const ObjectTab         = dynamic(() => import('./tabs/ObjectTab'),                  { loading: () => <ViewLoader />, ssr: false });
const ExplorerTab       = dynamic(() => import('./tabs/ExplorerTab'),                { loading: () => <ViewLoader />, ssr: false });
const WorkflowsTab      = dynamic(() => import('./tabs/canvas/WorkflowsTab'),              { loading: () => <ViewLoader />, ssr: false });
const IntegrationsTab   = dynamic(() => import('./tabs/IntegrationsTab'),            { loading: () => <ViewLoader />, ssr: false });
const SettingsTab       = dynamic(() => import('./tabs/SettingsTab'),                { loading: () => <ViewLoader />, ssr: false });
const FilesTab          = dynamic(() => import('@/components/workspace-carbon/files/FilesTab'), { loading: () => <ViewLoader />, ssr: false });
const WorkspaceHomeTab  = dynamic(() => import('@/components/workspace-carbon/home/WorkspaceHomeTab'), { loading: () => <ViewLoader />, ssr: false });
const QueryHistoryView  = dynamic(() => import('@/components/workspace-carbon/queryhistory/QueryHistoryView'), { loading: () => <ViewLoader />, ssr: false });
const LineageShellView  = dynamic(() => import('@/components/workspace-carbon/lineage/LineageShellView'), { loading: () => <ViewLoader />, ssr: false });
const ModelTab          = dynamic(() => import('./tabs/modelmanager/ModelTab'),      { loading: () => <ViewLoader />, ssr: false });
const LineageTab        = dynamic(() => import('./tabs/lineage/LineageTab'),          { loading: () => <ViewLoader />, ssr: false });
const GraphsTab         = dynamic(() => import('./tabs/graphs/GraphTab'),            { loading: () => <ViewLoader />, ssr: false });
const StudioTab         = dynamic(() => import('./tabs/studio/StudioTab'),           { loading: () => <ViewLoader />, ssr: false });
const JupyterTab        = dynamic(() => import('./tabs/jupyter/JupyterTab'),         { loading: () => <ViewLoader />, ssr: false });
const DashboardTab      = dynamic(() => import('./tabs/dashboards/DashboardTab'),    { loading: () => <ViewLoader />, ssr: false });
const CarbonSqlEditor   = dynamic(() => import('./tabs/editor-carbon/CarbonSqlEditor'), { loading: () => <ViewLoader />, ssr: false });
const PageTab           = dynamic(() => import('./tabs/pages/PageTab'),               { loading: () => <ViewLoader />, ssr: false });
const DatasetTab        = dynamic(() => import('./tabs/datasets/DatasetTab'),         { loading: () => <ViewLoader />, ssr: false });
const PipelinesTab      = dynamic(() => import('./tabs/pipelines/PipelinesTab'),      { loading: () => <ViewLoader />, ssr: false });
const MapTab            = dynamic(() => import('./tabs/map/MapTab'),                   { loading: () => <ViewLoader />, ssr: false });
const ObjectExplorerTab = dynamic(() => import('./tabs/objectexplorer/ObjectExplorerTab'), { loading: () => <ViewLoader />, ssr: false });
const DataAssetView     = dynamic(() => import('./tabs/mediaset/DataAssetView'),       { loading: () => <ViewLoader />, ssr: false });
const CodeFileView      = dynamic(() => import('./tabs/codefile/CodeFileView'),         { loading: () => <ViewLoader />, ssr: false });
const OrganizationTab   = dynamic(() => import('./tabs/organization/OrganizationTab'), { loading: () => <ViewLoader />, ssr: false });
const CiroPanel         = dynamic(() => import('./tabs/ciro/CiroPanel'),              { ssr: false });
const BITab             = dynamic(() => import('./tabs/bi/BITab'),                      { loading: () => <ViewLoader />, ssr: false });
const SemanticGraphTab  = dynamic(() => import('./tabs/semantic/SemanticGraphTab'),      { loading: () => <ViewLoader />, ssr: false });
const OpenMetadataEnclave = dynamic(() => import('./tabs/semantic/OpenMetadataEnclave'),  { loading: () => <ViewLoader />, ssr: false });
const ObservabilityTab  = dynamic(() => import('./tabs/semantic/ObservabilityTab'),       { loading: () => <ViewLoader />, ssr: false });

import GlobalSearchModal from './GlobalSearchModal';
import ApplicationsModal, { type AppDefinition } from './tabs/applications/ApplicationsTab';
import { openProjectFile } from './tabs/projects/openProjectFile';
export type { AppDefinition };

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
  'datasets-studio': 'datasets',
  'pipelines': 'pipelines',
  'map': 'map',
  'object-explorer': 'object-explorer',
  'vscode': 'code-file',
  'semantic-graph': 'semantic-graph',
  'openmetadata': 'openmetadata',
  'observability': 'observability',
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
  | 'sql-editor' | 'pages' | 'datasets' | 'organization' | 'jupyter'
  | 'pipelines' | 'map' | 'object-explorer' | 'media-set'
  | 'code-file' | 'bi' | 'semantic-graph' | 'openmetadata' | 'observability'
  // Home de Workspaces (launcher de aplicaciones sobre el catálogo). Es un
  // tipo propio y NO reutiliza 'home': 'home' renderiza `children` —la página
  // del dashboard— y el launcher cuelga de Projects › Workspaces.
  | 'workspace-home'
  // Sección propia de Query History (components/workspace-carbon/queryhistory)
  // — peer de 'sql-editor', no una pestaña suya. PlatformSidebar ya traía la
  // hoja 'sql.query-history' sin mapeo; este tipo es lo que le faltaba.
  | 'query-history'
  // Shell de Lineage migrado a Carbon (components/workspace-carbon/lineage)
  // — distinto de 'graph' (el LineageTab/LineageEditor viejo, --ws-*, que
  // sigue vivo para node-graph/openGraph). PlatformSidebar ya traía la hoja
  // 'catalog.lineage' sin mapeo; este tipo apunta la UI nueva ahí.
  | 'lineage';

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
  | 'source' | 'object' | 'link' | 'app' | 'graph' | 'lineage'
  | 'workflow' | 'search' | 'settings' | 'model'
  | 'studio' | 'object_type' | 'action_type'
  | 'dashboard' | 'page' | 'dataset_tab' | 'pipeline' | 'table_export'
  | 'sql' | 'python';
// NB: `'twin'` was removed in 2026-04 — the legacy Twin tab is gone.
// `'graph'` now represents an instance of the new Graphs feature (blue
// bp graph icon), and `'lineage'` represents the Lineage editor
// (red bp data-lineage icon). Existing recents persisted under the old
// `'twin'` key are stripped at load time below in `migrateRecents`.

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

type PanelType = 'notifications' | 'ciro' | null;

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
  openDatasets: () => void;
  openOrganization: () => void;
  openJupyter: () => void;
  openPipelines: () => void;
  openMap: () => void;
  openObjectExplorer: () => void;
  openVSCode: () => void;
  openGlobalSearch: () => void;
  appDefinitions: AppDefinition[];
  favorites: string[];
  toggleFavorite: (appId: string) => void;
  openApp: (app: AppDefinition) => void;
  openApplicationsModal: () => void;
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

export const WorkspaceContext = createContext<WorkspaceContextType | null>(null);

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
const RAIL_COLLAPSED = 46;
const RAIL_EXPANDED  = 216;
const PANEL_W = 380;
// The Claude assistant panel is a touch wider than the generic side panels so
// the chat composer (model selector + voice controls) breathes like claude.ai.
const CIRO_PANEL_W = 440;
const RECENTS_W = 320;

const C: Record<string, string> = {
  home: '#007AFF', object: '#06B6D4', explorer: '#6366f1',
  graph: '#CF3F38', analysis: '#f59e0b',
  workflows: '#F59E0B', integrations: '#2D8659', 'ai-studio': '#FF2D92',
  settings: '#8E8E93', files: '#E8A838', model: '#E07B39',
  search: '#6366f1', notifications: '#f59e0b',
  recents: '#78909C', ciro: '#D97757',
  twin: '#2d72d2',
  studio: '#8B5CF6',
  dashboards: '#7c3aed',
  pages: '#2d72d2',
  datasets: '#2D8659',
  organization: '#8B5CF6',
  jupyter: '#F37726',
  pipelines: '#3b82f6',
  map: '#15803d',
  'object-explorer': '#6366f1',
  'sql-editor': '#8E8E93',
  'query-history': '#8E8E93',
  lineage: '#C9A227',
  'code-file': '#0078D4',
  'bi': BI_COLOR,
  'semantic-graph': '#14b8a6',
  'openmetadata': '#14b8a6',
  'observability': '#d29922',
};

const VIEW_ICONS: Record<TabType, any> = {
  home: Home, object: Box, explorer: Search, graph: Network,
  analysis: Layers, workflows: Network, integrations: Plug, 'ai-studio': Brain,
  settings: Settings, files: FolderOpen, model: Cuboid, twin: Network,
  studio: Brain,
  dashboards: Layers,
  'sql-editor': Layers,
  'query-history': Clock,
  lineage: Network,
  pages: Layers,
  datasets: Database,
  organization: Layers,
  jupyter: Brain,
  pipelines: Network,
  map: Network,
  'object-explorer': Search,
  'media-set': Layers,
  'code-file': Layers,
  'bi': Layers,
  'semantic-graph': Network,
  'openmetadata': Layers,
  'observability': Layers,
  'workspace-home': Home,
};

const VIEW_LABELS: Record<TabType, string> = {
  home: 'Home', object: 'Object', explorer: 'Explorer', graph: 'Lineage',
  analysis: 'Analysis', workflows: 'Workflow Builder',
  integrations: 'Data Gateway', 'ai-studio': 'AI Studio',
  settings: 'Settings', files: 'Files', model: 'Ontology Manager',
  twin: 'Graph Designer',
  studio: 'Training Studio',
  dashboards: 'Dashboard',
  'sql-editor': 'SQL Editor',
  'query-history': 'Query History',
  lineage: 'Lineage',
  pages: 'Notepad',
  datasets: 'Dataset',
  organization: 'Organization',
  jupyter: 'Jupyter',
  pipelines: 'Data Pipeline',
  map: 'Map',
  'object-explorer': 'Object Explorer',
  'media-set': 'Media set',
  'code-file': 'Code file',
  'bi': BI_LABEL,
  'semantic-graph': 'Semantic Context Graph',
  'openmetadata': 'OpenMetadata',
  'observability': 'Observabilidad del dato',
  'workspace-home': 'Workspaces',   // mismo label que `openWorkspaceHome`
};

// ============================================================================
// CUSTOM SIDEBAR ICONS
// ============================================================================

// Blueprint icon wrappers — uses renderIconByName from IconColorPicker
function BpIcon({ name, size = 18, color = 'currentColor', shaded = false }: { name: string; size?: number; color?: string; shaded?: boolean }) {
  return renderIconByName(name, size, color, shaded) ?? <span style={{ width: size, height: size }} />;
}

// ============================================================================
// RECENTS FLYOUT
// ============================================================================

const RECENT_ICON_MAP: Record<string, string> = {
  folder: 'folder-open', project: 'projects', dataset: 'th',
  notebook: 'manual', source: 'database', object: 'symbol-circle',
  object_type: 'cube', link: 'link', action_type: 'flash', app: 'grid-view',
  file: 'document', workflow: 'flow-branch',
  // `graph` = an instance of the new Graphs feature (blue bp graph icon).
  // `lineage` = the Lineage editor (red bp data-lineage icon).
  graph: 'graph', lineage: 'data-lineage',
  search: 'search', model: 'cube', settings: 'cog',
  studio: 'layers', dashboard: 'timeline-area-chart',
  page: 'page-layout', dataset_tab: 'th', pipeline: 'flow-branch', table_export: 'cloud-upload',
};

export function RecentItemIcon({ iconType, iconName, color, size = 14 }: { iconType: RecentIconType; iconName?: string; color: string; size?: number }) {
  // The Lineage artifact has a bespoke silver+gold glyph (LineageIcon) —
  // the single source of truth shown wherever the canvas icon appears, so it
  // wins over any stored iconName/color.
  if (iconType === 'lineage') return <LineageIcon size={size} />;
  // Canonical identity for sources + notebooks — always the data-cloud gray /
  // console orange glyph regardless of any stored colour, matching FileTypeIcon.
  if (iconType === 'source') return <BpIcon name="data-cloud" size={size} color="var(--ws-text-tertiary, #8b949e)" />;
  if (iconType === 'notebook') return <BpIcon name="console" size={size} color="#F37726" />;
  // Canonical table_export glyph — same as FileTypeIcon (cloud-upload / grey).
  if (iconType === 'table_export') return <BpIcon name="cloud-upload" size={size} color="var(--ws-text-tertiary, #8b949e)" />;
  // SQL / Python code files — the brand SVGs (same as FileTypeIcon).
  if (iconType === 'sql') return <img src="/icons/sql.svg" alt="" width={size} height={size} style={{ objectFit: 'contain', display: 'block' }} />;
  if (iconType === 'python') return <img src="/icons/python.svg" alt="" width={size} height={size} style={{ objectFit: 'contain', display: 'block' }} />;
  // If a custom iconName is provided (e.g. object with its type icon), use it
  if (iconName) return <BpIcon name={iconName} size={size} color={color} />;
  const bpName = RECENT_ICON_MAP[iconType] || 'document';
  return <BpIcon name={bpName} size={size} color={color} />;
}

export const RECENT_COLORS: Partial<Record<RecentIconType, string>> = {
  folder: '#E8A838', project: '#E8A838', dataset: DATASET_COLOR, notebook: '#F37726',
  source: '#8b949e', object: '#06B6D4', link: '#6366f1', app: '#26A69A',
  file: '#78909C', workflow: '#F59E0B',
  // graph = new Graphs feature (blue); lineage = Lineage (silver+gold LineageIcon,
  // gold accent for the tinted backdrop — no longer the legacy red).
  graph: '#2d72d2', lineage: '#C9A227',
  search: '#6366f1', model: '#E07B39', settings: '#8E8E93',
  studio: '#8B5CF6', object_type: '#2d72d2', action_type: '#E07B39',
  dashboard: '#7c3aed',
  page: '#2d72d2',
  pipeline: '#3b82f6',
  table_export: '#8b949e',
};

// ─────────────────────────────────────────────────────────────────
// Recents migration / cleanup
// ─────────────────────────────────────────────────────────────────
// Strip recents that point at features that no longer exist. Right
// now the only deprecation is the legacy Twin tab — every persisted
// item with `iconType: 'twin'` (or `nav.viewType: 'twin'` AND no
// deepState, i.e. the bare Twin tab itself) gets dropped at load
// time so the flyout never surfaces dead links.
//
// IMPORTANT: items with `nav.viewType: 'twin' + deepState.graphId`
// are NOT deprecated — that's how the new Graphs feature deep-links
// (the legacy `'twin'` TabType key was repurposed for it). We keep
// those, just normalise their visual identity to the new graph icon.
function migrateRecents(items: any[]): RecentItem[] {
  if (!Array.isArray(items)) return [];
  const out: RecentItem[] = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const iconType = it.iconType as string | undefined;
    const navType = it?.nav?.viewType as string | undefined;
    const deepGraphId = it?.nav?.deepState?.graphId;

    // Drop the bare Twin tab — it has no replacement at all.
    if (iconType === 'twin' && !deepGraphId) continue;

    // Repaint legacy `'twin'` icon entries that DO have a deep
    // graph link (these are graph instances stored under the
    // repurposed `twin` TabType) into the new `'graph'` visual.
    if (iconType === 'twin' && deepGraphId) {
      out.push({
        ...(it as RecentItem),
        iconType: 'graph',
        color: '#2d72d2',
      });
      continue;
    }
    // Dataset artifacts must open in their integral Project & Files detail
    // view (DataAssetView under 'media-set'), never the Datasets tab. Rewrite
    // any recent persisted before this rule that still targets 'datasets'.
    if (iconType === 'dataset' && navType === 'datasets') {
      const dsp = (it?.nav?.deepState ?? {}) as Record<string, any>;
      out.push({
        ...(it as RecentItem),
        nav: {
          viewType: 'media-set',
          viewLabel: it?.nav?.viewLabel ?? it.label,
          deepState: {
            kind: 'dataset',
            mediaSetFileId: dsp.fileId ?? dsp.mediaSetFileId ?? null,
            mediaSetName: it.label,
            datasetId: dsp.selectedDatasetId ?? dsp.datasetId ?? null,
            projectId: dsp.projectId ?? null,
          },
        },
      });
      continue;
    }

    // Anything else passes through untouched.
    if (navType) out.push(it as RecentItem);
  }
  return out;
}

function RecentsFlyout({ recents, darkMode, railW, anchorY, onNavigate, onClose }: {
  recents: RecentItem[]; darkMode: boolean; railW: number; anchorY?: number | null;
  onNavigate: (item: RecentItem) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const handler = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); }; const t = setTimeout(() => document.addEventListener('mousedown', handler), 10); return () => { clearTimeout(t); document.removeEventListener('mousedown', handler); }; }, [onClose]);
  useEffect(() => { const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', handler); return () => document.removeEventListener('keydown', handler); }, [onClose]);
  const ago = (ts: number) => { const d = Date.now() - ts; if (d < 60000) return 'just now'; if (d < 3600000) return `${Math.floor(d / 60000)}m ago`; if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`; return `${Math.floor(d / 86400000)}d ago`; };

  const bg = darkMode ? '#1e1e20' : '#ffffff';
  const borderC = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  const textPrimary = darkMode ? '#e8e8ea' : '#1d1d1f';
  const textSecondary = darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.45)';
  const textTertiary = darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.25)';
  const hoverBg = darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)';
  // Outer perimeter only — the same fine, elegant grey hairline the pipeline
  // canvas draws around its artifacts. The interior recents stay container-less
  // and packed tight; only the menu itself is outlined.
  const outlineC = darkMode ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.4)';

  // Anchor the flyout to the Recents rail icon: a caret points back at the
  // icon's vertical centre and the card grows out of it (rather than floating
  // at a detached fixed offset). `anchorY` is the icon's viewport-space centre,
  // measured when the rail button is clicked; we fall back to a sane top if it
  // was opened without a measurement (e.g. programmatically).
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const anchor = anchorY ?? 96;
  const CARET_INSET = 20;
  const top = Math.max(12, Math.min(anchor - CARET_INSET, vh - 240));
  const maxH = Math.max(200, Math.min(vh - top - 16, 420));
  const caretTop = Math.max(CARET_INSET, Math.min(anchor - top, maxH - CARET_INSET));

  return (
    <div ref={ref} style={{
      position: 'fixed', left: railW + 10, top, width: RECENTS_W,
      zIndex: 300,
      transformOrigin: `0px ${caretTop}px`,
      animation: `wsRecentsIn 0.16s ${EASE}`,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    }}>
      {/* Caret — a solid pointer that sits ABOVE the card (zIndex 3) so its fill
          masks the card's left border at the junction and reads as one seamless
          tab pointing back at the Recents icon */}
      <div style={{
        position: 'absolute', left: -7, top: caretTop - 9, width: 18, height: 18,
        background: bg, borderLeft: `1px solid ${outlineC}`, borderBottom: `1px solid ${outlineC}`,
        borderBottomLeftRadius: 1, transform: 'rotate(45deg)', zIndex: 3,
      }} />

      {/* Card — owns the height cap + scroll; clips its own rounded corners */}
      <div style={{
        position: 'relative', zIndex: 2, maxHeight: maxH,
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
        borderRadius: 6, background: bg, border: `1px solid ${outlineC}`,
        boxShadow: darkMode
          ? '0 16px 48px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06)'
          : '0 16px 48px rgba(0,0,0,0.1), 0 0 0 1px rgba(0,0,0,0.03)',
      }}>
      {/* Header */}
      <div style={{ padding: '14px 16px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${borderC}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Clock size={15} style={{ color: C.recents }} />
          <span style={{ fontSize: 14, fontWeight: 600, color: textPrimary, letterSpacing: '-0.01em' }}>Recents</span>
        </div>
        <button onClick={onClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: textTertiary, transition: `color 0.1s` }}
          onMouseEnter={e => e.currentTarget.style.color = textSecondary}
          onMouseLeave={e => e.currentTarget.style.color = textTertiary}>
          <X size={14} />
        </button>
      </div>

      {/* List */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px' }}>
        {(() => {
          const navRecents = recents.filter(r => r.iconType !== 'search');
          if (navRecents.length === 0) return (
            <div style={{ padding: '40px 20px', textAlign: 'center' }}>
              <Clock size={28} style={{ color: textTertiary, marginBottom: 10 }} />
              <div style={{ fontSize: 13.5, fontWeight: 500, color: textSecondary }}>No recent views yet</div>
              <div style={{ fontSize: 12, color: textTertiary, marginTop: 4, lineHeight: 1.45 }}>Browse folders, open sources, or explore objects — they&apos;ll appear here.</div>
            </div>
          );
          return navRecents.map((item) => {
            const color = item.color || RECENT_COLORS[item.iconType] || '#607D8B';
            return (
              <button key={item.key} onClick={() => { onNavigate(item); onClose(); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '5px 8px',
                  borderRadius: 6, border: 'none', cursor: 'pointer', background: 'transparent',
                  textAlign: 'left', fontFamily: 'inherit', transition: `background 0.1s ${EASE}`,
                }}
                onMouseEnter={e => e.currentTarget.style.background = hoverBg}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                <div style={{
                  width: 22, height: 22,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                }}>
                  <RecentItemIcon iconType={item.iconType} iconName={item.iconName} color={color} size={18} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 13, fontWeight: 500, color: textPrimary, letterSpacing: '-0.01em',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{item.label}</div>
                  <div style={{
                    fontSize: 11, color: textSecondary, marginTop: 1, letterSpacing: '0.01em',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{item.path}</div>
                </div>
                <span style={{ fontSize: 11, fontWeight: 400, flexShrink: 0, color: textTertiary }}>{ago(item.timestamp)}</span>
              </button>
            );
          });
        })()}
      </div>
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
        width: railExpanded ? 'calc(100% - 12px)' : '38px', height: '30px',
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
      {/* Star: visible only on hover (expanded only) */}
      {railExpanded && h && (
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
  onOpenTwin, onOpenStudio, onOpenDashboards,
  onOpenPages, onOpenDatasets, onOpenOrganization, onOpenJupyter,
  onOpenPipelines, onOpenMap, onOpenObjectExplorer, onOpenOpenMetadata,
  onOpenSqlEditor, onOpenBI, onOpenVSCode,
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
  onOpenPages: () => void;
  onOpenDatasets: () => void;
  onOpenOrganization: () => void;
  onOpenJupyter: () => void;
  onOpenPipelines: () => void;
  onOpenMap: () => void;
  onOpenObjectExplorer: () => void;
  onOpenOpenMetadata: () => void;
  onOpenSqlEditor: () => void;
  onOpenBI: () => void;
  onOpenVSCode: () => void;
  onToggleRecents: () => void;
  onOpenGlobalSearch: () => void;
  onOpenAskCiro: () => void;
  onOpenAppsModal: () => void;
  onOpenApp: (app: AppDefinition) => void;
  onToggleFavorite: (appId: string) => void;
}) {
  const { isLoaded, isSignedIn } = useUser();
  // Defer Clerk-dependent UI until after hydration so SSR and the
  // first client render match. On the server `isLoaded` is always
  // false (Clerk hasn't booted), so the account chip below isn't in
  // the SSR tree; without this gate, Clerk flipping to `isLoaded: true`
  // mid-hydration produces a tree-shape mismatch (#418/#423).
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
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
    'datasets-studio': onOpenDatasets,
    'jupyter': onOpenJupyter,
    'pipelines': onOpenPipelines,
    'map': onOpenMap,
    'object-explorer': onOpenObjectExplorer,
    'vscode': onOpenVSCode,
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
    'datasets-studio': 'datasets',
    'jupyter': 'jupyter',
    'pipelines': 'pipelines',
    'map': 'map',
    'object-explorer': 'object-explorer',
    'vscode': 'code-file',
  };

  // Sidebar visibility set: grows with favorites/active, but unpinning does
  // NOT remove entries until the next mount (refresh). This way, clicking
  // the star just decolors it without yanking the app out of the sidebar.
  const [sessionVisibleIds, setSessionVisibleIds] = useState<Set<string>>(() => new Set(favorites));
  useEffect(() => {
    setSessionVisibleIds(prev => {
      let changed = false;
      const next = new Set(prev);
      for (const id of favorites) { if (!next.has(id)) { next.add(id); changed = true; } }
      return changed ? next : prev;
    });
  }, [favorites]);

  // Determine which apps to show in sidebar: in session set OR currently active
  const visibleApps = appDefinitions.filter(app => {
    const inSession = sessionVisibleIds.has(app.id);
    const isActive = currentView.type === appViewTypes[app.id];
    return inSession || isActive;
  });

  // Map app id → icon component
  const appIcons: Record<string, React.ReactNode> = {
    'model-manager': <BpIcon name="cube" size={18} color={C.model} shaded />,
    'node-graph': <LineageIcon size={18} />,
    'twin': <BpIcon name="graph" size={18} color="#2d72d2" />,
    'canvas': <BpIcon name="flow-branch" size={18} color={C.workflows} />,
    'dashboards': <BpIcon name="timeline-area-chart" size={18} color={C.dashboards} />,
    'data-connection': <BpIcon name="database" size={18} color={C.integrations} />,
    'training-studio': <BpIcon name="predictive-analysis" size={18} color={C.studio} />,
    'pages': <BpIcon name="page-layout" size={18} color={C.pages} />,
    'datasets-studio': <BpIcon name="th" size={18} color={C.datasets} />,
    'jupyter': <img src="/logos/jupyter.svg" alt="" width={22} height={22} style={{ display: 'block' }} />,
    'pipelines': <BpIcon name="flow-branch" size={18} color={C.pipelines} />,
    'map': <BpIcon name="path-search" size={18} color={C.map} />,
    'object-explorer': <BpIcon name="data-search" size={18} color={C['object-explorer']} />,
    'vscode': <img src="/logos/vscode.svg" alt="" width={20} height={20} style={{ display: 'block' }} />,
  };

  const Btn =({ icon: Icon, label, active, color, onClick, badge, customIcon, noActiveBg }: { icon?: any; label: string; active?: boolean; color?: string; onClick: () => void; badge?: number; customIcon?: React.ReactNode; noActiveBg?: boolean }) => {
    const [h, setH] = useState(false);
    const ac = color || '#007AFF';
    return (
      <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} aria-label={label} title={!expanded ? label : undefined}
        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '11px', width: expanded ? 'calc(100% - 12px)' : '38px', height: '38px', borderRadius: '10px', border: 'none', cursor: 'pointer', padding: expanded ? '0 12px' : '0px', fontFamily: 'inherit', justifyContent: expanded ? 'flex-start' : 'center', background: active && !noActiveBg ? `${ac}20` : h ? 'rgba(255,255,255,0.07)' : 'transparent', transition: `all 0.2s ${EASE}`, margin: expanded ? '0 6px' : '0px' }}>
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
    <aside style={{ width: railW, height: '100vh', position: 'fixed', top: 0, left: 0, display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', justifyContent: 'space-between', padding: '10px 0 12px', zIndex: 200, background: '#252d38', borderRight: '1px solid rgba(255,255,255,0.07)', boxShadow: 'inset -1px 0 0 rgba(255,255,255,0.04)', transition: `width 0.25s ${EASE}`, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: expanded ? 'flex-end' : 'center', padding: expanded ? '2px 16px 0 0' : '2px 0 0', marginBottom: 2 }}>
        {/* La marca hereda el color del contexto, así que ya no hace falta el
            `filter: brightness(0) invert(1)` que blanqueaba el <img>. */}
        <span role="img" aria-label={BRAND_NAME} style={{ display: 'inline-flex' }}>
          <IoMark size={22} tone="mono" color="#fff" />
        </span>
      </div>
      <Div />
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2, flex: 1, paddingTop: 4, overflowY: 'auto', overflowX: 'hidden' }}>
        {/* ── Fixed: Home ── */}
        <Btn label="Home" active={currentView.type === 'home'} color={C.home} onClick={onOpenHome} customIcon={<BpIcon name="home" size={18} color={currentView.type === 'home' ? C.home : undefined} />} />
        <Btn label="Search…" active={false} color={C.search} onClick={onOpenGlobalSearch} customIcon={<BpIcon name="search" size={18} />} />
        <Btn label="Notifications" active={activePanel === 'notifications'} color={C.notifications} onClick={() => onTogglePanel('notifications')} badge={0} customIcon={<BpIcon name="notifications" size={18} />} />
        {/* ── Fixed: Recents — sits right under Notifications ── */}
        <Btn label="Recents" active={showRecents} color={C.recents} onClick={onToggleRecents} customIcon={<BpIcon name="history" size={18} />} />
        <Div />
        {/* ── Fixed: Files (always visible, like Palantir's "Files") ── */}
        <Label text="Files" />
        <Btn label="Files" active={currentView.type === 'files'} color={C.files} onClick={onOpenFiles} noActiveBg customIcon={<BpIcon name="folder-open" size={18} color={currentView.type === 'files' ? C.files : undefined} />} />
        {/* ── El ENCLAVE: OpenMetadata entero, embebido. Zona de aterrizaje desde
            la que se van migrando piezas a superficies nativas de Carbon. Cuando
            no quede ninguna por migrar, este botón desaparece. ── */}
        <Btn label="OpenMetadata" active={currentView.type === 'openmetadata'} color={C['openmetadata']} onClick={onOpenOpenMetadata} noActiveBg customIcon={<BpIcon name="cloud" size={18} color={currentView.type === 'openmetadata' ? C['openmetadata'] : undefined} />} />
        {/* ── Fixed: SQL Editor (workspace-level query surface) — sits right under Warehouse ── */}
        <Btn label="SQL Editor" active={currentView.type === 'sql-editor'} color={C['sql-editor']} onClick={onOpenSqlEditor} noActiveBg customIcon={<BpIcon name="console" size={18} color={currentView.type === 'sql-editor' ? C['sql-editor'] : undefined} />} />
        {/* ── Fixed: Business Intelligence (the reporting layer over the Warehouse) — sits right under SQL Editor ── */}
        <Btn label={BI_LABEL} active={currentView.type === 'bi'} color={C['bi']} onClick={onOpenBI} noActiveBg customIcon={<BpIcon name={BI_ICON} size={18} color={currentView.type === 'bi' ? C['bi'] : undefined} />} />
        {/* ── Applications button (3×3 grid icon) ── */}
        <Btn label="Applications" active={false} color="#8E8E93" onClick={onOpenAppsModal} customIcon={<BpIcon name="layout-grid" size={18} />} />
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
        <Btn label="Organization" active={currentView.type === 'organization'} color={C.organization} onClick={onOpenOrganization} customIcon={<BpIcon name="people" size={18} color={currentView.type === 'organization' ? C.organization : undefined} />} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: expanded ? 'stretch' : 'center', gap: 2 }}>
        <Div />
        <Btn label={darkMode ? 'Light mode' : 'Dark mode'} onClick={onToggleDarkMode} customIcon={darkMode ? <BpIcon name="flash" size={18} /> : <BpIcon name="moon" size={18} />} />
        <Btn label="Claude" active={activePanel === 'ciro'} color={C.ciro} onClick={onOpenAskCiro} customIcon={<img src="/logos/claude.svg" alt="Claude" width={19} height={19} style={{ display: 'block' }} />} />
        {mounted && isLoaded && isSignedIn && (
          <div style={{ marginTop: 6, padding: expanded ? '4px 12px' : '4px 0', display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ borderRadius: '50%', padding: 2, background: 'rgba(255,255,255,0.06)', flexShrink: 0 }}><UserButton afterSignOutUrl={getAppRootUrl('/sign-in')} /></div>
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

// PlatformSidebar (Carbon UI Shell) reemplaza a ToolRail (2026-08-07). La
// tabla de destinos NO vive aquí: la comparten las seis pantallas que montan
// el sidebar (lib/workspace/platformNav.ts). Lo único que queda en este
// fichero es enganchar cada vista interna con su `open*` de WorkspaceContext.
//
/** `null` = "controlado, nada activo" (ver el prop `activeId` del sidebar):
 *  la vista actual del shell no tiene entrada en el menú, así que no debe
 *  quedarse resaltada la anterior. */
function mapViewTypeToPlatformNavId(type: TabType): string | null {
  return platformNavIdForShellView(type);
}

export default function WorkspaceShell({ children }: { children?: ReactNode }) {
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { user: clerkUser } = useUser();
  const clerkUserId = clerkUser?.id || '';
  const searchParams = useSearchParams();
  const router = useRouter();
  const slug = useWorkspaceSlug();

  // ── ALWAYS start with HOME_VIEW to match server render ──
  // Session restore happens in useEffect to avoid hydration mismatch
  const [currentView, setCurrentView] = useState<WorkspaceTab>(HOME_VIEW);
  const [hasMounted, setHasMounted] = useState(false);

  const [recents, setRecents] = useState<RecentItem[]>([]);
  const [showRecents, setShowRecents] = useState(false);
  // Viewport-space vertical centre of the Recents rail icon, captured on click so
  // the flyout's caret can point straight back at it.
  const [recentsAnchorY, setRecentsAnchorY] = useState<number | null>(null);
  const [activePanel, setActivePanel] = useState<PanelType>(null);
  const [railExpanded, setRailExpanded] = usePersistedSidebarExpanded();
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [showAppsModal, setShowAppsModal] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);

  // Ancho real de PlatformSidebar (Carbon), no el de ToolRail — RAIL_EXPANDED/
  // RAIL_COLLAPSED siguen vivos sólo para RecentsFlyout, que ya no se puede
  // abrir sin el botón de ToolRail (ver nota junto al JSX de abajo).
  const railW = railExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED;

  // ── Recents persistence: DB (source of truth) + localStorage (instant cache) ──
  // Scoped PER-WORKSPACE. Each workspace the caller belongs to keeps its
  // own recents list; switching org via OrganizationSwitcher re-triggers
  // the effect because `activeOrgId` changes. The privacy model (server-
  // side RLS) further guarantees each user only ever sees their own rows,
  // even within the same workspace.
  //
  // Both paths run payload through migrateRecents so deprecated items
  // (legacy Twin) are stripped before they ever hit the flyout.
  const { organization: activeOrg } = useOrganization();
  const activeOrgId = activeOrg?.id ?? 'personal';
  const recentsStorageKey = `ws_recents_${activeOrgId}`;

  useEffect(() => {
    if (!clerkUserId) return;
    // One-shot cleanup of the legacy unscoped key so the first render
    // after upgrade doesn't flash another workspace's recents.
    try { localStorage.removeItem('ws_recents'); } catch {}

    // Instant paint from per-workspace cache.
    try {
      const cached = localStorage.getItem(recentsStorageKey);
      setRecents(cached ? migrateRecents(JSON.parse(cached)) : []);
    } catch { setRecents([]); }

    // Then hydrate from DB. Skip if we're in personal (no-org) mode —
    // /api/recents requires an active workspace.
    if (activeOrgId === 'personal') return;
    (async () => {
      try {
        const res = await fetch('/api/recents');
        if (res.ok) {
          const { data } = await res.json();
          const migrated = migrateRecents(data ?? []);
          setRecents(migrated);
          try { localStorage.setItem(recentsStorageKey, JSON.stringify(migrated)); } catch {}
        }
      } catch {}
    })();
  }, [clerkUserId, activeOrgId, recentsStorageKey]);
  // Sync localStorage cache whenever recents change (instant for next page load).
  useEffect(() => {
    try { localStorage.setItem(recentsStorageKey, JSON.stringify(recents)); } catch {}
  }, [recents, recentsStorageKey]);

  // Live rename propagation: when an artifact/folder is renamed anywhere
  // (node:artifact-renamed), update its label in Recents and in the currently
  // open view so the new name shows across the app without a refresh. Matching
  // is by the file_id carried in the recent's key (`<type>:<fileId>`) or any
  // deepState value, which covers context-menu/row opens.
  useEffect(() => {
    const onRenamed = (e: Event) => {
      const d = (e as CustomEvent).detail as { fileId?: string; name?: string } | undefined;
      const fid = d?.fileId;
      const nm = d?.name;
      if (!fid || typeof nm !== 'string') return;
      const refsFile = (deep?: Record<string, any>, key?: string) =>
        (!!key && key.endsWith(`:${fid}`)) ||
        (!!deep && Object.values(deep).some((v) => v === fid));
      setRecents((prev) => prev.map((r) =>
        refsFile(r.nav?.deepState, r.key)
          ? { ...r, label: nm, nav: { ...r.nav, viewLabel: nm } }
          : r,
      ));
      setCurrentView((prev) =>
        refsFile(prev.deepState) ? { ...prev, label: nm } : prev,
      );
    };
    window.addEventListener('node:artifact-renamed', onRenamed);
    return () => window.removeEventListener('node:artifact-renamed', onRenamed);
  }, []);

  // Allow deeply-nested surfaces (e.g. the source-setup wizard's "Ask Claude"
  // button) to pop open the Claude panel without prop drilling.
  useEffect(() => {
    const onOpen = () => { setActivePanel('ciro'); setShowRecents(false); };
    window.addEventListener('node:open-ciro', onOpen);
    return () => window.removeEventListener('node:open-ciro', onOpen);
  }, []);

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
    { id: 'model-manager', name: 'Ontology Manager', description: 'Define and manage ontology paradigms', category: 'Ontology', icon: <BpIcon name="cube" size={18} color={C.model} shaded />, color: C.model, viewType: 'model' },
    { id: 'object-explorer', name: 'Object Explorer', description: 'Search, analyze and browse your ontology data — find objects across every object type from one search surface.', category: 'Ontology', icon: <BpIcon name="data-search" size={18} color={C['object-explorer']} />, color: C['object-explorer'], viewType: 'object-explorer' },
    { id: 'node-graph', name: 'Lineage', description: 'Visualize and create relationships between objects and explore your data lineage.', category: 'Analytics & Operations', icon: <LineageIcon size={18} />, color: C.graph, viewType: 'graph' },
    { id: 'twin', name: 'Graph Designer', description: 'Build navigable graphs over your data — explore, model and investigate connections.', category: 'Analytics & Operations', icon: <BpIcon name="graph" size={18} color="#2d72d2" />, color: '#2d72d2', viewType: 'twin' },
    { id: 'canvas', name: 'Workflow Builder', description: 'Design and orchestrate automated workflows with a visual editor.', category: 'Application Development', icon: <BpIcon name="flow-branch" size={18} color={C.workflows} />, color: C.workflows, viewType: 'workflows' },
    { id: 'dashboards', name: 'Dashboard', description: 'Visualize, analyze, and build interactive dashboards from object and time series data.', category: 'Analytics & Operations', icon: <BpIcon name="timeline-area-chart" size={18} color={C.dashboards} />, color: C.dashboards, viewType: 'dashboards' },
    { id: 'data-connection', name: 'Data Gateway', description: 'Connect to external data sources and configure live sync integrations.', category: 'Data Integration', icon: <BpIcon name="database" size={18} color={C.integrations} />, color: C.integrations, viewType: 'integrations' },
    { id: 'training-studio', name: 'Training Studio', description: 'Train, fine-tune, and evaluate machine learning models.', category: 'Models', icon: <BpIcon name="predictive-analysis" size={18} color={C.studio} />, color: C.studio, viewType: 'studio' },
    { id: 'pages', name: 'Notepad', description: 'Create rich-text documents, embed charts and data widgets, and generate templated reports.', category: 'Analytics & Operations', icon: <BpIcon name="page-layout" size={18} color={C.pages} />, color: C.pages, viewType: 'pages' },
    { id: 'datasets-studio', name: 'Dataset', description: 'Browse, inspect, filter, and iterate on all your datasets from a unified data studio.', category: 'Data Integration', icon: <BpIcon name="th" size={18} color={C.datasets} />, color: C.datasets, viewType: 'datasets' },
    { id: 'jupyter', name: 'Jupyter', description: 'Notebooks, code and data work — analytics, ML, ETL and reports under one governed roof.', category: 'Analytics & Operations', icon: <img src="/logos/jupyter.svg" alt="" width={22} height={22} style={{ display: 'block' }} />, color: C.jupyter, viewType: 'jupyter' },
    { id: 'pipelines', name: 'Data Pipeline', description: 'Build batch and streaming data pipelines on Spark, DataFusion or external compute.', category: 'Data Integration', icon: <BpIcon name="flow-branch" size={18} color={C.pipelines} />, color: C.pipelines, viewType: 'pipelines' },
    { id: 'map', name: 'Map', description: 'Analyze geospatial and geotemporal data on an interactive map — explore your objects and datasets across space and time.', category: 'Analytics & Operations', icon: <BpIcon name="path-search" size={18} color={C.map} />, color: C.map, viewType: 'map' },
    { id: 'vscode', name: 'VS Code', description: 'A full IDE shell — file tree, multi-tab Monaco editor and the Warehouse catalog side by side for SQL and Python files.', category: 'Developer Toolchain', icon: <img src="/logos/vscode.svg" alt="" width={20} height={20} style={{ display: 'block' }} />, color: C['code-file'], viewType: 'code-file' },
    { id: 'observability', name: 'Data Observability', description: 'Alertas, pruebas de calidad e incidentes sobre los datos del catalogo — la salud del DATO, no la de los servicios.', category: 'Analytics & Operations', icon: <BpIcon name="pulse" size={18} color={C['observability']} />, color: C['observability'], viewType: 'observability' },
    { id: 'semantic-graph', name: 'Semantic Context Graph', description: 'Define what your Warehouse data MEANS — business concepts, synonyms and their bindings to real tables. The governed context an agent layer consumes.', category: 'Data Integration', icon: <BpIcon name="graph" size={18} color={C['semantic-graph']} />, color: C['semantic-graph'], viewType: 'semantic-graph' },
  ], []);

  // handleOpenApp defined after navigateTo

  // ── Restore from session AFTER mount (avoids hydration mismatch) ──
  useEffect(() => {
    // If returning from OAuth callback, force navigate to integrations
    let restored: WorkspaceTab | null = null;
    let hasOpenLink = false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('oauth_callback')) {
        restored = { id: 'integrations', type: 'integrations', label: 'Data Gateway', closeable: true };
      }
      hasOpenLink = !!params.get('open');
    } catch {}

    // A ?open=<fileId> deep-link (Copy link) drives navigation in a dedicated
    // effect below — skip the session restore so it doesn't flash the last view.
    if (!restored && !hasOpenLink) {
      restored = restoreViewFromSession();
    }

    // Training Studio always cold-boots to its create-model start screen.
    if (restored?.type === 'studio' && restored.deepState) {
      restored = { ...restored, deepState: undefined };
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
  const navigateTo = useCallback((cfg: Omit<WorkspaceTab, 'id'> & { id?: string }) => {
    const id = cfg.id || `${cfg.type}-${Date.now()}`;
    const next: WorkspaceTab = { ...cfg, id, closeable: cfg.closeable ?? true };
    setCurrentView(next);

    // Every programmatic navigation pushes exactly one history entry. Browser
    // back/forward is handled by the popstate listener below (which restores
    // views via setCurrentView, never through navigateTo), so there is nothing
    // to suppress here.
    try { window.history.pushState({ wsView: next.type, wsId: next.id }, '', undefined); } catch {}
  }, []);

  // popstate: browser back/forward → restore from the state we pushed
  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      const state = e.state;
      if (state?.wsView) {
        // Restore the previous view straight through setCurrentView (never via
        // navigateTo) so browser back/forward doesn't itself push a new entry.
        // (Previously a shared "isPopNav" ref could get stuck true and make the
        // next real navigation skip its pushState — dropping the Warehouse entry,
        // so "back" from a Preview jumped past it and landed on the Files home.)
        const key = `ws_hist_${state.wsId}`;
        try {
          const raw = sessionStorage.getItem(key);
          if (raw) {
            const view = JSON.parse(raw) as WorkspaceTab;
            setCurrentView(view);
            saveViewToSession(view);
            return;
          }
        } catch {}
        // Fallback: navigate to the view type's default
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
    const full = { ...item, timestamp: Date.now() };
    setRecents(prev => {
      const filtered = prev.filter(r => r.key !== item.key);
      return [full, ...filtered].slice(0, 30);
    });
    // Fire-and-forget persist to DB. Skip in personal (no-org) mode —
    // /api/recents requires a workspace context via requirePermission.
    if (clerkUserId && activeOrgId !== 'personal') {
      fetch('/api/recents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: full }),
      }).catch(() => {});
    }
  }, [clerkUserId, activeOrgId]);

  // ── Deep-link: ?open=<fileId> (Copy link) → resolve the file and open it ──
  // Powers shareable browser links to any item. We resolve the project_files
  // row by id, then either open the artifact in its app (openProjectFile) or,
  // for a folder / non-openable type, land in Project & Files at its location.
  useEffect(() => {
    let fileId: string | null = null;
    try { fileId = new URLSearchParams(window.location.search).get('open'); } catch {}
    if (!fileId) return;
    // Strip the param so a refresh / back doesn't re-trigger the navigation.
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('open');
      window.history.replaceState({}, '', u.toString());
    } catch {}
    (async () => {
      try {
        const res = await fetch(`/api/projects?scope=files_by_ids&ids=${encodeURIComponent(fileId!)}`);
        if (!res.ok) return;
        const { files } = await res.json();
        const f = Array.isArray(files) ? files[0] : null;
        if (!f) return;
        if (f.type === 'folder') {
          navigateTo({ type: 'files', label: 'Files', deepState: { projectId: f.project_id, folderId: f.id } });
          return;
        }
        const result = openProjectFile(f, { navigateTo: (v) => navigateTo(v as any), trackRecent });
        if (result !== 'opened') {
          // No standalone opener (raw file, transform_path, …) — land in Project
          // & Files at the item's parent folder so the link still goes somewhere.
          navigateTo({ type: 'files', label: 'Files', deepState: { projectId: f.project_id, folderId: f.parent_id ?? null } });
        }
      } catch { /* link target unavailable — stay on home */ }
    })();
  }, [navigateTo, trackRecent]);

  const openObject = useCallback((oid: string, name: string, tn?: string, tc?: string) => {
    navigateTo({ type: 'object', label: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc || '#06B6D4', color: tc || '#06B6D4' });
    trackRecent({ key: `object:${oid}`, iconType: 'object', label: name, path: `Explorer > ${tn || 'Object'} > ${name}`, color: tc || '#06B6D4', nav: { viewType: 'object', viewLabel: name, objectId: oid, objectName: name, typeName: tn, typeColor: tc } });
  }, [navigateTo, trackRecent]);

  const openExplorer     = useCallback((q?: string) => navigateTo({ id: 'explorer', type: 'explorer', label: q ? `Search: ${q}` : 'Explorer', query: q }), [navigateTo]);
  // Opening the Lineage tab pins it to recents under the new
  // `'lineage'` icon type. Per-instance tracking (each opened lineage
  // canvas inside LineageTab) is handled by LineageTab itself, also as
  // `'lineage'`.
  const openGraph        = useCallback(() => {
    navigateTo({ id: 'graph', type: 'graph', label: 'Lineage' });
    trackRecent({
      key: 'tab:lineage',
      iconType: 'lineage',
      label: 'Lineage',
      path: 'Lineage',
      color: C.graph,
      nav: { viewType: 'graph', viewLabel: 'Lineage' },
    });
  }, [navigateTo, trackRecent]);
  const openWorkflows    = useCallback(() => navigateTo({ id: 'workflows', type: 'workflows', label: 'Workflow Builder' }), [navigateTo]);
  const openIntegrations = useCallback(() => navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Gateway' }), [navigateTo]);
  const openFiles        = useCallback(() => navigateTo({ id: 'files', type: 'files', label: 'Files' }), [navigateTo]);
  const openWorkspaceHome = useCallback(() => navigateTo({ id: 'workspace-home', type: 'workspace-home', label: 'Workspaces' }), [navigateTo]);
  const openModel        = useCallback(() => navigateTo({ id: 'model', type: 'model', label: 'Ontology Manager' }), [navigateTo]);
  const openTwin         = useCallback(() => navigateTo({ id: 'twin', type: 'twin', label: 'Graph Designer' }), [navigateTo]);
  const openStudio       = useCallback(() => navigateTo({ type: 'studio', label: 'Training Studio' }), [navigateTo]);
  const openJupyter      = useCallback(() => navigateTo({ id: 'jupyter', type: 'jupyter', label: 'Jupyter' }), [navigateTo]);
  const openDashboards   = useCallback(() => navigateTo({ id: 'dashboards', type: 'dashboards', label: 'Dashboard' }), [navigateTo]);
  const openSqlEditor    = useCallback(() => navigateTo({ id: 'sql-editor', type: 'sql-editor', label: 'SQL Editor' }), [navigateTo]);
  const openQueryHistory = useCallback(() => navigateTo({ id: 'query-history', type: 'query-history', label: 'Query History' }), [navigateTo]);
  const openLineageCarbon = useCallback(() => navigateTo({ id: 'lineage', type: 'lineage', label: 'Lineage' }), [navigateTo]);
  const openPages        = useCallback(() => navigateTo({ id: 'pages', type: 'pages', label: 'Notepad' }), [navigateTo]);
  const openDatasets     = useCallback(() => navigateTo({ id: 'datasets', type: 'datasets', label: 'Dataset' }), [navigateTo]);
  const openOrganization = useCallback(() => navigateTo({ id: 'organization', type: 'organization', label: 'Organization' }), [navigateTo]);
  const openPipelines    = useCallback(() => navigateTo({ id: 'pipelines', type: 'pipelines', label: 'Data Pipeline' }), [navigateTo]);
  const openMap          = useCallback(() => navigateTo({ id: 'map', type: 'map', label: 'Map' }), [navigateTo]);
  const openObjectExplorer = useCallback(() => navigateTo({ id: 'object-explorer', type: 'object-explorer', label: 'Object Explorer' }), [navigateTo]);
  const openOpenMetadata   = useCallback(() => navigateTo({ id: 'openmetadata', type: 'openmetadata', label: 'OpenMetadata' }), [navigateTo]);
  const openObservability  = useCallback(() => navigateTo({ id: 'observability', type: 'observability', label: 'Observabilidad del dato' }), [navigateTo]);
  const openBI             = useCallback(() => navigateTo({ id: 'bi', type: 'bi', label: BI_LABEL }), [navigateTo]);
  const openVSCode         = useCallback(() => navigateTo({ id: 'vscode', type: 'code-file', label: 'VS Code' }), [navigateTo]);
  const openHome = useCallback(() => {
  setCurrentView({ ...HOME_VIEW });
  setActivePanel(null);
  setShowRecents(false);
  try { window.history.pushState({ wsView: 'home', wsId: 'home' }, '', undefined); } catch {}
}, []);
  const openSettings     = useCallback(() => navigateTo({ id: 'settings', type: 'settings', label: 'Settings' }), [navigateTo]);

  // El único enganche entre el vocabulario del sidebar y el de este shell.
  // Tipado como `Record<PlatformShellView, …>`: si la lib añade una vista y
  // aquí no se abre, es un error de compilación, no un click muerto.
  const shellViewOpeners = useMemo<Record<PlatformShellView, () => void>>(() => ({
    'home': openHome,
    'files': openFiles,
    'workspace-home': openWorkspaceHome,
    'sql-editor': openSqlEditor,
    'query-history': openQueryHistory,
    'lineage': openLineageCarbon,
    'integrations': openIntegrations,
    'organization': openOrganization,
    'observability': openObservability,
  }), [openHome, openFiles, openWorkspaceHome, openSqlEditor, openQueryHistory, openLineageCarbon, openIntegrations, openOrganization, openObservability]);

  const openShellView = useCallback((view: string) => {
    const open = shellViewOpeners[view as PlatformShellView];
    if (open) open();
  }, [shellViewOpeners]);

  // Un id del sidebar → o una ruta de verdad, o una vista interna. Sin
  // cadena de `else if`: la tabla es `lib/workspace/platformNav.ts` y la
  // comparten las seis pantallas que montan el sidebar.
  const handlePlatformNavigate = useCallback((id: string) => {
    const target = platformNavTarget(id, slug);
    if (!target) return;
    if (target.kind === 'route') router.push(target.path);
    else openShellView(target.view);
  }, [slug, router, openShellView]);

  // Open app from Applications modal
  const handleOpenApp = useCallback((app: AppDefinition) => {
    const viewType = app.viewType as TabType;
    navigateTo({ id: app.id, type: viewType, label: app.name });
  }, [navigateTo]);

  const openGlobalSearch = useCallback(() => setShowGlobalSearch(true), []);
  const openApplicationsModal = useCallback(() => setShowAppsModal(true), []);

  // ── Deep-link: ?ws_view=<type> — standalone Carbon pages outside this
  // shell (Data Prep, Integraciones — see lib/workspace/openInWorkspaceShell.ts)
  // send the user here to open a SPECIFIC internal view instead of landing
  // on Home. Driven by `useSearchParams()` rather than a mount-only read of
  // `window.location.search` (contrast the `?open=` deep-link above): Next's
  // client-side router cache can reuse an already-mounted WorkspaceShell
  // instance when navigating back to /dashboard, in which case a mount-only
  // effect never reruns. `searchParams` stays reactive across that reuse, so
  // this effect fires either way.
  useEffect(() => {
    const wsView = searchParams.get(WS_VIEW_PARAM);
    if (!wsView) return;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete(WS_VIEW_PARAM);
      window.history.replaceState({}, '', u.toString());
    } catch {}
    // `graph` = el LineageTab viejo (módulo `node-graph`), que no es una
    // vista del sidebar y por eso no está en `shellViewOpeners`. Se mantiene
    // como alias para los enlaces que ya existen. Ojo: `lineage` YA NO cae
    // aquí — es el shell de Carbon nuevo, el mismo destino que la hoja
    // Catalog › Lineage. Antes ambos valores abrían el tab viejo, así que la
    // misma etiqueta llevaba a dos pantallas distintas según por dónde
    // entraras.
    if (wsView === 'graph') openGraph();
    else openShellView(wsView);
  }, [searchParams, openShellView, openGraph]);

  const openAskCiro = useCallback(() => { setActivePanel(prev => prev === 'ciro' ? null : 'ciro'); setShowRecents(false); }, []);

  const togglePanel = useCallback((p: NonNullable<PanelType>) => { setActivePanel(prev => prev === p ? null : p); setShowRecents(false); }, []);
  const toggleRecents = useCallback((e?: React.MouseEvent) => {
    const el = e?.currentTarget as HTMLElement | undefined;
    if (el?.getBoundingClientRect) { const r = el.getBoundingClientRect(); setRecentsAnchorY(r.top + r.height / 2); }
    setShowRecents(prev => !prev); setActivePanel(null);
  }, []);

  const handleRecentNav = useCallback((item: RecentItem) => {
    // Integrations recents (source / sync / table_export) carry their deep-link
    // in nav.deepState. Prime the IntegrationsTab session channel BEFORE
    // navigating — exactly as openProjectFile does for the Project & Files item
    // — so a table_export recent lands on its detail view, not the source
    // overview (IntegrationsTab reads this channel on mount).
    if (item.nav.viewType === 'integrations' && item.nav.deepState?.activeView) {
      prepareIntegrationsDeepLink(item.nav.deepState as any);
    }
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
    openObject, openExplorer, openGraph, openWorkflows, openIntegrations, openFiles, openModel, openTwin, openStudio, openDashboards, openPages, openDatasets, openOrganization, openJupyter, openPipelines, openMap, openObjectExplorer, openVSCode,
    openGlobalSearch, activePanel, setActivePanel, togglePanel, railExpanded, setRailExpanded,
    appDefinitions, favorites, toggleFavorite, openApp: handleOpenApp, openApplicationsModal,
    openTab: navigateTo, tabs: [currentView], activeTabId: currentView.id,
    setActiveTab: () => {}, closeTab: () => openHome(),
    closeOtherTabs: () => {}, closeAllTabs: () => openHome(),
    pinTab: () => {}, unpinTab: () => {},
    updateTab: (id: string, u: Partial<WorkspaceTab>) => { setCurrentView(prev => prev.id === id ? { ...prev, ...u } : prev); },
  }), [currentView, navigateTo, recents, trackRecent, openObject, openExplorer, openGraph, openWorkflows, openIntegrations, openFiles, openModel, openTwin, openStudio, openDashboards, openPages, openDatasets, openOrganization, openJupyter, openPipelines, openMap, openObjectExplorer, openVSCode, openGlobalSearch, activePanel, togglePanel, railExpanded, openHome, appDefinitions, favorites, toggleFavorite, handleOpenApp, openApplicationsModal]);

  const hasPanel = activePanel !== null;
  const panelW = activePanel === 'ciro' ? CIRO_PANEL_W : PANEL_W;

  return (
    <WorkspaceContext.Provider value={value}>
      <style>{`@keyframes wsFadeIn{from{opacity:0}to{opacity:1}}@keyframes wsSlideIn{from{transform:translateX(16px);opacity:0}to{transform:translateX(0);opacity:1}}@keyframes wsRecentsIn{from{opacity:0;transform:translateX(-6px) scale(0.97)}to{opacity:1;transform:translateX(0) scale(1)}}`}</style>
      <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: 'var(--ws-bg)', color: 'var(--ws-text)', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, sans-serif' }}>
        {/* PlatformSidebar (Carbon UI Shell) sustituye a ToolRail. Qué
            entradas navegan y a dónde lo dice lib/workspace/platformNav.ts,
            la misma tabla para las seis pantallas que lo montan. Decisión
            explícita: el resto de ToolRail (búsqueda, notificaciones,
            Recents, Ciro, Applications, cuenta, dark mode y los ~20 TabType
            restantes) deja de ser alcanzable desde el nav. `ToolRail` y sus
            piezas (RecentsFlyout, AppSidebarEntry, NotificationsPanel…)
            quedan sin usar en este fichero — no se borraron por si se
            retoman más adelante. */}
        <PlatformSidebar
          activeId={mapViewTypeToPlatformNavId(currentView.type)}
          expanded={railExpanded}
          onExpandedChange={setRailExpanded}
          onNavigate={handlePlatformNavigate}
        />
        <div style={{ marginLeft: railW, flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', height: '100vh', transition: `margin-left 0.25s ${EASE}, margin-right 0.25s ${EASE}`, marginRight: hasPanel ? panelW : 0 }}>
          <div style={{ flex: 1, overflow: (currentView.type === 'graph' || currentView.type === 'lineage' || currentView.type === 'twin' || currentView.type === 'pages' || currentView.type === 'datasets' || currentView.type === 'map' || currentView.type === 'object-explorer' || currentView.type === 'media-set' || currentView.type === 'code-file' || currentView.type === 'semantic-graph' || currentView.type === 'openmetadata' || currentView.type === 'observability') ? 'hidden' : 'auto', position: 'relative' }}>
            {currentView.type === 'home'         && <div style={{ height: '100%' }}>{children}</div>}
            {currentView.type === 'object'       && <ObjectTab tab={currentView} />}
            {currentView.type === 'explorer'     && <ExplorerTab tab={currentView} />}
            {currentView.type === 'workflows'    && <WorkflowsTab />}
            {currentView.type === 'integrations' && <IntegrationsTab />}
            {currentView.type === 'settings'     && <SettingsTab />}
            {currentView.type === 'files'        && <FilesTab deepState={currentView.deepState} />}
            {currentView.type === 'workspace-home' && <WorkspaceHomeTab />}
            {currentView.type === 'model'        && <ModelTab />}
            {currentView.type === 'graph'        && <LineageTab />}
            {currentView.type === 'twin'         && <GraphsTab deepState={currentView.deepState} />}
            {currentView.type === 'studio'       && <StudioTab key={currentView.id} deepState={currentView.deepState} />}
            {currentView.type === 'dashboards'   && <DashboardTab />}
            {currentView.type === 'sql-editor'   && (
              <CarbonSqlEditor
                // ⭐ El SQL con el que se abre, si quien navegó trae uno. `WorkspaceTab.query`
                // ya existía en el tipo y nadie lo consumía — la pieza estaba puesta.
                initialQuery={currentView.query}
                onMountTrackRecent={() => trackRecent({
                  key: 'sql-editor', iconType: 'search', label: 'SQL Editor',
                  path: 'SQL Editor', color: '#a6e3a1',
                  nav: { viewType: 'sql-editor', viewLabel: 'SQL Editor' },
                })}
              />
            )}
            {currentView.type === 'query-history' && <QueryHistoryView />}
            {currentView.type === 'lineage'       && <LineageShellView deepState={currentView.deepState} />}
            {currentView.type === 'pages'        && <PageTab />}
            {currentView.type === 'datasets'     && <DatasetTab deepState={currentView.deepState} />}
            {currentView.type === 'organization' && <OrganizationTab deepState={currentView.deepState} />}
            {currentView.type === 'jupyter'      && <JupyterTab deepState={currentView.deepState} />}
            {currentView.type === 'pipelines'    && <PipelinesTab deepState={currentView.deepState} />}
            {currentView.type === 'map'          && <MapTab deepState={currentView.deepState} />}
            {currentView.type === 'object-explorer' && <ObjectExplorerTab deepState={currentView.deepState} />}
            {currentView.type === 'media-set'    && <DataAssetView deepState={currentView.deepState} />}
            {currentView.type === 'code-file'    && <CodeFileView deepState={currentView.deepState} />}
            {currentView.type === 'bi'          && <BITab deepState={currentView.deepState} />}
            {currentView.type === 'semantic-graph' && <SemanticGraphTab deepState={currentView.deepState} />}
            {currentView.type === 'openmetadata'   && <OpenMetadataEnclave deepState={currentView.deepState} />}
            {currentView.type === 'observability'  && <ObservabilityTab deepState={currentView.deepState} />}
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
          <div style={{ position: 'fixed', top: 0, right: 0, width: panelW, height: '100vh', background: activePanel === 'ciro' ? '#252d38' : 'linear-gradient(180deg, var(--ws-panel-bg), var(--ws-panel-bg-end))', backdropFilter: activePanel === 'ciro' ? 'none' : 'blur(40px) saturate(180%)', borderLeft: `1px solid ${activePanel === 'ciro' ? 'rgba(255,255,255,0.07)' : darkMode ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.04)'}`, boxShadow: darkMode ? '-4px 0 24px rgba(0,0,0,0.28)' : '-4px 0 24px rgba(0,0,0,0.08)', zIndex: 150, display: 'flex', flexDirection: 'column', animation: `wsSlideIn 0.2s ${EASE}` }}>
            {activePanel === 'ciro' ? (
              <CiroPanel darkMode={darkMode} onClose={() => setActivePanel(null)} />
            ) : (
              <>
                <PanelHeader title="Notifications" darkMode={darkMode} onClose={() => setActivePanel(null)} />
                <div style={{ flex: 1, overflow: 'auto' }}>
                  <NotificationsPanel darkMode={darkMode} />
                </div>
              </>
            )}
          </div>
        )}
        <GlobalSearchModal open={showGlobalSearch} onClose={() => setShowGlobalSearch(false)} />
        <ApplicationsModal open={showAppsModal} onClose={() => setShowAppsModal(false)} apps={appDefinitions} favorites={favorites} onToggleFavorite={toggleFavorite} onOpenApp={handleOpenApp} darkMode={darkMode} />
        {showRecents && <RecentsFlyout recents={recents} darkMode={darkMode} railW={railW} anchorY={recentsAnchorY} onNavigate={handleRecentNav} onClose={() => setShowRecents(false)} />}
      </div>
    </WorkspaceContext.Provider>
  );
}
