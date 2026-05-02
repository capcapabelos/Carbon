// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/jupyter/JupyterTab.tsx — PR-J1
//
// Notebook home — mirrors NodeTab's home layout (search, feature cards,
// filter tabs, artifact table) but for .ipynb notebooks. Notebooks live
// as project_files rows with type='notebook'; the empty .ipynb skeleton
// is stored in metadata.content until the dedicated editor + storage
// layer arrives in PR-J2/J3.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Image from 'next/image';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import styles from './jupyter.module.css';
import CreateNotebookModal, { type NotebookCreated } from './CreateNotebookModal';
import NotebookEditor from './editor/NotebookEditor';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface NotebookFile {
  id: string;
  project_id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  type: 'notebook';
  metadata: Record<string, any>;
  pinned: boolean;
  is_autosaved: boolean;
  trash_status: string;
  created_at: string;
  updated_at: string;
  user_projects?: { name: string; space: string };
}

type HomeTab = 'favorites' | 'promoted' | 'recents' | 'yours';
type ExploreTab = 'notebooks' | 'templates' | 'sessions';
type View = 'home' | 'explore' | 'editor';

// ─────────────────────────────────────────────────────────────────
// SESSION PERSISTENCE
// ─────────────────────────────────────────────────────────────────

const JT_SESSION_KEY = 'jupyter_tab_nav';

interface JupyterTabNavState {
  view: View;
  homeTab: HomeTab;
  exploreTab: ExploreTab;
  activeNotebookId: string | null;
}

function saveNav(state: JupyterTabNavState) {
  try { sessionStorage.setItem(JT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreNav(): JupyterTabNavState | null {
  try {
    const raw = sessionStorage.getItem(JT_SESSION_KEY);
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

const JPY_ACCENT = '#F37726';

interface JupyterTabProps {
  deepState?: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

function NotebookCardIcon() {
  return (
    <div style={{ width: 48, height: 48, borderRadius: 10, background: 'rgba(243,119,38,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Image src="/logos/notebook1.png" alt="" width={36} height={36} quality={100} style={{ objectFit: 'contain' }} />
    </div>
  );
}

function TemplateCardIcon() {
  return (
    <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(45,114,210,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#2d72d2" strokeWidth="1.5">
        <rect x="3" y="3" width="14" height="14" rx="2" />
        <path d="M3 8h14M8 3v14" />
      </svg>
    </div>
  );
}

function SessionCardIcon() {
  return (
    <div style={{ width: 36, height: 36, borderRadius: 8, background: 'rgba(35,133,81,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#238551" strokeWidth="1.6">
        <circle cx="10" cy="10" r="7" />
        <path d="M10 6v4l2.5 2" />
      </svg>
    </div>
  );
}

function NotebookRowIcon() {
  return (
    <Image src="/logos/notebook1.png" alt="" width={32} height={32} quality={100} style={{ objectFit: 'contain' }} />
  );
}

function EmptyTableIcon() {
  return (
    <svg className={styles.homeTableEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
      <rect x="10" y="6" width="28" height="36" rx="3" />
      <path d="M10 14h28" />
      <path d="M16 22h16M16 28h12M16 34h8" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" width="16" height="16">
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function JupyterTab({ deepState: _deepState }: JupyterTabProps) {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const ws = useWorkspace();
  const { currentView } = ws;

  const savedNav = useRef(restoreNav());
  const ds0 = (currentView as any)?.deepState;
  const hasDeepState = !!(ds0?.notebookId);

  const [view, setView] = useState<View>(
    hasDeepState ? 'home' : (savedNav.current?.view || 'home')
  );
  const [notebooks, setNotebooks] = useState<NotebookFile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [homeTab, setHomeTab] = useState<HomeTab>(savedNav.current?.homeTab || 'recents');
  const [exploreTab, setExploreTab] = useState<ExploreTab>(savedNav.current?.exploreTab || 'notebooks');
  const [activeNotebook, setActiveNotebook] = useState<NotebookFile | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const pendingNotebookId = useRef<string | null>(
    hasDeepState ? null : (savedNav.current?.activeNotebookId || null)
  );
  const deepNavConsumed = useRef<string | null>(null);
  const pendingDeepState = useRef<Record<string, any> | null>(null);

  // ── Persist nav ──
  useEffect(() => {
    saveNav({ view, homeTab, exploreTab, activeNotebookId: activeNotebook?.id || null });
  }, [view, homeTab, exploreTab, activeNotebook]);

  // ── Fetch notebooks (filter project_files by type='notebook') ──
  const loadNotebooks = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects?userId=${userId}&scope=my_files`);
      if (res.ok) {
        const data = await res.json();
        const files: NotebookFile[] = (data.files || []).filter((f: any) => f.type === 'notebook');
        setNotebooks(files);
      }
    } catch (err) {
      console.error('[JupyterTab] Failed to load notebooks:', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadNotebooks(); }, [loadNotebooks]);

  // ── Restore previously open notebook from session ──
  useEffect(() => {
    if (!pendingNotebookId.current || isLoading) return;
    const found = notebooks.find(n => n.id === pendingNotebookId.current);
    if (found) {
      setActiveNotebook(found);
      setView('editor');
    } else {
      setView(savedNav.current?.view === 'editor' ? 'home' : (savedNav.current?.view || 'home'));
    }
    pendingNotebookId.current = null;
  }, [isLoading, notebooks]);

  // Capture deepState into ref as soon as it arrives (survives currentView re-renders)
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    if (ds?.notebookId) {
      pendingDeepState.current = ds;
    }
  }, [currentView]);

  // ── Deep nav (notebookId from FilesTab / ProjectDetailView / Recents) ──
  // Each navigateTo mints a fresh currentView.id, so the consumed key is
  // suffixed with it — re-clicking the same notebook redirects again
  // instead of being silently cached.
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined
      || pendingDeepState.current;
    if (!ds?.notebookId) return;
    const deepNavKey = `nb-${ds.notebookId}-${currentView.id}`;
    if (deepNavConsumed.current === deepNavKey) return;
    if (!userId || isLoading) return;
    deepNavConsumed.current = deepNavKey;
    pendingDeepState.current = null;

    const found = notebooks.find(n => n.id === ds.notebookId);
    if (found) {
      setActiveNotebook(found);
      setView('editor');
      return;
    }

    // Fallback when the notebook is outside the my_files page (older /
    // unrelated workspace): open optimistically with the deepState fields.
    // The editor view only needs id + name today; metadata enrichment will
    // arrive once the cell-level fetch lands in PR-J2.
    setActiveNotebook({
      id: ds.notebookId,
      project_id: ds.projectId || '',
      user_id: userId,
      parent_id: null,
      name: ds.notebookName || 'Notebook',
      type: 'notebook',
      metadata: {},
      pinned: false,
      is_autosaved: false,
      trash_status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    setView('editor');
  }, [currentView, userId, isLoading, notebooks]);

  // ── Handlers ──
  const handleNewNotebook = useCallback(() => {
    setShowCreateModal(true);
  }, []);

  const handleNotebookCreated = useCallback((result: NotebookCreated) => {
    setShowCreateModal(false);
    loadNotebooks().then(() => {
      // After reload, find and open the new notebook
      // (the optimistic open below works without waiting for reload)
    });
    const placeholder: NotebookFile = {
      id: result.fileId,
      project_id: result.projectId,
      user_id: userId,
      parent_id: result.parentId,
      name: result.name,
      type: 'notebook',
      metadata: {},
      pinned: false,
      is_autosaved: false,
      trash_status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setActiveNotebook(placeholder);
    setView('editor');
  }, [userId, loadNotebooks]);

  const handleOpenNotebook = useCallback((nb: NotebookFile) => {
    setActiveNotebook(nb);
    setView('editor');
    ws.trackRecent({
      key: `notebook:${nb.id}`,
      iconType: 'notebook',
      label: nb.name,
      path: `Jupyter > ${nb.name}`,
      color: JPY_ACCENT,
      nav: { viewType: 'jupyter', viewLabel: nb.name, deepState: { notebookId: nb.id, notebookName: nb.name } },
    });
  }, [ws]);

  const handleEditorBack = useCallback(() => {
    setView('home');
    setActiveNotebook(null);
    loadNotebooks();
  }, [loadNotebooks]);

  // ── Derived lists ──
  const filteredNotebooks = useMemo(() => {
    let list = notebooks;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(n => n.name.toLowerCase().includes(q));
    }
    return list;
  }, [notebooks, searchQuery]);

  const homeFiltered = useMemo(() => {
    switch (homeTab) {
      case 'favorites': return filteredNotebooks.filter(n => n.pinned);
      case 'promoted':  return [];
      case 'recents':   return [...filteredNotebooks]
        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
        .slice(0, 10);
      case 'yours':     return filteredNotebooks;
      default:          return filteredNotebooks;
    }
  }, [filteredNotebooks, homeTab]);

  const tabLabel = (tab: HomeTab) => ({
    favorites: 'Favorites',
    promoted:  'Promoted',
    recents:   'Recents',
    yours:     'Your notebooks',
  }[tab]);

  const emptyLabel = (tab: HomeTab) => ({
    favorites: 'No favorites yet',
    promoted:  'No promoted notebooks',
    recents:   'No recent notebooks',
    yours:     'No notebooks yet',
  }[tab]);

  // ── Persistent top nav ──
  const TopNav = () => (
    <div className={styles.topNav}>
      <span className={styles.topNavIcon}>
        <img src="/logos/jupyter.svg" alt="" width={20} height={20} />
      </span>
      <span className={styles.topNavTitle}>Jupyter</span>
    </div>
  );

  // ═══ EDITOR (placeholder until PR-J2 lands) ═══
  if (view === 'editor' && activeNotebook) {
    return (
      <NotebookEditor
        notebook={{
          id: activeNotebook.id,
          name: activeNotebook.name,
          project_id: activeNotebook.project_id,
          project_name: activeNotebook.user_projects?.name,
          parent_id: activeNotebook.parent_id,
          metadata: activeNotebook.metadata,
          created_at: activeNotebook.created_at,
          updated_at: activeNotebook.updated_at,
        }}
        onBack={handleEditorBack}
      />
    );
  }

  // ═══ EXPLORE ═══
  if (view === 'explore') {
    return (
      <div className={styles.container}>
        <TopNav />
        <div className={styles.exploreContainer}>
          <div className={styles.exploreTopBar}>
            <button className={styles.exploreBackBtn} onClick={() => setView('home')}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M10 12L6 8l4-4" />
              </svg>
              Homepage
            </button>
            <div className={styles.exploreSearchWrap}>
              <svg className={styles.exploreSearchIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="8" cy="8" r="5.5" />
                <path d="M12 12l4 4" />
              </svg>
              <input
                className={styles.exploreSearchInput}
                placeholder="Search for notebooks, templates and sessions…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.exploreTabs}>
            {(['notebooks', 'templates', 'sessions'] as ExploreTab[]).map(tab => (
              <button
                key={tab}
                className={`${styles.exploreTab} ${exploreTab === tab ? styles.exploreTabActive : ''}`}
                onClick={() => setExploreTab(tab)}
              >
                {tab === 'notebooks' ? 'Notebooks' : tab === 'templates' ? 'Templates' : 'Sessions'}
                <span className={styles.exploreTabCount}>
                  {tab === 'notebooks' ? filteredNotebooks.length : 0}
                </span>
              </button>
            ))}
          </div>

          <div className={styles.exploreList}>
            {isLoading ? (
              <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            ) : exploreTab === 'notebooks' ? (
              filteredNotebooks.length === 0 ? (
                <div className={styles.exploreEmpty}>
                  <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2">
                    <rect x="10" y="6" width="28" height="36" rx="3" />
                    <path d="M16 16h16M16 22h12M16 28h10M16 34h6" />
                  </svg>
                  <div className={styles.exploreEmptyText}>No notebooks found</div>
                  <div className={styles.exploreEmptyHint}>Create a new notebook to get started</div>
                </div>
              ) : (
                filteredNotebooks.map(nb => (
                  <div key={nb.id} className={styles.exploreRow} onClick={() => handleOpenNotebook(nb)}>
                    <div className={styles.exploreRowIcon}><NotebookRowIcon /></div>
                    <div className={styles.exploreRowInfo}>
                      <div className={styles.exploreRowName}>{nb.name}</div>
                      <div className={styles.exploreRowMeta}>
                        {nb.user_projects?.name ? `In ${nb.user_projects.name} · ` : ''}
                        Edited {timeAgo(nb.updated_at)}
                      </div>
                    </div>
                    <div className={styles.exploreRowChevron}><ChevronIcon /></div>
                  </div>
                ))
              )
            ) : exploreTab === 'templates' ? (
              <div className={styles.exploreEmpty}>
                <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <rect x="8" y="6" width="32" height="36" rx="4" />
                  <path d="M16 16h16M16 22h12M16 28h14" />
                </svg>
                <div className={styles.exploreEmptyText}>No templates yet</div>
                <div className={styles.exploreEmptyHint}>Curated notebook templates will land here</div>
              </div>
            ) : (
              <div className={styles.exploreEmpty}>
                <svg className={styles.exploreEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <circle cx="24" cy="24" r="16" />
                  <path d="M24 14v10l6 4" />
                </svg>
                <div className={styles.exploreEmptyText}>No active sessions</div>
                <div className={styles.exploreEmptyHint}>Kernel sessions will appear here once running</div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ═══ HOME ═══
  return (
    <div className={styles.container}>
      <TopNav />
      <div className={styles.homeScroll}>
        <div className={styles.homeInner}>
          <div className={styles.homeHeader}>
            <div>
              <h1 className={styles.homeTitle}>Welcome to Jupyter</h1>
              <p className={styles.homeSubtitle}>
                Notebooks, code and data — analytics, ML, ETL and reports under one governed roof.
              </p>
            </div>
          </div>

          <div className={styles.homeSearchRow}>
            <div className={styles.homeSearchWrap}>
              <span className={styles.homeSearchIcon}>
                <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <circle cx="8" cy="8" r="5.5" />
                  <path d="M12 12l4 4" />
                </svg>
              </span>
              <input
                className={styles.homeSearchInput}
                placeholder="Search for notebooks, templates and sessions…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onFocus={() => { setView('explore'); setExploreTab('notebooks'); }}
              />
            </div>
            <span className={styles.homeOr}>OR</span>
            <button className={styles.homeNewBtn} onClick={handleNewNotebook} disabled={!isLoaded || !userId}>
              + New notebook
            </button>
          </div>

          <div className={styles.homeCards}>
            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('notebooks'); }}>
              <div className={styles.homeCardTop}>
                <NotebookCardIcon />
                <span className={styles.homeCardBadge}>{notebooks.length} available</span>
              </div>
              <h3 className={styles.homeCardTitle}>Notebooks</h3>
              <p className={styles.homeCardDesc}>
                Interactive .ipynb notebooks for analytics, ML and ETL. Every cell execution is auditable; every artifact links back to its source.
              </p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('notebooks'); }}>
                Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            </div>

            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('templates'); }}>
              <div className={styles.homeCardTop}>
                <TemplateCardIcon />
                <span className={styles.homeCardBadge}>None available</span>
              </div>
              <h3 className={styles.homeCardTitle}>Templates</h3>
              <p className={styles.homeCardDesc}>
                Curated notebook starters — feature engineering, model evaluation, dataset profiling and reusable analytics patterns.
              </p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('templates'); }}>
                Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            </div>

            <div className={styles.homeCard} onClick={() => { setView('explore'); setExploreTab('sessions'); }}>
              <div className={styles.homeCardTop}>
                <SessionCardIcon />
                <span className={styles.homeCardBadge}>None active</span>
              </div>
              <h3 className={styles.homeCardTitle}>Sessions</h3>
              <p className={styles.homeCardDesc}>
                Live kernel sessions with cell execution history. Pause, resume and inspect what each notebook is running.
              </p>
              <button className={styles.homeCardExplore} onClick={e => { e.stopPropagation(); setView('explore'); setExploreTab('sessions'); }}>
                Explore <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            </div>
          </div>

          <div className={styles.homeTabs}>
            {(['favorites', 'promoted', 'recents', 'yours'] as HomeTab[]).map(tab => (
              <button
                key={tab}
                className={`${styles.homeTab} ${homeTab === tab ? styles.homeTabActive : ''}`}
                onClick={() => setHomeTab(tab)}
              >
                {tabLabel(tab)}
              </button>
            ))}
          </div>

          <div className={styles.homeTable}>
            <div className={styles.homeTableHead}>
              <span>Notebook</span>
              <span>Project</span>
              <span>Last modified</span>
            </div>
            {isLoading ? (
              <div className={styles.loadingState}><div className={styles.spinner} /> Loading…</div>
            ) : homeFiltered.length === 0 ? (
              <div className={styles.homeTableEmpty}>
                <EmptyTableIcon />
                <span className={styles.homeTableEmptyText}>{emptyLabel(homeTab)}</span>
                {homeTab === 'yours' && (
                  <span className={styles.homeTableEmptyHint}>Click “New notebook” above to create your first one.</span>
                )}
              </div>
            ) : (
              homeFiltered.map(nb => (
                <div key={nb.id} className={styles.exploreRow} onClick={() => handleOpenNotebook(nb)}>
                  <div className={styles.exploreRowIcon}><NotebookRowIcon /></div>
                  <div className={styles.exploreRowInfo}>
                    <div className={styles.exploreRowName}>{nb.name}</div>
                    <div className={styles.exploreRowMeta}>
                      {nb.user_projects?.name ? `In ${nb.user_projects.name} · ` : ''}
                      Edited {timeAgo(nb.updated_at)}
                    </div>
                  </div>
                  <div className={styles.exploreRowChevron}><ChevronIcon /></div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {showCreateModal && userId && (
        <CreateNotebookModal
          userId={userId}
          initialName=""
          onCreated={handleNotebookCreated}
          onClose={() => setShowCreateModal(false)}
        />
      )}
    </div>
  );
}
