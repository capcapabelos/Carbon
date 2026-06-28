// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/FileBrowserModal.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Shared Node-style file browser modal with search.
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
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import Tooltip from '@/components/ui/Tooltip';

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
  /**
   * Carried through from project_files.metadata so the selection pill can
   * surface an OrphanIndicator without re-fetching. Optional — search/pill
   * paths that don't have it fall back to the orphanedFileIds map.
   */
  metadata?: Record<string, any> | null;
  /** Adapter import flow for notebook picks under scanContent='adapter'
   *  (stamped from the scan cache). Lets the consumer branch upload vs
   *  external before importing. Undefined for non-notebook picks. */
  kind?: 'upload' | 'external';
  /** Adapter class name for notebook picks (scan cache) — display only. */
  adapterClass?: string;
}

interface FileBrowserModalProps {
  userId: string;
  mode: 'single' | 'multi';
  title?: string;
  confirmLabel?: string;
  /** Gate the confirm button while the consumer has an action in flight
   *  (e.g. an import POST). Prevents double-submit when the modal stays
   *  mounted across an async round-trip. */
  disabled?: boolean;
  selectableTypes?: string[];
  excludeIds?: string[];
  initialSelection?: BrowsedItem[];
  /** Informational content-scan mode. When `'adapter'`, the modal
   *  POSTs each visible notebook id to `/api/ml/notebooks/:id/scan`
   *  and renders a "✓ Ready" pill on rows where the scan detected
   *  signals (BaseAdapter subclass, publish() call, or a framework
   *  import). The badge is a hint only — selection is NOT gated. */
  scanContent?: 'adapter';
  /** When true, datasets whose schema holds a column that is not a valid
   *  ontology property type (Map / Array / Binary) are rendered non-
   *  selectable — they cannot back an object type. Off for every other
   *  picker (those datasets are valid sources elsewhere). */
  blockNonOntologyDatasets?: boolean;
  onConfirm: (items: BrowsedItem[]) => void;
  onClose: () => void;
}

interface AdapterScanResult {
  status: 'ready' | 'no-adapter' | 'server-not-running' | 'unknown';
  adapterClass?: string;
  adapterFile?: string;
  /** Routing hint from the scan: which import flow the notebook's
   *  adapter takes. Present on 'ready'. A hint only — the server
   *  contract check at import time is authoritative. */
  kind?: 'upload' | 'external';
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
  /** Carried through from project_files.metadata for orphan detection. */
  metadata?: Record<string, any> | null;
  /** sourceId is also returned by /api/projects?scope=search — used by the
   *  exclude check below in the same way the browse view uses f.source_id. */
  sourceId?: string | null;
}

// ============================================================================
// ICONS
// ============================================================================
//
// Row icons are resolved by the shared <FileTypeIcon> imported above —
// the same component the Files table in ProjectDetailView uses. This means
// object_type rows show their real icon, training_runs show the model brand
// SVG, sources/notebooks their canonical glyphs, etc., with zero per-call-site
// branching. The static fallback map (FILE_TYPE_ICONS) is exported from the
// shared module if any future caller needs raw access for non-icon UI.

function typeLabel(type: string): string {
  const map: Record<string, string> = {
    folder: 'Folder', dataset: 'Dataset', page: 'Page', file: 'File',
    object_type: 'Object type', notebook: 'Notebook', link: 'Link', link_type: 'Link type', action_type: 'Action type', project: 'Project',
  };
  return map[type] || type;
}

/** Inline indicator next to a notebook row when scanContent='adapter'.
 *  We only show feedback while the scan is IN FLIGHT — once it
 *  resolves, the row's clickability (enabled vs disabled) carries the
 *  signal on its own. No noisy "✓ ready" pill on every selectable row. */
function AdapterScanBadge({
  scanning, result,
}: { scanning: boolean; result: AdapterScanResult | undefined }) {
  const pillBase: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 3,
    fontSize: 10.5, padding: '1px 6px', borderRadius: 9,
    fontWeight: 500, letterSpacing: 0.1, whiteSpace: 'nowrap',
  };
  if (scanning) {
    return (
      <span style={{ ...pillBase, background: 'rgba(138,155,168,0.15)', color: 'var(--ws-text-tertiary, #5c7080)' }}>
        Scanning…
      </span>
    );
  }
  // Once resolved, surface the import flow as a soft hint. External gets
  // a faint ML-accent tint; upload stays neutral. Hint only — selection
  // is gated on status, and the server contract check is authoritative.
  if (result?.status === 'ready' && result.kind) {
    const isExternal = result.kind === 'external';
    return (
      <span
        style={{
          ...pillBase,
          background: isExternal ? 'rgba(139,92,246,0.13)' : 'rgba(138,155,168,0.15)',
          color: isExternal ? '#8B5CF6' : 'var(--ws-text-tertiary, #5c7080)',
        }}
        title={result.adapterClass ? `${result.adapterClass} · ${result.kind}` : result.kind}
      >
        {isExternal ? 'External' : 'Upload'}
      </span>
    );
  }
  return null;
}

/** Tooltip copy for non-ready notebooks. Centralised so search +
 *  browse use identical wording. The picker reads adapter state from
 *  DB (populated by AliasSidebar when the user creates one), so the
 *  fix is always the same regardless of the underlying scan status —
 *  no need to surface infra details (Hub running / paused / etc) to
 *  the user. */
function adapterGateTooltip(_result: AdapterScanResult | undefined, scanning: boolean): string {
  if (scanning) return 'Scanning notebook for a model adapter…';
  return 'No model adapter registered for this notebook. Open it in Jupyter and create one from the ML side panel (Models → Create new model).';
}

// ============================================================================
// COMPONENT
// ============================================================================

const NON_BACKABLE_TOOLTIP =
  "This dataset has Map, Array, or Binary columns, which can't be ontology properties — so it can't back an object type.";

export default function FileBrowserModal({
  userId, mode, title, confirmLabel, disabled, selectableTypes, excludeIds, initialSelection, scanContent, blockNonOntologyDatasets, onConfirm, onClose,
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

  // Ontology-backable gate (blockNonOntologyDatasets): ids of datasets
  // that can't back an object type (Map/Array/Binary columns) + the ids
  // already resolved, so each is POSTed at most once.
  const [nonBackable, setNonBackable] = useState<Set<string>>(() => new Set());
  const [backableChecked, setBackableChecked] = useState<Set<string>>(() => new Set());

  // ════════════════════════════════════════════════════════════════════
  // ADAPTER-SCAN LAYER (scanContent === 'adapter')
  // ════════════════════════════════════════════════════════════════════
  // Informational: POST each visible notebook id to /api/ml/notebooks/
  // <id>/scan and cache the result. A "ready" status surfaces as a
  // green ✓ pill next to the row name. Picker stays permissive — rows
  // with status='unknown' (or no scan yet) are still clickable.
  const [adapterScans, setAdapterScans] = useState<Map<string, AdapterScanResult>>(new Map());
  const [adapterScanning, setAdapterScanning] = useState<Set<string>>(new Set());

  // ════════════════════════════════════════════════════════════════════
  // ORPHAN-AWARENESS LAYER
  // ════════════════════════════════════════════════════════════════════
  // Single source of truth for orphan state inside the modal. Fetched
  // ONCE on mount + refetched when another tab dispatches the rebirth
  // event. Datasets are keyed by file_id so the lookup matches the
  // `id` of any FileItem / SearchResult / BrowsedItem (project_files.id).
  //
  // Why a centralised set instead of relying on each row's metadata:
  //   • The `metadata.orphaned` flag is written by the disconnect path,
  //     but legacy data + edge cases may have datasets whose credential
  //     is gone but whose flag was never written. The /api/datasets
  //     endpoint runs the canonical orphan enricher (status='orphaned'
  //     OR dead-credential fallback) so its `status` column is the
  //     definitive read-time signal.
  //   • Search results, browse rows, and selection pills all share the
  //     same set so the OrphanIndicator never disagrees across surfaces.
  //   • Cross-tab refresh: a successful sync rebirth dispatches
  //     `node:dataset-rebirth` and the set rebuilds, instantly
  //     clearing badges on every row + pill in the open modal.
  // ════════════════════════════════════════════════════════════════════
  const [orphanedFileIds, setOrphanedFileIds] = useState<Set<string>>(new Set());

  const refreshOrphanFlags = useCallback(async () => {
    if (!userId) return;
    try {
      const r = await fetch(`/api/projects?userId=${userId}&scope=orphaned_dataset_files`);
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d?.fileIds)) {
        setOrphanedFileIds(new Set(d.fileIds as string[]));
      }
    } catch {
      // Silent — the metadata fallback below still catches most cases.
    }
  }, [userId]);

  useEffect(() => { refreshOrphanFlags(); }, [refreshOrphanFlags]);

  /**
   * Two-signal orphan check that works for any item shape (FileItem,
   * SearchResult, BrowsedItem). Order of precedence:
   *   1. Metadata flag — fastest, no network. Set by the disconnect path
   *      directly on project_files.metadata.orphaned.
   *   2. Centralised file-id set — covers datasets where the metadata
   *      flag failed to write but the credential is still dead.
   * Sync files use only signal #1 because the API set is dataset-only.
   */
  const isItemOrphaned = useCallback(
    (item: { id: string; type: string; metadata?: Record<string, any> | null }) => {
      if (item.type !== 'dataset' && item.type !== 'sync') return false;
      if (item.metadata?.orphaned === true) return true;
      if (item.type === 'dataset' && orphanedFileIds.has(item.id)) return true;
      return false;
    },
    [orphanedFileIds],
  );

  // The cross-tab `node:dataset-rebirth` listener lives further down in
  // the file body — it depends on fetchFiles / fetchProjects / doSearch
  // which are declared after this section. Keeping the listener after them
  // avoids temporal-dead-zone references in the dependency array.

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

  // ── Cross-tab refresh on dataset rebirth ──
  // When SourceDetailView dispatches `node:dataset-rebirth` after a
  // successful sync that re-parented an orphaned dataset, we refresh
  // BOTH the centralised orphan set AND whichever browse/search view
  // is currently loaded. The combined refresh ensures `metadata.orphaned`
  // also clears on the file rows themselves, so the indicator drops in
  // every surface (browse, search, pills) without the user touching the
  // modal. Fire-and-forget — if any individual refetch fails the
  // centralised set still wins, so the badge state never lies.
  useEffect(() => {
    const handler = () => {
      refreshOrphanFlags();
      if (isInSearch && searchQuery.trim()) {
        doSearch(searchQuery);
      } else if (navProjectId) {
        const pid = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null;
        fetchFiles(navProjectId, pid);
      } else {
        fetchProjects();
      }
    };
    window.addEventListener('node:dataset-rebirth', handler);
    return () => window.removeEventListener('node:dataset-rebirth', handler);
  }, [refreshOrphanFlags, isInSearch, searchQuery, navProjectId, folderStack, fetchFiles, fetchProjects, doSearch]);

  // Fire adapter scans for every notebook id that becomes visible in
  // either browse or search. Skip ids already cached or in-flight. The
  // map is intentionally never cleared — adapter state is sticky for
  // the lifetime of the picker session.
  useEffect(() => {
    if (scanContent !== 'adapter') return;
    const ids: string[] = [];
    if (isInSearch) {
      for (const r of searchResults) if (r.type === 'notebook') ids.push(r.id);
    } else {
      for (const f of files) if (f.type === 'notebook') ids.push(f.id);
    }
    const toScan = ids.filter((id) => !adapterScans.has(id) && !adapterScanning.has(id));
    if (toScan.length === 0) return;

    setAdapterScanning((prev) => {
      const next = new Set(prev);
      for (const id of toScan) next.add(id);
      return next;
    });

    for (const id of toScan) {
      fetch(`/api/ml/notebooks/${encodeURIComponent(id)}/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          // Trust the four well-known statuses from the scan endpoint;
          // anything else (network blip, malformed body) lands in
          // 'unknown' so the gate stays strict by default.
          const known: ReadonlyArray<AdapterScanResult['status']> = [
            'ready', 'no-adapter', 'server-not-running', 'unknown',
          ];
          const status: AdapterScanResult['status'] =
            data?.status && (known as string[]).includes(data.status)
              ? data.status
              : 'unknown';
          setAdapterScans((prev) => {
            const next = new Map(prev);
            next.set(id, {
              status,
              adapterClass: data?.adapterClass,
              adapterFile: data?.adapterFile,
              kind: data?.kind === 'external' || data?.kind === 'upload' ? data.kind : undefined,
            });
            return next;
          });
        })
        .catch(() => {
          setAdapterScans((prev) => {
            const next = new Map(prev);
            next.set(id, { status: 'unknown' });
            return next;
          });
        })
        .finally(() => {
          setAdapterScanning((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- adapterScans/Scanning are intentionally derived
  }, [scanContent, isInSearch, files, searchResults]);

  // When gating object-type backing, resolve which visible datasets hold
  // Map/Array/Binary columns (non-ontology) so their rows can be disabled.
  // Batched POST; each candidate id checked once. Fails open (rows stay
  // selectable) — the create flow's materialiser still drops non-ontology
  // columns, so this gate is a UX guard, not the integrity backstop.
  useEffect(() => {
    if (!blockNonOntologyDatasets) return;
    const ids: string[] = [];
    const add = (id?: string | null) => { if (id) ids.push(id); };
    if (isInSearch) {
      for (const r of searchResults) if (r.type === 'dataset') add(r.id);
    } else {
      for (const f of files) if (f.type === 'dataset') {
        const m = (f as any).metadata;
        add(f.id); add(f.source_id); add(m?.datasetId); add(m?.dataset_id);
      }
    }
    const toCheck = [...new Set(ids)].filter((id) => !backableChecked.has(id));
    if (toCheck.length === 0) return;

    setBackableChecked((prev) => {
      const next = new Set(prev);
      for (const id of toCheck) next.add(id);
      return next;
    });

    fetch('/api/datasets/ontology-backable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: toCheck }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const blocked: string[] = Array.isArray(data?.nonBackable) ? data.nonBackable : [];
        if (blocked.length === 0) return;
        setNonBackable((prev) => {
          const next = new Set(prev);
          for (const id of blocked) next.add(id);
          return next;
        });
      })
      .catch(() => { /* fail open — leave rows selectable */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- backableChecked/nonBackable are intentionally derived
  }, [blockNonOntologyDatasets, isInSearch, files, searchResults]);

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

  const selectItem = useCallback((
    id: string,
    name: string,
    displayName: string | undefined,
    type: string,
    projectId: string,
    projectName: string,
    sourceId?: string,
    metadata?: Record<string, any> | null,
  ) => {
    if (!selectable.includes(type)) return;
    if (excludeSet.has(id) || (sourceId && excludeSet.has(sourceId))) return;
    // Stamp the scanned adapter kind for notebook picks so the import
    // consumer can branch upload vs external without re-scanning. Read
    // from the same cache the gate uses, so chip and branch never disagree.
    const scan = type === 'notebook' && scanContent === 'adapter'
      ? adapterScans.get(id)
      : undefined;
    const item: BrowsedItem = {
      id, name, displayName: displayName || name, type, projectId, projectName, sourceId, metadata,
      kind: scan?.kind, adapterClass: scan?.adapterClass,
    };
    setSelected(prev => {
      const next = new Map(prev);
      if (mode === 'single') { if (next.has(id)) next.clear(); else { next.clear(); next.set(id, item); } }
      else { if (next.has(id)) next.delete(id); else next.set(id, item); }
      return next;
    });
  }, [mode, selectable, excludeSet, scanContent, adapterScans]);

  const toggleFileSelect = useCallback((f: FileItem) => {
    selectItem(f.id, f.name, f.display_name, f.type, navProjectId!, navProjectName, f.source_id, f.metadata);
  }, [selectItem, navProjectId, navProjectName]);

  const toggleSearchSelect = useCallback((r: SearchResult) => {
    selectItem(r.id, r.name, r.name, r.type, r.projectId || '', r.path?.split('/')[1] || '', r.sourceId || undefined, r.metadata);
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
                <FileTypeIcon type={item.type} metadata={item.metadata} />
                <span className={styles.fbPillName}>{item.displayName || item.name}</span>
                <OrphanIndicator orphaned={isItemOrphaned(item)} size={11} />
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
                // Foundry-strict gate: notebooks are unclickable until
                // scan confirms a sibling _adapter.py with a BaseAdapter
                // subclass. Scanning-in-flight + any non-ready state
                // both fall here — the row stays disabled, the tooltip
                // tells the user what to do.
                const isUnreadyNotebook =
                  scanContent === 'adapter' && r.type === 'notebook'
                    && adapterScans.get(r.id)?.status !== 'ready';
                const isNonBackableDataset =
                  blockNonOntologyDatasets === true && r.type === 'dataset' && nonBackable.has(r.id);
                const isDisabled = r.type === 'project'
                  || (!canSelect && r.type !== 'folder')
                  || isUnreadyNotebook
                  || isNonBackableDataset;

                const row = (
                  <div
                    className={[
                      styles.fbRow,
                      isSel ? styles.fbRowSelected : '',
                      isDisabled ? styles.fbRowDisabled : '',
                    ].join(' ')}
                    onClick={() => {
                      if (isDisabled) return;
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
                    <FileTypeIcon type={r.type} metadata={r.metadata} />
                    <div className={styles.fbRowInfo}>
                      <span className={styles.fbRowName} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {r.name}
                        <OrphanIndicator orphaned={isItemOrphaned(r)} size={12} />
                        {scanContent === 'adapter' && r.type === 'notebook' && (
                          <AdapterScanBadge
                            scanning={adapterScanning.has(r.id)}
                            result={adapterScans.get(r.id)}
                          />
                        )}
                      </span>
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

                // Wrap blocked notebook rows in the app's dark-pill
                // tooltip so the user immediately sees WHY the row is
                // disabled. wrapperStyle 'block' keeps the row at
                // full width (the tooltip wrapper is inline-flex by
                // default, which would collapse the row).
                if (isUnreadyNotebook) {
                  return (
                    <Tooltip
                      key={r.id}
                      content={adapterGateTooltip(adapterScans.get(r.id), adapterScanning.has(r.id))}
                      placement="left"
                      maxWidth={300}
                      gap={10}
                      wrapperStyle={{ display: 'block' }}
                    >
                      {row}
                    </Tooltip>
                  );
                }
                if (isNonBackableDataset) {
                  return (
                    <Tooltip
                      key={r.id}
                      content={NON_BACKABLE_TOOLTIP}
                      placement="left"
                      maxWidth={300}
                      gap={10}
                      wrapperStyle={{ display: 'block' }}
                    >
                      {row}
                    </Tooltip>
                  );
                }
                return <React.Fragment key={r.id}>{row}</React.Fragment>;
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
                const isUnreadyNotebook =
                  scanContent === 'adapter' && f.type === 'notebook'
                    && adapterScans.get(f.id)?.status !== 'ready';
                const isNonBackableDataset =
                  blockNonOntologyDatasets === true && f.type === 'dataset'
                    && (nonBackable.has(f.id)
                        || (f.source_id ? nonBackable.has(f.source_id) : false)
                        || (fMeta?.datasetId ? nonBackable.has(fMeta.datasetId) : false)
                        || (fMeta?.dataset_id ? nonBackable.has(fMeta.dataset_id) : false));
                const isDisabled = (!isFolder && !canSelect) || isExcluded || isUnreadyNotebook || isNonBackableDataset;

                const row = (
                  <div
                    className={[
                      styles.fbRow,
                      isSel ? styles.fbRowSelected : '',
                      isDisabled ? styles.fbRowDisabled : '',
                    ].join(' ')}
                    onClick={() => {
                      if (isDisabled) return;
                      if (isFolder) openFolder(f);
                      else if (canSelect && !isExcluded) toggleFileSelect(f);
                    }}
                  >
                    {!isFolder && canSelect && !isExcluded && (
                      <span className={`${styles.fbCheck} ${isSel ? styles.fbCheckActive : ''}`}>
                        {isSel && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    )}
                    <FileTypeIcon type={f.type} metadata={f.metadata} />
                    <div className={styles.fbRowInfo}>
                      <span className={styles.fbRowName} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {f.display_name || f.name}
                        <OrphanIndicator orphaned={isItemOrphaned(f)} size={12} />
                        {scanContent === 'adapter' && f.type === 'notebook' && (
                          <AdapterScanBadge
                            scanning={adapterScanning.has(f.id)}
                            result={adapterScans.get(f.id)}
                          />
                        )}
                      </span>
                      <span className={styles.fbRowType}>{isExcluded ? 'Already linked' : isNonBackableDataset ? 'Not supported for object types' : typeLabel(f.type)}</span>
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

                if (isUnreadyNotebook) {
                  return (
                    <Tooltip
                      key={f.id}
                      content={adapterGateTooltip(adapterScans.get(f.id), adapterScanning.has(f.id))}
                      placement="left"
                      maxWidth={300}
                      gap={10}
                      wrapperStyle={{ display: 'block' }}
                    >
                      {row}
                    </Tooltip>
                  );
                }
                if (isNonBackableDataset) {
                  return (
                    <Tooltip
                      key={f.id}
                      content={NON_BACKABLE_TOOLTIP}
                      placement="left"
                      maxWidth={300}
                      gap={10}
                      wrapperStyle={{ display: 'block' }}
                    >
                      {row}
                    </Tooltip>
                  );
                }
                return <React.Fragment key={f.id}>{row}</React.Fragment>;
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
              disabled={disabled || selectionArray.length === 0}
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
