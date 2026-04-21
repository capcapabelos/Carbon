// components/workspace/tabs/dashboards/DashboardTab.tsx — v2.0
/**
 * Dashboard Tab — Home / Listing View
 *
 * v2.0: Clean decoupling from builder
 *   - This component is the "home" for dashboards: listing, search, templates, shared
 *   - Create modal with location picker for saving new dashboards to project files
 *   - When a dashboard is selected → renders DashboardBuilder (separate component)
 *   - All builder logic (canvas, widgets, data sidebar, config, AI) lives in DashboardBuilder
 *
 * v1.x: Previous monolith — see DashboardBuilder.tsx for extracted builder code
 *
 * Top tabs: All Dashboards | Templates | Shared with you
 * When a dashboard is selected → shows DashboardBuilder
 */

'use client';

import React, {
  useState, useCallback, useEffect, useRef, useMemo,
} from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import styles from './dashboards.module.css';
import type { AttachedSource } from './data';
import DashboardBuilder, { type Dashboard, type DashboardWidget } from './builder/DashboardBuilder';
import { TelemetryProvider } from './builder/TelemetryContext';
import DashboardErrorBoundary from './DashboardErrorBoundary';
import * as Telemetry from '@/lib/dashboards/telemetry';
import type { SaveFailureMode, SaveResult } from '@/lib/dashboards/save-types';
import ProjectLocationPicker from '../projects/ProjectLocationPicker';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'all' | 'templates' | 'shared';
type FilterTab = 'recents' | 'favorites' | 'all';
type ViewMode = 'grid' | 'list';

// ============================================================================
// PERSISTENCE — save/load dashboards to project_files
// ============================================================================

function classifyStatus(status: number): SaveFailureMode {
  if (status === 400 || status === 422) return 'validation';
  if (status === 409) return 'conflict';
  if (status >= 500) return 'server';
  return 'unknown';
}

function humanizeSaveError(mode: SaveFailureMode, raw: string): string {
  switch (mode) {
    case 'network':    return 'Network issue — check your connection and try again.';
    case 'server':     return `The server had an issue saving this dashboard${raw ? ` (${raw})` : ''}.`;
    case 'validation': return raw || 'Some fields are invalid.';
    case 'conflict':   return 'This dashboard was modified elsewhere. Reload and retry.';
    default:           return raw || 'Something went wrong saving this dashboard.';
  }
}

/**
 * Persist a dashboard to /api/projects.
 *
 * Returns a discriminated SaveResult instead of string | null so callers
 * can act on failure mode (retry strategy, user message) without string
 * matching. Sends an optional `Idempotency-Key` so a retry after a
 * dropped-network response can dedupe on the server (future-proof —
 * the backend is free to honour or ignore it today).
 */
async function saveDashboardToDb(
  userId: string,
  dash: Dashboard,
  parentId?: string | null,
  idempotencyKey?: string,
): Promise<SaveResult> {
  const start = Date.now();
  const metadata = {
    description: dash.description,
    status: dash.status,
    widgets: dash.widgets,
    datasets: dash.datasets || [],
    attachedSources: dash.attachedSources,
    dismissedNodeIds: dash.dismissedNodeIds || [],
    layout: dash.layout,
    tags: dash.tags,
    starred: dash.starred,
    origin: 'dashboard_builder',
  };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  try {
    if (dash.fileId) {
      const resp = await fetch('/api/projects', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ userId, id: dash.fileId, type: 'file', updates: { name: dash.name, metadata } }),
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        return {
          ok: false,
          failureMode: classifyStatus(resp.status),
          message: typeof body?.error === 'string' ? body.error : `HTTP ${resp.status}`,
          durationMs: Date.now() - start,
        };
      }
      return { ok: true, fileId: dash.fileId, durationMs: Date.now() - start };
    }

    if (!dash.projectId) {
      return { ok: false, failureMode: 'validation', message: 'Missing projectId', durationMs: Date.now() - start };
    }

    const resp = await fetch('/api/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId, projectId: dash.projectId,
        parentId: parentId || null,
        name: dash.name, fileType: 'dashboard',
        metadata,
      }),
    });

    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      return {
        ok: false,
        failureMode: classifyStatus(resp.status),
        message: typeof body?.error === 'string' ? body.error : `HTTP ${resp.status}`,
        durationMs: Date.now() - start,
      };
    }

    const data = await resp.json().catch(() => null);
    const fileId = data?.file?.id;
    if (typeof fileId !== 'string' || !fileId) {
      return { ok: false, failureMode: 'server', message: 'Server did not return a file id', durationMs: Date.now() - start };
    }
    return { ok: true, fileId, durationMs: Date.now() - start };
  } catch (err: any) {
    return {
      ok: false,
      failureMode: 'network',
      message: err?.message || 'Network error',
      durationMs: Date.now() - start,
    };
  }
}

async function loadDashboardsFromDb(userId: string): Promise<Dashboard[]> {
  try {
    const resp = await fetch(`/api/dashboards/data?source=dashboards`);
    if (!resp.ok) return [];
    const data = await resp.json();
    return (data.items || []).map((f: any) => ({
      id: f.id,
      fileId: f.id,
      projectId: f.project_id,
      name: f.name,
      description: f.metadata?.description || '',
      status: f.metadata?.status || 'draft',
      widgets: f.metadata?.widgets || [],
      datasets: f.metadata?.datasets || [],
      attachedSources: f.metadata?.attachedSources || [],
      dismissedNodeIds: f.metadata?.dismissedNodeIds || [],
      layout: f.metadata?.layout || '2x2',
      createdAt: f.created_at,
      updatedAt: f.updated_at,
      starred: f.metadata?.starred || false,
      tags: f.metadata?.tags || [],
    }));
  } catch { return []; }
}

// ============================================================================
// SESSION PERSISTENCE
// ============================================================================

const DASH_SESSION_KEY = 'dashboards_tab_nav';

interface DashNavState {
  topTab: TopTab;
  selectedDashboardId: string | null;
  viewMode: ViewMode;
}

function saveDashNav(state: DashNavState) {
  try { sessionStorage.setItem(DASH_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreDashNav(): DashNavState | null {
  try {
    const raw = sessionStorage.getItem(DASH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.topTab === 'string') return parsed;
  } catch {}
  return null;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const TEMPLATES: Dashboard[] = [
  {
    id: 'tpl-executive', name: 'Executive Summary', description: 'High-level KPIs with trend lines and key metrics',
    status: 'published', starred: false, tags: ['template'],
    layout: '3col', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    datasets: [],
    dismissedNodeIds: [],
    widgets: [
      { id: 'w1', type: 'kpi', title: 'Total Revenue', config: { value: '$2.4M', delta: '+12.5%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w2', type: 'kpi', title: 'Active Users', config: { value: '84,293', delta: '+5.2%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w3', type: 'kpi', title: 'Churn Rate', config: { value: '3.1%', delta: '-0.8%', deltaDir: 'down' }, w: 1, h: 1 },
      { id: 'w4', type: 'line', title: 'Revenue Trend', config: { color: '#2d72d2' }, w: 2, h: 1 },
      { id: 'w5', type: 'bar', title: 'Revenue by Segment', config: { color: '#238551' }, w: 1, h: 1 },
    ],
  },
  {
    id: 'tpl-ops', name: 'Operations Monitor', description: 'Real-time system metrics and pipeline health',
    status: 'published', starred: false, tags: ['template'],
    layout: '2x2', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    datasets: [],
    dismissedNodeIds: [],
    widgets: [
      { id: 'w1', type: 'kpi', title: 'Pipeline Uptime', config: { value: '99.7%', delta: '+0.2%', deltaDir: 'up' }, w: 1, h: 1 },
      { id: 'w2', type: 'kpi', title: 'Avg Latency', config: { value: '142ms', delta: '-18ms', deltaDir: 'down' }, w: 1, h: 1 },
      { id: 'w3', type: 'area', title: 'Throughput (24h)', config: { color: '#7c3aed' }, w: 2, h: 1 },
      { id: 'w4', type: 'table', title: 'Recent Errors', config: {}, w: 2, h: 1 },
    ],
  },
  {
    id: 'tpl-analytics', name: 'Data Analytics', description: 'Deep dive into object relationships and patterns',
    status: 'published', starred: false, tags: ['template'],
    layout: '3col', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    datasets: [],
    dismissedNodeIds: [],
    widgets: [
      { id: 'w1', type: 'donut', title: 'Object Distribution', config: { color: '#2d72d2' }, w: 1, h: 1 },
      { id: 'w2', type: 'scatter', title: 'Correlation Matrix', config: { color: '#f59e0b' }, w: 2, h: 1 },
      { id: 'w3', type: 'heatmap', title: 'Relationship Density', config: { color: '#ef4444' }, w: 2, h: 1 },
      { id: 'w4', type: 'funnel', title: 'Processing Pipeline', config: {}, w: 1, h: 1 },
    ],
  },
  {
    id: 'tpl-blank', name: 'Blank Canvas', description: 'Start from scratch with a blank dashboard',
    status: 'draft', starred: false, tags: ['template'],
    layout: '2x2', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    attachedSources: [],
    datasets: [],
    dismissedNodeIds: [],
    widgets: [],
  },
];

// ============================================================================
// SVG ICONS
// ============================================================================

function DashboardIcon({ size = 20 }: { size?: number }) {
  return renderIconByName('page-layout', size, '#2d72d2') ?? <span />;
}

function WidgetIcon({ type, size = 18, color }: { type: string; size?: number; color?: string }) {
  const c = color || 'currentColor';
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'counter':
    case 'kpi': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="4" width="14" height="10" rx="2" /><path d="M6 10V8M9 10V7M12 10V9" /></svg>;
    case 'bar': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="3" y="10" width="3" height="5" rx="0.5" /><rect x="7.5" y="6" width="3" height="9" rx="0.5" /><rect x="12" y="3" width="3" height="12" rx="0.5" /></svg>;
    case 'line': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6 3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'pie': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><circle cx="9" cy="9" r="6" /><path d="M9 3v6h6" /></svg>;
    case 'donut': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="2.5"><circle cx="9" cy="9" r="5" /><path d="M9 4a5 5 0 013.54 8.54" stroke="#238551" strokeWidth="2.5" strokeLinecap="round" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /></svg>;
  }
}

// ============================================================================
// MINI PREVIEW (for card thumbnails)
// ============================================================================

function DashCardPreview({ widgets }: { widgets: DashboardWidget[] }) {
  if (widgets.length === 0) {
    return (
      <div className={styles.dashCardPreview}>
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2">
          <rect x="3" y="3" width="11" height="8" rx="2" /><rect x="18" y="3" width="11" height="12" rx="2" />
          <rect x="3" y="14" width="11" height="15" rx="2" /><rect x="18" y="18" width="11" height="11" rx="2" />
        </svg>
      </div>
    );
  }
  return (
    <div className={styles.dashCardPreview}>
      <div className={styles.dashCardPreviewGrid}>
        {widgets.slice(0, 4).map((w, i) => (
          <div key={i} className={styles.dashCardMiniChart}>
            {w.type === 'kpi' && <span className={styles.dashCardMiniKpi}>{w.config.value || '—'}</span>}
            {w.type === 'bar' && [60,40,80,55,70].map((h, j) => <div key={j} className={styles.dashCardMiniBar} style={{ height: `${h}%` }} />)}
            {(w.type === 'line' || w.type === 'area') && (
              <svg width="100%" height="100%" viewBox="0 0 60 30" preserveAspectRatio="none">
                <polyline points="0,25 10,18 20,22 30,12 40,15 50,8 60,10" fill="none" stroke="#2d72d2" strokeWidth="1.5" opacity=".5" />
              </svg>
            )}
            {(w.type === 'pie' || w.type === 'donut') && (
              <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#2d72d2" strokeWidth="4" strokeDasharray="15 35" opacity=".5" transform="rotate(-90 12 12)" /><circle cx="12" cy="12" r="8" fill="none" stroke="#238551" strokeWidth="4" strokeDasharray="12 38" strokeDashoffset="-15" opacity=".4" transform="rotate(-90 12 12)" /></svg>
            )}
            {(w.type === 'table' || w.type === 'heatmap' || w.type === 'funnel' || w.type === 'scatter' || w.type === 'text') && (
              <WidgetIcon type={w.type} size={16} color="var(--ws-text-quaternary)" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DashboardTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const ws = useWorkspace();
  const { trackRecent } = ws;
  const deepState = (ws.currentView as any)?.deepState as Record<string, any> | undefined;

  const savedNav = useRef(restoreDashNav());

  const [topTab, setTopTab] = useState<TopTab>(savedNav.current?.topTab || 'all');
  const [viewMode, setViewMode] = useState<ViewMode>(savedNav.current?.viewMode || 'grid');
  const [filterTab, setFilterTab] = useState<FilterTab>('recents');
  const [searchQuery, setSearchQuery] = useState('');
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [selectedDashboard, setSelectedDashboard] = useState<Dashboard | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newLocation, setNewLocation] = useState<{ projectId: string; projectName: string; folderId: string | null; folderPath: string } | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Reused across Retry attempts within a single modal session so a
  // backend that honours Idempotency-Key can dedupe partial failures.
  const createIdempotencyKeyRef = useRef<string | null>(null);

  const [dashboardsLoading, setDashboardsLoading] = useState(true);

  // ── Load dashboards from DB ──
  useEffect(() => {
    if (!isLoaded) return;
    if (!userId) { setDashboardsLoading(false); return; }
    setDashboardsLoading(true);
    loadDashboardsFromDb(userId).then(loaded => {
      setDashboards(loaded);
    }).finally(() => setDashboardsLoading(false));
  }, [userId, isLoaded]);

  // ── Session persistence ──
  const pendingDashId = useRef(savedNav.current?.selectedDashboardId || null);

  useEffect(() => {
    saveDashNav({ topTab, selectedDashboardId: selectedDashboard?.id || null, viewMode });
  }, [topTab, selectedDashboard, viewMode]);

  useEffect(() => {
    if (pendingDashId.current && dashboards.length > 0) {
      const found = dashboards.find(d => d.id === pendingDashId.current);
      if (found) setSelectedDashboard(found);
      pendingDashId.current = null;
    }
  }, [dashboards]);

  const selectDashboard = useCallback((dash: Dashboard) => {
    setSelectedDashboard(dash);
    trackRecent({
      key: `dashboard:${dash.id}`, iconType: 'dashboard', label: dash.name,
      path: `Dashboards > ${dash.name}`, color: '#2d72d2',
      nav: { viewType: 'dashboards' as any, viewLabel: 'Dashboards', deepState: { dashboardId: dash.id } },
    });
  }, [trackRecent]);

  // ── Deep navigation: auto-open dashboard from ProjectDetailView click ──
  const deepHandled = useRef(false);
  useEffect(() => {
    const deepId = deepState?.dashboardFileId || deepState?.dashboardId;
    if (deepHandled.current || !deepId || dashboards.length === 0) return;
    const target = dashboards.find(d => d.fileId === deepId || d.id === deepId);
    if (target) {
      selectDashboard(target);
      deepHandled.current = true;
    }
  }, [deepState, dashboards, selectDashboard]);

  const resetCreateModal = useCallback(() => {
    setShowCreateModal(false);
    setNewName('');
    setNewDesc('');
    setNewLocation(null);
    setCreateError(null);
    setIsCreating(false);
    createIdempotencyKeyRef.current = null;
  }, []);

  const handleCreate = useCallback(async () => {
    if (!newName.trim() || !newLocation?.projectId) return;
    if (isCreating) return;

    setIsCreating(true);
    setCreateError(null);

    if (!createIdempotencyKeyRef.current) {
      createIdempotencyKeyRef.current = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dash-create-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const newDash: Dashboard = {
      id: `dash-${Date.now()}`,
      projectId: newLocation.projectId,
      name: newName.trim(),
      description: newDesc.trim(),
      status: 'draft',
      widgets: [],
      datasets: [],
      attachedSources: [],
      dismissedNodeIds: [],
      layout: '2x2',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      starred: false,
      tags: [],
    };

    const result = await saveDashboardToDb(
      userId,
      { ...newDash, projectId: newLocation.projectId },
      newLocation.folderId,
      createIdempotencyKeyRef.current,
    );

    Telemetry.trackSave({
      dashboardId: result.ok ? result.fileId : newDash.id,
      durationMs: result.durationMs,
      status: result.ok ? 'success' : 'error',
      failureMode: result.ok ? undefined : result.failureMode,
      userId,
    });

    if (!result.ok) {
      setIsCreating(false);
      setCreateError(humanizeSaveError(result.failureMode, result.message));
      return;
    }

    newDash.fileId = result.fileId;
    newDash.id = result.fileId;
    setDashboards(prev => [newDash, ...prev]);
    resetCreateModal();
    setSelectedDashboard(newDash);
  }, [newName, newDesc, newLocation, userId, isCreating, resetCreateModal]);

  const filtered = useMemo(() => {
    let list = dashboards;
    if (filterTab === 'favorites') list = list.filter(d => d.starred);
    if (searchQuery.trim()) list = list.filter(d => d.name.toLowerCase().includes(searchQuery.toLowerCase()));
    return list;
  }, [dashboards, filterTab, searchQuery]);

  // ── Builder callbacks ──
  const handleBuilderUpdate = useCallback((updated: Dashboard) => {
    setSelectedDashboard(updated);
    setDashboards(prev => prev.map(d => d.id === updated.id ? updated : d));
  }, []);

  const handleBuilderSave = useCallback(async (dash: Dashboard): Promise<SaveResult> => {
    const result = await saveDashboardToDb(userId, dash);
    if (result.ok && !dash.fileId) {
      const updated = { ...dash, fileId: result.fileId, id: result.fileId };
      setSelectedDashboard(updated);
      setDashboards(prev => prev.map(d => d.id === dash.id ? updated : d));
    }
    return result;
  }, [userId]);

  const handleBuilderBack = useCallback(() => {
    setSelectedDashboard(null);
  }, []);

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER: BUILDER (when a dashboard is selected)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  if (selectedDashboard) {
    return (
      <TelemetryProvider dashboardId={selectedDashboard.id} userId={userId}>
        <DashboardErrorBoundary onBack={handleBuilderBack}>
          <DashboardBuilder
            dashboard={selectedDashboard}
            userId={userId}
            onBack={handleBuilderBack}
            onUpdate={handleBuilderUpdate}
            onSave={handleBuilderSave}
          />
        </DashboardErrorBoundary>
      </TelemetryProvider>
    );
  }

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER: HOME / LISTING VIEW
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.container}>
      {/* ── Top nav tabs ── */}
      <div className={styles.topNav}>
        <DashboardIcon size={20} />
        {([
          { id: 'all' as TopTab, label: 'All Dashboards', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="4" rx="1" /><rect x="9" y="2" width="5" height="6" rx="1" /><rect x="2" y="8" width="5" height="6" rx="1" /><rect x="9" y="10" width="5" height="4" rx="1" /></svg> },
          { id: 'templates' as TopTab, label: 'Templates', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M2 6h12M6 6v8" /></svg> },
          { id: 'shared' as TopTab, label: 'Shared with you', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="5" cy="5" r="2.5" /><circle cx="11" cy="5" r="2.5" /><path d="M1 14c0-2.2 1.8-4 4-4s4 1.8 4 4M7 14c0-2.2 1.8-4 4-4s4 1.8 4 4" /></svg> },
        ]).map(tab => (
          <span key={tab.id} className={`${styles.topNavLink} ${topTab === tab.id ? styles.topNavLinkActive : ''}`} onClick={() => setTopTab(tab.id)}>
            {tab.icon}{tab.label}
          </span>
        ))}
        <span className={styles.topNavSpacer} />
      </div>

      {/* ── Hero ── */}
      <div className={styles.heroSection}>
        <h1 className={styles.heroTitle}>
          {topTab === 'all' ? 'Dashboards' : topTab === 'templates' ? 'Dashboard Templates' : 'Shared Dashboards'}
        </h1>
        <p className={styles.heroSubtitle}>
          {topTab === 'all' ? 'Build interactive analytics from your semantic model, objects, and AI models' : topTab === 'templates' ? 'Start from a pre-built template and customize to your needs' : 'Dashboards shared by your team members'}
        </p>
        <div className={styles.heroSearch}>
          <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
          <input className={styles.heroSearchInput} placeholder="Search dashboards…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
        </div>
      </div>

      {/* ── Toolbar ── */}
      {topTab === 'all' && (
        <div className={styles.toolbar}>
          <span className={styles.filterLabel}>Your dashboards</span>
          <div className={styles.filterGroup}>
            {([
              { id: 'recents' as FilterTab, label: 'Recents' },
              { id: 'favorites' as FilterTab, label: 'Favorites' },
              { id: 'all' as FilterTab, label: 'All' },
            ]).map(tab => (
              <button key={tab.id} className={`${styles.filterBtn} ${filterTab === tab.id ? styles.filterBtnActive : ''}`} onClick={() => setFilterTab(tab.id)}>{tab.label}</button>
            ))}
          </div>
          <span className={styles.spacer} />
          <div className={styles.viewToggle}>
            <button className={`${styles.viewToggleBtn} ${viewMode === 'grid' ? styles.viewToggleBtnActive : ''}`} onClick={() => setViewMode('grid')} title="Grid view">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" /><rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" /></svg>
            </button>
            <button className={`${styles.viewToggleBtn} ${viewMode === 'list' ? styles.viewToggleBtnActive : ''}`} onClick={() => setViewMode('list')} title="List view">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M2 8h12M2 12h12" /></svg>
            </button>
          </div>
          <button className={styles.newBtn} onClick={() => setShowCreateModal(true)}>+ New dashboard</button>
        </div>
      )}

      {/* ── Content ── */}
      {topTab === 'all' && (
        <>
          {dashboardsLoading ? (
            <div className={styles.emptyState}>
              <div className={styles.spinner} style={{ width: 24, height: 24 }} />
              <p className={styles.emptyDesc} style={{ marginTop: 12 }}>Loading dashboards…</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className={styles.emptyState}>
              <svg className={styles.emptyIcon} viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="6" y="6" width="18" height="12" rx="3" /><rect x="32" y="6" width="18" height="18" rx="3" />
                <rect x="6" y="24" width="18" height="26" rx="3" /><rect x="32" y="30" width="18" height="20" rx="3" />
              </svg>
              <h2 className={styles.emptyTitle}>No dashboards yet</h2>
              <p className={styles.emptyDesc}>
                Create your first dashboard to visualize insights from your data, semantic model, and AI predictions.
              </p>
              <button className={styles.newBtn} onClick={() => setShowCreateModal(true)}>+ Create dashboard</button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className={styles.dashGrid}>
              <div className={styles.dashGridInner}>
                {filtered.map(dash => (
                  <div key={dash.id} className={styles.dashCard} onClick={() => selectDashboard(dash)}>
                    <DashCardPreview widgets={dash.widgets} />
                    <div className={styles.dashCardBody}>
                      <div className={styles.dashCardTitle}>
                        {dash.name}
                        {dash.starred && <svg width="12" height="12" viewBox="0 0 16 16" fill="#f5c518"><path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" /></svg>}
                      </div>
                      {dash.description && <div className={styles.dashCardDesc}>{dash.description}</div>}
                      <div className={styles.dashCardMeta}>
                        <span className={`${styles.dashCardBadge} ${dash.status === 'published' ? styles.dashCardBadgeLive : styles.dashCardBadgeDraft}`}>
                          {dash.status}
                        </span>
                        <span className={styles.dashCardMetaItem}>
                          {dash.widgets.length} widget{dash.widgets.length !== 1 ? 's' : ''}
                        </span>
                        <span className={styles.dashCardMetaItem}>
                          {new Date(dash.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.dashTable}>
              <div className={styles.dashTableInner}>
                <div className={styles.dtHead}>
                  <span className={styles.dtHeadCell}>Name</span>
                  <span className={styles.dtHeadCell}>Last modified</span>
                  <span className={styles.dtHeadCell}>Widgets</span>
                  <span className={styles.dtHeadCell}>Status</span>
                  <span className={styles.dtHeadCell}>Owner</span>
                </div>
                {filtered.map(dash => (
                  <div key={dash.id} className={styles.dtRow} onClick={() => selectDashboard(dash)}>
                    <div className={styles.dtName}>
                      <div className={styles.dtIcon}><DashboardIcon size={16} /></div>
                      <div className={styles.dtInfo}>
                        <span className={styles.dtTitle}>{dash.name}</span>
                        {dash.description && <span className={styles.dtDesc}>{dash.description}</span>}
                      </div>
                    </div>
                    <span className={styles.dtCell}>{new Date(dash.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                    <span className={styles.dtCell}>{dash.widgets.length}</span>
                    <span className={styles.dtCell}>
                      <span className={`${styles.dashCardBadge} ${dash.status === 'published' ? styles.dashCardBadgeLive : styles.dashCardBadgeDraft}`}>{dash.status}</span>
                    </span>
                    <span className={styles.dtCell}>You</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {topTab === 'templates' && (
        <div className={styles.dashGrid} style={{ paddingTop: 16 }}>
          <div className={styles.dashGridInner}>
            {TEMPLATES.map(tpl => (
              <div key={tpl.id} className={styles.dashCard} onClick={() => {
                setNewName(tpl.name);
                setNewDesc(tpl.description);
                setShowCreateModal(true);
              }}>
                <DashCardPreview widgets={tpl.widgets} />
                <div className={styles.dashCardBody}>
                  <div className={styles.dashCardTitle}>{tpl.name}</div>
                  <div className={styles.dashCardDesc}>{tpl.description}</div>
                  <div className={styles.dashCardMeta}>
                    <span className={styles.dashCardBadge}>template</span>
                    <span className={styles.dashCardMetaItem}>{tpl.widgets.length} widget{tpl.widgets.length !== 1 ? 's' : ''}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {topTab === 'shared' && (
        <div className={styles.emptyState}>
          <svg className={styles.emptyIcon} viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="19" cy="21" r="8" /><circle cx="37" cy="21" r="8" />
            <path d="M5 48c0-7.7 6.3-14 14-14s14 6.3 14 14M23 48c0-7.7 6.3-14 14-14s14 6.3 14 14" />
          </svg>
          <h2 className={styles.emptyTitle}>No shared dashboards</h2>
          <p className={styles.emptyDesc}>When team members share dashboards with you, they will appear here.</p>
        </div>
      )}

      {/* ── Create / Save modal ── */}
      {showCreateModal && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget && !isCreating) resetCreateModal(); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Save</h3>
              <button className={styles.modalCloseBtn} onClick={resetCreateModal} disabled={isCreating}>✕</button>
            </div>
            <div className={styles.modalBody}>
              {/* File name */}
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>File name</label>
                <div className={styles.saveNameRow}>
                  <svg width={16} height={16} viewBox="0 0 18 18" fill="none" strokeWidth="1.3" style={{ flexShrink: 0 }}>
                    <rect x="2" y="2" width="6" height="5" rx="1" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
                    <rect x="10" y="2" width="6" height="8" rx="1" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
                    <rect x="2" y="9" width="6" height="7" rx="1" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
                    <rect x="10" y="12" width="6" height="4" rx="1" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
                  </svg>
                  <input className={styles.saveNameInput} placeholder="My Dashboard" value={newName} onChange={e => setNewName(e.target.value)} autoFocus disabled={isCreating} onKeyDown={e => { if (e.key === 'Enter' && newName.trim() && newLocation && !isCreating) handleCreate(); }} />
                  {newName.trim() && <svg width={18} height={18} viewBox="0 0 18 18" fill="none" style={{ flexShrink: 0 }}><circle cx="9" cy="9" r="8" fill="#238551" /><path d="M5.5 9.5l2 2 5-5" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                </div>
              </div>
              {/* Description */}
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Description (optional)</label>
                <textarea className={styles.modalTextarea} placeholder="What does this dashboard track?" value={newDesc} onChange={e => setNewDesc(e.target.value)} />
              </div>
              {/* Location */}
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Location</label>
                <div className={styles.saveLocationRow}>
                  <div className={styles.saveLocationSelector} onClick={() => setShowLocationPicker(true)}>
                    {newLocation ? (
                      <>
                        <svg width={16} height={16} viewBox="0 0 18 18" fill="#d4a82a" style={{ flexShrink: 0 }}><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>
                        <span className={styles.saveLocationText}>{newLocation.folderPath}</span>
                      </>
                    ) : (
                      <span className={styles.saveLocationPlaceholder}>Select a location…</span>
                    )}
                    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginLeft: 'auto', flexShrink: 0 }}><path d="M3 4.5l3 3 3-3" /></svg>
                  </div>
                  <button className={styles.saveBrowseBtn} onClick={() => setShowLocationPicker(true)}>
                    Browse <svg width={10} height={10} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 4.5l3 3 3-3" /></svg>
                  </button>
                </div>
              </div>
            </div>
            {createError && (
              <div
                role="alert"
                style={{
                  display: 'flex', alignItems: 'flex-start', gap: 8,
                  padding: '10px 18px',
                  background: 'rgba(205, 66, 70, 0.08)',
                  borderTop: '1px solid rgba(205, 66, 70, 0.22)',
                  color: '#a82f32',
                  fontSize: 12.5, lineHeight: 1.5,
                }}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#cd4246" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 2 }}>
                  <path d="M8 1.5L15 14H1L8 1.5z" />
                  <path d="M8 6.5v3M8 11.5v.01" />
                </svg>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, color: '#cd4246', marginBottom: 2 }}>Couldn't save</div>
                  <div style={{ color: 'var(--ws-text-secondary)' }}>{createError}</div>
                </div>
              </div>
            )}
            <div className={styles.modalFooter}>
              <button
                className={styles.modalCancelBtn}
                onClick={resetCreateModal}
                disabled={isCreating}
              >
                Cancel
              </button>
              <button
                className={styles.modalCreateBtn}
                onClick={handleCreate}
                disabled={!newName.trim() || !newLocation || isCreating}
              >
                {isCreating ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <svg width="12" height="12" viewBox="0 0 12 12" style={{ animation: 'dashSaveSpin 0.7s linear infinite' }}>
                      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="7 21" strokeLinecap="round" />
                    </svg>
                    Saving…
                  </span>
                ) : (createError ? 'Retry' : 'Save')}
              </button>
            </div>
            <style>{`@keyframes dashSaveSpin { to { transform: rotate(360deg); } }`}</style>
          </div>
        </div>
      )}

      {/* Location picker modal (portal for z-index) */}
      {showLocationPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose dashboard location"
            onSelect={(loc) => { setNewLocation(loc); setShowLocationPicker(false); }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body
      )}
    </div>
  );
}
