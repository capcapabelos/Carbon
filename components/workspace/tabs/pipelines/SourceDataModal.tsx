'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Download, Loader2, Search, X } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import type { SelectedDataset } from './AddDataModal';
import styles from './sourceDataModal.module.css';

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
  schema: SchemaColumn[] | null;
  created_at: string | null;
  updated_at: string | null;
  last_sync_at: string | null;
  sync_active: boolean;
  file_id: string;
  project_id: string;
  credential_id: string | null;
}

interface DatasetRowItem {
  row_index: number;
  data: Record<string, any>;
}

interface Props {
  /** Filter datasets by this credential. When null the picker opens with
   *  zero items in every section — the source has never been wired up. */
  credentialId: string | null;
  /** Used in the empty-state copy. */
  integrationName: string;
  /** Project_files.id values that are already on the canvas. Items in this
   *  set still appear in the list but lose the `+` button and are dimmed. */
  excludeFileIds: string[];
  onConfirm: (datasets: SelectedDataset[]) => void;
  onClose: () => void;
}

type SectionId = 'datasets' | 'mediasets' | 'virtual_tables';

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'datasets',       label: 'Datasets' },
  { id: 'mediasets',      label: 'Mediasets' },
  { id: 'virtual_tables', label: 'Virtual tables' },
];

interface PreviewCacheEntry {
  rows: DatasetRowItem[];
  totalRows: number;
  schema: SchemaColumn[] | null;
}

// ── Formatting helpers ────────────────────────────────────────────────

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

function renderCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// ─────────────────────────────────────────────────────────────────────

export default function SourceDataModal({
  credentialId, integrationName, excludeFileIds, onConfirm, onClose,
}: Props) {
  const [search, setSearch] = useState('');
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [cart, setCart] = useState<Map<string, DatasetRecord>>(new Map());
  const [openSections, setOpenSections] = useState<Set<SectionId>>(new Set(['datasets']));

  // ── Center column tabs (same shape as AddDataModal's About/Preview) ──
  const [centerTab, setCenterTab] = useState<'about' | 'preview'>('about');
  const [previewCache, setPreviewCache] = useState<Map<string, PreviewCacheEntry>>(new Map());
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');

  const excludeSet = useMemo(() => new Set(excludeFileIds), [excludeFileIds]);

  // Fetch datasets associated with this credential. Skip if no credential.
  useEffect(() => {
    if (!credentialId) {
      setDatasets([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/datasets?limit=500&credentialId=${encodeURIComponent(credentialId)}`, { cache: 'no-store' });
        if (!r.ok) {
          if (!cancelled) setDatasets([]);
          return;
        }
        const d = await r.json();
        if (cancelled) return;
        setDatasets(Array.isArray(d?.datasets) ? d.datasets : []);
      } catch {
        if (!cancelled) setDatasets([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [credentialId]);

  // ESC closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleBackdropDown = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  };

  // ── Sections ────────────────────────────────────────────────────────
  const filteredDatasets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return datasets;
    return datasets.filter((d) =>
      (d.display_name || d.name).toLowerCase().includes(q),
    );
  }, [datasets, search]);

  const sectionItems: Record<SectionId, DatasetRecord[]> = useMemo(() => ({
    datasets:       filteredDatasets,
    mediasets:      [],
    virtual_tables: [],
  }), [filteredDatasets]);

  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ── Cart ────────────────────────────────────────────────────────────
  const isInCart = (fileId: string) => cart.has(fileId);
  const isExcluded = (d: DatasetRecord) => excludeSet.has(d.file_id);

  const addToCart = useCallback((d: DatasetRecord) => {
    if (isExcluded(d)) return;
    setCart((prev) => {
      if (prev.has(d.file_id)) return prev;
      const next = new Map(prev);
      next.set(d.file_id, d);
      return next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excludeSet]);

  const removeFromCart = useCallback((fileId: string) => {
    setCart((prev) => {
      if (!prev.has(fileId)) return prev;
      const next = new Map(prev);
      next.delete(fileId);
      return next;
    });
  }, []);

  const cartArray = useMemo(() => Array.from(cart.values()), [cart]);

  const highlighted = useMemo(
    () => (highlightId ? datasets.find((d) => d.file_id === highlightId) ?? null : null),
    [datasets, highlightId],
  );

  // ── Reset center state when highlight changes ──────────────────────
  useEffect(() => {
    setCenterTab('about');
    setPreviewSearch('');
    setPreviewError(null);
  }, [highlightId]);

  // ── Lazy fetch preview rows on tab switch ──────────────────────────
  useEffect(() => {
    if (centerTab !== 'preview') return;
    if (!highlighted) return;
    if (previewCache.has(highlighted.id)) {
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      try {
        const params = new URLSearchParams({
          datasetId: highlighted.id,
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
        const entry: PreviewCacheEntry = {
          rows: Array.isArray(d?.rows) ? d.rows : [],
          totalRows: typeof d?.totalRows === 'number' ? d.totalRows : 0,
          schema: ds?.schema ?? null,
        };
        setPreviewCache((prev) => {
          const next = new Map(prev);
          next.set(highlighted.id, entry);
          return next;
        });
      } catch (e: any) {
        if (!cancelled) setPreviewError(e?.message || 'Failed to load preview');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [centerTab, highlighted, previewCache]);

  const activePreview = useMemo<PreviewCacheEntry | null>(
    () => (highlighted ? previewCache.get(highlighted.id) ?? null : null),
    [previewCache, highlighted],
  );

  const previewColumns = useMemo<SchemaColumn[]>(() => {
    const sch = activePreview?.schema ?? highlighted?.schema ?? null;
    if (sch && sch.length > 0) return sch;
    const rows = activePreview?.rows ?? [];
    if (rows.length > 0) {
      return Object.keys(rows[0].data).map((name) => ({ name, type: 'string', nullable: true }));
    }
    return [];
  }, [activePreview, highlighted]);

  const filteredPreviewColumns = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    if (!q) return previewColumns;
    return previewColumns.filter((c) => c.name.toLowerCase().includes(q));
  }, [previewColumns, previewSearch]);

  // ── Confirm ─────────────────────────────────────────────────────────
  const handleConfirm = () => {
    if (cartArray.length === 0) return;
    const selected: SelectedDataset[] = cartArray.map((d) => ({
      id: d.file_id,
      name: d.display_name || d.name,
      type: 'dataset',
      projectId: d.project_id,
      projectName: '',
      sourceId: d.id,
      metadata: null,
      datasetId: d.id,
      columnCount: typeof d.column_count === 'number' ? d.column_count : undefined,
    }));
    onConfirm(selected);
    onClose();
  };

  // ── Render ──────────────────────────────────────────────────────────
  const datasetRow = (d: DatasetRecord) => {
    const excluded = isExcluded(d);
    const inCart = isInCart(d.file_id);
    const isHighlight = highlightId === d.file_id;
    const display = d.display_name || d.name;
    return (
      <div
        key={d.file_id}
        className={[
          styles.row,
          isHighlight ? styles.rowActive : '',
          excluded ? styles.rowOpaque : '',
        ].filter(Boolean).join(' ')}
        role={excluded ? undefined : 'button'}
        tabIndex={excluded ? -1 : 0}
        title={excluded ? 'Already on the canvas' : display}
        onClick={() => { if (!excluded) setHighlightId(d.file_id); }}
      >
        <span className={styles.rowIcon}>{renderDatasetIcon(14)}</span>
        <span className={styles.rowName}>{display}</span>
        {!excluded && (
          <button
            type="button"
            className={`${styles.rowAdd} ${inCart ? styles.rowAddOn : ''}`}
            aria-label={inCart ? `Remove ${display}` : `Add ${display}`}
            onClick={(e) => {
              e.stopPropagation();
              if (inCart) removeFromCart(d.file_id);
              else addToCart(d);
            }}
          >
            <span className={styles.rowAddIcon}>+</span>
          </button>
        )}
      </div>
    );
  };

  const modal = (
    <div className={styles.backdrop} onMouseDown={handleBackdropDown}>
      <div className={styles.shell} role="dialog" aria-label="Add data">
        <header className={styles.header}>
          <Download size={16} className={styles.headerIcon} />
          <span className={styles.headerTitle}>Add data</span>
          <button type="button" className={styles.headerClose} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className={styles.body}>
          {/* LEFT — search + sections */}
          <aside className={styles.left}>
            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search for data…"
                className={styles.searchInput}
              />
            </div>

            <div className={styles.list}>
              {SECTIONS.map((section) => {
                const items = sectionItems[section.id];
                const isOpen = openSections.has(section.id);
                const count = items.length;
                return (
                  <div key={section.id} className={styles.section}>
                    <button
                      type="button"
                      className={styles.sectionHeader}
                      onClick={() => toggleSection(section.id)}
                      aria-expanded={isOpen}
                    >
                      <span className={styles.sectionLabel}>
                        {section.label}
                        <span className={styles.sectionCount}>{count}</span>
                      </span>
                      <ChevronRight
                        size={14}
                        className={`${styles.sectionChevron} ${isOpen ? styles.sectionChevronOpen : ''}`}
                      />
                    </button>
                    {isOpen && (
                      <div className={styles.sectionItems}>
                        {section.id === 'datasets' ? (
                          loading ? (
                            <div className={styles.empty}>Loading…</div>
                          ) : items.length === 0 ? (
                            <div className={styles.empty}>
                              {search ? `No matches for “${search}”` : 'No datasets yet'}
                            </div>
                          ) : (
                            items.map(datasetRow)
                          )
                        ) : (
                          <div className={styles.empty}>None yet</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* CENTER — header + tabs (About / Preview) + body */}
          <section className={styles.center}>
            {highlighted ? (
              <div className={styles.centerInner}>
                <header className={styles.centerHeader}>
                  <span className={styles.centerHeaderIcon}>{renderDatasetIcon(16)}</span>
                  <span className={styles.centerHeaderTitle} title={highlighted.display_name || highlighted.name}>
                    {highlighted.display_name || highlighted.name}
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
                    <AboutPanel dataset={highlighted} integrationName={integrationName} />
                  ) : (
                    <PreviewPanel
                      dataset={highlighted}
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
                <div className={styles.detailEmptyText}>Select a dataset to view details</div>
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
                  <div key={d.file_id} className={styles.cartItem}>
                    <span className={styles.cartIcon}>{renderDatasetIcon(13)}</span>
                    <span className={styles.cartName} title={d.display_name || d.name}>
                      {d.display_name || d.name}
                    </span>
                    <button
                      type="button"
                      className={styles.cartRemove}
                      onClick={() => removeFromCart(d.file_id)}
                      aria-label="Remove"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className={`${styles.confirmBtn} ${cartArray.length === 0 ? styles.confirmBtnDisabled : ''}`}
              disabled={cartArray.length === 0}
              onClick={handleConfirm}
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

// ─────────────────────────────────────────────────── ABOUT PANEL

function AboutPanel({
  dataset, integrationName,
}: {
  dataset: DatasetRecord;
  integrationName: string;
}) {
  const display = dataset.display_name || dataset.name;
  const rows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Name', value: display },
    { label: 'Type', value: 'Dataset' },
    { label: 'Source', value: integrationName || dataset.service || '—' },
    { label: 'Rows', value: fmtNum(dataset.row_count) },
    { label: 'Columns', value: fmtNum(dataset.column_count) },
    { label: 'Size', value: fmtBytes(dataset.size_bytes) },
    { label: 'Status', value: <StatusPill status={dataset.status} syncActive={dataset.sync_active} /> },
    { label: 'Created', value: fmtDate(dataset.created_at) },
    { label: 'Last sync', value: fmtDate(dataset.last_sync_at) },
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
  if (status === 'orphaned') {
    return <span className={`${styles.statusPill} ${styles.statusOrphan}`}>Orphaned</span>;
  }
  if (status === 'syncing' || syncActive) {
    return <span className={`${styles.statusPill} ${styles.statusSyncing}`}>Syncing</span>;
  }
  return <span className={`${styles.statusPill} ${styles.statusReady}`}>{status || 'Ready'}</span>;
}

// ─────────────────────────────────────────────────── PREVIEW PANEL

function PreviewPanel({
  dataset, rows, totalRows, columns, allColumnsCount, loading, error, search, onSearchChange,
}: {
  dataset: DatasetRecord;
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

  const title = dataset.display_name || dataset.name;

  return (
    <div className={styles.previewWrap}>
      <div className={styles.previewToolbar}>
        <span className={styles.previewToolbarItem}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>{renderDatasetIcon(13)}</span>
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
                        {renderCell(row.data[col.name])}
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
