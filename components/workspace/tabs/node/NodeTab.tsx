// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/node/NodeTab.tsx — v3
// "Node" — StorelyAI's Vertex (graph explorer)
//
// Three views:
//   1. Homepage  — Welcome + feature cards + favorites table
//   2. Explore   — ← Homepage, search, tabs (Graphs | Templates)
//   3. Editor    — Full Foundry Vertex graph editor (GraphEditor)
//
// v3 changes:
//   - Deep navigation: consumes currentView.deepState.graphData
//     from ObjectView "Export to Graph" / "View in Node" actions.
//     Creates a temporary graph and opens the editor directly.
//   - useWorkspace() integration for deepState consumption
//     (same pattern as ModelTab's deep navigation)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { toast } from 'sonner';
import styles from './node.module.css';
import GraphEditor from './graph/GraphEditor';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface NodeGraph {
  id: string;
  user_id: string;
  name: string;
  description: string;
  graph_data: Record<string, any>;
  is_template: boolean;
  is_favorite: boolean;
  is_promoted: boolean;
  created_at: string;
  updated_at: string;
}

type HomeTab = 'favorites' | 'promoted' | 'recents' | 'yours';
type ExploreTab = 'graphs' | 'templates' | 'search_arounds';
type View = 'home' | 'explore' | 'editor';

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
// SVG ICONS
// ─────────────────────────────────────────────────────────────────

function GraphIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="8" cy="18" r="3" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
      <circle cx="18" cy="8" r="3" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
      <circle cx="28" cy="18" r="3" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
      <circle cx="18" cy="28" r="3" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
      <path d="M11 16l5-6M25 16l-5-6M11 20l5 6M25 20l-5 6" stroke="#2d72d2" strokeWidth="1.2" />
    </svg>
  );
}

function TemplateIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="#2d72d2" strokeWidth="1.4" strokeLinecap="round">
      <rect x="6" y="4" width="24" height="28" rx="3" fill="rgba(45,114,210,0.08)" />
      <path d="M12 12h12M12 17h8M12 22h10" />
      <circle cx="26" cy="26" r="5" fill="rgba(45,114,210,0.15)" stroke="#2d72d2" />
      <path d="M26 24v4M24 26h4" />
    </svg>
  );
}

function SearchAroundIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="#2d72d2" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="18" cy="16" r="8" fill="rgba(45,114,210,0.08)" />
      <path d="M24 22l5 5" strokeWidth="2" />
      <circle cx="15" cy="14" r="2" fill="rgba(45,114,210,0.2)" stroke="#2d72d2" strokeWidth="1" />
      <circle cx="21" cy="14" r="2" fill="rgba(45,114,210,0.2)" stroke="#2d72d2" strokeWidth="1" />
      <circle cx="18" cy="19" r="2" fill="rgba(45,114,210,0.2)" stroke="#2d72d2" strokeWidth="1" />
      <path d="M16.5 15.5l1 2M19.5 15.5l-1 2" stroke="#2d72d2" strokeWidth="0.8" />
    </svg>
  );
}

function EmptyTableIcon() {
  return (
    <svg className={styles.homeTableEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
      <rect x="6" y="8" width="36" height="32" rx="3" /><path d="M6 16h36" /><path d="M14 24h20M14 30h14M14 36h8" />
    </svg>
  );
}

function SmallGraphIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#2d72d2" strokeWidth="1.3" strokeLinecap="round">
      <circle cx="6" cy="10" r="2.5" fill="rgba(45,114,210,0.12)" />
      <circle cx="14" cy="5" r="2.5" fill="rgba(45,114,210,0.12)" />
      <circle cx="14" cy="15" r="2.5" fill="rgba(45,114,210,0.12)" />
      <path d="M8.3 8.8L11.7 6.2M8.3 11.2L11.7 13.8" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function NodeTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const ws = useWorkspace();
  const { currentView } = ws;

  const [view, setView] = useState<View>('home');
  const [graphs, setGraphs] = useState<NodeGraph[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [homeTab, setHomeTab] = useState<HomeTab>('favorites');
  const [exploreTab, setExploreTab] = useState<ExploreTab>('graphs');

  // Editor state
  const [activeGraph, setActiveGraph] = useState<NodeGraph | null>(null);
  // Temporary graph from deepState (not persisted yet — from ObjectView export)
  const [tempGraph, setTempGraph] = useState<{ id: string; name: string; graph_data: any } | null>(null);

  // Track whether we've consumed the deep navigation from currentView
  const deepNavConsumed = useRef<string | null>(null);

  // ── Fetch graphs ──
  const loadGraphs = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/node/graphs?userId=${userId}`);
      if (res.ok) {
        const data = await res.json();
        setGraphs(data.graphs || []);
      }
    } catch (err) {
      console.error('[NodeTab] Failed to load graphs:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadGraphs(); }, [loadGraphs]);

  // ══════════════════════════════════════════════════
  // DEEP NAVIGATION — consume deepState.graphData
  // from ObjectView "Export to Graph" / "View in Node"
  //
  // Pattern mirrors ModelTab's deepState consumption:
  //   navigateTo({ type: 'graph', deepState: { graphData: {...} } })
  //   → NodeTab receives it, builds temp graph, opens editor
  // ══════════════════════════════════════════════════
  useEffect(() => {
    // Skip if we already consumed this exact view
    if (deepNavConsumed.current === currentView.id) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds?.graphData) return;

    const gd = ds.graphData;
    const tempId = `temp-${Date.now()}`;
    setTempGraph({
      id: tempId,
      name: gd.name || 'Temporary Graph',
      graph_data: {
        nodes: gd.nodes || [],
        edges: gd.edges || [],
        viewport: gd.viewport || { x: 0, y: 0, zoom: 1 },
      },
    });
    setActiveGraph(null);
    setView('editor');
    deepNavConsumed.current = currentView.id;
  }, [currentView]);

  // ── Create new graph → open editor ──
  const handleNewExploration = useCallback(async () => {
    if (!userId) return;
    try {
      const name = `Node graph - ${new Date().toISOString().replace('T', ' ').substring(0, 19)}`;
      const res = await fetch('/api/node/graphs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, name }),
      });
      if (res.ok) {
        const data = await res.json();
        setActiveGraph(data.graph);
        setTempGraph(null);
        setView('editor');
        loadGraphs();
      }
    } catch {
      toast.error('Failed to create graph');
    }
  }, [userId, loadGraphs]);

  // ── Open existing graph ──
  const handleOpenGraph = useCallback((graph: NodeGraph) => {
    setActiveGraph(graph);
    setTempGraph(null);
    setView('editor');
  }, []);

  // ── Save handler (from editor) ──
  const handleGraphSaved = useCallback((updated: any) => {
    setGraphs(prev => prev.map(g => g.id === updated.id ? { ...g, ...updated } : g));
  }, []);

  // ── Back from editor ──
  const handleEditorBack = useCallback(() => {
    setView('home');
    setActiveGraph(null);
    setTempGraph(null);
    loadGraphs();
  }, [loadGraphs]);

  // ── Filtered data ──
  const filteredGraphs = useMemo(() => {
    let list = graphs.filter(g => !g.is_template);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(g => g.name.toLowerCase().includes(q) || g.description?.toLowerCase().includes(q));
    }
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

  // ══════════════════════════════════════════════════
  // EDITOR VIEW
  // ══════════════════════════════════════════════════

  if (view === 'editor') {
    const editorGraph = tempGraph || (activeGraph ? {
      id: activeGraph.id,
      name: activeGraph.name,
      graph_data: (activeGraph.graph_data as any) || { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
    } : null);

    if (!editorGraph) {
      // Safety fallback — shouldn't happen
      return (
        <div className={styles.container}>
          <div style={{ padding: 40, textAlign: 'center', opacity: 0.4 }}>
            No graph loaded.{' '}
            <button onClick={() => setView('home')} style={{ color: '#2d72d2', cursor: 'pointer', background: 'none', border: 'none', textDecoration: 'underline' }}>
              Go back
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
        onMaterialize={(data) => {
          // Navigate to Model Manager with materialize deepState
          ws.navigateTo({
            type: 'model',
            label: 'Model Manager',
            deepState: { materialize: data },
          });
        }}
      />
    );
  }

  // ══════════════════════════════════════════════════
  // EXPLORE VIEW
  // ══════════════════════════════════════════════════

  if (view === 'explore') {
    return (
      <div className={styles.container}>
        <div className={styles.exploreContainer}>
          <div className={styles.exploreTopBar}>
            <button className={styles.exploreBackBtn} onClick={() => setView('home')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M10 12L6 8l4-4" /></svg>
              Homepage
            </button>
            <div className={styles.exploreSearchWrap}>
              <svg className={styles.exploreSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" /></svg>
              <input className={styles.exploreSearchInput} placeholder="Search for Node resources…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
          </div>

          <div className={styles.exploreTabs}>
            {(['graphs', 'templates', 'search_arounds'] as ExploreTab[]).map(tab => (
              <button key={tab} className={`${styles.exploreTab} ${exploreTab === tab ? styles.exploreTabActive : ''}`} onClick={() => setExploreTab(tab)}>
                {tab === 'graphs' ? 'Graphs' : tab === 'templates' ? 'Templates' : 'Search Arounds'}
                <span className={styles.exploreTabCount}>{tab === 'graphs' ? filteredGraphs.length : tab === 'templates' ? templates.length : 0}</span>
              </button>
            ))}
          </div>

          <div className={styles.exploreList}>
            {isLoading ? (
              <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            ) : exploreTab === 'graphs' ? (
              filteredGraphs.length === 0 ? (
                <div className={styles.exploreEmpty}>
                  <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="16" cy="24" r="6" /><circle cx="32" cy="14" r="6" /><circle cx="32" cy="34" r="6" /><path d="M22 22l4-4M22 26l4 4" /></svg>
                  <div className={styles.exploreEmptyText}>No graphs found</div>
                  <div className={styles.exploreEmptyHint}>Create a new exploration to get started</div>
                </div>
              ) : (
                filteredGraphs.map(graph => (
                  <div key={graph.id} className={styles.exploreGraphRow} onClick={() => handleOpenGraph(graph)}>
                    <div className={styles.exploreGraphIcon}><SmallGraphIcon /></div>
                    <div className={styles.exploreGraphInfo}>
                      <div className={styles.exploreGraphName}>{graph.name}</div>
                      <div className={styles.exploreGraphMeta}>By {user?.emailAddresses?.[0]?.emailAddress || 'you'} · Edited {timeAgo(graph.updated_at)}</div>
                    </div>
                    <svg className={styles.exploreGraphChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 4l4 4-4 4" /></svg>
                  </div>
                ))
              )
            ) : exploreTab === 'templates' ? (
              <div className={styles.exploreEmpty}>
                <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="8" y="6" width="32" height="36" rx="4" /><path d="M16 16h16M16 22h12M16 28h14" /></svg>
                <div className={styles.exploreEmptyText}>No templates</div>
                <div className={styles.exploreEmptyHint}>Templates help you quickly create graphs from predefined layouts</div>
              </div>
            ) : (
              <div className={styles.exploreEmpty}>
                <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="24" cy="20" r="10" /><path d="M31 27l7 7" strokeWidth="2.5" /></svg>
                <div className={styles.exploreEmptyText}>No search arounds</div>
                <div className={styles.exploreEmptyHint}>Search arounds let you traverse ontology links step by step</div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════
  // HOME VIEW
  // ══════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      <div className={styles.homeScroll}>
        <div className={styles.homeInner}>
          <div className={styles.homeHeader}>
            <div>
              <h1 className={styles.homeTitle}>Welcome to Node</h1>
              <p className={styles.homeSubtitle}>Explore your organization&apos;s digital twin</p>
            </div>
          </div>

          <div className={styles.homeSearchRow}>
            <div className={styles.homeSearchWrap}>
              <svg className={styles.homeSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="8" cy="8" r="5.5" /><path d="M12 12l4 4" /></svg>
              <input className={styles.homeSearchInput} placeholder="Search for Graphs, Templates, and Search Arounds…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} onFocus={() => { setView('explore'); setExploreTab('graphs'); }} />
            </div>
            <span className={styles.homeOr}>OR</span>
            <button className={styles.homeNewBtn} onClick={handleNewExploration}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="8" cy="8" r="6.5" /><path d="M8 5.5v5M5.5 8h5" /></svg>
              New exploration
            </button>
          </div>

          <div className={styles.homeCards}>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('graphs'); }}>
              <div className={styles.homeCardTop}><GraphIcon /><span className={styles.homeCardBadge}>{filteredGraphs.length} available</span></div>
              <h3 className={styles.homeCardTitle}>Graphs</h3>
              <p className={styles.homeCardDesc}>A graph is a collection of nodes and edges with associated styling. It helps you visualize practically any aspect of your digital twin and evaluate what-if analyses visually.</p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('graphs'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button>
            </div>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('templates'); }}>
              <div className={styles.homeCardTop}><TemplateIcon /><span className={styles.homeCardBadge}>{templates.length > 0 ? `${templates.length} available` : 'None available'}</span></div>
              <h3 className={styles.homeCardTitle}>Templates</h3>
              <p className={styles.homeCardDesc}>A graph template constructs a graph given inputs to its parameters. Design templates to quickly generate visualizations based on input objects.</p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('templates'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button>
            </div>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('search_arounds'); }}>
              <div className={styles.homeCardTop}><SearchAroundIcon /><span className={styles.homeCardBadge}>None available</span></div>
              <h3 className={styles.homeCardTitle}>Search Arounds</h3>
              <p className={styles.homeCardDesc}>A Search Around is a series of steps that searches around input objects of a specified type. Each step contains an ontology link to follow and optional property filters.</p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('search_arounds'); }}>Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></button>
            </div>
          </div>

          <div className={styles.homeTabs}>
            {(['favorites', 'promoted', 'recents', 'yours'] as HomeTab[]).map(tab => (
              <button key={tab} className={`${styles.homeTab} ${homeTab === tab ? styles.homeTabActive : ''}`} onClick={() => setHomeTab(tab)}>{tabLabel(tab)}</button>
            ))}
          </div>

          <div className={styles.homeTable}>
            <div className={styles.homeTableHead}><span>Graph</span><span>Creator</span><span>Last modified</span></div>
            {isLoading ? (
              <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            ) : homeFilteredGraphs.length === 0 ? (
              <div className={styles.homeTableEmpty}><EmptyTableIcon /><span className={styles.homeTableEmptyText}>{emptyLabel(homeTab)}</span></div>
            ) : (
              homeFilteredGraphs.map(graph => (
                <div key={graph.id} className={styles.exploreGraphRow} onClick={() => handleOpenGraph(graph)}>
                  <div className={styles.exploreGraphIcon}><SmallGraphIcon /></div>
                  <div className={styles.exploreGraphInfo}>
                    <div className={styles.exploreGraphName}>{graph.name}</div>
                    <div className={styles.exploreGraphMeta}>By {user?.emailAddresses?.[0]?.emailAddress || 'you'} · Edited {timeAgo(graph.updated_at)}</div>
                  </div>
                  <svg className={styles.exploreGraphChevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 4l4 4-4 4" /></svg>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}