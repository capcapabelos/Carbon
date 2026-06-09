'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import styles from './bottomPanelDataset.module.css';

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
  datasetId: string;
  /** Override the title shown (chip + sidebar header). Used when previewing
   *  an artifact whose CONTENT is this dataset but whose IDENTITY differs —
   *  e.g. an output node previews its source/produced data under the
   *  output's own name, not the underlying dataset's. */
  displayName?: string;
  /** Hide the left metadata sidebar — show the content only, full-width.
   *  Used for outputs: the panel is the artifact's preview, not its
   *  source dataset's, so the source's metadata sidebar would mislead. */
  hideAbout?: boolean;
}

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

function StatusPill({ status, syncActive }: { status: string | null; syncActive: boolean }) {
  if (status === 'orphaned') {
    return <span className={`${styles.statusPill} ${styles.statusOrphan}`}>Orphaned</span>;
  }
  if (status === 'syncing' || syncActive) {
    return <span className={`${styles.statusPill} ${styles.statusSyncing}`}>Syncing</span>;
  }
  return <span className={`${styles.statusPill} ${styles.statusReady}`}>{status || 'Ready'}</span>;
}

export default function BottomPanelDatasetView({ datasetId, displayName, hideAbout }: Props) {
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [rows, setRows] = useState<DatasetRowItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Fetch dataset record + first-page rows. Same shape as the modal preview
  // — keeps the UI aligned across surfaces.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDataset(null);
    setRows([]);
    setTotalRows(0);
    (async () => {
      try {
        const params = new URLSearchParams({
          datasetId,
          rows: 'true',
          pageSize: '20',
        });
        const r = await fetch(`/api/datasets?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) {
          const text = await r.text().catch(() => '');
          throw new Error(text || `HTTP ${r.status}`);
        }
        const d = await r.json();
        if (cancelled) return;
        setDataset(d?.dataset ?? null);
        setRows(Array.isArray(d?.rows) ? d.rows : []);
        setTotalRows(typeof d?.totalRows === 'number' ? d.totalRows : 0);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Failed to load dataset');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId]);

  const allColumns = useMemo<SchemaColumn[]>(() => {
    if (dataset?.schema && dataset.schema.length > 0) return dataset.schema;
    if (rows.length > 0) {
      return Object.keys(rows[0].data).map((name) => ({ name, type: 'string', nullable: true }));
    }
    return [];
  }, [dataset, rows]);

  const filteredColumns = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allColumns;
    return allColumns.filter((c) => c.name.toLowerCase().includes(q));
  }, [allColumns, search]);

  if (loading) {
    return (
      <div className={styles.fullState}>
        <Loader2 size={16} className={styles.spinner} />
        <span>Loading dataset…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.fullState}>
        <div className={styles.fullStateIcon}>{renderIconByName('warning-sign', 28, '#dc2626')}</div>
        <div>Couldn’t load dataset.</div>
        <div className={styles.errorMsg}>{error}</div>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className={styles.fullState}>
        <div className={styles.fullStateIcon}>{renderIconByName('th', 28, 'currentColor')}</div>
        <div>Dataset not available.</div>
      </div>
    );
  }

  const display = displayName || dataset.display_name || dataset.name;
  const aboutRows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Name', value: display },
    { label: 'Type', value: 'Dataset' },
    { label: 'Source', value: dataset.service || '—' },
    { label: 'Rows', value: fmtNum(dataset.row_count) },
    { label: 'Columns', value: fmtNum(dataset.column_count) },
    { label: 'Size', value: fmtBytes(dataset.size_bytes) },
    { label: 'Status', value: <StatusPill status={dataset.status} syncActive={dataset.sync_active} /> },
    { label: 'Created', value: fmtDate(dataset.created_at) },
    { label: 'Last sync', value: fmtDate(dataset.last_sync_at) },
  ];

  return (
    <div className={hideAbout ? styles.rootFullPane : styles.root}>
      {/* LEFT — About (suppressed for outputs: the panel previews the
          artifact, not its source dataset, so the source's metadata
          sidebar would misrepresent it). */}
      {!hideAbout && (
        <aside className={styles.about}>
          <header className={styles.aboutHeader}>
            <span className={styles.aboutHeaderIcon}>{renderDatasetIcon(14)}</span>
            <span className={styles.aboutHeaderName} title={display}>{display}</span>
          </header>
          <div className={styles.aboutBody}>
            <dl className={styles.aboutGrid}>
              {aboutRows.map((r, i) => (
                <React.Fragment key={i}>
                  <dt className={styles.aboutLabel}>{r.label}</dt>
                  <dd className={styles.aboutValue}>{r.value}</dd>
                </React.Fragment>
              ))}
            </dl>
          </div>
        </aside>
      )}

      {/* RIGHT — Preview */}
      <main className={styles.preview}>
        <header className={styles.previewHeader}>
          <span className={styles.previewHeaderTag}>
            <span className={styles.previewHeaderTagIcon}>{renderDatasetIcon(13)}</span>
            <span className={styles.previewHeaderTagName} title={display}>{display}</span>
          </span>
          <span className={styles.previewMetaSpacer} />
          <span className={styles.previewMeta}>
            Showing {rows.length} {rows.length === 1 ? 'row' : 'rows'}
            {totalRows > rows.length ? ` of ${fmtNum(totalRows)}` : ''}
          </span>
          <span className={styles.previewMeta}>{allColumns.length} columns</span>
          <div className={styles.previewSearch}>
            <Search size={12} className={styles.previewSearchIcon} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search columns…"
              className={styles.previewSearchInput}
            />
          </div>
        </header>

        <div className={styles.previewTableOuter}>
          {filteredColumns.length === 0 ? (
            <div className={styles.fullState}>
              <div className={styles.fullStateIcon}>{renderIconByName('th', 28, 'currentColor')}</div>
              <div>
                {allColumns.length === 0
                  ? 'This dataset has no schema yet.'
                  : `No columns match “${search}”.`}
              </div>
            </div>
          ) : (
            <>
              <div className={styles.previewTableInner}>
                <table className={styles.previewTable}>
                  <thead>
                    <tr>
                      <th className={styles.thNum}>#</th>
                      {filteredColumns.map((col) => (
                        <th key={col.name} className={styles.th}>
                          <span className={styles.thInner}>
                            <span className={styles.thName}>{col.name}</span>
                            <TypeBadge type={col.type} />
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => (
                      <tr key={row.row_index ?? idx} className={idx % 2 === 1 ? styles.trStripe : ''}>
                        <td className={styles.tdNum}>{(row.row_index ?? idx) + 1}</td>
                        {filteredColumns.map((col) => (
                          <td key={col.name} className={styles.td}>
                            {renderCell(row.data[col.name])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length === 0 && (
                <div className={styles.previewEmptyBadge}>
                  {renderIconByName('help', 32, 'currentColor')}
                  <div>No rows in this dataset yet</div>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
