// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/FileBrowserModal.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Shared Foundry-style file browser modal with search.
//
// Modes:  single | multi
// Features:
//   - Search bar (debounced, queries /api/projects?scope=search&q=X)
//   - Breadcrumb navigation through project hierarchy
//   - Selection pills (multi), checkmark (single)
//   - Keyboard: Escape to close, Enter to confirm
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from './modelmanager.module.css';
import { renderIconByName } from './objecttype/IconColorPicker';
import OrphanIndicator from '@/components/sources/OrphanIndicator';

// ============================================================================
// TYPES
// ============================================================================

export interface BrowsedItem {
  id: string;
  name: string;
  displayName?: string;
  type: string;
  projectId: string;
  projectName: string;
  sourceId?: string;
}

interface FileBrowserModalProps {
  userId: string;
  mode: 'single' | 'multi';
  title?: string;
  confirmLabel?: string;
  selectableTypes?: string[];
  excludeIds?: string[];
  initialSelection?: BrowsedItem[];
  onConfirm: (items: BrowsedItem[]) => void;
  onClose: () => void;
}

interface ProjectItem { id: string; name: string; description?: string; space?: string; }
interface FileItem {
  id: string;
  name: string;
  type: string;
  parent_id: string | null;
  display_name?: string;
  source_id?: string;
  project_id?: string;
  /** Comes through directly from project_files.metadata (the API selects '*'). */
  metadata?: Record<string, any> | null;
}

interface SearchResult {
  id: string;
  name: string;
  type: string;
  projectId?: string;
  parentId?: string;
  path?: string;
}

// ============================================================================
// ICONS
// ============================================================================

const FILE_TYPE_ICONS: Record<string, { bp: string; color: string }> = {
  project:     { bp: 'projects',     color: '#E8A838' },
  folder:      { bp: 'folder-open',  color: '#E8A838' },
  dataset:     { bp: 'th',           color: '#2D8659' },
  page:        { bp: 'document',     color: '#FBBF24' },
  file:        { bp: 'document',     color: '#78909C' },
  object_type: { bp: 'cube',         color: '#E07B39' },
  object:      { bp: 'symbol-circle',color: '#06B6D4' },
  link_type:   { bp: 'link',         color: '#2d72d2' },
  link:        { bp: 'link',         color: '#6366f1' },
  graph:       { bp: 'layout',       color: '#CF3F38' },
  notebook:    { bp: 'manual',       color: '#845EF7' },
};

function TypeIcon({ type }: { type: string }) {
  const cfg = FILE_TYPE_ICONS[type] || { bp: 'document', color: '#78909C' };
  return <>{renderIconByName(cfg.bp, 18, cfg.color)}</>;
}

function typeLabel(type: string): string {
  const map: Record<string, string> = {
    folder: 'Folder', dataset: 'Dataset', page: 'Page', file: 'File',
    object_type: 'Object type', notebook: 'Notebook', link: 'Link', link_type: 'Link type', project: 'Project',
  };
  return map[type] || type;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function FileBrowserModal({
  userId, mode, title, confirmLabel, selectableTypes, excludeIds, initialSelection, onConfirm, onClose,
}: FileBrowserModalProps) {
  const selectable = selectableTypes || ['dataset', 'file', 'page'];
  const defaultTitle = mode === 'single' ? 'Select a data source' : 'Select data sources';
  const defaultConfirm = mode === 'single' ? 'Select' : 'Confirm selection';

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Navigation
  const [navProjectId, setNavProjectId] = useState<string | null>(null);
  const [navProjectName, setNavProjectName] = useState('');
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);

  // Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isInSearch = searchQuery.trim().length > 0;

  // Selection
  const [selected, setSelected] = useState<Map<string, BrowsedItem>>(
    () => new Map((initialSelection || []).map(i => [i.id, i]))
  );

  // ── Data fetching (browse) ──
  const fetchProjects = useCallback(async () => {
    if (!userId) { setProjects([]); setIsLoading(false); return; }
    setIsLoading(true);
    try {
      const r = await fetch(`/api/projects?userId=${userId}`);
      if (r.ok) { const d = await r.json(); setProjects(d.projects || []); }
      else setProjects([]);
    } catch { setProjects([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  const fetchFiles = useCallback(async (pid: string, parentId: string | null) => {
    setIsLoading(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${pid}`;
      if (parentId) url += `&parentId=${parentId}`;
      const r = await fetch(url);
      if (r.ok) { const d = await r.json(); setFiles(d.files || []); }
      else setFiles([]);
    } catch { setFiles([]); }
    finally { setIsLoading(false); }
  }, [userId]);

  useEffect(() => {
    if (isInSearch) return; // Don't fetch browse when searching
    if (!navProjectId) fetchProjects();
    else {
      const pid = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null;
      fetchFiles(navProjectId, pid);
    }
  }, [navProjectId, folderStack, fetchProjects, fetchFiles, isInSearch]);

  // ── Search (debounced) ──
  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); setIsSearching(false); return; }
    setIsSearching(true);
    try {
      const r = await fetch(`/api/projects?userId=${userId}&scope=search&q=${encodeURIComponent(q.trim())}`);
      if (r.ok) {
        const d = await r.json();
        setSearchResults(d.results || []);
      } else setSearchResults([]);
    } catch { setSearchResults([]); }
    finally { setIsSearching(false); }
  }, [userId]);

  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!searchQuery.trim()) { setSearchResults([]); return; }
    searchTimerRef.current = setTimeout(() => doSearch(searchQuery), 250);
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [searchQuery, doSearch]);

  // ── Navigation ──
  const openProject = (p: ProjectItem) => {
    setNavProjectId(p.id); setNavProjectName(p.name); setFolderStack([]);
    setSearchQuery(''); // Clear search when navigating
  };
  const openFolder = (f: FileItem) => {
    setFolderStack(prev => [...prev, { id: f.id, name: f.name }]);
  };
  const goRoot = () => { setNavProjectId(null); setNavProjectName(''); setFolderStack([]); };
  const goProject = () => { setFolderStack([]); };
  const goBreadcrumb = (i: number) => { setFolderStack(prev => prev.slice(0, i + 1)); };

  // ── Selection ──
  const excludeSet = useMemo(() => new Set(excludeIds || []), [excludeIds]);

  const selectItem = useCallback((id: string, name: string, displayName: string | undefined, type: string, projectId: string, projectName: string, sourceId?: string) => {
    if (!selectable.includes(type)) return;
    if (excludeSet.has(id) || (sourceId && excludeSet.has(sourceId))) return;
    const item: BrowsedItem = { id, name, displayName: displayName || name, type, projectId, projectName, sourceId };
    setSelected(prev => {
      const next = new Map(prev);
      if (mode === 'single') { if (next.has(id)) next.clear(); else { next.clear(); next.set(id, item); } }
      else { if (next.has(id)) next.delete(id); else next.set(id, item); }
      return next;
    });
  }, [mode, selectable, excludeSet]);

  const toggleFileSelect = useCallback((f: FileItem) => {
    selectItem(f.id, f.name, f.display_name, f.type, navProjectId!, navProjectName, f.source_id);
  }, [selectItem, navProjectId, navProjectName]);

  const toggleSearchSelect = useCallback((r: SearchResult) => {
    selectItem(r.id, r.name, r.name, r.type, r.projectId || '', r.path?.split('/')[1] || '', undefined);
  }, [selectItem]);

  const isItemSelected = (id: string) => selected.has(id);
  const selectionArray = useMemo(() => Array.from(selected.values()), [selected]);
  const removeSelected = useCallback((id: string) => {
    setSelected(prev => { const n = new Map(prev); n.delete(id); return n; });
  }, []);

  // ── Keyboard ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  // Auto-focus search on mount
  useEffect(() => { searchInputRef.current?.focus(); }, []);

  // Breadcrumb
  const breadcrumbs: Array<{ label: string; onClick: () => void; isCurrent: boolean }> = [];
  breadcrumbs.push({ label: 'Projects', onClick: goRoot, isCurrent: !navProjectId });
  if (navProjectId) {
    breadcrumbs.push({ label: navProjectName, onClick: goProject, isCurrent: folderStack.length === 0 });
    folderStack.forEach((f, i) => {
      breadcrumbs.push({ label: f.name, onClick: () => goBreadcrumb(i), isCurrent: i === folderStack.length - 1 });
    });
  }

  const currentPath = navProjectId
    ? `/${navProjectName}${folderStack.map(f => `/${f.name}`).join('')}`
    : '/';

  return createPortal(
    <div className={styles.fbOverlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.fbModal}>
        {/* ── Header ── */}
        <div className={styles.fbHeader}>
          <span className={styles.fbTitle}>{title || defaultTitle}</span>
          <button className={styles.fbClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Search bar ── */}
        <div className={styles.fbSearch}>
          <svg className={styles.fbSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={searchInputRef}
            className={styles.fbSearchInput}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search files, datasets, pages…"
            spellCheck={false}
          />
          {searchQuery && (
            <button className={styles.fbSearchClear} onClick={() => setSearchQuery('')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* ── Breadcrumb bar (hidden during search) ── */}
        {!isInSearch && (
          <div className={styles.fbBreadcrumb}>
            {breadcrumbs.map((bc, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span className={styles.fbBreadSep}>›</span>}
                {bc.isCurrent ? (
                  <span className={styles.fbBreadCurrent}>{bc.label}</span>
                ) : (
                  <button className={styles.fbBreadLink} onClick={bc.onClick}>{bc.label}</button>
                )}
              </React.Fragment>
            ))}
          </div>
        )}

        {/* ── Selection pills (multi mode) ── */}
        {mode === 'multi' && selectionArray.length > 0 && (
          <div className={styles.fbPills}>
            {selectionArray.map(item => (
              <span key={item.id} className={styles.fbPill}>
                <TypeIcon type={item.type} />
                <span className={styles.fbPillName}>{item.displayName || item.name}</span>
                <button className={styles.fbPillX} onClick={() => removeSelected(item.id)}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </span>
            ))}
            <span className={styles.fbPillCount}>{selectionArray.length} selected</span>
          </div>
        )}

        {/* ── Main list ── */}
        <div className={styles.fbList}>
          {isInSearch ? (
            /* ── Search results ── */
            isSearching ? (
              <div className={styles.fbEmpty}>Searching…</div>
            ) : searchResults.length === 0 ? (
              <div className={styles.fbEmpty}>
                No results for "{searchQuery}"
              </div>
            ) : (
              searchResults.map(r => {
                const canSelect = selectable.includes(r.type);
                const isSel = isItemSelected(r.id);
                const isDisabled = r.type === 'project' || (!canSelect && r.type !== 'folder');

                return (
                  <div
                    key={r.id}
                    className={[
                      styles.fbRow,
                      isSel ? styles.fbRowSelected : '',
                      isDisabled ? styles.fbRowDisabled : '',
                    ].join(' ')}
                    onClick={() => {
                      if (r.type === 'project') {
                        openProject({ id: r.id, name: r.name });
                      } else if (canSelect) {
                        toggleSearchSelect(r);
                      }
                    }}
                  >
                    {!isDisabled && canSelect && (
                      <span className={`${styles.fbCheck} ${isSel ? styles.fbCheckActive : ''}`}>
                        {isSel && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    )}
                    <TypeIcon type={r.type} />
                    <div className={styles.fbRowInfo}>
                      <span className={styles.fbRowName}>{r.name}</span>
                      <span className={styles.fbRowPath}>{r.path || typeLabel(r.type)}</span>
                    </div>
                    {r.type === 'project' && (
                      <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5">
                        <path d="M4.5 2.5l4 3.5-4 3.5" />
                      </svg>
                    )}
                    {mode === 'single' && isSel && (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink: 0 }}>
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                );
              })
            )
          ) : (
            /* ── Browse view ── */
            isLoading ? (
              <div className={styles.fbEmpty}>Loading…</div>
            ) : !navProjectId ? (
              projects.length === 0 ? (
                <div className={styles.fbEmpty}>No projects found. Create a project first.</div>
              ) : projects.map(p => (
                <div key={p.id} className={styles.fbRow} onClick={() => openProject(p)}>
                  {renderIconByName('projects', 18, '#E8A838')}
                  <div className={styles.fbRowInfo}>
                    <span className={styles.fbRowName}>{p.name}</span>
                    {p.description && <span className={styles.fbRowDesc}>{p.description}</span>}
                  </div>
                  <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5">
                    <path d="M4.5 2.5l4 3.5-4 3.5" />
                  </svg>
                </div>
              ))
            ) : (
              files.length === 0 ? (
                <div className={styles.fbEmpty}>This folder is empty</div>
              ) : files.map(f => {
                const isFolder = f.type === 'folder';
                const canSelect = selectable.includes(f.type);
                const fMeta = (f as any).metadata;
                const isExcluded = excludeSet.has(f.id)
                  || (f.source_id ? excludeSet.has(f.source_id) : false)
                  || (fMeta?.datasetId ? excludeSet.has(fMeta.datasetId) : false)
                  || (fMeta?.dataset_id ? excludeSet.has(fMeta.dataset_id) : false);
                const isSel = isItemSelected(f.id);
                const isDisabled = (!isFolder && !canSelect) || isExcluded;

                return (
                  <div
                    key={f.id}
                    className={[
                      styles.fbRow,
                      isSel ? styles.fbRowSelected : '',
                      isDisabled ? styles.fbRowDisabled : '',
                    ].join(' ')}
                    onClick={() => isFolder ? openFolder(f) : (canSelect && !isExcluded) ? toggleFileSelect(f) : null}
                  >
                    {!isFolder && canSelect && !isExcluded && (
                      <span className={`${styles.fbCheck} ${isSel ? styles.fbCheckActive : ''}`}>
                        {isSel && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    )}
                    <TypeIcon type={f.type} />
                    <div className={styles.fbRowInfo}>
                      <span className={styles.fbRowName} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {f.display_name || f.name}
                        <OrphanIndicator
                          orphaned={(f.type === 'dataset' || f.type === 'sync') && !!fMeta?.orphaned}
                          size={12}
                        />
                      </span>
                      <span className={styles.fbRowType}>{isExcluded ? 'Already linked' : typeLabel(f.type)}</span>
                    </div>
                    {isFolder && (
                      <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5">
                        <path d="M4.5 2.5l4 3.5-4 3.5" />
                      </svg>
                    )}
                    {mode === 'single' && isSel && !isFolder && (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink: 0 }}>
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                );
              })
            )
          )}
        </div>

        {/* ── Footer ── */}
        <div className={styles.fbFooter}>
          <span className={styles.fbPath}>{isInSearch ? `Search: "${searchQuery}"` : currentPath}</span>
          <div className={styles.fbFooterActions}>
            <button className={styles.fbCancelBtn} onClick={onClose}>Cancel</button>
            <button
              className={styles.fbConfirmBtn}
              onClick={() => onConfirm(selectionArray)}
              disabled={selectionArray.length === 0}
            >
              {confirmLabel || defaultConfirm}
              {mode === 'multi' && selectionArray.length > 0 && ` (${selectionArray.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}