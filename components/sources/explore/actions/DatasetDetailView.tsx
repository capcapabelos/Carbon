// components/sources/explore/actions/DatasetDetailView.tsx
// Palantir Node — Full dataset detail view v3.0
//
// v3.0 CHANGES:
// - FIX: Dataset lookup now strips quotes from sync names
//   e.g. "public"."ventas" → ventas for matching against datasets.name
// - History tab: Node-style with left timeline + right summary cards
//   + job duration bar chart (Total jobs, Succeeded, Failed, Median duration)
// - Details tab: Node sidebar nav (About, Schema, Files, Sync status)
// - Removed Health and Compare tabs
//
// v2.0 preserved:
// - READS FROM: GET /api/datasets?datasetId=Z&rows=true
// - Dataset schema from datasets.schema, rows from dataset_rows.data

'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import styles from './actions.module.css';
import RawPreviewModal from './RawPreviewModal';
import SchemaTableView from './SchemaTableView';
import DatasetImpactPanel from './DatasetImpactPanel';
import OrphanIndicator from '@/components/sources/OrphanIndicator';

// ============================================================================
// PAGINATION CONSTANTS
//
// Datasets can hold millions of rows — we never want to load all of them at
// once. PREVIEW_PAGE_SIZE controls how many rows the preview tab pulls per
// page. The /api/datasets endpoint already supports `page` + `pageSize`
// (offset-based) and `afterIndex` + `pageSize` (cursor-based) — we use the
// offset path here for simplicity since the user almost always reads the
// first few pages.
// ============================================================================
const PREVIEW_PAGE_SIZE = 100;

// ============================================================================
// TYPES
// ============================================================================

export interface DatasetInfo {
  name: string;
  service: string;
  outputFolder: string;
  datasetId?: string;
  credentialId?: string;
  status: 'succeeded' | 'running' | 'failed' | 'pending';
}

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

interface DatasetDetailViewProps {
  dataset: DatasetInfo;
  userId: string;
  sourceName: string;
  onBack: () => void;
}

type DsTab = 'preview' | 'history' | 'details' | 'impact';
type SidebarTab = 'about' | 'columns' | 'schedules';
type DetailSection = 'about' | 'schema' | 'files' | 'sync-status';

// ============================================================================
// HELPERS
// ============================================================================

/** Strip quotes from sync-style names: "public"."ventas" → ventas */
function stripQuotedName(name: string): string {
  const match = name.match(/"([^"]+)"$/);
  if (match) return match[1];
  const single = name.match(/^"([^"]+)"$/);
  if (single) return single[1];
  return name;
}

function mapColumnType(dbType: string): 'string' | 'integer' | 'number' | 'datetime' | 'boolean' {
  const t = dbType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint') return 'integer';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real') return 'number';
  if (t.includes('timestamp') || t.includes('date') || t.includes('time') || t === 'datetime') return 'datetime';
  if (t === 'boolean' || t === 'bool') return 'boolean';
  return 'string';
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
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

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTimeFull(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  if (isToday) return `Today at ${time}`;
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 86400000 * 2) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return `Yesterday at ${time}`;
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + time;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DatasetDetailView({
  dataset,
  userId,
  sourceName,
  onBack,
}: DatasetDetailViewProps) {
  const [activeTab, setActiveTab] = useState<DsTab>('preview');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('about');
  const [detailSection, setDetailSection] = useState<DetailSection>('about');
  const [isLoading, setIsLoading] = useState(true);
  const [showRawPreview, setShowRawPreview] = useState(false);

  const [dsRecord, setDsRecord] = useState<DatasetRecord | null>(null);
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  // ── Pagination state for the preview rows ──
  // Resolved datasetId is split out so we don't re-resolve on every page
  // change. `page` is reset to 0 whenever the dataset prop changes (see
  // dedicated effect below). `loadingPage` indicates a row refetch in
  // progress without blanking the table — old rows stay visible until the
  // new ones arrive (no flicker).
  const [resolvedDatasetId, setResolvedDatasetId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingPage, setLoadingPage] = useState(false);
  // Cursor history for keyset pagination. cursors[i] is the `afterIndex`
  // needed to fetch page i (cursors[0] = null → first page). We append
  // nextCursor as we move forward, so backward nav is O(1) and forward
  // nav avoids OFFSET's O(N) skip cost — safe for million-row datasets.
  const [cursors, setCursors] = useState<(number | null)[]>([null]);

  const DB_SERVICES = new Set(['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb']);
  const isDatabase = DB_SERVICES.has(dataset.service);
  const displayName = dsRecord?.display_name || dataset.name;
  const fileName = isDatabase ? `${displayName}` : displayName;

  const columns = useMemo(() => {
    if (!dsRecord?.schema) return [];
    return dsRecord.schema.map(col => ({
      name: col.name,
      type: mapColumnType(col.type),
    }));
  }, [dsRecord?.schema]);

  const rowData = useMemo(() => rows.map(r => r.data), [rows]);

  const rawContent = useMemo(() => {
    if (rows.length === 0) return '';
    return JSON.stringify(rows.map(r => r.data), null, 2);
  }, [rows]);

  // ============================================================================
  // FETCH — Camino Z paginated preview (v4.0)
  //
  // Two effects:
  //   • Effect 1 resolves the dataset id from the dataset prop (one-time per
  //     dataset change) and ALSO resets `page` to 0 so navigating to another
  //     dataset always starts at the first page.
  //   • Effect 2 reactively fetches dataset row + metadata for the current
  //     page whenever `resolvedDatasetId` or `page` changes. The first fetch
  //     of a new dataset shows the big spinner; subsequent page navigations
  //     keep the old rows visible and only show a subtle inline indicator.
  //
  // Both effects use a `cancelled` flag so racing fetches from rapid prop
  // changes never overwrite each other (the older one's `if (!cancelled)`
  // check fails after the cleanup runs).
  // ============================================================================

  useEffect(() => {
    let cancelled = false;

    const resolveDatasetId = async () => {
      // Reset paging whenever the dataset selection changes
      setPage(0);
      setCursors([null]);

      if (dataset.datasetId) {
        if (!cancelled) setResolvedDatasetId(dataset.datasetId);
        return;
      }

      try {
        const lookupParams = new URLSearchParams({ userId });
        if (dataset.credentialId) lookupParams.set('credentialId', dataset.credentialId);
        lookupParams.set('service', dataset.service);
        const lookupResp = await fetch(`/api/datasets?${lookupParams}`);
        if (!lookupResp.ok) {
          if (!cancelled) { setResolvedDatasetId(null); setIsLoading(false); }
          return;
        }
        const lookupData = await lookupResp.json();
        const datasets = lookupData.datasets || [];

        // Strip quotes — "public"."ventas" → ventas
        const cleanName = stripQuotedName(dataset.name);

        let match = datasets.find(
          (d: any) => d.name === cleanName && d.service === dataset.service
        );
        if (!match) match = datasets.find((d: any) => d.name === cleanName);
        if (!match) match = datasets.find(
          (d: any) => d.display_name === cleanName && d.service === dataset.service
        );
        if (!match) match = datasets.find((d: any) => d.display_name === cleanName);
        if (!match) match = datasets.find(
          (d: any) => d.name === dataset.name || d.display_name === dataset.name
        );

        if (cancelled) return;
        if (match?.id) {
          setResolvedDatasetId(match.id);
        } else {
          setResolvedDatasetId(null);
          setIsLoading(false);
        }
      } catch (err) {
        console.error('[DatasetDetail] Resolve error:', err);
        if (!cancelled) { setResolvedDatasetId(null); setIsLoading(false); }
      }
    };

    resolveDatasetId();
    return () => { cancelled = true; };
  }, [userId, dataset.datasetId, dataset.name, dataset.service, dataset.credentialId]);

  useEffect(() => {
    if (!resolvedDatasetId) return;
    let cancelled = false;

    const fetchPage = async () => {
      // First load of a new dataset → big spinner. Subsequent page navs keep
      // existing rows on screen and only flash a small inline indicator.
      const isInitialLoad = !dsRecord || dsRecord.id !== resolvedDatasetId;
      if (isInitialLoad) setIsLoading(true);
      else setLoadingPage(true);

      try {
        // Cursor pagination — `afterIndex` keyset is O(1) per page regardless
        // of depth. Falls back to page=0 (no cursor) for the first page.
        const cursor = cursors[page] ?? null;
        const cursorParam = cursor !== null ? `&afterIndex=${cursor}` : '';
        const resp = await fetch(
          `/api/datasets?datasetId=${resolvedDatasetId}&rows=true&pageSize=${PREVIEW_PAGE_SIZE}${cursorParam}`
        );
        if (!resp.ok) throw new Error(`API error ${resp.status}`);
        const data = await resp.json();

        if (cancelled) return;

        setDsRecord(data.dataset || null);
        setRows(data.rows || []);
        setTotalRows(data.totalRows || 0);
        setHasMore(!!data.hasMore);
        // Remember the cursor for the next page so forward nav stays O(1).
        if (data.hasMore && typeof data.nextCursor === 'number') {
          setCursors(prev => {
            if (prev[page + 1] === data.nextCursor) return prev;
            const next = prev.slice(0, page + 1);
            next.push(data.nextCursor);
            return next;
          });
        }
        // Transactions don't change between page navigations, but the API
        // returns them anyway so we stay in sync if they do (cheap).
        setTransactions(data.transactions || []);
      } catch (err) {
        console.error('[DatasetDetail] Page fetch error:', err);
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setLoadingPage(false);
        }
      }
    };

    fetchPage();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, resolvedDatasetId, page, cursors]);

  // ── Cross-tab refresh on rebirth ──
  // SourceDetailView dispatches `storely:dataset-rebirth` after a successful
  // sync run that refreshed an orphaned dataset. We re-trigger the fetch by
  // bumping a counter that the page-fetch effect depends on. The result:
  // the orphan badge in the title clears in real-time without needing the
  // user to navigate away and back.
  const [rebirthTick, setRebirthTick] = useState(0);
  useEffect(() => {
    const handler = () => setRebirthTick(t => t + 1);
    window.addEventListener('storely:dataset-rebirth', handler);
    return () => window.removeEventListener('storely:dataset-rebirth', handler);
  }, []);
  useEffect(() => {
    if (rebirthTick === 0 || !resolvedDatasetId) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(`/api/datasets?datasetId=${resolvedDatasetId}`);
        if (!resp.ok || cancelled) return;
        const data = await resp.json();
        if (data.dataset) setDsRecord(data.dataset);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [rebirthTick, resolvedDatasetId, userId]);

  // Pagination handlers — bounded by totalRows / hasMore
  const handlePrevPage = useCallback(() => {
    setPage(p => Math.max(0, p - 1));
  }, []);
  const handleNextPage = useCallback(() => {
    if (hasMore) setPage(p => p + 1);
  }, [hasMore]);

  // ============================================================================
  // History metrics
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

  if (isLoading) {
    return (
      <div className={styles.dsContainer}>
        <div className={styles.dsLoading}>
          <div className={styles.dsSpinner} />
          Loading dataset…
        </div>
      </div>
    );
  }

  const hasData = rows.length > 0;
  const fileSize = dsRecord?.size_bytes ? formatBytes(dsRecord.size_bytes) : '0 B';
  const colCount = dsRecord?.column_count || columns.length;

  const TABS: { id: DsTab; label: string }[] = [
    { id: 'preview', label: 'Preview' },
    { id: 'history', label: 'History' },
    { id: 'details', label: 'Details' },
    { id: 'impact', label: 'Impact' },
  ];

  return (
    <div className={styles.dsContainer}>
      {/* ── MENU BAR ── */}
      <div className={styles.dsMenuBar}>
        <button className={styles.dsMenuBtn}>File ▾</button>
        <button className={styles.dsMenuBtn}>Help ▾</button>
        <div className={styles.dsMenuSep} />
        <span className={styles.dsMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
            <path d="M6 3v6a3 3 0 0 0 3 3h1" />
            <circle cx="6" cy="3" r="2" /><circle cx="12" cy="12" r="2" />
          </svg>
          {transactions.length || 1}
        </span>
        <span className={styles.dsMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
            <path d="M3 5h10M3 8h10M3 11h10" />
          </svg>
          master ▾
        </span>
      </div>

      {/* ── TAB BAR ── */}
      <div className={styles.dsTabBar}>
        {TABS.map(tab => (
          <button key={tab.id}
            className={`${styles.dsTab} ${activeTab === tab.id ? styles.dsTabActive : ''}`}
            onClick={() => setActiveTab(tab.id)}>
            {tab.label}
          </button>
        ))}
        <div className={styles.dsTabBarRight}>
          <button className={styles.dsActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M5 8h6M7 12h2" /></svg>
            SQL preview
          </button>
          <button className={styles.dsActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="8" cy="8" r="5" /><path d="M8 5v3l2 2" /></svg>
            Explore pipeline
          </button>
          <button className={styles.dsActionBtn}>All actions ▾</button>
          <button className={styles.dsActionBtnBuild}>Build</button>
        </div>
      </div>

      {/* ── BODY ── */}
      <div className={styles.dsBody}>

        {/* ══════════ PREVIEW TAB ══════════ */}
        {activeTab === 'preview' && (
          <>
            {/* Sidebar */}
            <div className={styles.dsSidebar}>
              <div className={styles.dsSidebarTitle} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <svg className={styles.dsSidebarTitleIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                  <path d="M10 2v3h3" />
                </svg>
                {fileName}
                <OrphanIndicator orphaned={dsRecord?.status === 'orphaned'} size={12} />
              </div>

              <div className={styles.dsSidebarTabs}>
                {(['about', 'columns', 'schedules'] as SidebarTab[]).map(tab => (
                  <button key={tab}
                    className={`${styles.dsSidebarTab} ${sidebarTab === tab ? styles.dsSidebarTabActive : ''}`}
                    onClick={() => setSidebarTab(tab)}>
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  </button>
                ))}
              </div>

              <div className={styles.dsSidebarContent}>
                {sidebarTab === 'about' && (
                  <>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Updated</span>
                      <span className={styles.dsMetaValue}>
                        {dsRecord?.updated_at ? formatTimeAgo(dsRecord.updated_at) : '—'}
                        {dsRecord?.status === 'active' && (
                          <>{' '}<svg width="12" height="12" viewBox="0 0 16 16" fill="#238551" style={{ verticalAlign: -1 }}>
                            <circle cx="8" cy="8" r="6" /><path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
                          </svg></>
                        )}
                      </span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Created</span>
                      <span className={styles.dsMetaValue}>
                        {dsRecord?.created_at ? formatTimeFull(dsRecord.created_at) : '—'}
                      </span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Location</span>
                      <span className={styles.dsMetaValue}>{dataset.outputFolder || `/Sources/${sourceName}/raw`}</span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Type</span>
                      <span className={styles.dsMetaValue}>Dataset</span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>RID</span>
                      <span className={styles.dsMetaValueMono}>
                        {(dsRecord?.id || dataset.name).substring(0, 28)}…
                        <button className={styles.dsMetaCopy} title="Copy" onClick={() => navigator.clipboard?.writeText(dsRecord?.id || '')}>📋</button>
                      </span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Size</span>
                      <span className={styles.dsMetaSize}>
                        {colCount} columns <span style={{ color: 'var(--ws-text-tertiary)' }}>·</span> {totalRows} rows <span style={{ color: 'var(--ws-text-tertiary)' }}>·</span> {fileSize}
                      </span>
                    </div>
                    <div className={styles.dsMetaField}>
                      <span className={styles.dsMetaLabel}>Updated via</span>
                      <span className={styles.dsMetaValueLink}>
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                          <circle cx="8" cy="8" r="5" /><path d="M8 4v4l3 1" />
                        </svg>
                        {' '}Data connection
                      </span>
                    </div>
                    <div className={styles.dsSidebarSection}>
                      <div className={styles.dsSidebarSectionHeader}><span className={styles.dsSidebarSectionTitle}>Tags</span></div>
                      <button className={styles.dsSidebarSectionLink}>Add tags</button>
                    </div>
                    <div className={styles.dsSidebarSection}>
                      <div className={styles.dsSidebarSectionHeader}>
                        <span className={styles.dsSidebarSectionTitle}>Inputs</span>
                        <button className={styles.dsSidebarSectionLink}>Explore data lineage</button>
                      </div>
                      <span className={styles.dsMetaValueLink}>
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                          <circle cx="8" cy="8" r="5" /><path d="M8 4v4l3 1" />
                        </svg>
                        {' '}Data Connection — {dataset.service.toUpperCase()} ({sourceName})
                      </span>
                    </div>
                  </>
                )}

                {sidebarTab === 'columns' && (
                  columns.length === 0 ? (
                    <span className={styles.dsSidebarSectionBody}>No columns detected. Run a sync to populate schema.</span>
                  ) : (
                    columns.map((col, i) => (
                      <div key={i} className={styles.colListItem}>
                        <span className={styles.colListName}>{col.name}</span>
                        <span className={styles.colListType}>{col.type}</span>
                      </div>
                    ))
                  )
                )}

                {sidebarTab === 'schedules' && (
                  <span className={styles.dsSidebarSectionBody}>
                    No schedules configured. Syncs are managed in the source&apos;s Edit syncs tab.
                  </span>
                )}
              </div>
            </div>

            {/* Main content */}
            <div className={styles.dsMainContent}>
              {hasData ? (
                <SchemaTableView
                  fileName={fileName}
                  rawContent=""
                  columns={columns}
                  rows={rowData}
                  pagination={{
                    page,
                    pageSize: PREVIEW_PAGE_SIZE,
                    totalRows,
                    hasMore,
                    loading: loadingPage,
                    onPrev: handlePrevPage,
                    onNext: handleNextPage,
                  }}
                />
              ) : (
                <>
                  <div className={styles.dsFileListHeader}>
                    <svg className={styles.dsFileListIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                      <path d="M10 2v3h3" />
                    </svg>
                    <span className={styles.dsFileListName}>{fileName}</span>
                    <div className={styles.dsFileListSearch}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5" />
                      </svg>
                      <input type="text" placeholder="Search files…" readOnly />
                    </div>
                    <div className={styles.dsFileListActions}>
                      <button className={styles.dsActionBtn}>Import</button>
                    </div>
                  </div>
                  <div className={styles.dsEmptyState}>
                    <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M12 6h16l8 8v22a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" />
                      <path d="M28 6v8h8" /><path d="M16 24h16M16 30h10" />
                    </svg>
                    <div className={styles.dsEmptyTitle}>No data available</div>
                    <div className={styles.dsEmptyDesc}>Run a sync to populate this dataset.</div>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {/* ══════════ HISTORY TAB — Node-style ══════════ */}
        {activeTab === 'history' && (
          <>
            {/* Left: Timeline */}
            <div style={{
              width: 280, flexShrink: 0, borderRight: '1px solid var(--ws-border-light)', overflow: 'auto',
            }}>
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '14px 16px', borderBottom: '1px solid var(--ws-border)',
              }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--ws-text)' }}>History</span>
                <button style={{
                  display: 'flex', alignItems: 'center', gap: 4, border: 'none',
                  background: 'none', color: 'var(--ws-text-secondary)', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                }}>
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4h12M5 8h6M7 12h2" /></svg>
                  Filter
                </button>
              </div>

              {transactions.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
                  No transactions yet. Run a sync to create history.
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
                      <div key={txn.id} style={{ display: 'flex', gap: 10, padding: '10px 16px', cursor: 'pointer' }}>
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
                            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text)' }}>
                              {formatTimeFull(txn.created_at)}
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', flexShrink: 0 }}>({dur})</span>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 2 }}>
                            {txn.type} •{' '}
                            <svg width="10" height="10" viewBox="0 0 16 16" fill={ok ? '#238551' : '#cd4246'} style={{ verticalAlign: -1 }}><circle cx="8" cy="8" r="6" /></svg>
                            {' '}build • {txn.row_count ?? 0} row{txn.row_count !== 1 ? 's' : ''}
                          </div>
                          {i === transactions.length - 1 && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 11, color: 'var(--ws-text-secondary)' }}>
                              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
                                <path d="M6 3v6a3 3 0 0 0 3 3h1" /><circle cx="6" cy="3" r="1.5" /><circle cx="12" cy="12" r="1.5" />
                              </svg>
                              master created
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Summary */}
            <div style={{ flex: 1, overflow: 'auto', padding: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' }}>Summary</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px', borderRadius: 4, border: '1px solid var(--ws-border-light)', color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-elevated)' }}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><rect x="2" y="3" width="12" height="11" rx="1" /><path d="M2 6h12M5 1v4M11 1v4" /></svg>
                    {dsRecord?.created_at ? formatDate(dsRecord.created_at) : '—'}
                  </span>
                  <span style={{ padding: '5px 12px', borderRadius: 4, border: '1px solid var(--ws-border-light)', color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-elevated)' }}>
                    {formatDate(new Date().toISOString())}
                  </span>
                  <button style={{
                    display: 'flex', alignItems: 'center', gap: 4, padding: '5px 12px', borderRadius: 4,
                    border: '1px solid var(--ws-border-light)', color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-elevated)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
                  }}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M2 6h12M5 2v3M11 2v3" /><rect x="2" y="3" width="12" height="11" rx="1" /></svg>
                    Job metrics
                  </button>
                </div>
              </div>

              {/* Metric cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 28 }}>
                {[
                  { value: historyMetrics.total, label: 'Total jobs', color: 'var(--ws-text)', border: 'var(--ws-border-light)' },
                  { value: historyMetrics.succeeded, label: 'Succeeded', color: '#238551', border: '#c6e6d5' },
                  { value: historyMetrics.failed, label: 'Failed', color: '#cd4246', border: '#f5c6cb' },
                  { value: `${historyMetrics.medianDuration}s`, label: 'Median duration', color: '#2d72d2', border: '#b3d4fc' },
                ].map(card => (
                  <div key={card.label} style={{
                    padding: '20px 16px', borderRadius: 6, border: `1px solid ${card.border}`,
                    background: 'var(--ws-bg-elevated)', textAlign: 'center',
                  }}>
                    <div style={{ fontSize: 28, fontWeight: 700, color: card.color, lineHeight: 1.2 }}>{card.value}</div>
                    <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 4 }}>{card.label}</div>
                  </div>
                ))}
              </div>

              {/* Job duration chart */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Job duration</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ws-text-secondary)', cursor: 'pointer' }}>
                    <div style={{ width: 32, height: 18, borderRadius: 9, background: '#2d72d2', position: 'relative' }}>
                      <div style={{ width: 14, height: 14, borderRadius: '50%', background: 'var(--ws-bg-elevated)', position: 'absolute', top: 2, right: 2 }} />
                    </div>
                    Show running average
                  </label>
                </div>

                {transactions.length > 0 ? (
                  <div style={{ border: '1px solid var(--ws-border)', borderRadius: 6, background: 'var(--ws-bg-subtle)', padding: '16px 16px 12px' }}>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: 100, width: 30, textAlign: 'right', fontSize: 10, color: 'var(--ws-text-tertiary)' }}>
                        <span>{Math.max(...historyMetrics.durations, 1).toFixed(0)}s</span>
                        <span>{(Math.max(...historyMetrics.durations, 1) / 2).toFixed(0)}s</span>
                        <span>0s</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, flex: 1, height: 100, borderBottom: '1px solid var(--ws-border-light)', borderLeft: '1px solid var(--ws-border-light)' }}>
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
                                opacity: 0.8, transition: 'opacity 0.15s', cursor: 'pointer',
                              }}
                              onMouseEnter={e => (e.currentTarget.style.opacity = '1')}
                              onMouseLeave={e => (e.currentTarget.style.opacity = '0.8')}
                            />
                          );
                        })}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 12, fontSize: 11, color: 'var(--ws-text-tertiary)', paddingLeft: 38 }}>
                      {[
                        { color: '#48AFF0', label: 'Starting' },
                        { color: '#2d72d2', label: 'Running' },
                        { color: '#238551', label: 'Succeeded' },
                        { color: '#cd4246', label: 'Failed' },
                        { color: 'var(--ws-text-tertiary)', label: 'Did not run' },
                      ].map(l => (
                        <span key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: l.color }} /> {l.label}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ border: '1px solid var(--ws-border)', borderRadius: 6, padding: 32, background: 'var(--ws-bg-subtle)', textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
                    No job history data available yet.
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ══════════ DETAILS TAB — Node sidebar nav ══════════ */}
        {activeTab === 'details' && (
          <>
            <div style={{ width: 220, flexShrink: 0, borderRight: '1px solid var(--ws-border-light)', overflow: 'auto', padding: '8px 0' }}>
              {([
                { id: 'about' as DetailSection, label: 'About' },
                { id: 'schema' as DetailSection, label: 'Schema' },
                { id: 'files' as DetailSection, label: 'Files' },
                { id: 'sync-status' as DetailSection, label: 'Sync status' },
              ]).map(s => (
                <button key={s.id} onClick={() => setDetailSection(s.id)}
                  className={`${styles.dsDetailNavItem} ${detailSection === s.id ? styles.dsDetailNavItemActive : ''}`}
                >{s.label}</button>
              ))}
            </div>

            <div style={{ flex: 1, overflow: 'auto', padding: 28 }}>
              {detailSection === 'about' && (
                <div style={{ maxWidth: 860 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5"><path d="M3 5h10M3 8h10M3 11h10" /></svg>
                    About
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 32 }}>
                    <table style={{ fontSize: 13, borderCollapse: 'collapse', width: '100%' }}>
                      <tbody>
                        {([
                          ['Last updated', dsRecord?.updated_at ? formatTimeFull(dsRecord.updated_at) : '—', true],
                          ['Columns', String(colCount), false],
                          ['Files', 'Total: 1\nDataset: 1', false],
                          ['Size', `Total: ${fileSize}\nDataset: ${fileSize}`, false],
                          ['Job type', 'Magritte build 1', false],
                          ['Dataset RID', dsRecord?.id || '—', false],
                        ] as [string, string, boolean][]).map(([label, value, isLink]) => (
                          <tr key={label} style={{ borderBottom: '1px solid var(--ws-border)' }}>
                            <td style={{ padding: '10px 12px 10px 0', color: 'var(--ws-text-secondary)', fontWeight: 500, verticalAlign: 'top', width: 110 }}>{label}</td>
                            <td style={{ padding: '10px 0', color: isLink ? '#2d72d2' : 'var(--ws-text)', whiteSpace: 'pre-line' }}>
                              {label === 'Dataset RID' ? (
                                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <code style={{ fontSize: 12, padding: '3px 8px', background: 'var(--ws-bg-subtle)', borderRadius: 3, border: '1px solid var(--ws-border-light)' }}>
                                    {value.substring(0, 28)}…
                                  </code>
                                  <button onClick={() => navigator.clipboard?.writeText(value)}
                                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ws-text-secondary)' }}>📋</button>
                                </span>
                              ) : value}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div>
                      <div style={{ marginBottom: 24 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>Inputs</span>
                          <button style={{ border: 'none', background: 'none', color: '#2d72d2', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5"><path d="M6 3v6a3 3 0 0 0 3 3h1" /><circle cx="6" cy="3" r="1.5" /><circle cx="12" cy="12" r="1.5" /></svg>
                            Explore lineage
                          </button>
                        </div>
                        <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>Data Connection — {dataset.service.toUpperCase()}</span>
                      </div>
                      <div>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>Outputs</span>
                        <p style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', margin: '8px 0 0' }}>No downstream consumers.</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {detailSection === 'schema' && (
                <div style={{ maxWidth: 800 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>Schema</h3>
                  {dsRecord?.schema && dsRecord.schema.length > 0 ? (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--ws-border-light)', textAlign: 'left' }}>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)', width: 40 }}>#</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Column</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Type</th>
                          <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Nullable</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dsRecord.schema.map((col, i) => (
                          <tr key={i} style={{ borderBottom: '1px solid var(--ws-border)' }}>
                            <td style={{ padding: '8px 12px', color: 'var(--ws-text-tertiary)' }}>{i + 1}</td>
                            <td style={{ padding: '8px 12px', fontWeight: 500 }}>{col.name}</td>
                            <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, color: 'var(--ws-text-secondary)' }}>{col.type}</td>
                            <td style={{ padding: '8px 12px', color: 'var(--ws-text-secondary)' }}>{col.nullable ? 'yes' : 'no'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>No schema available. Run a sync to populate.</p>
                  )}
                </div>
              )}

              {detailSection === 'files' && (
                <div style={{ maxWidth: 800 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 20px' }}>Files</h3>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid var(--ws-border-light)', textAlign: 'left' }}>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Name</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Size</th>
                        <th style={{ padding: '8px 12px', fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr style={{ borderBottom: '1px solid var(--ws-border)' }}>
                        <td style={{ padding: '8px 12px', fontWeight: 500 }}>{fileName}</td>
                        <td style={{ padding: '8px 12px', color: 'var(--ws-text-secondary)' }}>{fileSize}</td>
                        <td style={{ padding: '8px 12px', color: 'var(--ws-text-secondary)' }}>{totalRows}</td>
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
                    <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>
                      Last sync: <strong>{dsRecord?.last_sync_at ? formatTimeFull(dsRecord.last_sync_at) : (dsRecord?.updated_at ? formatTimeFull(dsRecord.updated_at) : '—')}</strong>
                    </span>
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>
                    This dataset is synced via Data Connection ({dataset.service}).
                    Schedule configuration is managed in the source&apos;s Edit Syncs tab.
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        {/* ══════════ IMPACT TAB — Phase 3 schema dependency report ══════════ */}
        {activeTab === 'impact' && dsRecord?.id && (
          <DatasetImpactPanel datasetId={dsRecord.id} />
        )}
      </div>

      {showRawPreview && rawContent && (
        <RawPreviewModal fileName={fileName} content={rawContent} onClose={() => setShowRawPreview(false)} />
      )}
    </div>
  );
}
