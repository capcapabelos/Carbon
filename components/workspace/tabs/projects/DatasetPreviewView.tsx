// components/workspace/tabs/projects/DatasetPreviewView.tsx
/**
 * Dataset Preview View — Full Foundry-style dataset visualization
 *
 * Takes over the entire view when a user clicks a dataset in Project & Files.
 * Uses react-data-grid for virtualized grid rendering (same library as Supabase Studio).
 *
 * Features:
 *   - Virtualized grid (renders only visible rows — handles 50K+ rows)
 *   - Column type detection with typed headers (integer, decimal, string, boolean, datetime)
 *   - Custom cell formatters per type
 *   - Server-side pagination with cursor support
 *   - Sidebar with metadata (About / Columns / Schedules tabs)
 *   - Tabs: Preview, History, Details
 *   - Column resizing (built into react-data-grid)
 *   - Row numbering
 *
 * Architecture (inspired by Supabase Studio):
 *   Supabase: useTableRowsQuery → Valtio state → <DataGrid />
 *   Ours:     fetch /api/datasets → React state → <DataGrid />
 *
 * @module components/workspace/tabs/projects/DatasetPreviewView
 */

'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import DataGrid, { Column } from 'react-data-grid';
import 'react-data-grid/lib/styles.css';
import { toast } from 'sonner';
import styles from './DatasetPreviewView.module.css';
import GridContextMenu from './menu/GridContextMenu';
import CellInspector from './menu/CellInspector';
import type { CellInspectorData } from './menu/CellInspector';
import type { MenuContext, RowMenuAction, ColumnMenuAction } from './menu/GridContextMenu';
import type { Project, ProjectFile } from './ProjectDetailView';

// ============================================================================
// TYPES
// ============================================================================

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string;
  service: string;
  status: string;
  row_count: number;
  column_count: number;
  size_bytes: number;
  schema: ColumnDef[];
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
  file_id: string;
  project_id: string;
  credential_id: string | null;
}

interface ColumnDef {
  name: string;
  type: string;
  nullable?: boolean;
}

interface DatasetRow {
  row_index: number;
  data: Record<string, any>;
}

interface Transaction {
  id: string;
  type: string;
  status: string;
  row_count: number;
  created_at: string;
  committed_at: string | null;
}

type ColumnType = 'string' | 'integer' | 'decimal' | 'boolean' | 'datetime';
type DpTab = 'preview' | 'history' | 'details';
type SidebarTab = 'about' | 'columns' | 'schedules';
type DetailSection = 'about' | 'schema' | 'files' | 'sync-status';

interface DatasetPreviewViewProps {
  file: ProjectFile;
  project: Project;
  userId: string;
  folderStack: Array<{ id: string; name: string }>;
  onBack: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function mapColumnType(dbType: string): ColumnType {
  const t = dbType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint') return 'integer';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real') return 'decimal';
  if (t.includes('timestamp') || t.includes('date') || t.includes('time') || t === 'datetime') return 'datetime';
  if (t === 'boolean' || t === 'bool') return 'boolean';
  return 'string';
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatTimeFull(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  if (isToday) return `Today at ${time}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + time;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Type icon prefix — matches Foundry's convention */
function typeIcon(type: ColumnType): string {
  switch (type) {
    case 'integer': return '12';
    case 'decimal': return '1.0';
    case 'boolean': return '✓✗';
    case 'datetime': return '⏱';
    case 'string':
    default: return '❝';
  }
}

/** CSS class for type color */
function typeColorClass(type: ColumnType): string {
  switch (type) {
    case 'integer': return styles.dpHeaderTypeInteger;
    case 'decimal': return styles.dpHeaderTypeDecimal;
    case 'boolean': return styles.dpHeaderTypeBoolean;
    case 'datetime': return styles.dpHeaderTypeDatetime;
    case 'string':
    default: return styles.dpHeaderTypeString;
  }
}

function colTypeBadgeClass(type: ColumnType): string {
  switch (type) {
    case 'integer': return styles.dpColTypeInteger;
    case 'decimal': return styles.dpColTypeDecimal;
    case 'boolean': return styles.dpColTypeBoolean;
    case 'datetime': return styles.dpColTypeDatetime;
    case 'string':
    default: return styles.dpColTypeString;
  }
}

// ============================================================================
// CELL FORMATTERS
// ============================================================================

function CellFormatter({ value, type }: { value: any; type: ColumnType }) {
  if (value === null || value === undefined || value === '') {
    return <span className={styles.dpCellNull}>NULL</span>;
  }

  switch (type) {
    case 'integer':
    case 'decimal':
      return <span className={styles.dpCellNumber}>{String(value)}</span>;
    case 'boolean': {
      const bool = String(value).toLowerCase();
      const isTrue = ['true', '1', 'yes', 't'].includes(bool);
      return (
        <span className={styles.dpCellBoolean}>
          <span className={isTrue ? styles.dpCellBoolTrue : styles.dpCellBoolFalse}>
            {isTrue ? 'true' : 'false'}
          </span>
        </span>
      );
    }
    case 'datetime':
      return <span className={styles.dpCellDate}>{String(value)}</span>;
    default: {
      const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (typeof value === 'object') {
        return <span className={styles.dpCellJson} title={str}>{str}</span>;
      }
      return <span title={str.length > 60 ? str : undefined}>{str}</span>;
    }
  }
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DatasetPreviewView({
  file,
  project,
  userId,
  folderStack,
  onBack,
}: DatasetPreviewViewProps) {
  // ── State ──
  const [activeTab, setActiveTab] = useState<DpTab>('preview');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('about');
  const [detailSection, setDetailSection] = useState<DetailSection>('about');

  const [isLoading, setIsLoading] = useState(true);
  const [dsRecord, setDsRecord] = useState<DatasetRecord | null>(null);
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  // Pagination
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(100);
  const [hasMore, setHasMore] = useState(false);

  // Column search
  const [columnSearch, setColumnSearch] = useState('');

  // Context menu
  const [menuContext, setMenuContext] = useState<MenuContext | null>(null);

  // Cell/Row inspector panel
  const [inspectorData, setInspectorData] = useState<CellInspectorData | null>(null);

  // Sort state (client-side sort on current page)
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc' | null>(null);

  // Frozen columns
  const [frozenColumns, setFrozenColumns] = useState<Set<string>>(new Set());

  // ============================================================================
  // FETCH DATASET
  // ============================================================================

  const fetchDataset = useCallback(async (pg: number = 0, pgSize: number = 100) => {
    setIsLoading(true);
    try {
      // Step 1: Resolve datasetId from file
      let datasetId = file.metadata?.dataset_id;

      if (!datasetId) {
        // Try to find dataset by file_id
        const lookupResp = await fetch(
          `/api/datasets?userId=${userId}&fileId=${file.id}`
        );
        if (lookupResp.ok) {
          const lookupData = await lookupResp.json();
          datasetId = lookupData.dataset?.id;
        }
      }

      if (!datasetId) {
        // Try listing datasets by project and matching name
        const listResp = await fetch(
          `/api/datasets?userId=${userId}&projectId=${file.project_id}`
        );
        if (listResp.ok) {
          const listData = await listResp.json();
          const match = (listData.datasets || []).find(
            (d: any) => d.file_id === file.id || d.name === file.name.replace(/\.(csv|tsv|xlsx|xls|xlsm|txt)$/i, '')
          );
          if (match) datasetId = match.id;
        }
      }

      if (!datasetId) {
        setIsLoading(false);
        return;
      }

      // Step 2: Fetch dataset with rows
      const resp = await fetch(
        `/api/datasets?userId=${userId}&datasetId=${datasetId}&rows=true&page=${pg}&pageSize=${pgSize}`
      );
      if (!resp.ok) throw new Error(`API error ${resp.status}`);
      const data = await resp.json();

      setDsRecord(data.dataset || null);
      setRows(data.rows || []);
      setTotalRows(data.totalRows || data.dataset?.row_count || 0);
      setHasMore(data.hasMore || false);
      setTransactions(data.transactions || []);
    } catch (err) {
      console.error('[DatasetPreview] Fetch error:', err);
      toast.error('Failed to load dataset');
    } finally {
      setIsLoading(false);
    }
  }, [userId, file]);

  useEffect(() => {
    fetchDataset(page, pageSize);
  }, [fetchDataset, page, pageSize]);

  // ============================================================================
  // DERIVED DATA
  // ============================================================================

  const columns = useMemo(() => {
    if (!dsRecord?.schema) return [];
    return dsRecord.schema.map(col => ({
      name: col.name,
      type: mapColumnType(col.type),
      rawType: col.type,
      nullable: col.nullable,
    }));
  }, [dsRecord?.schema]);

  const filteredColumns = useMemo(() => {
    if (!columnSearch.trim()) return columns;
    const q = columnSearch.toLowerCase();
    return columns.filter(c => c.name.toLowerCase().includes(q));
  }, [columns, columnSearch]);

  const rowData: Record<string, any>[] = useMemo(() => {
    const base: Record<string, any>[] = rows.map((r) => ({ __rowIndex: r.row_index + 1, ...r.data }));

    // Client-side sort on current page
    if (sortColumn && sortDirection) {
      return [...base].sort((a, b) => {
        const aVal = a[sortColumn];
        const bVal = b[sortColumn];
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;

        const aNum = Number(aVal);
        const bNum = Number(bVal);
        const isNumeric = !isNaN(aNum) && !isNaN(bNum);

        let cmp: number;
        if (isNumeric) {
          cmp = aNum - bNum;
        } else {
          cmp = String(aVal).localeCompare(String(bVal), undefined, { numeric: true, sensitivity: 'base' });
        }
        return sortDirection === 'asc' ? cmp : -cmp;
      });
    }

    return base;
  }, [rows, sortColumn, sortDirection]);

  const fileName = dsRecord?.display_name || file.name.replace(/\.(csv|tsv|xlsx|xls|xlsm|txt)$/i, '');
  const fileSize = dsRecord?.size_bytes ? formatBytes(dsRecord.size_bytes) : '—';
  const colCount = dsRecord?.column_count || columns.length;

  // ============================================================================
  // CONTEXT MENU HANDLERS
  // ============================================================================

  const handleRowContextMenu = useCallback((e: React.MouseEvent, rowIndex: number, columnKey: string, cellValue: any, row: Record<string, any>) => {
    e.preventDefault();
    setMenuContext({
      kind: 'row',
      x: e.clientX,
      y: e.clientY,
      rowIndex,
      columnKey,
      cellValue,
      row,
    });
  }, []);

  const handleColumnContextMenu = useCallback((e: React.MouseEvent, columnKey: string, columnName: string, columnType: string) => {
    e.preventDefault();
    setMenuContext({
      kind: 'column',
      x: e.clientX,
      y: e.clientY,
      columnKey,
      columnName,
      columnType,
      isFrozen: frozenColumns.has(columnKey),
      currentSort: sortColumn === columnKey ? sortDirection : null,
    });
  }, [frozenColumns, sortColumn, sortDirection]);

  const handleMenuAction = useCallback((action: RowMenuAction | ColumnMenuAction) => {
    if (!menuContext) return;

    if (menuContext.kind === 'row') {
      const ctx = menuContext;
      switch (action) {
        case 'view-cell':
          setInspectorData({
            mode: 'cell',
            rowIndex: ctx.rowIndex,
            columnKey: ctx.columnKey,
            cellValue: ctx.cellValue,
            row: ctx.row,
            columns,
          });
          break;
        case 'view-row':
          setInspectorData({
            mode: 'row',
            rowIndex: ctx.rowIndex,
            row: ctx.row,
            columns,
          });
          break;
        case 'copy-cell': {
          const text = ctx.cellValue != null ? String(ctx.cellValue) : '';
          navigator.clipboard?.writeText(text);
          break;
        }
        case 'copy-row-json': {
          const { __rowIndex, ...data } = ctx.row;
          navigator.clipboard?.writeText(JSON.stringify(data, null, 2));
          break;
        }
      }
    }

    if (menuContext.kind === 'column') {
      const ctx = menuContext;
      switch (action) {
        case 'sort-asc':
          setSortColumn(ctx.columnKey);
          setSortDirection('asc');
          break;
        case 'sort-desc':
          setSortColumn(ctx.columnKey);
          setSortDirection('desc');
          break;
        case 'sort-clear':
          setSortColumn(null);
          setSortDirection(null);
          break;
        case 'freeze':
          setFrozenColumns(prev => new Set([...prev, ctx.columnKey]));
          break;
        case 'unfreeze':
          setFrozenColumns(prev => {
            const next = new Set(prev);
            next.delete(ctx.columnKey);
            return next;
          });
          break;
        case 'expand-column':
          // TODO: programmatic column resize via react-data-grid ref
          break;
        case 'copy-col-name':
          navigator.clipboard?.writeText(ctx.columnName);
          break;
        case 'copy-col-values': {
          const vals = rowData.map(r => r[ctx.columnKey] != null ? String(r[ctx.columnKey]) : '').join('\n');
          navigator.clipboard?.writeText(vals);
          break;
        }
      }
    }

    setMenuContext(null);
  }, [menuContext, rowData, columns]);

  // ============================================================================
  // REACT-DATA-GRID COLUMNS
  // ============================================================================

  const gridColumns: Column<Record<string, any>>[] = useMemo(() => {
    // Row index column (frozen)
    const indexCol: Column<Record<string, any>> = {
      key: '__rowIndex',
      name: '#',
      frozen: true,
      width: 55,
      minWidth: 40,
      resizable: false,
      renderCell: ({ row }) => (
        <span className={styles.dpRowIndex}>{row.__rowIndex}</span>
      ),
      renderHeaderCell: () => (
        <span className={styles.dpRowIndex}>#</span>
      ),
    };

    // Data columns — with context menu on header + cells
    const dataCols: Column<Record<string, any>>[] = columns.map(col => ({
      key: col.name,
      name: col.name,
      resizable: true,
      frozen: frozenColumns.has(col.name),
      width: Math.max(120, Math.min(col.name.length * 9 + 40, 280)),
      minWidth: 80,
      renderHeaderCell: () => (
        <div
          className={styles.dpHeaderCell}
          onContextMenu={(e) => handleColumnContextMenu(e, col.name, col.name, col.type)}
        >
          <span className={styles.dpHeaderName} title={col.name}>
            {col.name}
            {sortColumn === col.name && (
              <span style={{ marginLeft: 4, fontSize: 10, color: '#2d72d2' }}>
                {sortDirection === 'asc' ? '▲' : '▼'}
              </span>
            )}
            {frozenColumns.has(col.name) && (
              <span style={{ marginLeft: 4, fontSize: 9, color: '#8a9ba8' }}>🔒</span>
            )}
          </span>
          <span className={styles.dpHeaderType}>
            <span className={`${styles.dpHeaderTypeIcon} ${typeColorClass(col.type)}`}>
              {typeIcon(col.type)}
            </span>
            <span className={typeColorClass(col.type)}>{col.type}</span>
          </span>
        </div>
      ),
      renderCell: ({ row }: { row: Record<string, any> }) => (
        <div
          style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}
          onContextMenu={(e) => handleRowContextMenu(e, row.__rowIndex, col.name, row[col.name], row)}
        >
          <CellFormatter value={row[col.name]} type={col.type} />
        </div>
      ),
    }));

    return [indexCol, ...dataCols];
  }, [columns, frozenColumns, sortColumn, sortDirection, handleColumnContextMenu, handleRowContextMenu]);

  // ============================================================================
  // PAGINATION
  // ============================================================================

  const totalPages = Math.ceil(totalRows / pageSize);
  const canPrevPage = page > 0;
  const canNextPage = hasMore || (page + 1) < totalPages;

  const handlePrevPage = () => {
    if (canPrevPage) setPage(p => p - 1);
  };

  const handleNextPage = () => {
    if (canNextPage) setPage(p => p + 1);
  };

  const handlePageSizeChange = (newSize: number) => {
    setPageSize(newSize);
    setPage(0);
  };

  // ============================================================================
  // HISTORY METRICS
  // ============================================================================

  const historyMetrics = useMemo(() => {
    const total = transactions.length;
    const succeeded = transactions.filter(t => t.status === 'committed').length;
    const failed = transactions.filter(t => t.status === 'failed' || t.status === 'error').length;
    const durations = transactions
      .filter(t => t.committed_at && t.created_at)
      .map(t => (new Date(t.committed_at!).getTime() - new Date(t.created_at).getTime()) / 1000)
      .filter(d => d > 0);
    const sorted = [...durations].sort((a, b) => a - b);
    const median = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
    return { total, succeeded, failed, medianDuration: Math.round(median), durations };
  }, [transactions]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.dpContainer}>
      {/* ── Breadcrumb ── */}
      <div className={styles.dpBreadcrumb}>
        <button className={styles.dpBreadcrumbBack} onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M10 12L6 8l4-4" />
          </svg>
          Back
        </button>
        <span className={styles.dpBreadcrumbSep}>›</span>
        <span className={styles.dpBreadcrumbLink} onClick={onBack}>{project.name}</span>
        {folderStack.map((f, i) => (
          <React.Fragment key={f.id}>
            <span className={styles.dpBreadcrumbSep}>›</span>
            <span className={styles.dpBreadcrumbLink} onClick={onBack}>{f.name}</span>
          </React.Fragment>
        ))}
        <span className={styles.dpBreadcrumbSep}>›</span>
        <span className={styles.dpBreadcrumbCurrent}>
          {file.name}
          <svg className={styles.dpBreadcrumbStar} viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 1l2.35 4.76 5.25.77-3.8 3.7.9 5.24L8 13.27l-4.7 2.47.9-5.24-3.8-3.7 5.25-.77z" />
          </svg>
        </span>
      </div>

      {/* ── Menu bar ── */}
      <div className={styles.dpMenuBar}>
        <button className={styles.dpMenuBtn}>File ▾</button>
        <button className={styles.dpMenuBtn}>Help ▾</button>
        <div className={styles.dpMenuSep} />
        <span className={styles.dpMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.5">
            <path d="M6 3v6a3 3 0 0 0 3 3h1" />
            <circle cx="6" cy="3" r="2" /><circle cx="12" cy="12" r="2" />
          </svg>
          {transactions.length || 1}
        </span>
        <span className={styles.dpMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.5">
            <path d="M3 5h10M3 8h10M3 11h10" />
          </svg>
          master ▾
        </span>
      </div>

      {/* ── Tab bar ── */}
      <div className={styles.dpTabBar}>
        {([
          { id: 'preview' as DpTab, label: 'Preview' },
          { id: 'history' as DpTab, label: 'History' },
          { id: 'details' as DpTab, label: 'Details' },
        ]).map(tab => (
          <button
            key={tab.id}
            className={`${styles.dpTab} ${activeTab === tab.id ? styles.dpTabActive : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
        <div className={styles.dpTabBarRight}>
          <button className={styles.dpActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="2" y="3" width="12" height="11" rx="1" />
              <path d="M2 7h12M7 3v11" />
            </svg>
            SQL console
          </button>
          <button className={styles.dpActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 12l3-4 2 2 4-6" />
            </svg>
            Analyze data
          </button>
          <button className={styles.dpActionBtn}>All actions ▾</button>
          <button className={styles.dpActionBtnPrimary}>Build</button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className={styles.dpBody}>

        {/* ══════════ PREVIEW TAB ══════════ */}
        {activeTab === 'preview' && (
          <>
            {/* Sidebar */}
            <div className={styles.dpSidebar}>
              <div className={styles.dpSidebarTitle}>
                <svg className={styles.dpSidebarTitleIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="14" height="12" rx="2" />
                  <path d="M2 7h14M2 11h14M7 3v12" />
                </svg>
                {fileName}
              </div>

              <div className={styles.dpSidebarTabs}>
                {(['about', 'columns', 'schedules'] as SidebarTab[]).map(tab => (
                  <button
                    key={tab}
                    className={`${styles.dpSidebarTab} ${sidebarTab === tab ? styles.dpSidebarTabActive : ''}`}
                    onClick={() => setSidebarTab(tab)}
                  >
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  </button>
                ))}
              </div>

              <div className={styles.dpSidebarContent}>
                {sidebarTab === 'about' && (
                  <>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Updated</span>
                      <span className={styles.dpMetaValue}>
                        {dsRecord?.updated_at ? formatTimeAgo(dsRecord.updated_at) : '—'}
                        {dsRecord?.status === 'active' && (
                          <>{' '}<svg width="12" height="12" viewBox="0 0 16 16" fill="#238551" style={{ verticalAlign: -1 }}>
                            <circle cx="8" cy="8" r="6" /><path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
                          </svg></>
                        )}
                      </span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Created</span>
                      <span className={styles.dpMetaValue}>
                        {dsRecord?.created_at ? formatTimeFull(dsRecord.created_at) : '—'}
                      </span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Location</span>
                      <span className={styles.dpMetaValue}>
                        /{project.space || 'Default'}/{project.name}
                        {folderStack.length > 0 && '/' + folderStack.map(f => f.name).join('/')}
                      </span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Type</span>
                      <span className={styles.dpMetaValue}>Dataset</span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>RID</span>
                      <span className={styles.dpMetaValueMono}>
                        {(dsRecord?.id || '').substring(0, 28)}…
                        <button className={styles.dpMetaCopy} title="Copy RID" onClick={() => { navigator.clipboard?.writeText(dsRecord?.id || ''); toast.success('Copied'); }}>
                          📋
                        </button>
                      </span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Size</span>
                      <span className={styles.dpMetaSize}>
                        {colCount} columns <span style={{ color: '#a7b6c2' }}>·</span>{' '}
                        {totalRows.toLocaleString()} rows <span style={{ color: '#a7b6c2' }}>·</span>{' '}
                        {fileSize}
                      </span>
                    </div>
                    <div className={styles.dpMetaField}>
                      <span className={styles.dpMetaLabel}>Updated via</span>
                      <span className={styles.dpMetaValueLink}>
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                          <circle cx="8" cy="8" r="5" /><path d="M8 4v4l3 1" />
                        </svg>
                        {' '}{dsRecord?.service === 'file_upload' ? 'File upload' : 'Data connection'}
                        {dsRecord?.service && dsRecord.service !== 'file_upload' && ` • ${dsRecord.service}`}
                      </span>
                    </div>

                    <div className={styles.dpSidebarSection}>
                      <div className={styles.dpSidebarSectionHeader}>
                        <span className={styles.dpSidebarSectionTitle}>Tags</span>
                      </div>
                      <button className={styles.dpSidebarSectionLink}>Add tags</button>
                    </div>

                    <div className={styles.dpSidebarSection}>
                      <div className={styles.dpSidebarSectionHeader}>
                        <span className={styles.dpSidebarSectionTitle}>Data Health</span>
                        <button className={styles.dpSidebarSectionLink}>View details</button>
                      </div>
                      <span className={styles.dpSidebarSectionBody}>
                        There are no monitors configured for this resource.
                      </span>
                    </div>

                    <div className={styles.dpSidebarSection}>
                      <div className={styles.dpSidebarSectionHeader}>
                        <span className={styles.dpSidebarSectionTitle}>Inputs</span>
                        <button className={styles.dpSidebarSectionLink}>Explore data lineage</button>
                      </div>
                      <span className={styles.dpMetaValueLink}>
                        {dsRecord?.service === 'file_upload' ? (
                          <>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                              <path d="M8 12V4m0 0L5 7m3-3l3 3" /><path d="M2 11v2a1 1 0 001 1h10a1 1 0 001-1v-2" />
                            </svg>
                            {' '}File Upload — {file.name}
                          </>
                        ) : (
                          <>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                              <circle cx="8" cy="8" r="5" /><path d="M8 4v4l3 1" />
                            </svg>
                            {' '}Data Connection — {dsRecord?.service?.toUpperCase() || 'Unknown'}
                          </>
                        )}
                      </span>
                    </div>

                    <div className={styles.dpSidebarSection}>
                      <div className={styles.dpSidebarSectionHeader}>
                        <span className={styles.dpSidebarSectionTitle}>Custom metadata</span>
                      </div>
                      <button className={styles.dpSidebarSectionLink}>Add custom metadata</button>
                    </div>
                  </>
                )}

                {sidebarTab === 'columns' && (
                  columns.length === 0 ? (
                    <span className={styles.dpSidebarSectionBody}>No columns detected.</span>
                  ) : (
                    columns.map((col, i) => (
                      <div key={i} className={styles.dpColItem}>
                        <span className={styles.dpColName} title={col.name}>{col.name}</span>
                        <span className={colTypeBadgeClass(col.type)}>{col.type}</span>
                      </div>
                    ))
                  )
                )}

                {sidebarTab === 'schedules' && (
                  <span className={styles.dpSidebarSectionBody}>
                    {dsRecord?.service === 'file_upload'
                      ? 'This dataset was uploaded manually. Schedules are available for synced data connections.'
                      : 'No schedules configured. Syncs are managed in the source\'s Edit syncs tab.'
                    }
                  </span>
                )}
              </div>
            </div>

            {/* Main content — Grid */}
            <div className={styles.dpMainContent}>
              {/* Grid toolbar */}
              <div className={styles.dpGridToolbar}>
                <div className={styles.dpGridTitle}>
                  <svg className={styles.dpGridTitleIcon} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="2" y="3" width="14" height="12" rx="2" />
                    <path d="M2 7h14M2 11h14M7 3v12" />
                  </svg>
                  {fileName}
                </div>
                <div className={styles.dpGridStats}>
                  <span>Showing {rows.length.toLocaleString()} rows</span>
                  <span>{colCount} columns</span>
                  <div className={styles.dpGridSearch}>
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" />
                    </svg>
                    <input
                      className={styles.dpGridSearchInput}
                      type="text"
                      placeholder="Search columns…"
                      value={columnSearch}
                      onChange={e => setColumnSearch(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {/* Grid */}
              <div className={styles.dpGridContainer}>
                {isLoading ? (
                  <div className={styles.dpLoading}>
                    <div className={styles.dpSpinner} />
                    Loading dataset…
                  </div>
                ) : rows.length === 0 ? (
                  <div className={styles.dpEmptyState}>
                    <svg className={styles.dpEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M12 6h16l8 8v22a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" />
                      <path d="M28 6v8h8" /><path d="M16 24h16M16 30h10" />
                    </svg>
                    <div className={styles.dpEmptyTitle}>No data available</div>
                    <div className={styles.dpEmptyDesc}>
                      This dataset has no rows. Upload data or run a sync to populate it.
                    </div>
                  </div>
                ) : (
                  <DataGrid<Record<string, any>>
                    columns={gridColumns}
                    rows={rowData}
                    rowKeyGetter={(row) => row.__rowIndex}
                    className="rdg-light"
                    style={{ height: '100%', width: '100%' }}
                    defaultColumnOptions={{
                      resizable: true,
                      sortable: false,
                    }}
                  />
                )}
              </div>

              {/* Pagination footer */}
              {!isLoading && rows.length > 0 && (
                <div className={styles.dpFooter}>
                  <div className={styles.dpFooterLeft}>
                    <span>
                      Showing {(page * pageSize + 1).toLocaleString()}–{Math.min((page + 1) * pageSize, totalRows).toLocaleString()} of {totalRows.toLocaleString()} rows
                    </span>
                    <div className={styles.dpFooterPageSize}>
                      <span>Rows per page:</span>
                      <select
                        className={styles.dpFooterPageSizeSelect}
                        value={pageSize}
                        onChange={e => handlePageSizeChange(Number(e.target.value))}
                      >
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                        <option value={250}>250</option>
                        <option value={500}>500</option>
                        <option value={1000}>1000</option>
                      </select>
                    </div>
                  </div>
                  <div className={styles.dpFooterRight}>
                    <button className={styles.dpFooterBtn} disabled={!canPrevPage} onClick={() => setPage(0)} title="First page">
                      ⟨⟨
                    </button>
                    <button className={styles.dpFooterBtn} disabled={!canPrevPage} onClick={handlePrevPage} title="Previous page">
                      ⟨
                    </button>
                    <span className={styles.dpFooterPageInfo}>
                      Page {page + 1}{totalPages > 0 && ` of ${totalPages}`}
                    </span>
                    <button className={styles.dpFooterBtn} disabled={!canNextPage} onClick={handleNextPage} title="Next page">
                      ⟩
                    </button>
                    <button className={styles.dpFooterBtn} disabled={!canNextPage} onClick={() => setPage(Math.max(0, totalPages - 1))} title="Last page">
                      ⟩⟩
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* ── Cell/Row Inspector panel ── */}
            {inspectorData && (
              <CellInspector
                data={inspectorData}
                onClose={() => setInspectorData(null)}
              />
            )}
          </>
        )}

        {/* ══════════ HISTORY TAB ══════════ */}
        {activeTab === 'history' && (
          <>
            <div className={styles.dpHistorySidebar}>
              <div className={styles.dpHistoryHeader}>
                <span className={styles.dpHistoryTitle}>History</span>
                <button className={styles.dpActionBtn} style={{ padding: '3px 8px', fontSize: 11 }}>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M2 4h12M5 8h6M7 12h2" />
                  </svg>
                  Filter
                </button>
              </div>

              {transactions.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#8a9ba8', fontSize: 13 }}>
                  No transactions yet.
                </div>
              ) : (
                <div style={{ padding: '4px 0' }}>
                  {transactions.map((txn, i) => {
                    const ok = txn.status === 'committed';
                    const fail = txn.status === 'failed' || txn.status === 'error';
                    const dur = txn.committed_at
                      ? `${Math.round((new Date(txn.committed_at).getTime() - new Date(txn.created_at).getTime()) / 1000)}s`
                      : '—';

                    return (
                      <div key={txn.id} className={styles.dpHistoryItem}>
                        <div style={{ flexShrink: 0, paddingTop: 2 }}>
                          <svg width="16" height="16" viewBox="0 0 16 16">
                            <circle cx="8" cy="8" r="7" fill={ok ? '#238551' : fail ? '#cd4246' : '#2d72d2'} />
                            {ok && <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />}
                            {fail && <><path d="M5 5l6 6" stroke="#fff" strokeWidth="1.5" /><path d="M11 5l-6 6" stroke="#fff" strokeWidth="1.5" /></>}
                            {!ok && !fail && <circle cx="8" cy="8" r="3" fill="#fff" />}
                          </svg>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ fontSize: 13, fontWeight: 500, color: '#1c2127' }}>
                              {formatTimeFull(txn.created_at)}
                            </span>
                            <span style={{ fontSize: 11, color: '#8a9ba8', flexShrink: 0 }}>({dur})</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#5c7080', marginTop: 2 }}>
                            {txn.type} • {txn.row_count ?? 0} row{txn.row_count !== 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className={styles.dpHistoryMain}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: '#1c2127' }}>Summary</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 28 }}>
                {[
                  { value: historyMetrics.total, label: 'Total jobs', color: '#1c2127', border: '#dce0e5' },
                  { value: historyMetrics.succeeded, label: 'Succeeded', color: '#238551', border: '#c6e6d5' },
                  { value: historyMetrics.failed, label: 'Failed', color: '#cd4246', border: '#f5c6cb' },
                  { value: `${historyMetrics.medianDuration}s`, label: 'Median duration', color: '#2d72d2', border: '#b3d4fc' },
                ].map(card => (
                  <div key={card.label} style={{
                    padding: '20px 16px', borderRadius: 6, border: `1px solid ${card.border}`,
                    background: '#fff', textAlign: 'center',
                  }}>
                    <div style={{ fontSize: 28, fontWeight: 700, color: card.color, lineHeight: 1.2 }}>{card.value}</div>
                    <div style={{ fontSize: 12, color: '#5c7080', marginTop: 4 }}>{card.label}</div>
                  </div>
                ))}
              </div>

              {/* Duration chart */}
              {transactions.length > 0 && (
                <div>
                  <span style={{ fontSize: 14, fontWeight: 600, color: '#1c2127', marginBottom: 16, display: 'block' }}>Job duration</span>
                  <div style={{ border: '1px solid #eff1f3', borderRadius: 6, background: '#fafbfc', padding: '16px 16px 12px' }}>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: 100, width: 30, textAlign: 'right', fontSize: 10, color: '#8a9ba8' }}>
                        <span>{Math.max(...historyMetrics.durations, 1).toFixed(0)}s</span>
                        <span>0s</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, flex: 1, height: 100, borderBottom: '1px solid #e1e8ed', borderLeft: '1px solid #e1e8ed' }}>
                        {transactions.slice(-20).map((txn) => {
                          const duration = txn.committed_at
                            ? (new Date(txn.committed_at).getTime() - new Date(txn.created_at).getTime()) / 1000 : 0;
                          const maxD = Math.max(...historyMetrics.durations, 1);
                          const hPct = Math.max((duration / maxD) * 100, 4);
                          const ok = txn.status === 'committed';
                          return (
                            <div key={txn.id} title={`${Math.round(duration)}s — ${txn.type} (${txn.status})`}
                              style={{
                                flex: 1, maxWidth: 40, minWidth: 6, height: `${hPct}%`,
                                background: ok ? '#238551' : '#cd4246', borderRadius: '2px 2px 0 0',
                                opacity: 0.8, cursor: 'pointer',
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* ══════════ DETAILS TAB ══════════ */}
        {activeTab === 'details' && (
          <>
            <div className={styles.dpDetailsSidebar}>
              {([
                { id: 'about' as DetailSection, label: 'About' },
                { id: 'schema' as DetailSection, label: 'Schema' },
                { id: 'files' as DetailSection, label: 'Files' },
                { id: 'sync-status' as DetailSection, label: 'Sync status' },
              ]).map(s => (
                <button
                  key={s.id}
                  onClick={() => setDetailSection(s.id)}
                  className={`${styles.dpDetailsNavItem} ${detailSection === s.id ? styles.dpDetailsNavItemActive : ''}`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className={styles.dpDetailsMain}>
              {detailSection === 'about' && (
                <div style={{ maxWidth: 860 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>About</h3>
                  <table style={{ fontSize: 13, borderCollapse: 'collapse', width: '100%' }}>
                    <tbody>
                      {([
                        ['Last updated', dsRecord?.updated_at ? formatTimeFull(dsRecord.updated_at) : '—'],
                        ['Columns', String(colCount)],
                        ['Rows', totalRows.toLocaleString()],
                        ['Size', fileSize],
                        ['Service', dsRecord?.service || '—'],
                        ['Dataset RID', dsRecord?.id || '—'],
                      ] as [string, string][]).map(([label, value]) => (
                        <tr key={label} style={{ borderBottom: '1px solid #eff1f3' }}>
                          <td style={{ padding: '10px 12px 10px 0', color: '#5c7080', fontWeight: 500, width: 130 }}>{label}</td>
                          <td style={{ padding: '10px 0', color: '#1c2127' }}>
                            {label === 'Dataset RID' ? (
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <code style={{ fontSize: 12, padding: '3px 8px', background: '#f5f7fa', borderRadius: 3, border: '1px solid #e1e5ea' }}>
                                  {value.substring(0, 28)}…
                                </code>
                                <button onClick={() => { navigator.clipboard?.writeText(value); toast.success('Copied'); }}
                                  style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#5c7080' }}>📋</button>
                              </span>
                            ) : value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detailSection === 'schema' && (
                <div style={{ maxWidth: 800 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>Schema</h3>
                  {columns.length > 0 ? (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid #dce0e5', textAlign: 'left' }}>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080', width: 40 }}>#</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Column</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Type</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Nullable</th>
                        </tr>
                      </thead>
                      <tbody>
                        {columns.map((col, i) => (
                          <tr key={i} style={{ borderBottom: '1px solid #f0f0f0' }}>
                            <td style={{ padding: '8px 12px', color: '#a7b6c2' }}>{i + 1}</td>
                            <td style={{ padding: '8px 12px', fontWeight: 500 }}>{col.name}</td>
                            <td style={{ padding: '8px 12px' }}>
                              <span className={colTypeBadgeClass(col.type)}>{col.rawType || col.type}</span>
                            </td>
                            <td style={{ padding: '8px 12px', color: '#5c7080' }}>{col.nullable ? 'yes' : 'no'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p style={{ color: '#8a9ba8', fontSize: 13 }}>No schema available.</p>
                  )}
                </div>
              )}

              {detailSection === 'files' && (
                <div style={{ maxWidth: 800 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>Files</h3>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid #dce0e5', textAlign: 'left' }}>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Name</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Size</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr style={{ borderBottom: '1px solid #f0f0f0' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 500 }}>{file.name}</td>
                        <td style={{ padding: '8px 12px', color: '#5c7080' }}>{fileSize}</td>
                        <td style={{ padding: '8px 12px', color: '#5c7080' }}>{totalRows.toLocaleString()}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {detailSection === 'sync-status' && (
                <div style={{ maxWidth: 800 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>Sync status</h3>
                  <div style={{
                    padding: 16, borderRadius: 6, border: '1px solid #c6e6d5',
                    background: '#f0faf4', display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16,
                  }}>
                    <svg width="16" height="16" viewBox="0 0 16 16">
                      <circle cx="8" cy="8" r="7" fill="#238551" />
                      <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
                    </svg>
                    <span style={{ fontSize: 13, color: '#1c2127' }}>
                      Last sync: <strong>
                        {dsRecord?.last_sync_at ? formatTimeFull(dsRecord.last_sync_at) : (dsRecord?.updated_at ? formatTimeFull(dsRecord.updated_at) : '—')}
                      </strong>
                    </span>
                  </div>
                  <p style={{ fontSize: 13, color: '#5c7080' }}>
                    {dsRecord?.service === 'file_upload'
                      ? 'This dataset was created from a file upload. Re-upload the file to update the data.'
                      : `This dataset is synced via Data Connection (${dsRecord?.service || 'unknown'}).`
                    }
                  </p>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* ── Context menu portal ── */}
      {menuContext && (
        <GridContextMenu
          context={menuContext}
          onAction={handleMenuAction}
          onClose={() => setMenuContext(null)}
        />
      )}
    </div>
  );
}