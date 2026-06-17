// components/workspace/tabs/projects/FilesTab.tsx — v4.1
/**
 * Files Tab — Full Palantir Node Compass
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
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { useUser, useOrganization } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import styles from './projects.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ProjectDetailView from './ProjectDetailView';
import type { Project, ProjectFile } from './ProjectDetailView';
import OrphanIndicator from '@/components/sources/OrphanIndicator';
import { FileTypeIcon } from './FileTypeIcon';
import FileContextMenu from './FileContextMenu';
import type { ContextAction, ContextMenuFile } from './FileContextMenu';
import { openProjectFile } from './openProjectFile';

// ============================================================================
// TYPES
// ============================================================================

type TopTab = 'projects' | 'your-files' | 'shared';

interface GlobalSearchResult {
  id: string; name: string; type: string; projectId?: string;
  parentId?: string | null; sourceId?: string | null;
  metadata?: Record<string, any> | null;
  path: string; updatedAt: string;
}

// Row from /api/projects/shared-with-me (Share ▸ Access grants).
interface SharedItem {
  fileId: string;
  name: string;
  type: string;
  updatedAt: string;
  projectName: string | null;
  space: string | null;
  role: string;
  via: { kind: 'direct' } | { kind: 'org' } | { kind: 'group'; name: string };
  grantedBy: string | null;
  sharedAt: string;
  // Carried so the row can deep-link into the owning app (openProjectFile).
  projectId: string | null;
  sourceId: string | null;
  url: string | null;
  metadata: Record<string, any> | null;
}

interface SharedActivityEvent {
  id: string;
  actor_id: string | null;
  action: string;
  created_at: string;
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
//
// Search-result icons are resolved by the shared <FileTypeIcon> imported
// above — the same component the Files table and FileBrowserModal use. This
// gives the global search dropdown automatic support for object_type icons,
// integration logos for sources, model brand SVGs for training runs, and
// every other type without per-component duplication.

// ============================================================================
// COMPONENT
// ============================================================================

export default function FilesTab() {
  const { user, isLoaded } = useUser();
  const userId = user?.id || '';
  const { trackRecent, currentView, navigateTo } = useWorkspace();

  // Restore session
  const savedNav = useRef(restoreFilesTabNav());
  const hasDeepState = !!(currentView as any)?.deepState;

  const [topTab, setTopTab] = useState<TopTab>(() => {
    const saved = hasDeepState ? null : savedNav.current?.topTab;
    // Coerce stale/removed values (e.g. an old 'catalog') to Projects.
    return (saved === 'projects' || saved === 'your-files' || saved === 'shared') ? saved : 'projects';
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [myFiles, setMyFiles] = useState<(ProjectFile & { user_projects?: { name: string; space: string } })[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [initialFolderId, setInitialFolderId] = useState<string | null>(
    hasDeepState ? null : (savedNav.current?.initialFolderId || null)
  );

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

  // Right-click menu on a project row (Open / Rename / Copy link / Copy RID / Trash).
  const [projectMenu, setProjectMenu] = useState<{ x: number; y: number; project: Project } | null>(null);

  // ── Shared with you (file_access_grants → /api/projects/shared-with-me) ──
  const { organization } = useOrganization();
  const [sharedItems, setSharedItems] = useState<SharedItem[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  const [selectedShare, setSelectedShare] = useState<SharedItem | null>(null);
  const [shareSideTab, setShareSideTab] = useState<'overview' | 'access' | 'activity'>('overview');
  const [shareEvents, setShareEvents] = useState<SharedActivityEvent[]>([]);

  const loadShared = useCallback(() => {
    setSharedLoading(true);
    fetch('/api/projects/shared-with-me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSharedItems(Array.isArray(d?.shared) ? d.shared : []))
      .catch(() => { /* list stays empty */ })
      .finally(() => setSharedLoading(false));
  }, []);

  useEffect(() => {
    if (topTab !== 'shared' || sharedLoaded) return;
    setSharedLoaded(true);
    loadShared();
  }, [topTab, sharedLoaded, loadShared]);

  // Open a shared artifact in its owning app (same deep-link dispatch the
  // project browser uses). Selection (the sidebar) stays a separate, lighter
  // interaction — single-click inspects, this opens.
  const openShared = useCallback((s: SharedItem) => {
    // Folders are valid shared rows but aren't openable from this surface
    // (they navigate inside their project, which we don't host here).
    if (s.type === 'folder') {
      toast.error('Folders open from their project, not here.');
      return;
    }
    // `errored` guards against a double toast: the dispatcher already
    // surfaces a reason via onError for missing-ref cases, so the generic
    // fallback below only fires for the silent 'unsupported' paths
    // (orphaned sync, an unknown/sub-artifact type).
    let errored = false;
    const result = openProjectFile(
      { id: s.fileId, type: s.type, name: s.name, source_id: s.sourceId, url: s.url, project_id: s.projectId, metadata: s.metadata },
      { navigateTo: (v) => navigateTo(v as any), trackRecent, projectName: s.projectName, onError: (m) => { errored = true; toast.error(m); } },
    );
    if (result === 'needs-parse') toast.error('Open this file from its project to preview it.');
    else if (result === 'unsupported' && !errored) toast.error("This item can't be opened from here.");
  }, [navigateTo, trackRecent]);

  // Sharer ids → display names, via the Clerk membership list.
  useEffect(() => {
    if (topTab !== 'shared' || !organization || Object.keys(memberNames).length > 0) return;
    organization.getMemberships({ pageSize: 100 } as any)
      .then((res: any) => {
        const map: Record<string, string> = {};
        for (const m of res?.data ?? []) {
          const pud = m.publicUserData ?? {};
          if (pud.userId) {
            map[pud.userId] = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier || 'Member';
          }
        }
        setMemberNames(map);
      })
      .catch(() => { /* names fall back to "Someone" */ });
  }, [topTab, organization, memberNames]);

  // Activity feed for the selected shared file (sidebar ▸ Activity).
  useEffect(() => {
    if (!selectedShare || shareSideTab !== 'activity') return;
    let cancelled = false;
    fetch(`/api/projects/activity?fileId=${encodeURIComponent(selectedShare.fileId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setShareEvents(Array.isArray(d?.events) ? d.events : []); })
      .catch(() => { /* feed stays empty */ });
    return () => { cancelled = true; };
  }, [selectedShare, shareSideTab]);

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

  // ── Reset deep-nav guard when a NEW deepState arrives (e.g. from Recents) ──
  const lastDeepKey = useRef<string | null>(null);
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    const key = ds ? `${ds.projectId}:${ds.previewFileId || ds.folderId || ds.fileId || ''}` : null;
    if (key && key !== lastDeepKey.current) {
      deepNavConsumed.current = false;
      lastDeepKey.current = key;
    }
  }, [currentView]);

  // ── Deep navigation from WorkspaceShell ──
  useEffect(() => {
    if (deepNavConsumed.current || isLoading || projects.length === 0) return;
    const ds = (currentView as any).deepState as Record<string, any> | undefined;
    if (!ds?.projectId) return;
    const targetProject = projects.find(p => p.id === ds.projectId);
    if (targetProject) {
      if (ds.parentId) setInitialFolderId(ds.parentId);
      else if (ds.folderId) setInitialFolderId(ds.folderId);
      else if (ds.fileId) setInitialFolderId(ds.fileId);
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

  // ── Right-click on a project row ──
  // Trash is the only destructive action wired right now (the user's stated
  // immediate need); rename/copyLink/copyRID are implemented in-line below
  // because they're trivial. "open" mirrors the row's left-click.
  const handleProjectContextMenu = useCallback((e: React.MouseEvent, project: Project) => {
    e.preventDefault();
    e.stopPropagation();
    setProjectMenu({ x: e.clientX, y: e.clientY, project });
  }, []);

  const handleProjectAction = useCallback(async (action: ContextAction, _f: ContextMenuFile) => {
    if (!projectMenu) return;
    const project = projectMenu.project;

    switch (action) {
      case 'open':
        selectProject(project);
        break;
      case 'copyRID':
        navigator.clipboard?.writeText(project.id);
        toast.success('RID copied');
        break;
      case 'copyLink':
        navigator.clipboard?.writeText(`${window.location.origin}/project/${project.id}`);
        toast.success('Link copied');
        break;
      case 'rename': {
        const next = window.prompt('Rename project', project.name)?.trim();
        if (!next || next === project.name) return;
        try {
          const resp = await fetch('/api/projects', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: project.id, type: 'project', updates: { name: next } }),
          });
          if (!resp.ok) throw new Error('Failed');
          toast.success('Project renamed');
          fetchProjects();
        } catch { toast.error('Failed to rename project'); }
        break;
      }
      case 'trash': {
        // Project deletion is permanent — there is no project-level trash
        // (per-project trash lives inside ProjectDetailView's sidebar and
        // only catches files within that project). Cascades through every
        // file + dataset inside the project on the server.
        const ok = window.confirm(
          `Permanently delete "${project.name}"?\n\n` +
          `This removes the project and every file, folder, dataset, ` +
          `notebook and graph inside it. This cannot be undone.`
        );
        if (!ok) return;
        try {
          const resp = await fetch(
            `/api/projects?id=${project.id}&type=project&permanent=true`,
            { method: 'DELETE' }
          );
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.error || `Failed (${resp.status})`);
          }
          toast.success(`"${project.name}" deleted`);
          fetchProjects();
        } catch (err: any) {
          toast.error(err.message || 'Failed to delete project');
        }
        break;
      }
    }
  }, [projectMenu, selectProject, fetchProjects]);

  const filtered = projects;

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
        onBack={() => { handleBack(); fetchProjects(); }}
        onRefresh={() => {
          fetch(`/api/projects?userId=${userId}&projectId=${selectedProject.id}`)
            .then(r => r.json()).then(data => { if (data.project) setSelectedProject(data.project); }).catch(() => {});
        }}
      />
    );
  }

  return (
    <div className={styles.container}>
      {/* ── Normalized app top bar — title + sub-nav tabs (home only) ── */}
      <AppTopBar
        icon="folder-open"
        iconColor="#E8A838"
        content={
          <div className={styles.fhTabs}>
            <span className={styles.fhTitle}>Project & Files</span>
            <span className={styles.fhDivider} />
            {([
              { id: 'projects' as TopTab, label: 'Projects', icon: renderIconByName('projects', 14, 'currentColor') },
              { id: 'your-files' as TopTab, label: 'Your files', icon: renderIconByName('person', 14, 'currentColor') },
              { id: 'shared' as TopTab, label: 'Shared with you', icon: renderIconByName('people', 14, 'currentColor') },
            ]).map(tab => (
              <span key={tab.id} className={`${styles.fhTab} ${topTab === tab.id ? styles.fhTabActive : ''}`} onClick={() => setTopTab(tab.id)}>
                {tab.icon}{tab.label}
              </span>
            ))}
          </div>
        }
      />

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
                          setShowSearchDropdown(false); setSearchQuery('');
                          const meta = item.metadata;

                          // The three file-set artifacts open in their integral
                          // DataAssetView (the 'media-set' route), kind-discriminated
                          // — same target as openProjectFile, not the Datasets-tab
                          // browser. A dataset's source_id is its credential id, so
                          // its backing dataset rides in metadata.dataset_id.
                          if (item.type === 'dataset') {
                            navigateTo({ type: 'media-set', label: item.name, deepState: { kind: 'dataset', mediaSetFileId: item.id, mediaSetName: item.name, datasetId: meta?.dataset_id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'media_set') {
                            navigateTo({ type: 'media-set', label: item.name, deepState: { kind: 'media_set', mediaSetFileId: item.id, mediaSetName: item.name, datasetId: item.sourceId || meta?.dataset_id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'unstructured_dataset') {
                            navigateTo({ type: 'media-set', label: item.name, deepState: { kind: 'unstructured_dataset', mediaSetFileId: item.id, mediaSetName: item.name, datasetId: item.sourceId || meta?.dataset_id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'object_type') {
                            const otId = item.sourceId || meta?.objectTypeId || meta?.object_type_id;
                            if (otId) { navigateTo({ type: 'model', label: item.name, deepState: { objectTypeId: otId } }); return; }
                          }
                          if (item.type === 'object') {
                            const otId = meta?.objectTypeId || meta?.object_type_id;
                            const objId = item.sourceId || meta?.objectId;
                            if (otId && objId) { navigateTo({ type: 'model', label: item.name, deepState: { objectTypeId: otId, objectId: objId, objectName: item.name } }); return; }
                          }
                          if (item.type === 'page') {
                            navigateTo({ type: 'pages', label: item.name, deepState: { fileId: item.id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'graph') {
                            // 'graph' rows belong to the Graphs section, mounted
                            // under the legacy 'twin' route key. Pass the project_files
                            // row id + display name via deep state.
                            navigateTo({ type: 'twin', label: item.name, deepState: { graphId: item.id, graphName: item.name } });
                            return;
                          }
                          if (item.type === 'lineage') {
                            // 'lineage' rows belong to the Node Graph Editor (red Graphs app).
                            // The real node_graphs id lives in source_id / metadata.node_graph_id,
                            // not in the project_files row id.
                            const nodeGraphId = item.sourceId || meta?.node_graph_id;
                            if (!nodeGraphId) return;
                            navigateTo({ type: 'graph', label: item.name, deepState: { graphId: nodeGraphId, graphName: item.name } });
                            return;
                          }
                          if (item.type === 'workflow') {
                            navigateTo({ type: 'workflows', label: item.name, deepState: { fileId: item.id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'dashboard') {
                            navigateTo({ type: 'dashboards', label: item.name, deepState: { fileId: item.id, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'notebook') {
                            navigateTo({ type: 'jupyter', label: item.name, deepState: { notebookId: item.id, notebookName: item.name, projectId: item.projectId } });
                            return;
                          }
                          if (item.type === 'pipeline') {
                            const pipelineId = item.sourceId || meta?.pipeline_id;
                            if (!pipelineId) return;
                            navigateTo({ type: 'pipelines', label: item.name, deepState: { view: 'editor', pipelineId } });
                            return;
                          }
                          if (item.type === 'training_run' || item.type === 'trained_model') {
                            navigateTo({ type: 'studio', label: item.name, deepState: { mlModelFileId: item.id, mlModelName: item.name, mlModelProjectId: item.projectId, mlModelMetadata: meta } });
                            return;
                          }
                          // Default: project or folder navigation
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
                        }}>
                          <FileTypeIcon type={item.type} metadata={item.metadata} size={20} />
                          <div className={styles.searchDropdownItemInfo}>
                            <div className={styles.searchDropdownItemName} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                              {/* Orphan badge — fires only for dataset/sync rows
                                  whose project_files.metadata.orphaned is true.
                                  The shared component returns null for everything
                                  else, so non-file rows stay cost-free. */}
                              <OrphanIndicator
                                orphaned={
                                  (item.type === 'dataset' || item.type === 'sync') &&
                                  item.metadata?.orphaned === true
                                }
                                size={11}
                              />
                            </div>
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
            <h2 className={styles.projectsFilterLabel}>Your projects</h2>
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
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '20px 0' }}>
                    <div className={styles.ptEmptyIconOutlined}>
                      {renderIconByName('projects', 72, 'var(--ws-text-quaternary)')}
                    </div>
                    <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>No projects yet</span>
                    <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', maxWidth: 320, textAlign: 'center', lineHeight: 1.5 }}>Projects group related files under one set of permissions, so your team works with them as a single unit.</span>
                    <button className={styles.newProjectBtn} style={{ marginTop: 4 }} onClick={() => setShowCreateModal(true)}>+ New project</button>
                  </div>
                </div>
              ) : (
                filtered.map(project => (
                  <div
                    key={project.id}
                    className={styles.ptRow}
                    onClick={() => selectProject(project)}
                    onContextMenu={e => handleProjectContextMenu(e, project)}
                  >
                    <div className={styles.ptProjectName}>
                      <span className={styles.ptProjectIcon}>{renderIconByName('projects', 16, '#E8A838')}</span>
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
            <h1 className={styles.heroTitle}>Explore your files</h1>
            <div className={styles.heroSearch}>
              <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
              <input className={styles.heroSearchInput} placeholder="Search your files…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
          </div>
          <div className={styles.projectsToolbar}>
            <h2 className={styles.projectsFilterLabel}>Your files</h2>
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
                      <span className={styles.ptProjectIcon}>{renderIconByName('projects', 16, '#E8A838')}</span>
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

      {topTab === 'shared' && (() => {
        const sharerName = (id: string | null) => (id ? (memberNames[id] ?? 'Someone') : 'Someone');
        const viaLabel = (item: SharedItem) =>
          item.via.kind === 'direct' ? 'Directly with you'
            : item.via.kind === 'org' ? `With ${organization?.name ?? 'the organization'}`
            : `With group ${item.via.name}`;
        const roleCap = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);
        const sharedFiltered = sharedItems.filter((s) => !searchQuery || s.name.toLowerCase().includes(searchQuery.toLowerCase()));
        const SIDE_TABS = [
          { id: 'overview' as const, label: 'Overview', icon: 'info-sign' },
          { id: 'access' as const, label: 'Access', icon: 'lock' },
          { id: 'activity' as const, label: 'Activity', icon: 'feed' },
        ];
        return (
          <>
            <div className={styles.heroSection}>
              <h1 className={styles.heroTitle}>Shared with you</h1>
              <div className={styles.heroSearch}>
                <svg className={styles.heroSearchIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
                <input className={styles.heroSearchInput} placeholder="Search shared resources…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
              </div>
            </div>

            <div className={styles.swLayout}>
              {/* ── Shared files list ── */}
              <div className={styles.swMain}>
                {sharedLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-secondary)' }}><div className={styles.spinner} /> Loading…</div>
                ) : sharedFiltered.length === 0 ? (
                  <div className={styles.swEmptyCenter}>
                    {renderIconByName('social-media', 48, 'var(--ws-text-quaternary)')}
                    <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>No shared files</div>
                    <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>
                      {searchQuery ? `No shared files match “${searchQuery}”.` : 'Nothing has been shared with you.'}
                    </div>
                  </div>
                ) : (
                  <div className={styles.projectsTable} style={{ padding: 0 }}>
                    <div className={styles.projectsTableInner}>
                      <div className={styles.ptHead}>
                        <span className={styles.ptHeadCell}>Name</span>
                        <span className={styles.ptHeadCell}>Shared by</span>
                        <span className={styles.ptHeadCell}>Role</span>
                        <span className={styles.ptHeadCell}>Shared</span>
                      </div>
                      {sharedFiltered.map((s) => (
                        <div
                          key={s.fileId}
                          className={`${styles.ptRow} ${selectedShare?.fileId === s.fileId ? styles.swRowSelected : ''}`}
                          onClick={() => { setSelectedShare(s); setShareSideTab('overview'); setShareEvents([]); }}
                          onDoubleClick={() => openShared(s)}
                          title="Double-click to open"
                        >
                          <div className={styles.ptProjectName}>
                            <span className={styles.ptProjectIcon}><FileTypeIcon type={s.type} /></span>
                            <div className={styles.ptProjectInfo}>
                              <span className={styles.ptProjectTitle}>{s.name}</span>
                              {s.projectName && <span className={styles.ptProjectDesc}>{s.projectName}</span>}
                            </div>
                            <button
                              className={styles.swRowOpen}
                              title="Open"
                              aria-label={`Open ${s.name}`}
                              onClick={(e) => { e.stopPropagation(); openShared(s); }}
                            >
                              {renderIconByName('share', 13, 'currentColor')}
                            </button>
                          </div>
                          <span className={styles.ptCell}>{sharerName(s.grantedBy)}</span>
                          <span className={styles.ptCell}>{roleCap(s.role)}</span>
                          <span className={styles.ptCell}>{new Date(s.sharedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* ── Details sidebar (rail + panel) ── */}
              <div className={styles.swSidebar}>
                <div className={styles.swRail}>
                  {SIDE_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      title={t.label}
                      className={`${styles.swRailBtn} ${shareSideTab === t.id ? styles.swRailBtnActive : ''}`}
                      onClick={() => setShareSideTab(t.id)}
                    >
                      {renderIconByName(t.icon, 15, 'currentColor')}
                    </button>
                  ))}
                </div>
                <div className={styles.swPanel}>
                  <div className={styles.swPanelHead}>
                    <div>
                      <div className={styles.swPanelEyebrow}>{SIDE_TABS.find((t) => t.id === shareSideTab)?.label}</div>
                      <div className={styles.swPanelTitle}>{selectedShare ? selectedShare.name : 'None selected'}</div>
                    </div>
                    <button className={styles.swClose} onClick={() => setSelectedShare(null)} aria-label="Clear selection">
                      {renderIconByName('cross', 15, 'currentColor')}
                    </button>
                  </div>

                  {!selectedShare ? (
                    <div className={styles.swEmptyBody}>
                      <span className={styles.swEmptyIcon}>{renderIconByName('info-sign', 28, 'var(--ws-text-quaternary)')}</span>
                      <span>Select a file to inspect it, or double-click to open</span>
                    </div>
                  ) : shareSideTab === 'overview' ? (
                    <div className={styles.swPanelBody}>
                      <div className={styles.swFileHead}>
                        <FileTypeIcon type={selectedShare.type} />
                        <span className={styles.swFileName}>{selectedShare.name}</span>
                      </div>
                      <button className={styles.swOpenBtn} onClick={() => openShared(selectedShare)}>
                        {renderIconByName('share', 14, 'currentColor')}
                        Open
                      </button>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Type</span><span>{selectedShare.type}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Project</span><span>{selectedShare.projectName ?? '—'}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Space</span><span>{selectedShare.space ?? '—'}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Shared by</span><span>{sharerName(selectedShare.grantedBy)}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Shared</span><span>{new Date(selectedShare.sharedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Last modified</span><span>{new Date(selectedShare.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>
                    </div>
                  ) : shareSideTab === 'access' ? (
                    <div className={styles.swPanelBody}>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Your role</span><span className={styles.swRoleBadge}>{roleCap(selectedShare.role)}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Shared</span><span>{viaLabel(selectedShare)}</span></div>
                      <div className={styles.swMetaRow}><span className={styles.swMetaLabel}>Granted by</span><span>{sharerName(selectedShare.grantedBy)}</span></div>
                    </div>
                  ) : (
                    <div className={styles.swPanelBody}>
                      {shareEvents.length === 0 ? (
                        <div className={styles.swEmptyBody} style={{ padding: '32px 12px' }}>
                          <span>No activity recorded yet.</span>
                        </div>
                      ) : (
                        shareEvents.map((e) => (
                          <div key={e.id} className={styles.swFeedItem}>
                            <span className={styles.swFeedText}>
                              <strong>{sharerName(e.actor_id)}</strong> {e.action.replace(/_/g, ' ')}
                            </span>
                            <span className={styles.swFeedTime}>{new Date(e.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        );
      })()}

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

      {projectMenu && (
        <FileContextMenu
          x={projectMenu.x}
          y={projectMenu.y}
          file={{ id: projectMenu.project.id, name: projectMenu.project.name, type: 'project' }}
          kind="project"
          onAction={handleProjectAction}
          onClose={() => setProjectMenu(null)}
        />
      )}
    </div>
  );
}
