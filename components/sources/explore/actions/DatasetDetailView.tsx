// components/sources/explore/actions/DatasetDetailView.tsx
// Palantir Foundry — Full dataset detail view
//
// ARCHITECTURE:
//   ┌─────────────────────────────────────────────────────────────────────┐
//   │ Breadcrumb: Source folder ▸ raw ▸ dataset_name                     │
//   ├─────────────────────────────────────────────────────────────────────┤
//   │ File ▾  Help ▾  │  📊 1  │  🌿 master ▾                           │
//   ├─────────────────────────────────────────────────────────────────────┤
//   │ Preview │ History │ Details │ Health │ Compare    [Actions] [Build] │
//   ├───────────────────┬─────────────────────────────────────────────────┤
//   │ SIDEBAR           │  MAIN CONTENT                                  │
//   │                   │                                                │
//   │ 📄 dataset.csv    │  📄 dataset.csv     🔍 Search     [Apply sch] │
//   │                   │  ┌─────────────────────────────────────────┐   │
//   │ About | Columns   │  │ 📄 dataset.csv (3.3KB)  [Preview] [DL] │   │
//   │                   │  └─────────────────────────────────────────┘   │
//   │ Updated: 3m ago   │                                                │
//   │ Created: 3m ago   │    OR (when schema applied):                   │
//   │ Location: /path   │                                                │
//   │ Type: Dataset     │  row# │ col1    │ col2      │ col3             │
//   │ RID: uuid         │      │ »string │ »integer  │ ⊙datetime        │
//   │ Size: 6 col 1 fi  │  1   │ val     │ 100       │ 2023-10-10       │
//   │ Updated via: DC   │  2   │ val     │ 99        │ 2023-10-10       │
//   │                   │  ... │ ...     │ ...       │ ...              │
//   │ Tags              │                                                │
//   │ Data Health       │                                                │
//   │ Inputs            │                                                │
//   └───────────────────┴─────────────────────────────────────────────────┘
//
// FETCHES FROM: GET /api/data-signals?userId=X&service=Y&table=Z
// Returns: { signals: [{ raw_content, summary, metadata, ... }] }

'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import styles from './actions.module.css';
import RawPreviewModal from './RawPreviewModal';
import SchemaTableView from './SchemaTableView';

// ============================================================================
// TYPES
// ============================================================================

export interface DatasetInfo {
  /** Display name (table/file name) */
  name: string;
  /** Service type: postgresql, mysql, box, notion, drive, etc. */
  service: string;
  /** Output folder path from wizard */
  outputFolder: string;
  /** source_id in data_signals (or pattern to match) */
  sourceId?: string;
  /** Status from sync */
  status: 'succeeded' | 'running' | 'failed' | 'pending';
}

interface DatasetDetailViewProps {
  dataset: DatasetInfo;
  userId: string;
  sourceName: string;
  onBack: () => void;
}

type DsTab = 'preview' | 'history' | 'details' | 'health' | 'compare';
type SidebarTab = 'about' | 'columns' | 'schedules';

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
  const [rawContent, setRawContent] = useState<string | null>(null);
  const [summary, setSummary] = useState<string>('');
  const [metadata, setMetadata] = useState<Record<string, any>>({});
  const [signalCreatedAt, setSignalCreatedAt] = useState<string | null>(null);
  const [signalUpdatedAt, setSignalUpdatedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showRawPreview, setShowRawPreview] = useState(false);
  const [schemaApplied, setSchemaApplied] = useState(false);

  // ── Derived ──
  const DB_SERVICES = new Set(['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb']);
  const isDatabase = DB_SERVICES.has(dataset.service);
  const fileName = isDatabase ? `${dataset.name}.csv` : dataset.name;

  // For DB services, we know the exact sourceId pattern
  // For Box/Notion/Drive, sourceId may not be known — we'll search by name
  const dsId = useMemo(() => {
    if (dataset.sourceId) return dataset.sourceId;
    if (isDatabase) return `${dataset.service}:${userId}:profile:${dataset.name}`;
    return null; // Will search by name
  }, [dataset.service, dataset.sourceId, userId, dataset.name, isDatabase]);

  // ============================================================================
  // FETCH data_signal
  // ============================================================================

  useEffect(() => {
    let cancelled = false;

    const fetchSignal = async () => {
      setIsLoading(true);
      try {
        let url: string;
        if (dsId) {
          // Exact sourceId match (DB services or known sourceId)
          url = `/api/raw_data?userId=${userId}&sourceId=${encodeURIComponent(dsId)}`;
        } else {
          // Name-based search (Box, Notion, Drive files)
          url = `/api/raw_data?userId=${userId}&name=${encodeURIComponent(dataset.name)}`;
        }

        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`API error ${resp.status}`);
        const data = await resp.json();

        if (cancelled) return;

        if (data.signals && data.signals.length > 0) {
          const signal = data.signals[0];
          setRawContent(signal.raw_content || '');
          setSummary(signal.summary || '');
          setMetadata(signal.metadata || {});
          setSignalCreatedAt(signal.created_at);
          setSignalUpdatedAt(signal.updated_at);
        } else {
          setRawContent('');
        }
      } catch (err) {
        console.error('[DatasetDetail] Fetch error:', err);
        if (!cancelled) setRawContent('');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchSignal();
    return () => { cancelled = true; };
  }, [userId, dsId, dataset.sourceId, dataset.name]);

  // ── Parsed columns for sidebar ──
  const parsedInfo = useMemo(() => {
    if (!rawContent) return { columns: [] as { name: string; type: string }[], rowCount: 0, fileSize: '' };

    // Quick parse to get column info
    const lines = rawContent.split('\n').filter(l => l.trim());

    // Try CSV header
    const firstLine = lines[0] || '';
    const commaCount = (firstLine.match(/,/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;
    const delimiter = tabCount > commaCount ? '\t' : ',';
    const headers = firstLine.split(delimiter).map(h => h.trim().replace(/^"|"$/g, ''));

    const looksLikeCSV = headers.length >= 2 &&
      headers.every(h => /^[a-zA-Z_][\w\s.-]*$/.test(h)) &&
      !firstLine.startsWith('#');

    // If not CSV, try extracting from markdown (key: value lines)
    if (!looksLikeCSV) {
      const keys = new Set<string>();
      for (const line of lines) {
        const match = line.match(/^- ([^:]+):/);
        if (match) keys.add(match[1].trim());
      }
      return {
        columns: [...keys].map(k => ({ name: k, type: 'string' })),
        rowCount: lines.filter(l => /^\*\*Row \d+:\*\*$/.test(l.trim())).length,
        fileSize: formatBytes(rawContent.length),
      };
    }

    const dataLines = lines.slice(1).filter(l => !l.startsWith('#'));
    return {
      columns: headers.map(h => ({ name: h, type: inferTypeQuick(dataLines, headers, h, delimiter) })),
      rowCount: dataLines.length,
      fileSize: formatBytes(rawContent.length),
    };
  }, [rawContent]);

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

  return (
    <div className={styles.dsContainer}>

      {/* ── MENU BAR ── */}
      <div className={styles.dsMenuBar}>
        <button className={styles.dsMenuBtn}>File ▾</button>
        <button className={styles.dsMenuBtn}>Help ▾</button>
        <div className={styles.dsMenuSep} />
        <span className={styles.dsMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.5">
            <path d="M6 3v6a3 3 0 0 0 3 3h1" />
            <circle cx="6" cy="3" r="2" />
            <circle cx="12" cy="12" r="2" />
          </svg>
          1
        </span>
        <span className={styles.dsMenuBranch}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.5">
            <path d="M3 5h10M3 8h10M3 11h10" />
          </svg>
          master ▾
        </span>
      </div>

      {/* ── TAB BAR ── */}
      <div className={styles.dsTabBar}>
        {(['preview', 'history', 'details', 'health', 'compare'] as DsTab[]).map(tab => (
          <button
            key={tab}
            className={`${styles.dsTab} ${activeTab === tab ? styles.dsTabActive : ''}`}
            onClick={() => setActiveTab(tab)}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}

        <div className={styles.dsTabBarRight}>
          <button className={styles.dsActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 4h12M5 8h6M7 12h2" />
            </svg>
            SQL preview
          </button>
          <button className={styles.dsActionBtn}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="5" />
              <path d="M8 5v3l2 2" />
            </svg>
            Explore pipeline
          </button>
          <button className={styles.dsActionBtn}>All actions ▾</button>
          <button className={styles.dsActionBtnBuild}>Build</button>
        </div>
      </div>

      {/* ── BODY (sidebar + content) ── */}
      <div className={styles.dsBody}>
        {/* ────── SIDEBAR ────── */}
        <div className={styles.dsSidebar}>
          <div className={styles.dsSidebarTitle}>
            <svg className={styles.dsSidebarTitleIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
              <path d="M10 2v3h3" />
            </svg>
            {fileName}
          </div>

          {/* Sidebar sub-tabs */}
          <div className={styles.dsSidebarTabs}>
            {(['about', 'columns', 'schedules'] as SidebarTab[]).map(tab => (
              <button
                key={tab}
                className={`${styles.dsSidebarTab} ${sidebarTab === tab ? styles.dsSidebarTabActive : ''}`}
                onClick={() => setSidebarTab(tab)}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <div className={styles.dsSidebarContent}>
            {sidebarTab === 'about' && (
              <>
                {/* Updated */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Updated</span>
                  <span className={styles.dsMetaValue}>
                    {signalUpdatedAt ? formatTimeAgo(signalUpdatedAt) : '—'}
                    {' '}
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="#238551" style={{ verticalAlign: -1 }}>
                      <circle cx="8" cy="8" r="6" />
                      <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
                    </svg>
                  </span>
                </div>

                {/* Created */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Created</span>
                  <span className={styles.dsMetaValue}>
                    {signalCreatedAt ? formatTimeAgo(signalCreatedAt) : '—'}
                  </span>
                </div>

                {/* Location */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Location</span>
                  <span className={styles.dsMetaValue}>
                    {dataset.outputFolder || `/Sources/${sourceName}/raw`}
                  </span>
                </div>

                {/* Type */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Type</span>
                  <span className={styles.dsMetaValue}>Dataset</span>
                </div>

                {/* RID */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>RID</span>
                  <span className={styles.dsMetaValueMono}>
                    {(dsId || dataset.name).substring(0, 28)}…
                    <button className={styles.dsMetaCopy} title="Copy" onClick={() => navigator.clipboard?.writeText(dsId || dataset.name)}>
                      📋
                    </button>
                  </span>
                </div>

                {/* Size */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Size</span>
                  <span className={styles.dsMetaSize}>
                    {parsedInfo.columns.length} columns
                    <span style={{ color: '#a7b6c2' }}>·</span>
                    1 file
                    <span style={{ color: '#a7b6c2' }}>·</span>
                    {parsedInfo.fileSize}
                    <span className={styles.dsMetaSizeInfo} title="Approximate size of raw data">i</span>
                  </span>
                </div>

                {/* Updated via */}
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Updated via</span>
                  <span className={styles.dsMetaValueLink}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                      <circle cx="8" cy="8" r="5" />
                      <path d="M8 4v4l3 1" />
                    </svg>
                    {' '}Data connection
                  </span>
                </div>

                {/* Tags */}
                <div className={styles.dsSidebarSection}>
                  <div className={styles.dsSidebarSectionHeader}>
                    <span className={styles.dsSidebarSectionTitle}>Tags</span>
                  </div>
                  <button className={styles.dsSidebarSectionLink}>Add tags</button>
                </div>

                {/* Data Health */}
                <div className={styles.dsSidebarSection}>
                  <div className={styles.dsSidebarSectionHeader}>
                    <span className={styles.dsSidebarSectionTitle}>Data Health</span>
                    <button className={styles.dsSidebarSectionLink}>View details</button>
                  </div>
                  <span className={styles.dsSidebarSectionBody}>
                    There are no monitors configured for this resource.
                  </span>
                </div>

                {/* Inputs */}
                <div className={styles.dsSidebarSection}>
                  <div className={styles.dsSidebarSectionHeader}>
                    <span className={styles.dsSidebarSectionTitle}>Inputs</span>
                    <button className={styles.dsSidebarSectionLink}>Explore data lineage</button>
                  </div>
                  <span className={styles.dsMetaValueLink}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#2d72d2" strokeWidth="1.5" style={{ verticalAlign: -1 }}>
                      <circle cx="8" cy="8" r="5" />
                      <path d="M8 4v4l3 1" />
                    </svg>
                    {' '}Data Connection — {dataset.service.toUpperCase()} ({sourceName})
                  </span>
                </div>

                {/* Custom metadata */}
                <div className={styles.dsSidebarSection}>
                  <div className={styles.dsSidebarSectionHeader}>
                    <span className={styles.dsSidebarSectionTitle}>Custom metadata</span>
                  </div>
                  <button className={styles.dsSidebarSectionLink}>Add custom metadata</button>
                </div>
              </>
            )}

            {sidebarTab === 'columns' && (
              <>
                {parsedInfo.columns.length === 0 ? (
                  <span className={styles.dsSidebarSectionBody}>
                    No columns detected. Apply a schema to see column info.
                  </span>
                ) : (
                  parsedInfo.columns.map((col, i) => (
                    <div key={i} className={styles.colListItem}>
                      <span className={styles.colListName}>{col.name}</span>
                      <span className={styles.colListType}>{col.type}</span>
                    </div>
                  ))
                )}
              </>
            )}

            {sidebarTab === 'schedules' && (
              <span className={styles.dsSidebarSectionBody}>
                No schedules configured. Syncs are managed in the source&apos;s Edit syncs tab.
              </span>
            )}
          </div>
        </div>

        {/* ────── MAIN CONTENT ────── */}
        <div className={styles.dsMainContent}>
          {activeTab === 'preview' && (
            schemaApplied ? (
              /* ── Schema Table View ── */
              <SchemaTableView
                fileName={fileName}
                rawContent={rawContent || ''}
              />
            ) : (
              /* ── File List View (default) ── */
              <>
                <div className={styles.dsFileListHeader}>
                  <svg className={styles.dsFileListIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                    <path d="M10 2v3h3" />
                  </svg>
                  <span className={styles.dsFileListName}>{fileName}</span>

                  <div className={styles.dsFileListSearch}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="7" cy="7" r="5" />
                      <path d="M11 11l3.5 3.5" />
                    </svg>
                    <input type="text" placeholder="Search files…" readOnly />
                  </div>

                  <div className={styles.dsFileListActions}>
                    <label style={{ fontSize: 12, color: '#5c7080', display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" style={{ margin: 0 }} />
                      Show hidden files
                    </label>
                    <span style={{ color: '#a7b6c2', cursor: 'help', fontWeight: 700 }} title="Help">❓</span>
                    <button className={styles.dsActionBtn}>Import</button>
                    <button className={styles.dsActionBtnPrimary} onClick={() => setSchemaApplied(true)}>
                      Apply a schema
                    </button>
                  </div>
                </div>

                {/* File row */}
                <div className={styles.dsFileRow}>
                  <svg className={styles.dsFileIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                    <path d="M10 2v3h3" />
                  </svg>
                  <span className={styles.dsFileName}>{fileName} ({parsedInfo.fileSize})</span>
                  <button
                    className={styles.dsFileAction}
                    onClick={() => setShowRawPreview(true)}
                  >
                    Preview
                  </button>
                  <button className={styles.dsFileAction}>Download</button>
                </div>

                {/* Empty space */}
                {!rawContent && (
                  <div className={styles.dsEmptyState}>
                    <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M12 6h16l8 8v22a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" />
                      <path d="M28 6v8h8" />
                      <path d="M16 24h16M16 30h10" />
                    </svg>
                    <div className={styles.dsEmptyTitle}>No data available</div>
                    <div className={styles.dsEmptyDesc}>
                      Run a sync to populate this dataset, then click &quot;Apply a schema&quot; to view the structured data.
                    </div>
                  </div>
                )}
              </>
            )
          )}

          {activeTab === 'history' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="24" cy="24" r="16" />
                <path d="M24 14v10l6 6" />
              </svg>
              <div className={styles.dsEmptyTitle}>Transaction History</div>
              <div className={styles.dsEmptyDesc}>
                Shows all transactions that have modified this dataset. Syncs from the data connection will appear here.
              </div>
            </div>
          )}

          {activeTab === 'details' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="8" y="8" width="32" height="32" rx="4" />
                <path d="M8 20h32M20 8v32" />
              </svg>
              <div className={styles.dsEmptyTitle}>Dataset Details</div>
              <div className={styles.dsEmptyDesc}>
                View schema information, column types, and statistics for this dataset.
              </div>
            </div>
          )}

          {activeTab === 'health' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M6 24h8l4-12 4 24 4-16 4 8h12" />
              </svg>
              <div className={styles.dsEmptyTitle}>Data Health</div>
              <div className={styles.dsEmptyDesc}>
                No health monitors configured. Add monitors to track data quality over time.
              </div>
            </div>
          )}

          {activeTab === 'compare' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="4" y="8" width="16" height="32" rx="2" />
                <rect x="28" y="8" width="16" height="32" rx="2" />
                <path d="M22 24h4" />
              </svg>
              <div className={styles.dsEmptyTitle}>Compare</div>
              <div className={styles.dsEmptyDesc}>
                Compare this dataset between different branches or transactions.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── RAW PREVIEW MODAL ── */}
      {showRawPreview && rawContent && (
        <RawPreviewModal
          fileName={fileName}
          content={rawContent}
          onClose={() => setShowRawPreview(false)}
        />
      )}
    </div>
  );
}

// ============================================================================
// UTILS
// ============================================================================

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
  if (mins < 60) return `${mins} minute${mins !== 1 ? 's' : ''} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours !== 1 ? 's' : ''} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days !== 1 ? 's' : ''} ago`;
}

/** Quick type inference without full parsing */
function inferTypeQuick(
  dataLines: string[],
  headers: string[],
  columnName: string,
  delimiter: string
): string {
  const colIdx = headers.indexOf(columnName);
  if (colIdx === -1) return 'string';

  const samples = dataLines.slice(0, 15)
    .map(l => l.split(delimiter)[colIdx]?.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);

  if (samples.length === 0) return 'string';
  if (samples.every(v => /^-?\d+$/.test(v!))) return 'integer';
  if (samples.every(v => /^-?\d+(\.\d+)?$/.test(v!))) return 'number';
  if (samples.every(v => /^\d{4}-\d{2}-\d{2}/.test(v!))) return 'datetime';
  if (samples.every(v => v === 'true' || v === 'false')) return 'boolean';
  return 'string';
}