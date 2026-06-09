'use client';

// components/workspace/tabs/pipelines/BottomPanelOperatorView.tsx
// ═══════════════════════════════════════════════════════════════════
// Selection preview for a single-output operator artifact in the
// bottom panel. Unified for both Transform paths AND Joins — they
// share the same downstream contract (one transform_paths row → one
// output dataset → same preview UX) and only differ visually by chip
// icon + label colour.
//
// Foundry-aligned layout (same as the Split preview's chrome):
//   - Left sidebar: operator chip + inline error banner + the column
//     browser (search input over a scrollable list of columns, each
//     showing its TypeBadge). The browser stays present even when the
//     output has zero rows so the user can still inspect the schema.
//   - Right pane: the chain's single output dataset, rendered as a
//     column-header + rows table. Search is sidebar-driven (matches
//     Foundry), so the right pane's header is metadata-only.
//
// Architecture: fetch state lives in the parent so both panes read
// the same schema/rows. Without hoisting, the sidebar's column list
// would need an independent fetch (wasted call) or a callback (extra
// indirection); a single owning component is cleaner.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import styles from './bottomPanelDataset.module.css';

interface SchemaColumn { name: string; type: string; nullable: boolean }

interface DatasetRowItem {
  row_index: number;
  data: Record<string, any>;
}

interface DatasetResponse {
  id: string;
  schema: SchemaColumn[] | null;
  row_count: number | null;
  column_count: number | null;
}

/** Normalised shape both transform_path and pipeline_join nodes adapt
 *  to before reaching this view. The canvas's `selectedOperatorData`
 *  memo owns the projection; this component stays agnostic of which
 *  underlying ReactFlow node type produced it. */
export interface OperatorPreviewData {
  kind: 'transform' | 'join';
  /** Display label (e.g. "Transform path (2)" or "Join (1)"). */
  name: string;
  status: 'pending' | 'running' | 'success' | 'error';
  errorMessage?: string;
  /** Null when the artifact hasn't been applied yet (no output dataset
   *  created). The not-materialised state surface handles this. */
  outputDatasetId: string | null;
}

interface Props {
  data: OperatorPreviewData;
}

const KIND_ICON: Record<OperatorPreviewData['kind'], React.ReactNode> = {
  transform: renderIconByName('path', 14, '#7C3AED'),
  join:      renderIconByName('join-table', 14, '#166534'),
};

/** Right-pane message when the artifact's output isn't built yet. */
const KIND_NOT_MATERIALISED: Record<OperatorPreviewData['kind'], string> = {
  transform: 'Apply the transform path to preview the output.',
  join:      'Apply the join to preview the output.',
};

function fmtNum(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 10_000 ? 0 : 1) + 'k';
  return n.toLocaleString();
}

function renderCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function BottomPanelOperatorView({ data }: Props) {
  const isError   = data.status === 'error';
  const hasOutput = data.outputDatasetId != null && data.outputDatasetId !== '';
  const datasetId = !isError && hasOutput ? data.outputDatasetId : null;

  const [schema, setSchema] = useState<SchemaColumn[]>([]);
  const [rows, setRows] = useState<DatasetRowItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  // The output dataset isn't built yet (a 404): for a model / output that's
  // not an error — the artifact just hasn't deployed. Show the known schema
  // and tell the user rows arrive on deploy.
  const [notMaterialised, setNotMaterialised] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!datasetId) {
      setSchema([]); setRows([]); setTotalRows(0); setLoading(false);
      setFetchError(null); setNotMaterialised(false);
      return;
    }
    let cancelled = false;
    setLoading(true); setFetchError(null); setNotMaterialised(false);
    setSchema([]); setRows([]); setTotalRows(0);
    (async () => {
      try {
        const params = new URLSearchParams({ datasetId, rows: 'true', pageSize: '20' });
        const r = await fetch(`/api/datasets?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) {
          // No dataset row yet → not materialised (rows come on deploy),
          // not a hard error. Fall back to the design-time schema.
          if (r.status === 404) { if (!cancelled) setNotMaterialised(true); return; }
          const text = await r.text().catch(() => '');
          throw new Error(text || `HTTP ${r.status}`);
        }
        const d = await r.json();
        if (cancelled) return;
        const ds: DatasetResponse | null = d?.dataset ?? null;
        setSchema(ds?.schema ?? []);
        setRows(Array.isArray(d?.rows) ? d.rows : []);
        setTotalRows(typeof d?.totalRows === 'number' ? d.totalRows : 0);
      } catch (e: any) {
        if (!cancelled) setFetchError(e?.message ?? 'Failed to load output dataset');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId]);

  const allColumns = useMemo<SchemaColumn[]>(() => {
    if (schema.length > 0) return schema;
    if (rows.length > 0) {
      return Object.keys(rows[0].data).map((name) => ({ name, type: 'string', nullable: true }));
    }
    return [];
  }, [schema, rows]);

  const filteredColumns = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allColumns;
    return allColumns.filter((c) => c.name.toLowerCase().includes(q));
  }, [allColumns, search]);

  // Rows render only when a real dataset is loaded. Before that (no output
  // dataset / 404) we show the schema-only state — the browser still lists
  // the columns the artifact will produce.
  const hasMaterialised = !!datasetId && !notMaterialised && !fetchError;
  const showBrowser = !isError && !loading && allColumns.length > 0;

  // In error state the sidebar has nothing meaningful to host (no
  // column browser to drive given the chain didn't compile), so we
  // collapse the layout to a single full-width pane and let the
  // empty-state graphic breathe. The per-board diagnosis lives in
  // the dedicated Pipeline errors tab.
  if (isError) {
    return (
      <div className={styles.rootFullPane}>
        <main className={styles.preview}>
          <OperatorErrorState />
        </main>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      {/* LEFT — operator chip + column browser (schema, fetched or design-time) */}
      <aside className={styles.about}>
        <header className={styles.aboutHeader}>
          <span className={styles.aboutHeaderIcon}>{KIND_ICON[data.kind]}</span>
          <span className={styles.aboutHeaderName} title={data.name}>
            {data.name}
          </span>
        </header>
        <div className={showBrowser ? styles.aboutBodyFlush : styles.aboutBody}>
          {showBrowser && (
            <>
              <div className={styles.colSearch}>
                <Search size={12} className={styles.colSearchIcon} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Search ${allColumns.length} columns…`}
                  className={styles.colSearchInput}
                />
              </div>
              <div className={styles.colList}>
                {filteredColumns.length === 0 ? (
                  <div className={styles.colListEmpty}>
                    {allColumns.length === 0 ? 'No schema yet.' : `No columns match “${search}”.`}
                  </div>
                ) : (
                  filteredColumns.map((col) => (
                    <div key={col.name} className={styles.colListItem} title={col.name}>
                      <TypeBadge type={col.type} />
                      <span className={styles.colListName}>{col.name}</span>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </aside>

      {/* RIGHT — rows / not-materialised / loading / error */}
      <main className={styles.preview}>
        {loading ? (
          <div className={styles.fullState}>
            <Loader2 size={16} className={styles.spinner} />
            <span>Loading output…</span>
          </div>
        ) : fetchError ? (
          <div className={styles.fullState}>
            <div className={styles.fullStateIcon}>{renderIconByName('warning-sign', 28, '#dc2626')}</div>
            <div>Couldn’t load output dataset.</div>
            <div className={styles.errorMsg}>{fetchError}</div>
          </div>
        ) : !hasMaterialised ? (
          <OperatorNotMaterialisedState kind={data.kind} />
        ) : (
          <>
            <header className={styles.previewHeader}>
              <span className={styles.previewMetaSpacer} />
              <span className={styles.previewMeta}>
                Previewing {rows.length} {rows.length === 1 ? 'row' : 'rows'}
                {totalRows > rows.length ? ` of ${fmtNum(totalRows)}` : ''}
              </span>
              <span className={styles.previewMeta}>{allColumns.length} columns</span>
            </header>

            <div className={styles.previewTableOuter}>
              {filteredColumns.length === 0 ? (
                <div className={styles.fullState}>
                  <div className={styles.fullStateIcon}>{renderIconByName('th', 28, 'currentColor')}</div>
                  <div>
                    {allColumns.length === 0
                      ? 'The output dataset has no schema yet.'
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
                      <div>No rows in the output dataset yet</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** Empty-state when the artifact has schema errors. Single full-
 *  width pane (no sidebar) so the graphic gets centred breathing
 *  room. The detailed per-board diagnosis lives in the dedicated
 *  Pipeline errors tab. */
function OperatorErrorState() {
  return (
    <div className={styles.fullState}>
      {renderIconByName('error', 56, 'currentColor')}
      <div style={{ fontWeight: 500, color: 'var(--ws-text)' }}>
        Unable to preview due to schema errors
      </div>
    </div>
  );
}

/** The artifact's rows aren't built yet. The column browser (left) shows
 *  the schema it WILL produce; this pane names the action that fills it. */
function OperatorNotMaterialisedState({ kind }: { kind: OperatorPreviewData['kind'] }) {
  return (
    <div className={styles.fullState}>
      <div className={styles.fullStateIcon}>{renderIconByName('th-derived', 28, 'currentColor')}</div>
      <div>{KIND_NOT_MATERIALISED[kind]}</div>
    </div>
  );
}
