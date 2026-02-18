// components/sources/explore/actions/DatasetDetailView.tsx
// Palantir Foundry — Full dataset detail view v2.0
//
// v2.0 CHANGES:
// - READS FROM: GET /api/datasets?userId=X&datasetId=Z&rows=true
//   instead of GET /api/raw_data (data_signals)
// - Dataset schema comes from datasets.schema (ColumnSchema[])
// - Rows come from dataset_rows.data (JSONB) — already structured
// - No more CSV/markdown parsing — data is native JSON
// - SchemaTableView receives typed columns + rows directly
// - Transaction history from dataset_transactions

'use client';

import React, { useState, useEffect, useMemo } from 'react';
import styles from './actions.module.css';
import RawPreviewModal from './RawPreviewModal';
import SchemaTableView from './SchemaTableView';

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

type DsTab = 'preview' | 'history' | 'details' | 'health' | 'compare';
type SidebarTab = 'about' | 'columns' | 'schedules';

// ============================================================================
// TYPE MAPPING
// ============================================================================

function mapColumnType(dbType: string): 'string' | 'integer' | 'number' | 'datetime' | 'boolean' {
  const t = dbType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint') return 'integer';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real') return 'number';
  if (t.includes('timestamp') || t.includes('date') || t.includes('time') || t === 'datetime') return 'datetime';
  if (t === 'boolean' || t === 'bool') return 'boolean';
  return 'string';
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
  const [isLoading, setIsLoading] = useState(true);
  const [showRawPreview, setShowRawPreview] = useState(false);

  const [dsRecord, setDsRecord] = useState<DatasetRecord | null>(null);
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const DB_SERVICES = new Set(['oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb']);
  const isDatabase = DB_SERVICES.has(dataset.service);
  // Use display_name from dsRecord when available, fallback to dataset.name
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
  // FETCH from /api/datasets
  // ============================================================================

  useEffect(() => {
    let cancelled = false;

    const fetchDataset = async () => {
      setIsLoading(true);
      try {
        let datasetId = dataset.datasetId;

        // If no datasetId, look it up by credential+name or service+name
        if (!datasetId) {
          const lookupParams = new URLSearchParams({ userId });
          if (dataset.credentialId) {
            lookupParams.set('credentialId', dataset.credentialId);
          }
          lookupParams.set('service', dataset.service);
          const lookupResp = await fetch(`/api/datasets?${lookupParams}`);
          if (lookupResp.ok) {
            const lookupData = await lookupResp.json();
            const datasets = lookupData.datasets || [];
            // Try exact match by name + service
            let match = datasets.find(
              (d: any) => d.name === dataset.name && d.service === dataset.service
            );
            // Fallback: match by name only
            if (!match) {
              match = datasets.find((d: any) => d.name === dataset.name);
            }
            // Fallback: match by display_name (for per-resource datasets like notion_{pageId})
            if (!match) {
              match = datasets.find(
                (d: any) => d.display_name === dataset.name && d.service === dataset.service
              );
            }
            if (!match) {
              match = datasets.find((d: any) => d.display_name === dataset.name);
            }
            if (match) datasetId = match.id;
          }
        }

        if (!datasetId) {
          if (!cancelled) setIsLoading(false);
          return;
        }

        const resp = await fetch(
          `/api/datasets?userId=${userId}&datasetId=${datasetId}&rows=true&pageSize=500`
        );
        if (!resp.ok) throw new Error(`API error ${resp.status}`);
        const data = await resp.json();

        if (cancelled) return;

        setDsRecord(data.dataset || null);
        setRows(data.rows || []);
        setTotalRows(data.totalRows || 0);
        setTransactions(data.transactions || []);
      } catch (err) {
        console.error('[DatasetDetail] Fetch error:', err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchDataset();
    return () => { cancelled = true; };
  }, [userId, dataset.datasetId, dataset.name, dataset.service, dataset.credentialId]);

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
            <circle cx="6" cy="3" r="2" /><circle cx="12" cy="12" r="2" />
          </svg>
          {transactions.length || 1}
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
          <button key={tab}
            className={`${styles.dsTab} ${activeTab === tab ? styles.dsTabActive : ''}`}
            onClick={() => setActiveTab(tab)}>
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
              <circle cx="8" cy="8" r="5" /><path d="M8 5v3l2 2" />
            </svg>
            Explore pipeline
          </button>
          <button className={styles.dsActionBtn}>All actions ▾</button>
          <button className={styles.dsActionBtnBuild}>Build</button>
        </div>
      </div>

      {/* ── BODY ── */}
      <div className={styles.dsBody}>
        {/* ── SIDEBAR ── */}
        <div className={styles.dsSidebar}>
          <div className={styles.dsSidebarTitle}>
            <svg className={styles.dsSidebarTitleIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 2h7l3 3v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
              <path d="M10 2v3h3" />
            </svg>
            {fileName}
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
                        <circle cx="8" cy="8" r="6" />
                        <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
                      </svg></>
                    )}
                  </span>
                </div>
                <div className={styles.dsMetaField}>
                  <span className={styles.dsMetaLabel}>Created</span>
                  <span className={styles.dsMetaValue}>{dsRecord?.created_at ? formatTimeAgo(dsRecord.created_at) : '—'}</span>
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
                    {colCount} columns <span style={{ color: '#a7b6c2' }}>·</span> {totalRows} rows <span style={{ color: '#a7b6c2' }}>·</span> {fileSize}
                    <span className={styles.dsMetaSizeInfo} title="Size of stored data">i</span>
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
                    <span className={styles.dsSidebarSectionTitle}>Data Health</span>
                    <button className={styles.dsSidebarSectionLink}>View details</button>
                  </div>
                  <span className={styles.dsSidebarSectionBody}>There are no monitors configured for this resource.</span>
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
                <div className={styles.dsSidebarSection}>
                  <div className={styles.dsSidebarSectionHeader}><span className={styles.dsSidebarSectionTitle}>Custom metadata</span></div>
                  <button className={styles.dsSidebarSectionLink}>Add custom metadata</button>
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

        {/* ── MAIN CONTENT ── */}
        <div className={styles.dsMainContent}>
          {activeTab === 'preview' && (
            hasData ? (
              <SchemaTableView
                fileName={fileName}
                rawContent=""
                columns={columns}
                rows={rowData}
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
            )
          )}

          {activeTab === 'history' && (
            transactions.length > 0 ? (
              <div style={{ padding: 20 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #e1e8ed', textAlign: 'left' }}>
                      <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Type</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Status</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Rows</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Created</th>
                      <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Committed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map(txn => (
                      <tr key={txn.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                        <td style={{ padding: '8px 12px' }}>
                          <span style={{ padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, textTransform: 'uppercase', background: txn.type === 'SNAPSHOT' ? '#e1f5fe' : '#f3e5f5', color: txn.type === 'SNAPSHOT' ? '#0277bd' : '#7b1fa2' }}>{txn.type}</span>
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <span style={{ padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: txn.status === 'committed' ? '#e8f5e9' : '#fff3e0', color: txn.status === 'committed' ? '#2e7d32' : '#e65100' }}>{txn.status}</span>
                        </td>
                        <td style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>{txn.row_count ?? '—'}</td>
                        <td style={{ padding: '8px 12px', color: '#5c7080' }}>{formatTimeAgo(txn.created_at)}</td>
                        <td style={{ padding: '8px 12px', color: '#5c7080' }}>{txn.committed_at ? formatTimeAgo(txn.committed_at) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.dsEmptyState}>
                <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <circle cx="24" cy="24" r="16" /><path d="M24 14v10l6 6" />
                </svg>
                <div className={styles.dsEmptyTitle}>Transaction History</div>
                <div className={styles.dsEmptyDesc}>No transactions yet. Run a sync to create the first transaction.</div>
              </div>
            )
          )}

          {activeTab === 'details' && dsRecord && (
            <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#1a1a2e' }}>Schema</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e1e8ed', textAlign: 'left' }}>
                    <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>#</th>
                    <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Column</th>
                    <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Type</th>
                    <th style={{ padding: '8px 12px', fontWeight: 600, color: '#5c7080' }}>Nullable</th>
                  </tr>
                </thead>
                <tbody>
                  {(dsRecord.schema || []).map((col, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid #f0f0f0' }}>
                      <td style={{ padding: '8px 12px', color: '#a7b6c2' }}>{i + 1}</td>
                      <td style={{ padding: '8px 12px', fontWeight: 500 }}>{col.name}</td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, color: '#5c7080' }}>{col.type}</td>
                      <td style={{ padding: '8px 12px', color: '#5c7080' }}>{col.nullable ? 'yes' : 'no'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'details' && !dsRecord && (
            <div className={styles.dsEmptyState}><div className={styles.dsEmptyTitle}>No schema available</div></div>
          )}

          {activeTab === 'health' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M6 24h8l4-12 4 24 4-16 4 8h12" />
              </svg>
              <div className={styles.dsEmptyTitle}>Data Health</div>
              <div className={styles.dsEmptyDesc}>No health monitors configured.</div>
            </div>
          )}

          {activeTab === 'compare' && (
            <div className={styles.dsEmptyState}>
              <svg className={styles.dsEmptyIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="4" y="8" width="16" height="32" rx="2" /><rect x="28" y="8" width="16" height="32" rx="2" />
                <path d="M22 24h4" />
              </svg>
              <div className={styles.dsEmptyTitle}>Compare</div>
              <div className={styles.dsEmptyDesc}>Compare between branches or transactions.</div>
            </div>
          )}
        </div>
      </div>

      {showRawPreview && rawContent && (
        <RawPreviewModal fileName={fileName} content={rawContent} onClose={() => setShowRawPreview(false)} />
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