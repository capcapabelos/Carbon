// components/workspace/tabs/projects/FilesTab.tsx — v4.1
/**
 * Files Tab — Full Palantir Foundry Compass
 *
 * v4.1: sessionStorage persistence for topTab + selectedProject + initialFolderId
 *        On refresh, stays in same project/folder view.
 *
 * v4: Added deep navigation via currentView.deepState from GlobalSearchModal.
 *
 * Top tabs: Data Catalog | Projects | Your files | Shared with you
 * When a project is selected → shows ProjectDetailView
 *
 * DB: user_projects, project_files
 * API: /api/projects
 */

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import styles from './projects.module.css';
import ProjectDetailView from './ProjectDetailView';
import type { Project, ProjectFile } from './ProjectDetailView';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'catalog' | 'projects' | 'your-files' | 'shared';
type FilterTab = 'recents' | 'favorites' | 'all';

interface GlobalSearchResult {
  id: string; name: string; type: string; projectId?: string;
  parentId?: string | null; path: string; updatedAt: string;
}

// ============================================================================
// SESSION PERSISTENCE
// ============================================================================

const FT_SESSION_KEY = 'files_tab_nav';

interface FilesTabNavState {
  topTab: TopTab;
  selectedProjectId: string | null;
  initialFolderId: string | null;
}

function saveFilesTabNav(state: FilesTabNavState) {
  try { sessionStorage.setItem(FT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreFilesTabNav(): FilesTabNavState | null {
  try {
    const raw = sessionStorage.getItem(FT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.topTab === 'string') return parsed;
  } catch {}
  return null;
}

// ============================================================================
// ICON
// ============================================================================

function SearchTypeIcon({ type }: { type: string }) {
  const base = { width: 20, height: 20, flexShrink: 0 as const };
  switch (type) {
    case 'project': return <svg style={base} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 7h14" /></svg>;
    case 'folder': return <svg style={{ ...base, color: '#d4a82a' }} viewBox="0 0 18 18" fill="currentColor"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>;
    case 'dataset': return <svg style={{ ...base, color: '#2d72d2' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'object_type': return <svg style={{ ...base, color: '#2d72d2' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" /><path d="M2.5 5.75L9 9.5l6.5-3.75" /><path d="M9 16V9.5" /></svg>;
    case 'page': return <svg style={{ ...base, color: '#7c3aed' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /><path d="M7 9h4M7 12h2" /></svg>;
    case 'file': return <svg style={{ ...base, color: '#0d8050' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
    default: return <svg style={base} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="2" width="12" height="14" rx="1.5" /><path d="M6 6h6M6 9h6M6 12h3" /></svg>;
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function FilesTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent, currentView } = useWorkspace();

  // Restore session
  const savedNav = useRef(restoreFilesTabNav());
  const hasDeepState = !!(currentView as any)?.deepState;

  const [topTab, setTopTab] = useState<TopTab>(
    hasDeepState ? 'projects' : (savedNav.current?.topTab || 'projects')
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [myFiles, setMyFiles] = useState<(ProjectFile & { user_projects?: { name: string; space: string } })[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('recents');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [initialFolderId, setInitialFolderId] = useState<string | null>(
    hasDeepState ? null : (savedNav.current?.initialFolderId || null)
  );
  const [initialPreviewFileId, setInitialPreviewFileId] = useState<string | null>(null);

  // We need to restore selectedProject after projects load
  const pendingProjectId = useRef<string | null>(
    hasDeepState ? null : (savedNav.current?.selectedProjectId || null)
  );

  // Global search
  const [globalResults, setGlobalResults] = useState<GlobalSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const deepNavConsumed = useRef(false);

  // ── Persist nav state ──
  useEffect(() => {
    saveFilesTabNav({
      topTab,
      selectedProjectId: selectedProject?.id || null,
      initialFolderId,
    });
  }, [topTab, selectedProject, initialFolderId]);

  const selectProject = useCallback((project: Project) => {
    setSelectedProject(project);
    trackRecent({
      key: `project:${project.id}`,
      iconType: 'project',
      label: project.name,
      path: `Files > ${project.name}`,
      color: '#E8A838',
      nav: { viewType: 'files', viewLabel: 'Files', deepState: { projectId: project.id } },
    });
  }, [trackRecent]);

  const handleBack = useCallback(() => {
    setSelectedProject(null);
    setInitialFolderId(null);
  }, []);

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // ── Fetch projects ──
  const fetchProjects = useCallback(async () => {
    if (!isLoaded || !userId) { setIsLoading(false); return; }
    setIsLoading(true);
    try {
      const resp = await fetch(`/api/projects?userId=${userId}`);
      if (!resp.ok) { setProjects([]); return; }
      const data = await resp.json();
      setProjects(data.projects || []);
    } catch { setProjects([]); }
    finally { setIsLoading(false); }
  }, [isLoaded, userId]);

  const fetchMyFiles = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    try {
      const resp = await fetch(`/api/projects?userId=${userId}&scope=my_files`);
      if (!resp.ok) { setMyFiles([]); return; }
      const data = await resp.json();
      setMyFiles(data.files || []);
    } catch { setMyFiles([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => {
    if (topTab === 'projects') fetchProjects();
    else if (topTab === 'your-files') fetchMyFiles();
  }, [topTab, fetchProjects, fetchMyFiles]);

  // ── Restore session project after projects load ──
  useEffect(() => {
    if (!pendingProjectId.current || isLoading || projects.length === 0) return;
    const found = projects.find(p => p.id === pendingProjectId.current);
    if (found) {
      setSelectedProject(found);
    }
    pendingProjectId.current = null; // consumed
  }, [isLoading, projects]);

  // ── Deep navigation from WorkspaceShell ──
  useEffect(() => {
    if (deepNavConsumed.current || isLoading || projects.length === 0) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds?.projectId) return;
    const targetProject = projects.find(p => p.id === ds.projectId);
    if (targetProject) {
      if (ds.parentId) setInitialFolderId(ds.parentId);
      else if (ds.fileId) setInitialFolderId(ds.fileId);
      if (ds.previewFileId) setInitialPreviewFileId(ds.previewFileId);
      selectProject(targetProject);
      deepNavConsumed.current = true;
    }
  }, [currentView, isLoading, projects, selectProject]);

  // ── Global search (debounced) ──
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (topTab !== 'projects' || !showSearchDropdown) return;

    if (!searchQuery.trim()) {
      setIsSearching(true);
      searchTimerRef.current = setTimeout(async () => {
        try {
          const resp = await fetch(`/api/projects?userId=${userId}&scope=search&q=`);
          if (resp.ok) { const data = await resp.json(); setGlobalResults(data.results || []); }
        } catch { setGlobalResults([]); }
        finally { setIsSearching(false); }
      }, 100);
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const resp = await fetch(`/api/projects?userId=${userId}&scope=search&q=${encodeURIComponent(searchQuery.trim())}`);
        if (resp.ok) { const data = await resp.json(); setGlobalResults(data.results || []); }
      } catch { setGlobalResults([]); }
      finally { setIsSearching(false); }
    }, 250);

    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery, userId, topTab, showSearchDropdown]);

  // ── Close dropdown on click outside ──
  useEffect(() => {
    if (!showSearchDropdown) return;
    const handler = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) setShowSearchDropdown(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showSearchDropdown]);

  // ── Create project ──
  const handleCreate = useCallback(async () => {
    if (!newName.trim() || !isLoaded || !userId) return;
    setIsCreating(true);
    try {
      const resp = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, type: 'project', name: newName.trim(), description: newDesc.trim() }),
      });
      if (!resp.ok) { const err = await resp.json().catch(() => ({})); throw new Error(err.error || `Failed (${resp.status})`); }
      const data = await resp.json();
      toast.success(`Project "${newName.trim()}" created`);
      setShowCreateModal(false); setNewName(''); setNewDesc('');
      fetchProjects();
      if (data.project) selectProject(data.project);
    } catch (err: any) { toast.error(err.message || 'Failed'); }
    finally { setIsCreating(false); }
  }, [isLoaded, userId, newName, newDesc, fetchProjects, selectProject]);

  const filtered = projects.filter(p => {
    if (filterTab === 'favorites') return p.starred;
    return true;
  });

  if (!isLoaded) {
    return (
      <div className={styles.container}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, gap: 10, color: 'var(--ws-text-secondary)' }}>
          <div className={styles.spinner} /> Loading…
        </div>
      </div>
    );
  }

  if (selectedProject) {
    return (
      <ProjectDetailView
        project={selectedProject}
        userId={userId}
        initialFolderId={initialFolderId}
        initialPreviewFileId={initialPreviewFileId}
        onBack={() => { handleBack(); setInitialPreviewFileId(null); fetchProjects(); }}
        onRefresh={() => {
          fetch(`/api/projects?userId=${userId}&projectId=${selectedProject.id}`)
            .then(r => r.json()).then(data => { if (data.project) setSelectedProject(data.project); }).catch(() => {});
        }}
      />
    );
  }

  return (
    <div className={styles.container}>
      {/* ── Top nav tabs ── */}
      <div className={styles.topNav}>
        <svg className={styles.topNavLogo} viewBox="0 0 24 24" fill="currentColor">
          <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
        </svg>
        {([
          { id: 'catalog' as TopTab, label: 'Data Catalog', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="6" /><path d="M6 8l1.5 1.5L10 7" /></svg> },
          { id: 'projects' as TopTab, label: 'Projects', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M2 3.5A1.5 1.5 0 013.5 2H6l1.5 1.5H12.5A1.5 1.5 0 0114 5v7.5A1.5 1.5 0 0112.5 14h-9A1.5 1.5 0 012 12.5V3.5z" /></svg> },
          { id: 'your-files' as TopTab, label: 'Your files', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="5" r="3" /><path d="M3 14c0-2.8 2.2-5 5-5s5 2.2 5 5" /></svg> },
          { id: 'shared' as TopTab, label: 'Shared with you', icon: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="5" cy="5" r="2.5" /><circle cx="11" cy="5" r="2.5" /><path d="M1 14c0-2.2 1.8-4 4-4s4 1.8 4 4M7 14c0-2.2 1.8-4 4-4s4 1.8 4 4" /></svg> },
        ]).map(tab => (
          <span key={tab.id} className={`${styles.topNavLink} ${topTab === tab.id ? styles.topNavLinkActive : ''}`} onClick={() => setTopTab(tab.id)}>
            {tab.icon}{tab.label}
          </span>
        ))}
        <span className={styles.topNavSpacer} />
        <div className={styles.topNavSpaceSelector}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" opacity="0.6"><circle cx="8" cy="8" r="6" /></svg>
          All spaces
          <svg width="10" height="6" viewBox="0 0 10 6" fill="currentColor" opacity="0.4"><path d="M0 0l5 6 5-6z" /></svg>
        </div>
      </div>

      {topTab === 'catalog' && (
        <>
          <div className={styles.heroSection}>
            <h1 className={styles.heroTitle}>Data Catalog</h1>
            <div className={styles.heroSearch}>
              <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.heroSearchInput} placeholder="Search datasets, sources, pipelines…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
          </div>
          <div style={{ padding: 40, textAlign: 'center' }}>
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5" style={{ marginBottom: 12 }}><circle cx="24" cy="24" r="20" /><path d="M18 24l4 4 8-8" /></svg>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>Curated content</div>
            <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', maxWidth: 360, margin: '8px auto' }}>An interactive view of curated datasets, sources, and pipelines available to you across the platform.</div>
          </div>
        </>
      )}

      {topTab === 'projects' && (
        <>
          <div className={styles.heroSection}>
            <h1 className={styles.heroTitle}>Explore all files</h1>
            <div className={styles.heroSearch} ref={searchContainerRef} style={{ position: 'relative' }}>
              <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.heroSearchInput} placeholder="Search…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} onFocus={() => setShowSearchDropdown(true)} />
              {showSearchDropdown && (
                <div className={styles.searchDropdown}>
                  <div className={styles.searchDropdownScroll}>
                    {isSearching ? (
                      <div className={styles.searchDropdownLoading}><div className={styles.spinner} /> Searching…</div>
                    ) : globalResults.length === 0 ? (
                      <div className={styles.searchDropdownEmpty}>{searchQuery.trim() ? `No results for "${searchQuery}"` : 'No recent items'}</div>
                    ) : (
                      globalResults.map(item => (
                        <div key={`${item.type}-${item.id}`} className={styles.searchDropdownItem} onClick={() => {
                          let targetFolderId: string | null = null;
                          if (item.type === 'folder') targetFolderId = item.id;
                          else if (item.parentId) targetFolderId = item.parentId;
                          if (item.type === 'project') {
                            const proj = projects.find(p => p.id === item.id);
                            if (proj) { setInitialFolderId(null); selectProject(proj); }
                          } else if (item.projectId) {
                            const proj = projects.find(p => p.id === item.projectId);
                            if (proj) { setInitialFolderId(targetFolderId); selectProject(proj); }
                          }
                          setShowSearchDropdown(false); setSearchQuery('');
                        }}>
                          <SearchTypeIcon type={item.type} />
                          <div className={styles.searchDropdownItemInfo}>
                            <div className={styles.searchDropdownItemName}>{item.name}</div>
                            <div className={styles.searchDropdownItemPath}>{item.path}</div>
                          </div>
                          <svg className={styles.searchDropdownItemRecent} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.5" /></svg>
                        </div>
                      ))
                    )}
                  </div>
                  <div className={styles.searchDropdownFooter}>
                    <span className={styles.searchDropdownFooterLink}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
                      Open full page search
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className={styles.projectsToolbar}>
            <span className={styles.projectsFilterLabel}>Your projects</span>
            <div className={styles.projectsFilterGroup}>
              {([
                { id: 'recents' as FilterTab, label: 'Recents' },
                { id: 'favorites' as FilterTab, label: 'Favorites' },
                { id: 'all' as FilterTab, label: 'All' },
              ]).map(tab => (
                <button key={tab.id} className={`${styles.projectsFilterBtn} ${filterTab === tab.id ? styles.projectsFilterBtnActive : ''}`} onClick={() => setFilterTab(tab.id)}>{tab.label}</button>
              ))}
            </div>
            <span className={styles.projectsSpacer} />
            <button className={styles.newProjectBtn} onClick={() => setShowCreateModal(true)}>+ New project</button>
          </div>

          <div className={styles.projectsTable}>
            <div className={styles.projectsTableInner}>
              <div className={styles.ptHead}>
                <span className={styles.ptHeadCell}>File name</span>
                <span className={styles.ptHeadCell}>Last modified</span>
                <span className={styles.ptHeadCell}>Role</span>
                <span className={styles.ptHeadCell}>Portfolio</span>
              </div>
              {isLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
              ) : filtered.length === 0 ? (
                <div className={styles.ptEmpty}>
                  {filterTab === 'favorites' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                      <svg width="40" height="40" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1"><path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" /></svg>
                      <span>No favorited projects yet</span>
                      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Star a project to add it here</span>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '20px 0' }}>
                      <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5"><rect x="6" y="8" width="36" height="32" rx="3" /><path d="M6 16h36M16 8v8" /><path d="M20 28h8M24 24v8" strokeWidth="1.5" /></svg>
                      <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>No projects yet</span>
                      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', maxWidth: 320, textAlign: 'center', lineHeight: 1.5 }}>Projects organize your data sources, datasets, and files. Create your first project to get started.</span>
                      <button className={styles.newProjectBtn} style={{ marginTop: 4 }} onClick={() => setShowCreateModal(true)}>+ New project</button>
                    </div>
                  )}
                </div>
              ) : (
                filtered.map(project => (
                  <div key={project.id} className={styles.ptRow} onClick={() => selectProject(project)}>
                    <div className={styles.ptProjectName}>
                      <svg className={styles.ptProjectIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 7h14" /></svg>
                      <div className={styles.ptProjectInfo}>
                        <span className={styles.ptProjectTitle}>
                          {project.name}
                          {project.starred && <svg className={styles.ptProjectStar} viewBox="0 0 16 16" fill="currentColor"><path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" /></svg>}
                        </span>
                        {project.description && <span className={styles.ptProjectDesc}>{project.description}</span>}
                      </div>
                    </div>
                    <span className={styles.ptCell}>{new Date(project.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                    <span className={styles.ptCell}>{project.role || 'Owner'}</span>
                    <span className={styles.ptCell}>{project.portfolio || '—'}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {topTab === 'your-files' && (
        <>
          <div className={styles.heroSection}>
            <h1 className={styles.heroTitle}>Your files</h1>
            <div className={styles.heroSearch}>
              <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.heroSearchInput} placeholder="Search your files…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
          </div>
          <div className={styles.projectsTable}>
            <div className={styles.projectsTableInner}>
              <div className={styles.ptHead}>
                <span className={styles.ptHeadCell}>Name</span>
                <span className={styles.ptHeadCell}>Project</span>
                <span className={styles.ptHeadCell}>Type</span>
                <span className={styles.ptHeadCell}>Last modified</span>
              </div>
              {isLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
              ) : myFiles.length === 0 ? (
                <div className={styles.ptEmpty}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                    <svg width="40" height="40" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.3"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M5 6h6M5 9h3" /></svg>
                    <span style={{ fontSize: 14, color: 'var(--ws-text-secondary)' }}>No files created yet</span>
                    <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Resources you create across projects will appear here.</span>
                  </div>
                </div>
              ) : (
                myFiles.filter(f => !searchQuery || f.name.toLowerCase().includes(searchQuery.toLowerCase())).map(f => (
                  <div key={f.id} className={styles.ptRow}>
                    <div className={styles.ptProjectName}>
                      <svg className={styles.ptProjectIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="2" width="12" height="14" rx="1.5" /><path d="M6 6h6M6 9h6M6 12h3" /></svg>
                      <div className={styles.ptProjectInfo}><span className={styles.ptProjectTitle}>{f.name}</span></div>
                    </div>
                    <span className={styles.ptCell}>{(f as any).user_projects?.name || '—'}</span>
                    <span className={styles.ptCell}>{f.type}</span>
                    <span className={styles.ptCell}>{new Date(f.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {topTab === 'shared' && (
        <>
          <div className={styles.heroSection}>
            <h1 className={styles.heroTitle}>Shared with you</h1>
            <div className={styles.heroSearch}>
              <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.heroSearchInput} placeholder="Search shared resources…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
          </div>
          <div style={{ padding: 40, textAlign: 'center' }}>
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5" style={{ marginBottom: 12 }}><circle cx="16" cy="18" r="7" /><circle cx="32" cy="18" r="7" /><path d="M4 40c0-6.6 5.4-12 12-12s12 5.4 12 12M20 40c0-6.6 5.4-12 12-12s12 5.4 12 12" /></svg>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>No shared resources</div>
            <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', maxWidth: 360, margin: '8px auto' }}>When other users share projects, datasets, or files with you, they&apos;ll appear here.</div>
          </div>
        </>
      )}

      {showCreateModal && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowCreateModal(false); }}>
          <div className={styles.modal}>
            <div className={styles.modalHeader}><h3 className={styles.modalTitle}>Create new project</h3></div>
            <div className={styles.modalBody}>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Project name</label>
                <input className={styles.modalInput} placeholder="My Project" value={newName} onChange={e => setNewName(e.target.value)} autoFocus onKeyDown={e => e.key === 'Enter' && newName.trim() && handleCreate()} />
              </div>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Description (optional)</label>
                <textarea className={styles.modalTextarea} placeholder="Describe the purpose of this project…" value={newDesc} onChange={e => setNewDesc(e.target.value)} />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.modalCancelBtn} onClick={() => setShowCreateModal(false)}>Cancel</button>
              <button className={styles.modalCreateBtn} onClick={handleCreate} disabled={!newName.trim() || isCreating}>{isCreating ? 'Creating…' : 'Create'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}