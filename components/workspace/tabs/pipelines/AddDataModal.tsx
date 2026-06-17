'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Search, X, Plus, ChevronRight, Loader2 } from 'lucide-react';
import { FileTypeIcon } from '../projects/FileTypeIcon';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import styles from './addDataModal.module.css';
import { renderPreviewCell } from './previewCell';

interface SchemaColumn { name: string; type: string; nullable: boolean }

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  service: string;
  status: string | null;
  row_count: number | null;
  column_count: number | null;
  size_bytes: number | null;
  last_sync_at: string | null;
  schema: SchemaColumn[] | null;
  created_at: string | null;
  updated_at: string | null;
  file_id: string;
  project_id: string;
  credential_id: string | null;
  sync_active: boolean;
}

interface DatasetRowItem {
  row_index: number;
  data: Record<string, any>;
}

// A media set / unstructured dataset is imported "as a dataset" — it has its
// own first-class, vetted kind and a backing dataset (project_files.source_id =
// datasets.id), so the canvas treats it like any data source.
const FILE_BACKED_TYPES = new Set(['media_set', 'unstructured_dataset']);
const SELECTABLE_TYPES = new Set(['dataset', ...FILE_BACKED_TYPES]);
const NAVIGABLE_TYPES = new Set(['folder', 'project']);

const TYPE_LABEL: Record<string, string> = {
  dataset: 'Dataset',
  media_set: 'Media set',
  unstructured_dataset: 'Raw dataset',
};

function fmtNum(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 10_000 ? 0 : 1) + 'k';
  return n.toLocaleString();
}

function fmtBytes(b: number | null | undefined): string {
  if (!b) return '—';
  if (b >= 1_073_741_824) return (b / 1_073_741_824).toFixed(1) + ' GB';
  if (b >= 1_048_576) return (b / 1_048_576).toFixed(1) + ' MB';
  if (b >= 1_024) return (b / 1_024).toFixed(1) + ' KB';
  return b + ' B';
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return '—'; }
}


export interface SelectedDataset {
  /** project_files.id — the satellite key. Used as the canvas node id and
   *  for the modal's exclusion check. */
  id: string;
  name: string;
  type: string;
  projectId: string;
  projectName: string;
  sourceId?: string;
  metadata?: Record<string, any> | null;
  /** datasets.id — needed by callers that want to render previews / hit
   *  /api/datasets?datasetId=X. Populated when we resolved the row against
   *  the workspace dataset cache. */
  datasetId?: string;
  /** datasets.column_count snapshot — surfaced on the canvas node label. */
  columnCount?: number;
}

interface ProjectItem { id: string; name: string; description?: string; }

interface FileItem {
  id: string;
  name: string;
  type: string;
  parent_id: string | null;
  source_id?: string | null;
  metadata?: Record<string, any> | null;
}

interface SearchResult {
  id: string;
  name: string;
  type: string;
  projectId?: string;
  parentId?: string | null;
  path?: string;
  sourceId?: string | null;
  metadata?: Record<string, any> | null;
}

interface Props {
  userId: string;
  excludeDatasetIds: string[];
  onConfirm: (datasets: SelectedDataset[]) => void;
  onClose: () => void;
}

export default function AddDataModal({ userId, excludeDatasetIds, onConfirm, onClose }: Props) {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [navProjectId, setNavProjectId] = useState<string | null>(null);
  const [navProjectName, setNavProjectName] = useState('');
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([]);

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInSearch = query.trim().length > 0;

  const [cart, setCart] = useState<Map<string, SelectedDataset>>(new Map());
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [centerTab, setCenterTab] = useState<'about' | 'preview'>('about');

  // Index by project_files.id (= datasets.file_id) — the canonical satellite
  // link. The browse list rows carry project_files.id, so this is the key
  // we always have available; it lets us resolve the DatasetRecord without
  // a per-row fetch.
  const [datasetByFileId, setDatasetByFileId] = useState<Map<string, DatasetRecord>>(new Map());
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);

  interface PreviewCacheEntry {
    rows: DatasetRowItem[];
    totalRows: number;
    schema: SchemaColumn[] | null;
  }
  const [previewCache, setPreviewCache] = useState<Map<string, PreviewCacheEntry>>(new Map());
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');

  const excludeSet = useMemo(() => new Set(excludeDatasetIds), [excludeDatasetIds]);

  // ── Data fetching ───────────────────────────────────────
  const fetchProjects = useCallback(async () => {
    if (!userId) { setProjects([]); setLoading(false); return; }
    setLoading(true);
    try {
      const r = await fetch(`/api/projects?userId=${userId}`);
      if (r.ok) { const d = await r.json(); setProjects(d.projects || []); }
      else setProjects([]);
    } catch { setProjects([]); }
    finally { setLoading(false); }
  }, [userId]);

  const fetchFiles = useCallback(async (pid: string, parentId: string | null) => {
    setLoading(true);
    try {
      let url = `/api/projects?userId=${userId}&projectId=${pid}`;
      if (parentId) url += `&parentId=${parentId}`;
      const r = await fetch(url);
      if (r.ok) { const d = await r.json(); setFiles(d.files || []); }
      else setFiles([]);
    } catch { setFiles([]); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => {
    if (isInSearch) return;
    if (!navProjectId) fetchProjects();
    else {
      const pid = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : null;
      fetchFiles(navProjectId, pid);
    }
  }, [navProjectId, folderStack, fetchProjects, fetchFiles, isInSearch]);

  // ── Search (debounced) ──────────────────────────────────
  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); setSearching(false); return; }
    setSearching(true);
    try {
      const r = await fetch(`/api/projects?userId=${userId}&scope=search&q=${encodeURIComponent(q.trim())}`);
      if (r.ok) {
        const d = await r.json();
        setSearchResults(d.results || []);
      } else setSearchResults([]);
    } catch { setSearchResults([]); }
    finally { setSearching(false); }
  }, [userId]);

  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!query.trim()) { setSearchResults([]); return; }
    searchTimerRef.current = setTimeout(() => doSearch(query), 250);
    return () => { if (searchTimerRef.current) clearTimeout(searchTimerRef.current); };
  }, [query, doSearch]);

  // ── ESC closes ──────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ── Cache datasets metadata once on mount ───────────────
  // Same source as LineageSidebar / DatasetTab. Indexed by file_id so a
  // project_files row resolves to its DatasetRecord in O(1).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/datasets?limit=500', { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        if (cancelled || !Array.isArray(d?.datasets)) return;
        const idx = new Map<string, DatasetRecord>();
        for (const ds of d.datasets as DatasetRecord[]) {
          if (ds.file_id) idx.set(ds.file_id, ds);
        }
        setDatasetByFileId(idx);
      } catch {
        // silent — About panel falls back to file-row metadata
      } finally {
        if (!cancelled) setDatasetsLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Add / remove from cart ──────────────────────────────
  const addToCart = useCallback((d: SelectedDataset) => {
    if (excludeSet.has(d.id) || (d.sourceId && excludeSet.has(d.sourceId))) return;
    setCart((prev) => {
      if (prev.has(d.id)) return prev;
      const next = new Map(prev);
      next.set(d.id, d);
      return next;
    });
  }, [excludeSet]);

  const removeFromCart = useCallback((id: string) => {
    setCart((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const isInCart = useCallback((id: string) => cart.has(id), [cart]);

  const isExcluded = useCallback((f: { id: string; sourceId?: string | null }) => {
    if (excludeSet.has(f.id)) return true;
    if (f.sourceId && excludeSet.has(f.sourceId)) return true;
    return false;
  }, [excludeSet]);

  const enrichWithDataset = useCallback((base: SelectedDataset): SelectedDataset => {
    const ds = datasetByFileId.get(base.id);
    // File-backed artifacts are intermediate-serviced, so they're absent from
    // the (intermediate-filtered) dataset cache — fall back to the backing
    // datasets.id, which the create flow stamped on BOTH project_files.source_id
    // and metadata.dataset_id (so browse and search both resolve).
    const datasetId = ds?.id ?? (FILE_BACKED_TYPES.has(base.type)
      ? (base.sourceId || (base.metadata?.dataset_id as string | undefined) || undefined)
      : undefined);
    if (!ds && !datasetId) return base;
    return {
      ...base,
      datasetId,
      columnCount: typeof ds?.column_count === 'number' ? ds.column_count : undefined,
    };
  }, [datasetByFileId]);

  const fileToSelected = useCallback((f: FileItem): SelectedDataset => enrichWithDataset({
    id: f.id,
    name: f.name,
    type: f.type,
    projectId: navProjectId || '',
    projectName: navProjectName,
    sourceId: f.source_id || undefined,
    metadata: f.metadata,
  }), [navProjectId, navProjectName, enrichWithDataset]);

  const searchResultToSelected = useCallback((r: SearchResult): SelectedDataset => enrichWithDataset({
    id: r.id,
    name: r.name,
    type: r.type,
    projectId: r.projectId || '',
    projectName: r.path?.split('/')[1] || '',
    sourceId: r.sourceId || undefined,
    metadata: r.metadata,
  }), [enrichWithDataset]);

  // ── Add all visible datasets in current view ────────────
  const addAllVisible = useCallback(() => {
    if (isInSearch) {
      for (const r of searchResults) {
        if (SELECTABLE_TYPES.has(r.type) && !isExcluded({ id: r.id, sourceId: r.sourceId }) && !cart.has(r.id)) {
          addToCart(searchResultToSelected(r));
        }
      }
      return;
    }
    if (!navProjectId) return;
    for (const f of files) {
      if (SELECTABLE_TYPES.has(f.type) && !isExcluded({ id: f.id, sourceId: f.source_id }) && !cart.has(f.id)) {
        addToCart(fileToSelected(f));
      }
    }
  }, [isInSearch, searchResults, files, navProjectId, isExcluded, cart, addToCart, fileToSelected, searchResultToSelected]);

  // ── Highlighted detail view ─────────────────────────────
  const highlightedItem = useMemo(() => {
    if (!highlightId) return null;
    const inFiles = files.find((f) => f.id === highlightId);
    if (inFiles) return { ...inFiles, projectName: navProjectName };
    const inSearch = searchResults.find((r) => r.id === highlightId);
    if (inSearch) {
      return {
        id: inSearch.id,
        name: inSearch.name,
        type: inSearch.type,
        parent_id: inSearch.parentId || null,
        source_id: inSearch.sourceId,
        metadata: inSearch.metadata,
        projectName: inSearch.path?.split('/')[1] || '',
      };
    }
    return null;
  }, [highlightId, files, searchResults, navProjectName]);

  // ── Resolve highlight → DatasetRecord via file_id index ──
  // The list rows carry project_files.id; datasets.file_id is the satellite
  // FK, so we look up that direction. (Sending project_files.id as
  // datasetId yields 404 — datasetId expects datasets.id.)
  const highlightedFileId = useMemo<string | null>(() => {
    if (!highlightedItem || !SELECTABLE_TYPES.has(highlightedItem.type)) return null;
    return highlightedItem.id;
  }, [highlightedItem]);

  const highlightedDataset = useMemo<DatasetRecord | null>(() => {
    if (!highlightedFileId) return null;
    return datasetByFileId.get(highlightedFileId) ?? null;
  }, [highlightedFileId, datasetByFileId]);

  // File-backed artifacts (media set / unstructured dataset) are absent from the
  // intermediate-filtered dataset cache — resolve them on demand by file_id (an
  // unfiltered lookup) so the About / Preview panels light up.
  useEffect(() => {
    if (!highlightedItem || !FILE_BACKED_TYPES.has(highlightedItem.type)) return;
    if (datasetByFileId.has(highlightedItem.id)) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/datasets?fileId=${encodeURIComponent(highlightedItem.id)}`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        const ds: DatasetRecord | undefined = d?.dataset;
        if (cancelled || !ds?.file_id) return;
        setDatasetByFileId((prev) => {
          if (prev.has(ds.file_id)) return prev;
          const next = new Map(prev);
          next.set(ds.file_id, ds);
          return next;
        });
      } catch { /* About falls back to file metadata */ }
    })();
    return () => { cancelled = true; };
  }, [highlightedItem, datasetByFileId]);

  // ── Reset to About when highlight changes ──
  useEffect(() => {
    setCenterTab('about');
    setPreviewSearch('');
    setPreviewError(null);
  }, [highlightId]);

  // ── Fetch preview rows when entering Preview tab ──
  // Keyed off datasets.id (NOT project_files.id) — same shape DatasetTab uses.
  useEffect(() => {
    if (centerTab !== 'preview') return;
    if (!highlightedDataset) return;
    const datasetId = highlightedDataset.id;
    if (previewCache.has(datasetId)) {
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      try {
        const params = new URLSearchParams({
          datasetId,
          rows: 'true',
          pageSize: '10',
        });
        const r = await fetch(`/api/datasets?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) {
          const text = await r.text().catch(() => '');
          throw new Error(text || `HTTP ${r.status}`);
        }
        const d = await r.json();
        if (cancelled) return;
        const ds: DatasetRecord | undefined = d?.dataset;
        if (ds?.file_id) {
          setDatasetByFileId((prev) => {
            if (prev.has(ds.file_id)) return prev;
            const next = new Map(prev);
            next.set(ds.file_id, ds);
            return next;
          });
        }
        const entry: PreviewCacheEntry = {
          rows: Array.isArray(d?.rows) ? d.rows : [],
          totalRows: typeof d?.totalRows === 'number' ? d.totalRows : 0,
          schema: ds?.schema ?? null,
        };
        setPreviewCache((prev) => {
          const next = new Map(prev);
          next.set(datasetId, entry);
          return next;
        });
      } catch (e: any) {
        if (!cancelled) setPreviewError(e?.message || 'Failed to load preview');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [centerTab, highlightedDataset, previewCache]);

  // ── Resolved preview data for the active dataset ──
  const activePreview = useMemo<PreviewCacheEntry | null>(
    () => (highlightedDataset ? previewCache.get(highlightedDataset.id) ?? null : null),
    [previewCache, highlightedDataset],
  );

  const previewColumns = useMemo<SchemaColumn[]>(() => {
    const sch = activePreview?.schema ?? highlightedDataset?.schema ?? null;
    if (sch && sch.length > 0) return sch;
    const rows = activePreview?.rows ?? [];
    if (rows.length > 0) {
      return Object.keys(rows[0].data).map((name) => ({ name, type: 'string', nullable: true }));
    }
    return [];
  }, [activePreview, highlightedDataset]);

  const filteredPreviewColumns = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    if (!q) return previewColumns;
    return previewColumns.filter((c) => c.name.toLowerCase().includes(q));
  }, [previewColumns, previewSearch]);

  // ── Render ──────────────────────────────────────────────
  const cartArray = useMemo(() => Array.from(cart.values()), [cart]);

  const breadcrumb = (
    <div className={styles.breadcrumb}>
      <button
        type="button"
        className={styles.crumbBtn}
        onClick={() => { setNavProjectId(null); setNavProjectName(''); setFolderStack([]); setQuery(''); }}
      >All</button>
      <ChevronRight size={11} className={styles.crumbSep} />
      <button
        type="button"
        className={styles.crumbBtn}
        onClick={() => { setNavProjectId(null); setNavProjectName(''); setFolderStack([]); setQuery(''); }}
      >All projects</button>
      {navProjectId && (
        <>
          <ChevronRight size={11} className={styles.crumbSep} />
          <button
            type="button"
            className={folderStack.length === 0 ? styles.crumbActive : styles.crumbBtn}
            onClick={() => setFolderStack([])}
          >{navProjectName}</button>
        </>
      )}
      {folderStack.map((f, i) => (
        <React.Fragment key={f.id}>
          <ChevronRight size={11} className={styles.crumbSep} />
          <button
            type="button"
            className={i === folderStack.length - 1 ? styles.crumbActive : styles.crumbBtn}
            onClick={() => setFolderStack((prev) => prev.slice(0, i + 1))}
          >{f.name}</button>
        </React.Fragment>
      ))}
    </div>
  );

  const renderRow = (
    item: { id: string; name: string; type: string; metadata?: any; sourceId?: string | null },
    onActivate: () => void,
  ) => {
    const isSelectableType = SELECTABLE_TYPES.has(item.type);
    const navigable = NAVIGABLE_TYPES.has(item.type);
    const supportedType = isSelectableType || navigable;
    const excluded = isSelectableType && isExcluded({ id: item.id, sourceId: item.sourceId });
    const inCart = isInCart(item.id);
    const selectable = isSelectableType && !excluded;
    const isHighlight = highlightId === item.id;
    const isOpaque = !supportedType || excluded;

    const title = !supportedType
      ? `${item.type} — not selectable here`
      : excluded
        ? 'Already on the canvas'
        : item.name;

    return (
      <div
        key={item.id}
        className={[
          styles.row,
          isHighlight ? styles.rowActive : '',
          isOpaque ? styles.rowOpaque : '',
        ].join(' ').trim()}
        onClick={() => {
          if (!supportedType || excluded) return;
          if (navigable) onActivate();
          else if (isSelectableType) setHighlightId(item.id);
        }}
        role={supportedType && !excluded ? 'button' : undefined}
        aria-disabled={isOpaque || undefined}
        tabIndex={supportedType && !excluded ? 0 : -1}
        title={title}
      >
        <span className={styles.rowIcon}>
          <FileTypeIcon type={item.type} metadata={item.metadata} size={16} />
        </span>
        <span className={styles.rowName}>{item.name}</span>
        {selectable && (
          <button
            type="button"
            className={`${styles.rowAdd} ${inCart ? styles.rowAddOn : ''}`}
            aria-label={inCart ? `Remove ${item.name} from selection` : `Add ${item.name} to selection`}
            onClick={(e) => {
              e.stopPropagation();
              if (inCart) removeFromCart(item.id);
              else if (isInSearch) {
                const r = searchResults.find((x) => x.id === item.id);
                if (r) addToCart(searchResultToSelected(r));
              } else {
                const f = files.find((x) => x.id === item.id);
                if (f) addToCart(fileToSelected(f));
              }
            }}
          >
            <Plus size={14} />
          </button>
        )}
      </div>
    );
  };

  const modal = (
    <div className={styles.backdrop} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.shell} role="dialog" aria-label="Add data">
        <header className={styles.header}>
          <Download size={16} className={styles.headerIcon} />
          <span className={styles.headerTitle}>Add data</span>
          <button type="button" className={styles.headerClose} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className={styles.body}>
          {/* LEFT — file browser */}
          <aside className={styles.left}>
            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search all files"
                className={styles.searchInput}
              />
            </div>

            {breadcrumb}

            <div className={styles.list}>
              {isInSearch ? (
                searching ? (
                  <div className={styles.empty}>Searching…</div>
                ) : searchResults.length === 0 ? (
                  <div className={styles.empty}>No results for &ldquo;{query}&rdquo;</div>
                ) : (
                  searchResults.map((r) => renderRow(
                    { id: r.id, name: r.name, type: r.type, metadata: r.metadata, sourceId: r.sourceId },
                    () => {
                      if (r.type === 'project') {
                        setNavProjectId(r.id);
                        setNavProjectName(r.name);
                        setFolderStack([]);
                        setQuery('');
                      }
                    },
                  ))
                )
              ) : !navProjectId ? (
                loading ? (
                  <div className={styles.empty}>Loading…</div>
                ) : projects.length === 0 ? (
                  <div className={styles.empty}>No projects.</div>
                ) : projects.map((p) => (
                  <div
                    key={p.id}
                    className={styles.row}
                    role="button"
                    tabIndex={0}
                    onClick={() => { setNavProjectId(p.id); setNavProjectName(p.name); setFolderStack([]); }}
                  >
                    <span className={styles.rowIcon}>
                      {renderIconByName('projects', 16, '#E8A838')}
                    </span>
                    <span className={styles.rowName}>{p.name}</span>
                    <ChevronRight size={12} className={styles.rowChevron} />
                  </div>
                ))
              ) : (
                loading ? (
                  <div className={styles.empty}>Loading…</div>
                ) : files.length === 0 ? (
                  <div className={styles.empty}>This folder is empty.</div>
                ) : files.map((f) => renderRow(
                  { id: f.id, name: f.name, type: f.type, metadata: f.metadata, sourceId: f.source_id },
                  () => {
                    if (f.type === 'folder') {
                      setFolderStack((prev) => [...prev, { id: f.id, name: f.name }]);
                    }
                  },
                ))
              )}
            </div>

            <button
              type="button"
              className={styles.addAllBtn}
              onClick={addAllVisible}
              disabled={!navProjectId && !isInSearch}
            >
              <Plus size={13} />
              <span>Add all to selection</span>
            </button>
          </aside>

          {/* CENTER — detail */}
          <section className={styles.center}>
            {highlightedItem && SELECTABLE_TYPES.has(highlightedItem.type) ? (
              <div className={styles.centerInner}>
                <header className={styles.centerHeader}>
                  <span className={styles.centerHeaderIcon}>
                    <FileTypeIcon type={highlightedItem.type} metadata={highlightedItem.metadata} size={16} />
                  </span>
                  <span className={styles.centerHeaderTitle} title={highlightedItem.name}>
                    {highlightedItem.name}
                  </span>
                </header>

                <nav className={styles.centerTabs}>
                  <button
                    type="button"
                    className={`${styles.centerTab} ${centerTab === 'about' ? styles.centerTabActive : ''}`}
                    onClick={() => setCenterTab('about')}
                  >About</button>
                  <button
                    type="button"
                    className={`${styles.centerTab} ${centerTab === 'preview' ? styles.centerTabActive : ''}`}
                    onClick={() => setCenterTab('preview')}
                  >Preview</button>
                </nav>

                <div className={styles.centerBody}>
                  {centerTab === 'about' ? (
                    <AboutPanel
                      file={highlightedItem}
                      dataset={highlightedDataset}
                      datasetsLoaded={datasetsLoaded}
                    />
                  ) : (
                    <PreviewPanel
                      dataset={highlightedDataset}
                      datasetId={highlightedDataset?.id ?? null}
                      fileName={highlightedItem.name}
                      rows={activePreview?.rows ?? []}
                      totalRows={activePreview?.totalRows ?? 0}
                      columns={filteredPreviewColumns}
                      allColumnsCount={previewColumns.length}
                      loading={previewLoading}
                      error={previewError}
                      search={previewSearch}
                      onSearchChange={setPreviewSearch}
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className={styles.detailEmpty}>
                <div className={styles.detailEmptyIcon}>
                  {renderIconByName('th', 28, '#9ca3af')}
                </div>
                <div className={styles.detailEmptyText}>Select an item to view details</div>
              </div>
            )}
          </section>

          {/* RIGHT — cart */}
          <aside className={styles.right}>
            <div className={styles.cartHeader}>Datasets to add ({cartArray.length})</div>
            {cartArray.length === 0 ? (
              <div className={styles.cartEmpty}>No datasets selected</div>
            ) : (
              <div className={styles.cartList}>
                {cartArray.map((d) => (
                  <div key={d.id} className={styles.cartItem}>
                    <span className={styles.cartIcon}>
                      <FileTypeIcon type={d.type} metadata={d.metadata} size={14} />
                    </span>
                    <span className={styles.cartName} title={d.name}>{d.name}</span>
                    <button
                      type="button"
                      className={styles.cartRemove}
                      onClick={() => removeFromCart(d.id)}
                      aria-label={`Remove ${d.name}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className={styles.confirmBtn}
              disabled={cartArray.length === 0}
              onClick={() => onConfirm(cartArray)}
            >
              <Download size={13} />
              <span>Add data</span>
            </button>
          </aside>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modal, document.body);
}

// ─────────────────────────────────────────────────────── ABOUT PANEL

function AboutPanel({
  file, dataset, datasetsLoaded,
}: {
  file: { name: string; type: string; projectName?: string; metadata?: any };
  dataset: DatasetRecord | null;
  datasetsLoaded: boolean;
}) {
  if (!datasetsLoaded) {
    return (
      <div className={styles.aboutLoading}>
        <Loader2 size={14} className={styles.spinner} />
        <span>Loading metadata…</span>
      </div>
    );
  }

  const display = dataset?.display_name || dataset?.name || file.name;
  const rows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Name', value: display },
    { label: 'Type', value: TYPE_LABEL[file.type] || 'Dataset' },
    { label: 'Project', value: file.projectName || '—' },
  ];

  if (dataset) {
    rows.push(
      { label: 'Source', value: dataset.service || '—' },
      { label: 'Rows', value: fmtNum(dataset.row_count) },
      { label: 'Columns', value: fmtNum(dataset.column_count) },
      { label: 'Size', value: fmtBytes(dataset.size_bytes) },
      { label: 'Status', value: <StatusPill status={dataset.status} syncActive={dataset.sync_active} /> },
      { label: 'Created', value: fmtDate(dataset.created_at) },
      { label: 'Last sync', value: fmtDate(dataset.last_sync_at) },
    );
  } else {
    rows.push({ label: 'Metadata', value: 'Not available — dataset not in workspace cache.' });
  }

  return (
    <dl className={styles.aboutGrid}>
      {rows.map((r, i) => (
        <React.Fragment key={i}>
          <dt className={styles.aboutLabel}>{r.label}</dt>
          <dd className={styles.aboutValue}>{r.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function StatusPill({ status, syncActive }: { status: string | null; syncActive: boolean }) {
  if (status === 'orphaned') {
    return <span className={`${styles.statusPill} ${styles.statusOrphan}`}>Orphaned</span>;
  }
  if (status === 'syncing' || syncActive) {
    return <span className={`${styles.statusPill} ${styles.statusSyncing}`}>Syncing</span>;
  }
  return <span className={`${styles.statusPill} ${styles.statusReady}`}>{status || 'Ready'}</span>;
}

// ─────────────────────────────────────────────────────── PREVIEW PANEL

function PreviewPanel({
  dataset, datasetId, fileName, rows, totalRows, columns, allColumnsCount, loading, error, search, onSearchChange,
}: {
  dataset: DatasetRecord | null;
  datasetId: string | null;
  fileName: string;
  rows: DatasetRowItem[];
  totalRows: number;
  columns: SchemaColumn[];
  allColumnsCount: number;
  loading: boolean;
  error: string | null;
  search: string;
  onSearchChange: (v: string) => void;
}) {
  if (loading) {
    return (
      <div className={styles.aboutLoading}>
        <Loader2 size={14} className={styles.spinner} />
        <span>Loading preview…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.previewEmpty}>
        <div className={styles.detailEmptyIcon}>{renderIconByName('warning-sign', 28, '#dc2626')}</div>
        <div className={styles.detailEmptyText}>Couldn’t load preview.</div>
        <div className={styles.previewErrorMsg}>{error}</div>
      </div>
    );
  }

  if (!datasetId) {
    return (
      <div className={styles.previewEmpty}>
        <div className={styles.detailEmptyIcon}>{renderIconByName('th', 28, '#9ca3af')}</div>
        <div className={styles.detailEmptyText}>Select a dataset to preview.</div>
      </div>
    );
  }

  const title = dataset?.display_name || dataset?.name || fileName;

  return (
    <div className={styles.previewWrap}>
      <div className={styles.previewToolbar}>
        <span className={styles.previewToolbarItem}>
          <FileTypeIcon type="dataset" size={13} />
          <span className={styles.previewToolbarLabel} title={title}>{title}</span>
        </span>
        <span className={styles.previewToolbarSep} />
        <span className={styles.previewToolbarMeta}>
          Showing {rows.length} {rows.length === 1 ? 'row' : 'rows'}
          {totalRows > rows.length ? ` of ${fmtNum(totalRows)}` : ''}
        </span>
        <span className={styles.previewToolbarSep} />
        <span className={styles.previewToolbarMeta}>{allColumnsCount} columns</span>
        <div className={styles.previewSearchWrap}>
          <Search size={12} className={styles.previewSearchIcon} />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search columns…"
            className={styles.previewSearchInput}
          />
        </div>
      </div>

      <div className={styles.previewTableOuter}>
        {columns.length === 0 ? (
          <div className={styles.previewEmpty}>
            <div className={styles.detailEmptyIcon}>{renderIconByName('th', 28, '#9ca3af')}</div>
            <div className={styles.detailEmptyText}>
              {allColumnsCount === 0 ? 'This dataset has no schema yet.' : `No columns match “${search}”.`}
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div className={styles.previewEmpty}>
            <div className={styles.detailEmptyIcon}>{renderIconByName('th', 28, '#9ca3af')}</div>
            <div className={styles.detailEmptyText}>This dataset has no rows yet.</div>
          </div>
        ) : (
          <div className={styles.previewTableInner}>
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th className={styles.previewThNum}>#</th>
                  {columns.map((col) => (
                    <th key={col.name} className={styles.previewTh}>
                      <span className={styles.previewThInner}>
                        <span className={styles.previewThName}>{col.name}</span>
                        <TypeBadge type={col.type} />
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr key={row.row_index ?? idx} className={idx % 2 === 1 ? styles.previewTrStripe : ''}>
                    <td className={styles.previewTdNum}>{(row.row_index ?? idx) + 1}</td>
                    {columns.map((col) => (
                      <td key={col.name} className={styles.previewTd}>
                        {renderPreviewCell(row.data[col.name])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
