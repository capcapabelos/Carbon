'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Search, X, Plus, ChevronRight, ChevronDown, Loader2 } from 'lucide-react';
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

// ── Warehouse catalog tree (mirror of GET /api/dataspace/catalog) ──────
// A dataset synced/produced into the Warehouse is addressed by its coordinate
// `catalog.schema.table`; `id` IS datasets.id (the facade key). `file_id` is the
// project_files satellite — used as the canvas node id to preserve the existing
// SelectedDataset contract. Media sets arrive as `volumes` (service='media_set').
interface WhDataset {
  id: string;
  name: string;
  display_name?: string | null;
  service?: string;
  status?: string;
  row_count?: number | null;
  column_count?: number | null;
  size_bytes?: number | null;
  schema_id?: string;
  file_id?: string;
  updated_at?: string;
  created_at?: string;
  created_by?: string;
}
interface WhSchema { id: string; name: string; datasets: WhDataset[]; volumes: WhDataset[] }
interface WhCatalog { id: string; name: string; schemas: WhSchema[] }

const isVolume = (d: WhDataset) => d.service === 'media_set';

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
   *  for the modal's exclusion check. Falls back to datasets.id when the
   *  dataset has no satellite file row. */
  id: string;
  name: string;
  type: string;
  projectId: string;
  /** Warehouse coordinate `catalog.schema` this dataset lives under (shown in
   *  the About panel). Named `projectName` for backward-compat with the
   *  SelectedDataset contract; no longer a Files project. */
  projectName: string;
  sourceId?: string;
  metadata?: Record<string, any> | null;
  /** datasets.id — the Warehouse identity every building block addresses by.
   *  Populated directly from the catalog tree (a leaf IS a dataset). */
  datasetId?: string;
  /** datasets.column_count snapshot — surfaced on the canvas node label. */
  columnCount?: number;
}

interface Props {
  userId: string;
  excludeDatasetIds: string[];
  onConfirm: (datasets: SelectedDataset[]) => void;
  onClose: () => void;
}

// A highlighted leaf carries its Warehouse coordinate so the detail panels can
// render the fully-qualified name and resolve the dataset by id.
interface HighlightedLeaf { ds: WhDataset; catalog: string; schema: string }

export default function AddDataModal({ userId, excludeDatasetIds, onConfirm, onClose }: Props) {
  const [catalogs, setCatalogs] = useState<WhCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  // Expanded catalog / schema ids — the tree opens the first catalog+schema on load.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [query, setQuery] = useState('');

  const [cart, setCart] = useState<Map<string, SelectedDataset>>(new Map());
  const [highlight, setHighlight] = useState<HighlightedLeaf | null>(null);
  const [centerTab, setCenterTab] = useState<'about' | 'preview'>('about');

  interface PreviewCacheEntry {
    rows: DatasetRowItem[];
    totalRows: number;
    schema: SchemaColumn[] | null;
    record: DatasetRecord | null;
  }
  const [previewCache, setPreviewCache] = useState<Map<string, PreviewCacheEntry>>(new Map());
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');

  const excludeSet = useMemo(() => new Set(excludeDatasetIds), [excludeDatasetIds]);

  // A dataset is on the canvas if its satellite node id (file_id) OR its
  // datasets.id (how a media-set node records its backing) is excluded.
  const isExcluded = useCallback(
    (d: WhDataset) => excludeSet.has(d.file_id || d.id) || excludeSet.has(d.id),
    [excludeSet],
  );

  const cartKey = (d: WhDataset) => d.file_id || d.id;

  // ── Fetch the Warehouse catalog tree ────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
        if (!r.ok) { if (!cancelled) setCatalogs([]); return; }
        const d = await r.json();
        if (cancelled) return;
        const tree: WhCatalog[] = Array.isArray(d?.catalogs) ? d.catalogs : [];
        setCatalogs(tree);
        // Open the first catalog and its first schema so the tree isn't blank.
        const ex = new Set<string>();
        const c0 = tree[0];
        if (c0) { ex.add(c0.id); if (c0.schemas[0]) ex.add(c0.schemas[0].id); }
        setExpanded(ex);
      } catch {
        if (!cancelled) setCatalogs([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── ESC closes ──────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }, []);

  // ── Search filter over the loaded tree ──────────────────
  const q = query.trim().toLowerCase();
  const matchDs = useCallback((d: WhDataset) => !q || (d.display_name || d.name).toLowerCase().includes(q), [q]);

  // ── Cart ────────────────────────────────────────────────
  const toSelected = useCallback((d: WhDataset, catalog: string, schema: string): SelectedDataset => ({
    id: d.file_id || d.id,
    name: d.name,
    type: isVolume(d) ? 'media_set' : 'dataset',
    projectId: '',
    projectName: `${catalog}.${schema}`,
    sourceId: d.id,
    datasetId: d.id,
    columnCount: typeof d.column_count === 'number' ? d.column_count : undefined,
    metadata: null,
  }), []);

  const addToCart = useCallback((d: WhDataset, catalog: string, schema: string) => {
    if (isExcluded(d)) return;
    const sel = toSelected(d, catalog, schema);
    setCart((prev) => { if (prev.has(sel.id)) return prev; const n = new Map(prev); n.set(sel.id, sel); return n; });
  }, [isExcluded, toSelected]);

  const removeFromCart = useCallback((id: string) => {
    setCart((prev) => { if (!prev.has(id)) return prev; const n = new Map(prev); n.delete(id); return n; });
  }, []);

  // ── Add every dataset matching the current search across the tree ──
  const addAllVisible = useCallback(() => {
    for (const c of catalogs) {
      for (const s of c.schemas) {
        for (const d of [...s.datasets, ...s.volumes]) {
          if (matchDs(d) && !isExcluded(d)) addToCart(d, c.name, s.name);
        }
      }
    }
  }, [catalogs, matchDs, isExcluded, addToCart]);

  // ── Reset detail tab when the highlight changes ──
  useEffect(() => { setCenterTab('about'); setPreviewSearch(''); setPreviewError(null); }, [highlight?.ds.id]);

  // ── Fetch preview rows (+ schema) on demand, keyed by datasets.id ──
  useEffect(() => {
    if (centerTab !== 'preview' || !highlight) return;
    const datasetId = highlight.ds.id;
    if (previewCache.has(datasetId)) { setPreviewError(null); return; }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      try {
        const params = new URLSearchParams({ datasetId, rows: 'true', pageSize: '10' });
        const r = await fetch(`/api/datasets?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(t || `HTTP ${r.status}`); }
        const d = await r.json();
        if (cancelled) return;
        const record: DatasetRecord | null = d?.dataset ?? null;
        const entry: PreviewCacheEntry = {
          rows: Array.isArray(d?.rows) ? d.rows : [],
          totalRows: typeof d?.totalRows === 'number' ? d.totalRows : 0,
          schema: record?.schema ?? null,
          record,
        };
        setPreviewCache((prev) => { const n = new Map(prev); n.set(datasetId, entry); return n; });
      } catch (e: any) {
        if (!cancelled) setPreviewError(e?.message || 'Failed to load preview');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [centerTab, highlight?.ds.id, previewCache]);

  const activePreview = useMemo<PreviewCacheEntry | null>(
    () => (highlight ? previewCache.get(highlight.ds.id) ?? null : null),
    [previewCache, highlight],
  );

  const previewColumns = useMemo<SchemaColumn[]>(() => {
    const sch = activePreview?.schema ?? null;
    if (sch && sch.length > 0) return sch;
    const rows = activePreview?.rows ?? [];
    if (rows.length > 0) return Object.keys(rows[0].data).map((name) => ({ name, type: 'string', nullable: true }));
    return [];
  }, [activePreview]);

  const filteredPreviewColumns = useMemo(() => {
    const s = previewSearch.trim().toLowerCase();
    if (!s) return previewColumns;
    return previewColumns.filter((c) => c.name.toLowerCase().includes(s));
  }, [previewColumns, previewSearch]);

  const cartArray = useMemo(() => Array.from(cart.values()), [cart]);
  const hasAnyDataset = useMemo(
    () => catalogs.some((c) => c.schemas.some((s) => s.datasets.length + s.volumes.length > 0)),
    [catalogs],
  );

  // ── Leaf row (dataset / volume) ──
  const renderLeaf = (d: WhDataset, catalog: string, schema: string, depth: number) => {
    const excluded = isExcluded(d);
    const inCart = cart.has(cartKey(d));
    const isHighlight = highlight?.ds.id === d.id;
    const vol = isVolume(d);
    return (
      <div
        key={d.id}
        className={[styles.row, isHighlight ? styles.rowActive : '', excluded ? styles.rowOpaque : ''].join(' ').trim()}
        style={{ paddingLeft: 12 + depth * 16 }}
        onClick={() => { if (!excluded) setHighlight({ ds: d, catalog, schema }); }}
        role={excluded ? undefined : 'button'}
        aria-disabled={excluded || undefined}
        tabIndex={excluded ? -1 : 0}
        title={excluded ? 'Already on the canvas' : `${catalog}.${schema}.${d.name}`}
      >
        <span className={styles.rowIcon}>
          {renderIconByName(vol ? 'box' : 'th', 15, vol ? '#a371f7' : '#2D8659')}
        </span>
        <span className={styles.rowName}>{d.display_name || d.name}</span>
        {!excluded && (
          <button
            type="button"
            className={`${styles.rowAdd} ${inCart ? styles.rowAddOn : ''}`}
            aria-label={inCart ? `Remove ${d.name}` : `Add ${d.name}`}
            onClick={(e) => { e.stopPropagation(); if (inCart) removeFromCart(cartKey(d)); else addToCart(d, catalog, schema); }}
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
          <span className={styles.headerTitle}>Add data from the Warehouse</span>
          <button type="button" className={styles.headerClose} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className={styles.body}>
          {/* LEFT — Warehouse catalog tree */}
          <aside className={styles.left}>
            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tables…"
                className={styles.searchInput}
              />
            </div>

            <div className={styles.list}>
              {loading ? (
                <div className={styles.empty}>Loading Warehouse…</div>
              ) : catalogs.length === 0 ? (
                <div className={styles.empty}>No catalogs in the Warehouse.</div>
              ) : (
                catalogs.map((cat) => {
                  const catHasMatch = !!q && cat.schemas.some((s) => [...s.datasets, ...s.volumes].some(matchDs));
                  const catOpen = expanded.has(cat.id) || catHasMatch;
                  return (
                    <div key={cat.id}>
                      <div
                        className={styles.row}
                        role="button"
                        tabIndex={0}
                        onClick={() => toggle(cat.id)}
                      >
                        <span className={styles.rowIcon} style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
                          {catOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          {renderIconByName('cubes', 15, '#a0522d')}
                        </span>
                        <span className={styles.rowName}>{cat.name}</span>
                        <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', fontWeight: 600 }}>{cat.schemas.length}</span>
                      </div>

                      {catOpen && cat.schemas.map((s) => {
                        const ds = s.datasets.filter(matchDs);
                        const vols = s.volumes.filter(matchDs);
                        const scOpen = expanded.has(s.id);
                        // While searching, keep schemas with matches open.
                        const open = scOpen || (!!q && (ds.length > 0 || vols.length > 0));
                        return (
                          <div key={s.id}>
                            <div
                              className={styles.row}
                              style={{ paddingLeft: 28 }}
                              role="button"
                              tabIndex={0}
                              onClick={() => toggle(s.id)}
                            >
                              <span className={styles.rowIcon} style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
                                {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                {renderIconByName('curly-braces', 15, 'var(--ws-text-secondary)')}
                              </span>
                              <span className={styles.rowName}>{s.name}</span>
                              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', fontWeight: 600 }}>{ds.length + vols.length}</span>
                            </div>
                            {open && ds.map((d) => renderLeaf(d, cat.name, s.name, 2.5))}
                            {open && vols.map((d) => renderLeaf(d, cat.name, s.name, 2.5))}
                            {open && ds.length === 0 && vols.length === 0 && (
                              <div className={styles.empty} style={{ paddingLeft: 44 }}>{q ? 'No matches' : 'Empty'}</div>
                            )}
                          </div>
                        );
                      })}
                      {catOpen && cat.schemas.length === 0 && (
                        <div className={styles.empty} style={{ paddingLeft: 28 }}>No schemas</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <button
              type="button"
              className={styles.addAllBtn}
              onClick={addAllVisible}
              disabled={!hasAnyDataset}
            >
              <Plus size={13} />
              <span>Add all to selection</span>
            </button>
          </aside>

          {/* CENTER — detail */}
          <section className={styles.center}>
            {highlight ? (
              <div className={styles.centerInner}>
                <header className={styles.centerHeader}>
                  <span className={styles.centerHeaderIcon}>
                    <FileTypeIcon type={isVolume(highlight.ds) ? 'media_set' : 'dataset'} size={16} />
                  </span>
                  <span className={styles.centerHeaderTitle} title={`${highlight.catalog}.${highlight.schema}.${highlight.ds.name}`}>
                    {highlight.ds.display_name || highlight.ds.name}
                  </span>
                </header>

                <nav className={styles.centerTabs}>
                  <button type="button" className={`${styles.centerTab} ${centerTab === 'about' ? styles.centerTabActive : ''}`} onClick={() => setCenterTab('about')}>About</button>
                  <button type="button" className={`${styles.centerTab} ${centerTab === 'preview' ? styles.centerTabActive : ''}`} onClick={() => setCenterTab('preview')}>Preview</button>
                </nav>

                <div className={styles.centerBody}>
                  {centerTab === 'about' ? (
                    <AboutPanel leaf={highlight} record={previewCache.get(highlight.ds.id)?.record ?? null} />
                  ) : (
                    <PreviewPanel
                      datasetId={highlight.ds.id}
                      fileName={highlight.ds.display_name || highlight.ds.name}
                      record={activePreview?.record ?? null}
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
                <div className={styles.detailEmptyIcon}>{renderIconByName('th', 28, '#9ca3af')}</div>
                <div className={styles.detailEmptyText}>Select a table to view details</div>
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
                    <span className={styles.cartName} title={`${d.projectName}.${d.name}`}>{d.name}</span>
                    <button type="button" className={styles.cartRemove} onClick={() => removeFromCart(d.id)} aria-label={`Remove ${d.name}`}>
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button type="button" className={styles.confirmBtn} disabled={cartArray.length === 0} onClick={() => onConfirm(cartArray)}>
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

function AboutPanel({ leaf, record }: { leaf: HighlightedLeaf; record: DatasetRecord | null }) {
  const d = leaf.ds;
  const display = d.display_name || d.name;
  const type = isVolume(d) ? 'media_set' : 'dataset';
  const fqn = `${leaf.catalog}.${leaf.schema}.${d.name}`;
  const rows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Name', value: display },
    { label: 'Type', value: TYPE_LABEL[type] || 'Dataset' },
    { label: 'Full name', value: <span style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5 }}>{fqn}</span> },
    { label: 'Catalog', value: leaf.catalog },
    { label: 'Schema', value: leaf.schema },
    { label: 'Source', value: d.service || record?.service || '—' },
    { label: 'Rows', value: fmtNum(d.row_count) },
    { label: 'Columns', value: fmtNum(d.column_count) },
    { label: 'Size', value: fmtBytes(d.size_bytes) },
    { label: 'Status', value: <StatusPill status={d.status ?? record?.status ?? null} syncActive={!!record?.sync_active} /> },
    { label: 'Created', value: fmtDate(d.created_at) },
    { label: 'Updated', value: fmtDate(d.updated_at) },
  ];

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
  if (status === 'syncing' || syncActive) {
    return <span className={`${styles.statusPill} ${styles.statusSyncing}`}>Syncing</span>;
  }
  return <span className={`${styles.statusPill} ${styles.statusReady}`}>{status || 'Ready'}</span>;
}

// ─────────────────────────────────────────────────────── PREVIEW PANEL

function PreviewPanel({
  datasetId, fileName, record, rows, totalRows, columns, allColumnsCount, loading, error, search, onSearchChange,
}: {
  datasetId: string | null;
  fileName: string;
  record: DatasetRecord | null;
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

  const title = record?.display_name || record?.name || fileName;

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
