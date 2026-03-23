// components/workspace/tabs/pages/folio/blocks/ResourcePicker.tsx
/**
 * Resource Picker — Select an internal resource (file, folder, dataset, page, etc.)
 * 
 * Layout matches Palantir Foundry "Select resource" modal:
 *   - Left sidebar: Recent files, Favorites, All projects
 *   - Top: Search bar + breadcrumb
 *   - Main: file/folder list with navigation
 *   - Bottom: Cancel + Select buttons
 *
 * Uses /api/projects endpoints to browse the user's filesystem.
 */

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import styles from './resourcePicker.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface ResourceItem {
  id: string;
  name: string;
  type: string;
  project_id: string;
  parent_id: string | null;
  path: string;
  updated_at: string;
  projectName?: string;
  source_id?: string;
  url?: string;
  metadata?: Record<string, any>;
}

interface ResourcePickerProps {
  userId: string;
  onSelect: (resource: ResourceItem) => void;
  onClose: () => void;
}

type SidebarView = 'recent' | 'favorites' | 'all-projects';

interface BreadcrumbItem {
  id: string | null;
  name: string;
  type: 'root' | 'project' | 'folder';
  projectId?: string;
}

// ============================================================================
// ICONS
// ============================================================================

function TypeIcon({ type, size = 18 }: { type: string; size?: number }) {
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'project': return <svg style={s} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 7h14" /></svg>;
    case 'folder': return <svg style={{ ...s, color: '#d4a82a' }} viewBox="0 0 18 18" fill="currentColor"><path d="M2 4a1 1 0 011-1h4.5l1.5 1.5H15a1 1 0 011 1V14a1 1 0 01-1 1H3a1 1 0 01-1-1V4z" /></svg>;
    case 'dataset': return <svg style={{ ...s, color: '#2d72d2' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="3" width="14" height="12" rx="2" /><path d="M2 7h14M2 11h14M7 3v12" /></svg>;
    case 'page': return <svg style={{ ...s, color: '#FBBF24' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /><path d="M7 9h4M7 12h2" /></svg>;
    case 'graph': return <svg style={{ ...s, color: '#0d8050' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="5" cy="5" r="2" /><circle cx="13" cy="5" r="2" /><circle cx="9" cy="14" r="2" /><path d="M6.5 6.5l2 5.5M11.5 6.5l-2 5.5" /></svg>;
    case 'object_type': return <svg style={{ ...s, color: '#2d72d2' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 2l6.5 3.75v6.5L9 16l-6.5-3.75v-6.5L9 2z" /></svg>;
    case 'notebook': return <svg style={{ ...s, color: '#d4a82a' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="2" width="12" height="14" rx="1.5" /><path d="M7 2v14M3 6h4M3 10h4" /></svg>;
    case 'dashboard': return <svg style={{ ...s, color: '#2d72d2' }} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="6" height="6" rx="1" /><rect x="10" y="2" width="6" height="6" rx="1" /><rect x="2" y="10" width="14" height="6" rx="1" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v11A1.5 1.5 0 005 16h8a1.5 1.5 0 001.5-1.5V5.5L11 2z" /><path d="M11 2v4h3.5" /></svg>;
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ResourcePicker({ userId, onSelect, onClose }: ResourcePickerProps) {
  const [sidebarView, setSidebarView] = useState<SidebarView>('recent');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<ResourceItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selected, setSelected] = useState<ResourceItem | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{ id: null, name: 'All', type: 'root' }]);
  const searchRef = useRef<HTMLInputElement>(null);

  // Current navigation context
  const currentProjectId = useRef<string | null>(null);
  const currentParentId = useRef<string | null>(null);

  // ── Fetch projects list ──
  const fetchProjects = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects?userId=${userId}`);
      if (!res.ok) { setItems([]); return; }
      const data = await res.json();
      const projects = (data.projects || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        type: 'project',
        project_id: p.id,
        parent_id: null,
        path: `/${p.name}`,
        updated_at: p.updated_at,
        projectName: p.name,
      }));
      setItems(projects);
    } catch { setItems([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  // ── Fetch files in a project/folder ──
  const fetchFiles = useCallback(async (projectId: string, parentId?: string | null) => {
    setIsLoading(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${projectId}`;
      if (parentId) url += `&parentId=${parentId}`;
      const res = await fetch(url);
      if (!res.ok) { setItems([]); return; }
      const data = await res.json();
      const projectName = data.project?.name || '';
      const files: ResourceItem[] = (data.files || [])
        .filter((f: any) => f.trash_status !== 'trashed')
        .map((f: any) => ({
          id: f.id,
          name: f.name,
          type: f.type,
          project_id: projectId,
          parent_id: f.parent_id,
          path: `/${projectName}/${f.name}`,
          updated_at: f.updated_at,
          projectName,
          source_id: f.source_id || '',
          url: f.url || '',
          metadata: f.metadata || {},
        }));
      setItems(files);
    } catch { setItems([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  // ── Fetch recent files (all files across projects, sorted by updated_at) ──
  const fetchRecent = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/projects?userId=${userId}`);
      if (!res.ok) { setItems([]); return; }
      const data = await res.json();
      const allItems: ResourceItem[] = [];

      // Add projects themselves
      for (const p of (data.projects || [])) {
        allItems.push({
          id: p.id, name: p.name, type: 'project', project_id: p.id,
          parent_id: null, path: `/${p.name}`, updated_at: p.updated_at, projectName: p.name,
        });
      }

      // Fetch files from each project (parallel)
      await Promise.all((data.projects || []).map(async (p: any) => {
        try {
          const fRes = await fetch(`/api/projects?userId=${userId}&projectId=${p.id}`);
          if (!fRes.ok) return;
          const fData = await fRes.json();
          for (const f of (fData.files || [])) {
            if (f.trash_status === 'trashed') continue;
            allItems.push({
              id: f.id, name: f.name, type: f.type, project_id: p.id,
              parent_id: f.parent_id, path: `/${p.name}/${f.name}`,
              updated_at: f.updated_at, projectName: p.name,
              source_id: f.source_id || '', url: f.url || '', metadata: f.metadata || {},
            });
          }
        } catch {}
      }));

      // Sort by most recent
      allItems.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
      setItems(allItems.slice(0, 50));
    } catch { setItems([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  // ── Load initial data ──
  useEffect(() => {
    fetchRecent();
  }, [fetchRecent]);

  // ── Sidebar view change ──
  const handleSidebarChange = useCallback((view: SidebarView) => {
    setSidebarView(view);
    setSelected(null);
    currentProjectId.current = null;
    currentParentId.current = null;
    setBreadcrumbs([{ id: null, name: 'All', type: 'root' }]);

    if (view === 'recent') {
      fetchRecent();
    } else if (view === 'all-projects') {
      fetchProjects();
    } else if (view === 'favorites') {
      // Could filter starred items — for now show recent
      fetchRecent();
    }
  }, [fetchRecent, fetchProjects]);

  // ── Navigate into a project or folder ──
  const navigateInto = useCallback((item: ResourceItem) => {
    if (item.type === 'project') {
      currentProjectId.current = item.id;
      currentParentId.current = null;
      setBreadcrumbs(prev => [...prev, { id: item.id, name: item.name, type: 'project', projectId: item.id }]);
      fetchFiles(item.id);
    } else if (item.type === 'folder') {
      currentParentId.current = item.id;
      setBreadcrumbs(prev => [...prev, { id: item.id, name: item.name, type: 'folder', projectId: item.project_id }]);
      fetchFiles(item.project_id, item.id);
    }
  }, [fetchFiles]);

  // ── Breadcrumb navigation ──
  const navigateToBreadcrumb = useCallback((index: number) => {
    const bc = breadcrumbs[index];
    setBreadcrumbs(prev => prev.slice(0, index + 1));
    setSelected(null);

    if (bc.type === 'root') {
      currentProjectId.current = null;
      currentParentId.current = null;
      if (sidebarView === 'all-projects') fetchProjects();
      else fetchRecent();
    } else if (bc.type === 'project' && bc.id) {
      currentProjectId.current = bc.id;
      currentParentId.current = null;
      fetchFiles(bc.id);
    } else if (bc.type === 'folder' && bc.id && bc.projectId) {
      currentParentId.current = bc.id;
      fetchFiles(bc.projectId, bc.id);
    }
  }, [breadcrumbs, sidebarView, fetchProjects, fetchRecent, fetchFiles]);

  // ── Filter by search ──
  const filteredItems = search.trim()
    ? items.filter(i => i.name.toLowerCase().includes(search.toLowerCase()))
    : items;

  // ── Handle item click — ALWAYS select, never auto-navigate ──
  const handleItemClick = useCallback((item: ResourceItem) => {
    setSelected(item);
  }, []);

  // ── Keyboard ──
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose]);

  // Focus search on mount
  useEffect(() => { searchRef.current?.focus(); }, []);

  const canNavigate = (type: string) => type === 'project' || type === 'folder';

  return (
    <div className={styles.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal}>

        {/* Header */}
        <div className={styles.header}>
          <span className={styles.headerTitle}>Select resource</span>

          {/* Search */}
          <div className={styles.searchBar}>
            {/* Back / Forward */}
            <button className={styles.navBtn} onClick={() => {
              if (breadcrumbs.length > 1) navigateToBreadcrumb(breadcrumbs.length - 2);
            }} disabled={breadcrumbs.length <= 1}>
              <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8.5 3L4.5 7l4 4" /></svg>
            </button>
            <button className={styles.navBtn} disabled>
              <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5.5 3l4 4-4 4" /></svg>
            </button>

            <input
              ref={searchRef}
              className={styles.searchInput}
              placeholder="Search files..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            <button className={styles.closeBtn} onClick={onClose}>
              <svg width={14} height={14} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 3l8 8M11 3l-8 8" /></svg>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className={styles.body}>

          {/* Left sidebar */}
          <div className={styles.sidePanel}>
            <button className={`${styles.sideItem} ${sidebarView === 'recent' ? styles.sideItemActive : ''}`} onClick={() => handleSidebarChange('recent')}>
              <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.5" /></svg>
              Recent files
            </button>
            <button className={`${styles.sideItem} ${sidebarView === 'favorites' ? styles.sideItemActive : ''}`} onClick={() => handleSidebarChange('favorites')}>
              <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" /></svg>
              Favorites
            </button>
            <button className={`${styles.sideItem} ${sidebarView === 'all-projects' ? styles.sideItemActive : ''}`} onClick={() => handleSidebarChange('all-projects')}>
              <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M2 6h12" /></svg>
              All projects
            </button>
          </div>

          {/* Main content */}
          <div className={styles.mainPanel}>

            {/* Breadcrumbs */}
            <div className={styles.breadcrumbs}>
              {breadcrumbs.map((bc, i) => (
                <React.Fragment key={`${bc.id}-${i}`}>
                  {i > 0 && <span className={styles.breadcrumbSep}>›</span>}
                  <button
                    className={`${styles.breadcrumbBtn} ${i === breadcrumbs.length - 1 ? styles.breadcrumbBtnActive : ''}`}
                    onClick={() => navigateToBreadcrumb(i)}
                  >
                    {bc.name}
                  </button>
                </React.Fragment>
              ))}
              {sidebarView === 'recent' && breadcrumbs.length === 1 && (
                <>
                  <span className={styles.breadcrumbSep}>›</span>
                  <span className={styles.breadcrumbBtnActive}>Recent files</span>
                </>
              )}
            </div>

            {/* File list */}
            <div className={styles.fileList}>
              {isLoading ? (
                <div className={styles.loading}>Loading...</div>
              ) : filteredItems.length === 0 ? (
                <div className={styles.empty}>No items found</div>
              ) : (
                filteredItems.map(item => (
                  <div
                    key={item.id}
                    className={`${styles.fileRow} ${selected?.id === item.id ? styles.fileRowSelected : ''}`}
                    onClick={() => handleItemClick(item)}
                    onDoubleClick={() => {
                      if (canNavigate(item.type)) { navigateInto(item); }
                      else { onSelect(item); }
                    }}
                  >
                    <TypeIcon type={item.type} />
                    <div className={styles.fileInfo}>
                      <span className={styles.fileName}>{item.name}</span>
                      <span className={styles.filePath}>{item.path}</span>
                    </div>
                    {canNavigate(item.type) && (
                      <button
                        className={styles.openBtn}
                        onClick={(e) => { e.stopPropagation(); navigateInto(item); }}
                      >
                        Open
                        <svg width={10} height={10} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 2l4 3-4 3" /></svg>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button
            className={styles.selectBtn}
            disabled={!selected}
            onClick={() => { if (selected) onSelect(selected); }}
          >
            Select
          </button>
        </div>
      </div>
    </div>
  );
}