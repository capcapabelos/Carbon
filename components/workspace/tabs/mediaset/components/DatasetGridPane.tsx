// components/workspace/tabs/mediaset/components/DatasetGridPane.tsx
// Replaces the legacy `UnstructuredRightPane` — same tabular grid for a
// dataset / unstructured-dataset kind: keyset pagination, column pin/sort/
// expand, a column finder that can isolate a single column, cell right-
// click (include/exclude filter, copy, view content) driving a slide-out
// inspector. All interaction logic is preserved 1:1 from the legacy
// component (no Carbon or repo precedent exists for pin/finder/inspector —
// see the migration plan) — only the rendering moved to Carbon tokens.
// The grid body stays a plain semantic <table> (not Carbon's `DataTable`
// wrapper): DataTable's stateful render-prop model assumes a fixed
// header/row list, not columns that reorder on pin or vanish on isolate —
// same reasoning already used for Warehouse's ColumnsTable.tsx / plain
// sample-data tables.
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Button, Search, DataTableSkeleton, ActionableNotification } from '@carbon/react';
import { Filter, Pin } from '@carbon/icons-react';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import { PK_GOLD } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import GridPager from './GridPager';
import CellInspectorPanel from './CellInspectorPanel';
import ColumnContextMenu, { type ColumnMenuAction } from '../ColumnContextMenu';
import CellContextMenu from '../CellContextMenu';
import { formatBytes, type ManifestItem } from '../shared';
import styles from '../dataAssetView.module.css';

export interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

export interface GridViewState {
  pinned?: string[];
  sort?: { column: string; dir: 'asc' | 'desc' } | null;
  widths?: Record<string, number>;
  filters?: Array<{ column: string; value: string; mode: 'include' | 'exclude' }>;
}

const GRID_COL_W = 220;
const GRID_COL_W_EXPANDED = Math.round(GRID_COL_W * 2);

function sortKindFor(type?: string): 'number' | 'datetime' | 'boolean' | 'string' {
  const t = (type ?? '').trim().toLowerCase();
  if (/^(short|integer|int|long|bigint|float|double|decimal|numeric|number|real)$/.test(t)) return 'number';
  if (/^(date|timestamp|timestamptz|datetime|time)$/.test(t)) return 'datetime';
  if (/^(bool|boolean)$/.test(t)) return 'boolean';
  return 'string';
}

const BOOL_TRUE = new Set(['true', '1', 'yes', 't']);
const boolRank = (v: unknown) => (BOOL_TRUE.has(String(v).trim().toLowerCase()) ? 1 : 0);
const isBlank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '');

function makeColumnComparator(column: string, type: string | undefined, dir: 'asc' | 'desc') {
  const kind = sortKindFor(type);
  const sign = dir === 'asc' ? 1 : -1;
  return (a: Record<string, any>, b: Record<string, any>) => {
    const av = a[column], bv = b[column];
    const ae = isBlank(av), be = isBlank(bv);
    if (ae || be) return ae && be ? 0 : ae ? 1 : -1;
    let cmp: number;
    switch (kind) {
      case 'number': {
        const na = Number(av), nb = Number(bv);
        cmp = Number.isNaN(na) || Number.isNaN(nb)
          ? String(av).localeCompare(String(bv), undefined, { numeric: true })
          : na - nb;
        break;
      }
      case 'datetime': {
        const ta = Date.parse(String(av)), tb = Date.parse(String(bv));
        cmp = Number.isNaN(ta) || Number.isNaN(tb)
          ? String(av).localeCompare(String(bv))
          : ta - tb;
        break;
      }
      case 'boolean':
        cmp = boolRank(av) - boolRank(bv);
        break;
      default:
        cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
    }
    return sign * cmp;
  };
}

interface DatasetGridPaneProps {
  name: string;
  icon: string;
  iconColor: string;
  items: ManifestItem[];
  loading: boolean;
  error: string | null;
  datasetId: string | null;
  schemaApplied: boolean;
  autoApplying: boolean;
  schema: SchemaColumn[];
  rawRows: Record<string, any>[];
  onImport: () => void;
  onApplySchema: () => void;
  onPreview: (index: number) => void;
  initialView: GridViewState | null;
  viewReady: boolean;
  onSaveView: (view: GridViewState) => void;
  page: number;
  pageSize: number;
  totalRows: number;
  hasMore: boolean;
  loadingRows: boolean;
  onPageChange: (page: number) => void;
}

export default function DatasetGridPane({
  name, icon, iconColor, items, loading, error, datasetId, schemaApplied, autoApplying, schema, rawRows,
  onImport, onApplySchema, onPreview, initialView, viewReady, onSaveView,
  page, pageSize, totalRows, hasMore, loadingRows, onPageChange,
}: DatasetGridPaneProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const frozen = schemaApplied || autoApplying;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const paginated = totalPages > 1 || hasMore || page > 0;
  const prevDisabled = page === 0 || loadingRows;
  const nextDisabled = (!hasMore && page >= totalPages - 1) || loadingRows;

  const [cellMenu, setCellMenu] = useState<{ x: number; y: number; column: string; value: any; row: number } | null>(null);
  const [cellFilters, setCellFilters] = useState<Array<{ column: string; value: string; mode: 'include' | 'exclude' }>>([]);
  const [cellContent, setCellContent] = useState<{ column: string; value: any; row: number } | null>(null);
  const [cellPane, setCellPane] = useState<{ column: string; value: any; row: number } | null>(null);
  const [cellPaneOpen, setCellPaneOpen] = useState(false);
  useEffect(() => {
    if (cellContent) {
      setCellPane(cellContent);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setCellPaneOpen(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setCellPaneOpen(false);
    const tm = setTimeout(() => setCellPane(null), 300);
    return () => clearTimeout(tm);
  }, [cellContent]);

  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number; column: string } | null>(null);
  const [columnSort, setColumnSort] = useState<{ column: string; dir: 'asc' | 'desc' } | null>(null);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [pinnedColumns, setPinnedColumns] = useState<string[]>([]);
  const [columnSearch, setColumnSearch] = useState('');
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [isolatedColumn, setIsolatedColumn] = useState<string | null>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const colDropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (colDropRef.current?.contains(t) || searchWrapRef.current?.contains(t)) return;
      setColMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setColMenuOpen(false); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey); };
  }, [colMenuOpen]);

  const isolateColumn = (col: string) => {
    setIsolatedColumn(col);
    setColumnSearch(col);
    setColMenuOpen(false);
  };
  const clearColumnSearch = () => {
    setColumnSearch('');
    setIsolatedColumn(null);
  };

  const orderedSchema = useMemo(() => {
    if (!pinnedColumns.length) return schema;
    const pinnedSet = new Set(pinnedColumns);
    const pinned = pinnedColumns.map((n) => schema.find((c) => c.name === n)).filter(Boolean) as SchemaColumn[];
    return [...pinned, ...schema.filter((c) => !pinnedSet.has(c.name))];
  }, [schema, pinnedColumns]);

  const visibleSchema = useMemo(() => {
    const q = columnSearch.trim().toLowerCase();
    return q ? orderedSchema.filter((c) => c.name.toLowerCase().includes(q)) : orderedSchema;
  }, [orderedSchema, columnSearch]);

  const renderSchema = useMemo(() => {
    if (!isolatedColumn) return orderedSchema;
    const only = orderedSchema.filter((c) => c.name === isolatedColumn);
    return only.length ? only : orderedSchema;
  }, [orderedSchema, isolatedColumn]);

  const hydratedRef = useRef(false);
  const savedSnapRef = useRef('');
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (hydratedRef.current || !viewReady) return;
    hydratedRef.current = true;
    const v = initialView ?? {};
    if (Array.isArray(v.pinned)) setPinnedColumns(v.pinned.filter((c) => typeof c === 'string'));
    if (v.sort && typeof v.sort.column === 'string') setColumnSort(v.sort);
    if (v.widths && typeof v.widths === 'object') setColumnWidths(v.widths);
    if (Array.isArray(v.filters)) setCellFilters(v.filters);
    savedSnapRef.current = JSON.stringify({
      pinned: Array.isArray(v.pinned) ? v.pinned.filter((c) => typeof c === 'string') : [],
      sort: v.sort && typeof v.sort.column === 'string' ? v.sort : null,
      widths: v.widths && typeof v.widths === 'object' ? v.widths : {},
      filters: Array.isArray(v.filters) ? v.filters : [],
    });
    setHydrated(true);
  }, [viewReady, initialView]);

  useEffect(() => {
    if (!hydrated) return;
    const view = { pinned: pinnedColumns, sort: columnSort, widths: columnWidths, filters: cellFilters };
    const snap = JSON.stringify(view);
    if (snap === savedSnapRef.current) return;
    const t = setTimeout(() => { savedSnapRef.current = snap; onSaveView(view); }, 500);
    return () => clearTimeout(t);
  }, [hydrated, pinnedColumns, columnSort, columnWidths, cellFilters, onSaveView]);

  const displayedRows = useMemo(() => {
    let rows = cellFilters.length
      ? rawRows.filter((row) => cellFilters.every((f) => {
          const v = row[f.column] == null ? '' : String(row[f.column]);
          return f.mode === 'include' ? v === f.value : v !== f.value;
        }))
      : rawRows;
    if (columnSort) {
      const col = schema.find((c) => c.name === columnSort.column);
      rows = [...rows].sort(makeColumnComparator(columnSort.column, col?.type, columnSort.dir));
    }
    return rows;
  }, [rawRows, cellFilters, columnSort, schema]);

  const colW = (n: string) => columnWidths[n] ?? GRID_COL_W;

  const addFilter = (column: string, value: any, mode: 'include' | 'exclude') => {
    const v = value == null ? '' : String(value);
    setCellFilters((prev) => {
      if (mode === 'include') return [...prev.filter((f) => f.column !== column), { column, value: v, mode }];
      return prev.some((f) => f.column === column && f.mode === 'exclude' && f.value === v) ? prev : [...prev, { column, value: v, mode }];
    });
  };
  const copyCell = (value: any) => { try { navigator.clipboard?.writeText(value == null ? '' : String(value)); } catch { /* noop */ } };

  const pinMatchingColumns = () => {
    const names = visibleSchema.map((c) => c.name);
    if (!names.length) return;
    setPinnedColumns((prev) => [...prev, ...names.filter((n) => !prev.includes(n))]);
    setIsolatedColumn(null);
    setColumnSearch('');
    setColMenuOpen(false);
    toast.success(names.length === 1 ? 'Pinned 1 column' : `Pinned ${names.length} columns`);
  };

  const handleColumnAction = (action: ColumnMenuAction, column: string) => {
    switch (action) {
      case 'sort-asc': setColumnSort((prev) => (prev && prev.column === column && prev.dir === 'asc' ? null : { column, dir: 'asc' })); break;
      case 'sort-desc': setColumnSort((prev) => (prev && prev.column === column && prev.dir === 'desc' ? null : { column, dir: 'desc' })); break;
      case 'copy-name': try { navigator.clipboard?.writeText(column); toast.success('Column name copied'); } catch { /* noop */ } break;
      case 'expand': setColumnWidths((prev) => ({ ...prev, [column]: (prev[column] ?? GRID_COL_W) >= GRID_COL_W * 1.8 ? GRID_COL_W : GRID_COL_W_EXPANDED })); break;
      case 'pin': setPinnedColumns((prev) => (prev.includes(column) ? prev.filter((c) => c !== column) : [...prev, column])); break;
      case 'view-content': { const first = displayedRows[0]; if (first) setCellContent({ column, value: first[column], row: 1 }); break; }
      default: toast.info('Coming soon'); break;
    }
  };

  return (
    <div className={styles.gridPane}>
      <header className={styles.gridHeader}>
        <span className={styles.gridHeaderTitle}>
          {renderIconByName(icon, 16, iconColor)}
          <span title={name}>{name}</span>
        </span>
        {schemaApplied && cellFilters.length > 0 && (
          <Button kind="ghost" size="sm" renderIcon={Filter} onClick={() => setCellFilters([])}>
            Clear {cellFilters.length === 1 ? 'filter' : 'filters'}
          </Button>
        )}
        <span className={styles.gridHeaderSpacer} />
        {!frozen && <Button kind="tertiary" size="sm" onClick={onImport}>Import</Button>}
        {!frozen && <Button kind="primary" size="sm" onClick={onApplySchema}>Apply a schema</Button>}

        <span className={styles.gridCounters}>
          {schemaApplied ? (
            <>
              <span className={styles.gridCounterCell}>
                Showing {displayedRows.length.toLocaleString()}{paginated && totalRows > 0 ? ` of ${totalRows.toLocaleString()}` : ''}{' '}
                {(paginated && totalRows > 0 ? totalRows : displayedRows.length) === 1 ? 'row' : 'rows'}
              </span>
              {paginated && (
                <>
                  <span className={styles.gridCounterDivider} />
                  <GridPager page={page} totalPages={totalPages} prevDisabled={prevDisabled} nextDisabled={nextDisabled} onPageChange={onPageChange} />
                </>
              )}
              <span className={styles.gridCounterDivider} />
              <span className={styles.gridCounterCell}>
                {isolatedColumn ? `${renderSchema.length} of ${orderedSchema.length} columns` : `${orderedSchema.length} ${orderedSchema.length === 1 ? 'column' : 'columns'}`}
              </span>
              <span className={styles.gridCounterDivider} />
              <div ref={searchWrapRef} className={styles.gridFinder} onClick={() => setColMenuOpen(true)}>
                <Search
                  size="sm"
                  labelText="Search columns"
                  placeholder="Search columns…"
                  value={columnSearch}
                  onChange={(e) => { setColumnSearch(e.target.value); setColMenuOpen(true); }}
                  onFocus={() => setColMenuOpen(true)}
                  onClear={clearColumnSearch}
                />
              </div>
            </>
          ) : (
            <>
              <span className={styles.gridCounterCell}>
                Showing {items.length.toLocaleString()}{paginated && totalRows > 0 ? ` of ${totalRows.toLocaleString()}` : ''}{' '}
                {(paginated && totalRows > 0 ? totalRows : items.length) === 1 ? 'file' : 'files'}
              </span>
              {paginated && (
                <>
                  <span className={styles.gridCounterDivider} />
                  <GridPager page={page} totalPages={totalPages} prevDisabled={prevDisabled} nextDisabled={nextDisabled} onPageChange={onPageChange} />
                </>
              )}
            </>
          )}
        </span>
      </header>

      <div className={styles.gridBody}>
        <div className={styles.gridScroll}>
          {loading ? (
            <DataTableSkeleton headers={[{ key: 'a', header: '' }, { key: 'b', header: '' }, { key: 'c', header: '' }]} rowCount={10} showToolbar={false} />
          ) : autoApplying ? (
            <div className={styles.gridEmptyState}>{renderIconByName('th', 28, 'var(--cds-icon-disabled)')}<div>Applying schema…</div></div>
          ) : error ? (
            <ActionableNotification inline kind="error" lowContrast title="Couldn't load this dataset" subtitle={error} hideCloseButton />
          ) : schemaApplied ? (
            <table className={styles.grid} style={{ width: 48 + renderSchema.reduce((s, c) => s + colW(c.name), 0) }}>
              <colgroup>
                <col style={{ width: 48 }} />
                {renderSchema.map((c) => <col key={c.name} style={{ width: colW(c.name) }} />)}
              </colgroup>
              <thead>
                <tr>
                  <th className={styles.gridRownumHeader} />
                  {renderSchema.map((c) => {
                    const sorted = columnSort?.column === c.name;
                    const pinned = pinnedColumns.includes(c.name);
                    return (
                      <th
                        key={c.name}
                        className={styles.gridColHeader}
                        onContextMenu={(e) => { e.preventDefault(); setColumnMenu({ x: e.clientX, y: e.clientY, column: c.name }); }}
                      >
                        <div className={styles.gridColHeaderInner}>
                          <div className={styles.gridColHeaderText}>
                            <div className={styles.gridColName}>{c.name || 'column'}</div>
                            <TypeBadge type={c.type} darkTooltip compact={false} iconSize={12} />
                          </div>
                          <span className={styles.gridColHeaderActions}>
                            <span className={styles.gridColHeaderIcons}>
                              {pinned && <Pin size={12} className={styles.gridPinnedIcon} title="Pinned" />}
                              <button
                                type="button"
                                title="Column options"
                                className={styles.gridColMenuBtn}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const r = e.currentTarget.getBoundingClientRect();
                                  setColumnMenu({ x: r.left, y: r.bottom + 4, column: c.name });
                                }}
                              >
                                {renderIconByName(sorted ? (columnSort!.dir === 'asc' ? 'sort-asc' : 'sort-desc') : 'chevron-down', 12, 'currentColor')}
                              </button>
                            </span>
                            {c.isPrimaryKey && (
                              <DarkTooltip label="Primary key" style={{ flexShrink: 0 }}>
                                {renderIconByName('key', 12, PK_GOLD)}
                              </DarkTooltip>
                            )}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {displayedRows.map((row, idx) => (
                  <tr key={idx}>
                    <td className={styles.gridRownumCell}>{page * pageSize + idx + 1}</td>
                    {renderSchema.map((c) => {
                      const active = !!cellContent && cellContent.row === idx + 1 && cellContent.column === c.name;
                      return (
                        <td
                          key={c.name}
                          className={`${styles.gridCell} ${active ? styles.gridCellActive : ''}`}
                          onClick={() => { if (cellContent) setCellContent({ column: c.name, value: row[c.name], row: idx + 1 }); }}
                          onContextMenu={(e) => { e.preventDefault(); setCellMenu({ x: e.clientX, y: e.clientY, column: c.name, value: row[c.name], row: idx + 1 }); }}
                        >
                          {row[c.name] == null ? '' : String(row[c.name])}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className={styles.fileList}>
              {items.map((it, i) => {
                const downloadHref = datasetId && it.mediaItemRid
                  ? `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(it.mediaItemRid)}&download=${encodeURIComponent(it.path)}`
                  : undefined;
                return (
                  <div
                    key={i}
                    className={`${styles.fileRow} ${hovered === i ? styles.fileRowHover : ''}`}
                    onMouseEnter={() => setHovered(i)}
                    onMouseLeave={() => setHovered((h) => (h === i ? null : h))}
                  >
                    {renderIconByName('document', 15, 'var(--cds-icon-secondary)')}
                    <span className={styles.fileRowLabel}>
                      {it.path} <span className={styles.fileRowSize}>({formatBytes(it.bytes) || '—'})</span>
                    </span>
                    {hovered === i && (
                      <span className={styles.fileRowActions}>
                        <button type="button" className={styles.linkBtn} onClick={() => onPreview(i)}>Preview</button>
                        {downloadHref && <a href={downloadHref} className={styles.linkBtn}>Download</a>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {cellPane && schemaApplied && (
          <CellInspectorPanel row={cellPane.row} column={cellPane.column} value={cellPane.value} open={cellPaneOpen} onClose={() => setCellContent(null)} />
        )}
      </div>

      {cellMenu && (
        <CellContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          value={cellMenu.value}
          onIncludeOnly={() => addFilter(cellMenu.column, cellMenu.value, 'include')}
          onExclude={() => addFilter(cellMenu.column, cellMenu.value, 'exclude')}
          onViewContent={() => setCellContent({ column: cellMenu.column, value: cellMenu.value, row: cellMenu.row })}
          onCopy={() => copyCell(cellMenu.value)}
          onClose={() => setCellMenu(null)}
        />
      )}

      {columnMenu && (
        <ColumnContextMenu
          x={columnMenu.x}
          y={columnMenu.y}
          pinned={pinnedColumns.includes(columnMenu.column)}
          onAction={(a) => handleColumnAction(a, columnMenu.column)}
          onClose={() => setColumnMenu(null)}
        />
      )}

      {colMenuOpen && schemaApplied && searchWrapRef.current && createPortal(
        (() => {
          const r = searchWrapRef.current!.getBoundingClientRect();
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
          const MARGIN = 12;
          const menuW = Math.max(r.width, 240);
          const left = Math.max(MARGIN, Math.min(r.left, vw - MARGIN - menuW));
          const top = r.bottom + 6;
          return (
            <div ref={colDropRef} className={styles.gridFinderDropdown} style={{ left, top, width: menuW }}>
              {visibleSchema.length === 0 ? (
                <div className={styles.gridFinderEmpty}>No columns match</div>
              ) : (
                <>
                  {visibleSchema.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`${styles.gridFinderItem} ${isolatedColumn === c.name ? styles.gridFinderItemActive : ''}`}
                      onClick={() => isolateColumn(c.name)}
                    >
                      {c.name}
                    </button>
                  ))}
                  <div className={styles.gridFinderSeparator} />
                  <button type="button" className={styles.gridFinderItem} onClick={pinMatchingColumns}>
                    <Pin size={13} /> Pin {visibleSchema.length} {visibleSchema.length === 1 ? 'column' : 'columns'}
                  </button>
                </>
              )}
            </div>
          );
        })(),
        document.body,
      )}
    </div>
  );
}
