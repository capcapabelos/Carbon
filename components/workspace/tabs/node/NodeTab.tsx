// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/NodeTab.tsx — v3.3
//
// v3.3 changes:
//   - FIX: deep navigation race condition — deepState was lost before
//     userId loaded from Clerk. Now captured in pendingDeepState ref
//     immediately on arrival, consumed only when userId is ready.
//   - DEBUG console.log in deep nav effect (remove after confirming fix)
//   - All v3.2 features preserved
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { toast } from 'sonner';
import styles from './node.module.css';
import GraphEditor from './graph/GraphEditor';
import SaveToProjectModal from './graph/SaveToProjectModal';
import type { SaveResult } from './graph/SaveToProjectModal';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import CanvasIcon from '@/components/workspace/shared/CanvasIcon';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface NodeGraph {
  id: string; user_id: string; name: string; description: string;
  graph_data: Record<string, any>; is_template: boolean;
  is_favorite: boolean; is_promoted: boolean;
  created_at: string; updated_at: string;
}

type HomeTab = 'favorites' | 'promoted' | 'recents' | 'yours';
type ExploreTab = 'graphs' | 'templates' | 'search_arounds';
type View = 'home' | 'explore' | 'editor';

// ─────────────────────────────────────────────────────────────────
// SESSION PERSISTENCE
// ─────────────────────────────────────────────────────────────────

const NT_SESSION_KEY = 'node_tab_nav';

interface NodeTabNavState {
  view: View;
  homeTab: HomeTab;
  exploreTab: ExploreTab;
  activeGraphId: string | null;
}

function saveNodeTabNav(state: NodeTabNavState) {
  try { sessionStorage.setItem(NT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreNodeTabNav(): NodeTabNavState | null {
  try {
    const raw = sessionStorage.getItem(NT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.view === 'string') return parsed;
  } catch {}
  return null;
}

// ─────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────

function timeAgo(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60000) return 'Just now';
  if (d < 3600000) return `${Math.floor(d / 60000)}m ago`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}h ago`;
  return `${Math.floor(d / 86400000)}d ago`;
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function GraphIcon() {
  return <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(140,140,140,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CanvasIcon size={22} /></div>;
}

function TemplateIcon() {
  return <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(45,114,210,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderIconByName('document', 20, '#2d72d2')}</div>;
}

function SearchAroundIcon() {
  return <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(45,114,210,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderIconByName('search', 20, '#2d72d2')}</div>;
}

function EmptyTableIcon() { return <svg className={styles.homeTableEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><rect x="6" y="8" width="36" height="32" rx="3" /><path d="M6 16h36" /><path d="M14 24h20M14 30h14M14 36h8" /></svg>; }
function SmallGraphIcon() { return <div style={{ width: 20, height: 20, borderRadius: 4, background: 'rgba(140,140,140,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CanvasIcon size={14} /></div>; }

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function NodeTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const ws = useWorkspace();
  const { currentView } = ws;

  const savedNav = useRef(restoreNodeTabNav());
  const ds0 = (currentView as any)?.deepState;
  const hasDeepState = !!(ds0?.graphData || ds0?.graphId);

  const [view, setView] = useState<View>(
    hasDeepState ? 'home' : (savedNav.current?.view || 'home')
  );
  const [graphs, setGraphs] = useState<NodeGraph[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [homeTab, setHomeTab] = useState<HomeTab>(savedNav.current?.homeTab || 'favorites');
  const [exploreTab, setExploreTab] = useState<ExploreTab>(savedNav.current?.exploreTab || 'graphs');

  const [activeGraph, setActiveGraph] = useState<NodeGraph | null>(null);
  const [tempGraph, setTempGraph] = useState<{ id: string; name: string; graph_data: any; linkBuilderMode?: boolean; linkBuilderSourceNode?: any; scheduleSeedArtifactId?: string } | null>(null);
  const [savedFileId, setSavedFileId] = useState<string | null>(null);
  const [showNewGraphModal, setShowNewGraphModal] = useState(false);
  const [deepLinkBuilder, setDeepLinkBuilder] = useState<{ mode: boolean; sourceNode: any } | null>(null);

  // Destination seed from a +New action in Project & Files (uniform `create`
  // deepState contract). When set, the SaveToProjectModal pre-populates its
  // location from here instead of the favorite-location default.
  const [createSeed, setCreateSeed] = useState<{ projectId: string; folderId: string | null; folderName: string | null } | null>(null);
  // Per-destination guard (last consumed seed key) so the create modal doesn't
  // re-pop on re-render / back-forward / session restore, but DOES re-open for
  // a fresh +New to a different folder.
  const createDeepNavConsumed = useRef<string | null>(null);

  const pendingGraphId = useRef<string | null>(
    hasDeepState ? null : (savedNav.current?.activeGraphId || null)
  );
  const deepNavConsumed = useRef<string | null>(null);

  // v3.3: Capture deepState immediately so it survives currentView reference changes.
  // Fixes race condition where Clerk's userId arrives AFTER currentView.deepState
  // has been cleared by WorkspaceShell re-renders.
  const pendingDeepState = useRef<Record<string, any> | null>(null);

  // ── Persist ──
  useEffect(() => {
    saveNodeTabNav({ view, homeTab, exploreTab, activeGraphId: activeGraph?.id || null });
  }, [view, homeTab, exploreTab, activeGraph]);

  // ── Fetch ──
  const loadGraphs = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/node/graphs`);
      if (res.ok) { const data = await res.json(); setGraphs(data.graphs || []); }
    } catch (err) { console.error('[NodeTab] Failed to load graphs:', err); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => { loadGraphs(); }, [loadGraphs]);

  // ── Restore graph from session after graphs load ──
  useEffect(() => {
    if (!pendingGraphId.current || isLoading) return;
    const found = graphs.find(g => g.id === pendingGraphId.current);
    if (found) {
      setActiveGraph(found);
      setView('editor');
    } else {
      setView('home');
    }
    pendingGraphId.current = null;
  }, [isLoading, graphs]);

  // v3.3: Capture deepState into ref as soon as it arrives (before userId may be ready)
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    if (ds && (ds.graphId || ds.graphData || ds.scheduleForArtifact)) {
      pendingDeepState.current = ds;
    }
  }, [currentView]);

  // ── Deep nav (graphId from ProjectDetailView, graphData/linkBuilderMode from ObjectView) ──
  useEffect(() => {
    // ── DEBUG: remove after confirming fix ──
    const dsLive = (currentView as any)?.deepState;
    const dsRef = pendingDeepState.current;
    console.log('[NodeTab] deep nav check:', {
      dsLive: dsLive ? Object.keys(dsLive) : null,
      dsRef: dsRef ? Object.keys(dsRef) : null,
      userId: userId || '(empty)',
      consumed: deepNavConsumed.current,
      viewId: currentView.id,
    });
    // ── END DEBUG ──

    // Use live deepState if available, fall back to captured ref
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined
      || pendingDeepState.current;
    if (!ds) return;

    // Content-based key so different graphIds/graphData are not
    // blocked. We include `currentView.id` for the graphId branch
    // because every `navigateTo` call (rail click, recents click,
    // deep link from another tab…) mints a fresh id even when the
    // target graphId is identical — without that suffix, re-clicking
    // the same recent for an already-opened graph would hit the
    // cache and silently no-op, which the user reads as "lineage
    // doesn't redirect". The graphData branch already used the id
    // for the same reason.
    const deepNavKey = ds.graphId
      ? `gid-${ds.graphId}-${currentView.id}`
      : ds.graphData
        ? `gdata-${currentView.id}`
        : ds.scheduleForArtifact
          ? `sched-${currentView.id}`
          : null;
    if (!deepNavKey || deepNavConsumed.current === deepNavKey) return;
    if (!userId) return; // Safe to bail — deepState is preserved in pendingDeepState ref
    deepNavConsumed.current = deepNavKey;
    pendingDeepState.current = null; // Consumed — clear ref

    // ── Case A: graphId — open existing graph from API ──
    if (ds.graphId) {
      (async () => {
        try {
          const res = await fetch(`/api/node/graphs?id=${ds.graphId}`);
          if (!res.ok) throw new Error('Graph not found');
          const data = await res.json();
          const graph = data.graph || data.graphs?.[0];
          if (!graph) throw new Error('Graph data missing');
          setActiveGraph(graph);
          setTempGraph(null);
          setSavedFileId(null);
          if (ds.linkBuilderMode) { setDeepLinkBuilder({ mode: true, sourceNode: ds.linkBuilderSourceNode || null }); }
          setView('editor');
        } catch (err: any) {
          console.error('[NodeTab] Deep nav graphId failed:', err);
          toast.error(`Failed to open graph: ${err.message}`);
          setView('home');
        }
      })();
      return;
    }

    // ── Case B: graphData — temp graph (linkBuilderMode) ──
    if (ds.graphData) {
      const gd = ds.graphData;
      setTempGraph({
        id: `temp-${Date.now()}`,
        name: gd.name || 'Temporary Graph',
        graph_data: { nodes: gd.nodes || [], edges: gd.edges || [], viewport: gd.viewport || { x: 0, y: 0, zoom: 1 } },
        linkBuilderMode: ds.linkBuilderMode || false,
        linkBuilderSourceNode: ds.linkBuilderSourceNode || null,
      });
      setActiveGraph(null);
      setSavedFileId(null);
      setView('editor');
    }

    // ── Case C: scheduleForArtifact — fresh temp graph seeded into "create schedule" ──
    // The artifact is spawned as a lineage node; GraphEditor opens the Schedules
    // sidebar's New-schedule form with it selected (see scheduleSeed).
    if (ds.scheduleForArtifact) {
      const a = ds.scheduleForArtifact;
      setTempGraph({
        id: `temp-${Date.now()}`,
        name: a.name ? `Schedule — ${a.name}` : 'New schedule',
        graph_data: {
          nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 },
          lineageState: { nodes: [{ id: `la-${a.id}`, type: a.type, name: a.name, metadata: { _sourceItemId: a.id }, depth: 0, x: 600, y: 400 }], edges: [] },
        },
        scheduleSeedArtifactId: a.id,
      });
      setActiveGraph(null);
      setSavedFileId(null);
      setView('editor');
    }
  }, [currentView, userId]);

  // ── +New auto-create consumer (uniform `create` deepState contract) ──
  // When Project & Files dispatches a +New for a lineage/Canvas artifact, it
  // navigates here with deepState.create === 'lineage' plus the destination
  // location. Auto-open the same modal the user opens manually, seeded with
  // the clicked project/folder. One-shot so it doesn't re-pop.
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    if (!ds || ds.create !== 'lineage') return;
    // Keyed on the seed content so a fresh +New to a different folder re-opens
    // (a set-once boolean would block the second navigation).
    const key = `${ds.locationProjectId}:${ds.locationFolderId ?? ''}`;
    if (createDeepNavConsumed.current === key) return;
    createDeepNavConsumed.current = key;
    setCreateSeed({
      projectId: ds.locationProjectId,
      folderId: ds.locationFolderId ?? null,
      folderName: ds.locationFolderName ?? null,
    });
    setView('home');
    setShowNewGraphModal(true);
  }, [currentView]);

  // Resolve the graph's project_files mirror row (type 'lineage', whose
  // source_id == node_graphs.id) so the top-bar breadcrumb can render the real
  // Project & Files path. Opened/deep-linked graphs only carry the node_graphs
  // id; the fileId is otherwise only known right after a save.
  useEffect(() => {
    if (!activeGraph?.id || savedFileId || tempGraph || !userId) return;
    const graphId = activeGraph.id;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects?scope=file_by_source&sourceId=${encodeURIComponent(graphId)}&type=lineage`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data?.file?.id) setSavedFileId(data.file.id);
      } catch { /* leave null → breadcrumb falls back to "Canvas" */ }
    })();
    return () => { cancelled = true; };
  }, [activeGraph?.id, savedFileId, tempGraph, userId]);

  // ── Handlers ──
  const handleNewExploration = useCallback(() => {
    // Manual open → no seed, falls back to favorite-location default.
    setCreateSeed(null);
    setShowNewGraphModal(true);
  }, []);

  const handleNewGraphSaved = useCallback((result: SaveResult) => {
    setShowNewGraphModal(false);
    setCreateSeed(null);
    const newGraph: NodeGraph = { id: result.graphId, user_id: userId || '', name: result.name, description: '', graph_data: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, is_template: false, is_favorite: false, is_promoted: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    setActiveGraph(newGraph);
    setTempGraph(null);
    setSavedFileId(result.fileId);
    setDeepLinkBuilder(null);
    setView('editor');
    loadGraphs();
  }, [userId, loadGraphs]);

  const handleOpenGraph = useCallback((graph: NodeGraph) => {
    setActiveGraph(graph);
    setTempGraph(null);
    setSavedFileId(null);
    setDeepLinkBuilder(null);
    setView('editor');
    ws.trackRecent({
      // `lineage` icon type so the recents flyout shows the bespoke silver+gold
      // CanvasIcon that matches the Canvas tab in the rail. The key prefix stays
      // `graph:` for back-compat with previously persisted entries — the
      // migration filter at load time leaves these untouched.
      key: `graph:${graph.id}`,
      iconType: 'lineage',
      label: graph.name,
      path: `Canvas > ${graph.name}`,
      color: '#C9A227',
      nav: { viewType: 'graph', viewLabel: graph.name, deepState: { graphId: graph.id, graphName: graph.name } },
    });
  }, [ws]);

  const handleEditorBack = useCallback(() => {
    setView('home');
    setActiveGraph(null);
    setTempGraph(null);
    setSavedFileId(null);
    setDeepLinkBuilder(null);
    loadGraphs();
  }, [loadGraphs]);

  const handleGraphSaved = useCallback((updated: any) => {
    if (tempGraph && updated.id && !updated.id.startsWith('temp-')) {
      setActiveGraph(updated);
      setTempGraph(null);
    }
    setGraphs(prev => {
      const exists = prev.some(g => g.id === updated.id);
      if (exists) return prev.map(g => g.id === updated.id ? { ...g, ...updated } : g);
      return [updated, ...prev];
    });
    loadGraphs();
  }, [tempGraph, loadGraphs]);

  const filteredGraphs = useMemo(() => {
    let list = graphs.filter(g => !g.is_template);
    if (searchQuery) { const q = searchQuery.toLowerCase(); list = list.filter(g => g.name.toLowerCase().includes(q) || g.description?.toLowerCase().includes(q)); }
    return list;
  }, [graphs, searchQuery]);

  const templates = useMemo(() => graphs.filter(g => g.is_template), [graphs]);

  const homeFilteredGraphs = useMemo(() => {
    switch (homeTab) {
      case 'favorites': return filteredGraphs.filter(g => g.is_favorite);
      case 'promoted': return filteredGraphs.filter(g => g.is_promoted);
      case 'recents': return [...filteredGraphs].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()).slice(0, 10);
      case 'yours': return filteredGraphs;
      default: return filteredGraphs;
    }
  }, [filteredGraphs, homeTab]);

  const tabLabel = (tab: HomeTab) => ({ favorites: 'Favorites', promoted: 'Promoted', recents: 'Recents', yours: 'Your graphs' }[tab]);
  const emptyLabel = (tab: HomeTab) => ({ favorites: 'No favorites', promoted: 'No promoted graphs', recents: 'No recent graphs', yours: 'No graphs yet' }[tab]);

  const NerveCenterTopNav = () => (
    <AppTopBar iconNode={<CanvasIcon />} iconColor="#C9A227" iconBg="rgba(255,196,0,0.12)" title="Canvas" />
  );

  // ═══ EDITOR ═══
  if (view === 'editor') {
    if (isLoading && pendingGraphId.current) {
      return (
        <div className={styles.container}>
          <NerveCenterTopNav />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: 12 }}>
            <div className={styles.spinner} />
            <span style={{ fontSize: 13, color: '#8b949e' }}>Loading graph…</span>
          </div>
        </div>
      );
    }

    const editorGraph = tempGraph || (activeGraph ? { id: activeGraph.id, name: activeGraph.name, graph_data: (activeGraph.graph_data as any) || { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } } : null);
    if (!editorGraph) {
      return (
        <div className={styles.container}>
          <NerveCenterTopNav />
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: 12, padding: 40 }}>
            <span style={{ fontSize: 14, color: '#8b949e' }}>Graph not found or was deleted.</span>
            <button onClick={() => { setView('home'); setActiveGraph(null); setTempGraph(null); }} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>
              ← Back to Node
            </button>
          </div>
        </div>
      );
    }

    return (
      <GraphEditor
        graph={editorGraph}
        userId={userId}
        onBack={handleEditorBack}
        onSave={handleGraphSaved}
        onMaterialize={(data) => { ws.navigateTo({ type: 'model', label: 'Ontology Manager', deepState: { materialize: data } }); }}
        linkBuilderMode={tempGraph?.linkBuilderMode || deepLinkBuilder?.mode}
        linkBuilderSourceNode={tempGraph?.linkBuilderSourceNode || deepLinkBuilder?.sourceNode}
        isTemporary={!!tempGraph}
        scheduleSeed={tempGraph?.scheduleSeedArtifactId ? { artifactId: tempGraph.scheduleSeedArtifactId } : undefined}
        fileId={savedFileId}
        onOpenInFiles={(projectId, folderId) => ws.navigateTo({ id: 'files', type: 'files', label: 'Files', deepState: folderId ? { projectId, folderId } : { projectId } })}
      />
    );
  }

  // ═══ EXPLORE ═══
  if (view === 'explore') {
    return (
      <div className={styles.container}>
        <NerveCenterTopNav />
        <div className={styles.exploreContainer}>
          <div className={styles.exploreTopBar}>
            <button className={styles.exploreBackBtn} onClick={() => setView('home')}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 12L6 8l4-4" /></svg>Homepage</button>
            <div className={styles.exploreSearchWrap}><svg className={styles.exploreSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" /></svg><input className={styles.exploreSearchInput} placeholder="Search for Node resources…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} /></div>
          </div>
          <div className={styles.exploreTabs}>
            {(['graphs', 'templates', 'search_arounds'] as ExploreTab[]).map(tab => (
              <button key={tab} className={`${styles.exploreTab} ${exploreTab === tab ? styles.exploreTabActive : ''}`} onClick={() => setExploreTab(tab)}>
                {tab === 'graphs' ? 'Canvas' : tab === 'templates' ? 'Templates' : 'Search Arounds'}
                <span className={styles.exploreTabCount}>{tab === 'graphs' ? filteredGraphs.length : tab === 'templates' ? templates.length : 0}</span>
              </button>
            ))}
          </div>
          <div className={styles.exploreList}>
            {isLoading ? <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            : exploreTab === 'graphs' ? (filteredGraphs.length === 0
              ? <div className={styles.exploreEmpty}><svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="16" cy="24" r="6" /><circle cx="32" cy="14" r="6" /><circle cx="32" cy="34" r="6" /><path d="M22 22l4-4M22 26l4 4" /></svg><div className={styles.exploreEmptyText}>No graphs found</div><div className={styles.exploreEmptyHint}>Create a new exploration to get started</div></div>
              : filteredGraphs.map(g => <div key={g.id} className={styles.exploreGraphRow} onClick={() => handleOpenGraph(g)}><div className={styles.exploreGraphIcon}><SmallGraphIcon /></div><div className={styles.exploreGraphInfo}><div className={styles.exploreGraphName}>{g.name}</div><div className={styles.exploreGraphMeta}>By {user?.emailAddresses?.[0]?.emailAddress || 'you'} · Edited {timeAgo(g.updated_at)}</div></div><svg className={styles.exploreGraphChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 4l4 4-4 4" /></svg></div>))
            : exploreTab === 'templates' ? <div className={styles.exploreEmpty}><svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="8" y="6" width="32" height="36" rx="4" /><path d="M16 16h16M16 22h12M16 28h14" /></svg><div className={styles.exploreEmptyText}>No templates</div></div>
            : <div className={styles.exploreEmpty}><svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="24" cy="20" r="10" /><path d="M31 27l7 7" strokeWidth="2.5" /></svg><div className={styles.exploreEmptyText}>No search arounds</div></div>}
          </div>
        </div>
      </div>
    );
  }

  // ═══ HOME ═══
  return (
    <div className={styles.container}>
      <NerveCenterTopNav />
      <div className={styles.homeScroll}>
        <div className={styles.homeInner}>
          <div className={styles.homeHeader}><div><h1 className={styles.homeTitle}>Welcome to Canvas</h1></div></div>
          <div className={styles.homeSearchRow}>
            <div className={styles.homeSearchWrap}><span className={styles.homeSearchIcon}>{renderIconByName('search', 16, 'var(--ws-text-tertiary, #8b949e)')}</span><input className={styles.homeSearchInput} placeholder="Search for Canvas, Templates, and Search Arounds…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} onFocus={() => { setView('explore'); setExploreTab('graphs'); }} /></div>
            <span className={styles.homeOr}>OR</span>
            <button className={styles.homeNewBtn} onClick={handleNewExploration}>+ New exploration</button>
          </div>
          <div className={styles.homeCards}>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('graphs'); }}><div className={styles.homeCardTop}><GraphIcon /><span className={styles.homeCardBadge}>{filteredGraphs.length} available</span></div><h3 className={styles.homeCardTitle}>Graphs</h3><p className={styles.homeCardDesc}>A graph is a collection of nodes and edges with associated styling.</p><button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('graphs'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button></div>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('templates'); }}><div className={styles.homeCardTop}><TemplateIcon /><span className={styles.homeCardBadge}>{templates.length > 0 ? `${templates.length} available` : 'None available'}</span></div><h3 className={styles.homeCardTitle}>Templates</h3><p className={styles.homeCardDesc}>A graph template constructs a graph given inputs to its parameters.</p><button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('templates'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button></div>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('search_arounds'); }}><div className={styles.homeCardTop}><SearchAroundIcon /><span className={styles.homeCardBadge}>None available</span></div><h3 className={styles.homeCardTitle}>Search Arounds</h3><p className={styles.homeCardDesc}>A Search Around searches around input objects of a specified type.</p><button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('search_arounds'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button></div>
          </div>
          <div className={styles.homeTabs}>{(['favorites', 'promoted', 'recents', 'yours'] as HomeTab[]).map(tab => <button key={tab} className={`${styles.homeTab} ${homeTab === tab ? styles.homeTabActive : ''}`} onClick={() => setHomeTab(tab)}>{tabLabel(tab)}</button>)}</div>
          <div className={styles.homeTable}>
            <div className={styles.homeTableHead}><span>Graph</span><span>Creator</span><span>Last modified</span></div>
            {isLoading ? <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            : homeFilteredGraphs.length === 0 ? <div className={styles.homeTableEmpty}><EmptyTableIcon /><span className={styles.homeTableEmptyText}>{emptyLabel(homeTab)}</span></div>
            : homeFilteredGraphs.map(g => <div key={g.id} className={styles.exploreGraphRow} onClick={() => handleOpenGraph(g)}><div className={styles.exploreGraphIcon}><SmallGraphIcon /></div><div className={styles.exploreGraphInfo}><div className={styles.exploreGraphName}>{g.name}</div><div className={styles.exploreGraphMeta}>By {user?.emailAddresses?.[0]?.emailAddress || 'you'} · Edited {timeAgo(g.updated_at)}</div></div><svg className={styles.exploreGraphChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 4l4 4-4 4" /></svg></div>)}
          </div>
        </div>
      </div>
      {showNewGraphModal && userId && (
        <SaveToProjectModal
          userId={userId}
          defaultName={`Node graph - ${new Date().toISOString().replace('T', ' ').substring(0, 19)}`}
          graphData={{ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }}
          initialProjectId={createSeed?.projectId ?? null}
          initialFolderId={createSeed?.folderId ?? null}
          initialFolderName={createSeed?.folderName ?? null}
          onSaved={handleNewGraphSaved}
          onClose={() => { setShowNewGraphModal(false); setCreateSeed(null); }}
        />
      )}
    </div>
  );
}
