'use client';

// components/workspace/tabs/pipelines/BottomPanelSplitView.tsx
// ═══════════════════════════════════════════════════════════════════
// Selection preview for a SPLIT artifact in the bottom panel.
//
// Foundry-aligned layout:
//   - Left sidebar: Split chip, Output dropdown (True / False), inline
//     error banner (if any), and a column browser (search + scrollable
//     list of the active branch's columns, each rendered with its
//     TypeBadge). The browser is the primary affordance for inspecting
//     the schema and stays present even when the branch has zero rows.
//   - Right pane: the selected branch's output dataset, rendered as a
//     column-header + rows table. The search input is sidebar-driven
//     (matches Foundry) so the right pane's header is metadata-only.
//
// Architecture: fetch state for the active branch lives in this parent
// so both sidebar and right pane consume the same schema/rows without
// a duplicate request or a callback dance.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, ChevronDown } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import type { PipelineSplitNodeData } from './PipelineSplitNode';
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

interface Props {
  data: PipelineSplitNodeData;
}

/** UI branch ↔ DB output_branch mapping. The product surface speaks
 *  in True / False (Foundry vocabulary — the predicate's truth value);
 *  the runtime stores matched / unmatched. Centralised here to keep
 *  the dropdown labels and the dataset-id lookup in lockstep. */
type UiBranch = 'true' | 'false';
const BRANCH_LABEL: Record<UiBranch, string> = { true: 'True', false: 'False' };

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

export default function BottomPanelSplitView({ data }: Props) {
  // Default to True (matched) — the affirmative branch is the
  // conventional primary output.
  const [branch, setBranch] = useState<UiBranch>('true');
  const [menuOpen, setMenuOpen] = useState(false);

  const activeDatasetId = branch === 'true'
    ? data.matchedOutputDatasetId
    : data.unmatchedOutputDatasetId;

  const isError = data.status === 'error';
  const isPending = data.status === 'pending';

  const [schema, setSchema] = useState<SchemaColumn[]>([]);
  const [rows, setRows] = useState<DatasetRowItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Reset state when the underlying pair changes (user clicks a
  // different Split node).
  useEffect(() => { setBranch('true'); setMenuOpen(false); setSearch(''); }, [data.pairKey]);

  const datasetId = !isError && activeDatasetId ? activeDatasetId : null;

  useEffect(() => {
    if (!datasetId) {
      setSchema([]); setRows([]); setTotalRows(0); setLoading(false); setFetchError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFetchError(null);
    setSchema([]);
    setRows([]);
    setTotalRows(0);
    (async () => {
      try {
        const params = new URLSearchParams({ datasetId, rows: 'true', pageSize: '20' });
        const r = await fetch(`/api/datasets?${params.toString()}`, { cache: 'no-store' });
        if (!r.ok) {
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
        if (!cancelled) setFetchError(e?.message ?? 'Failed to load branch');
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

  const branchLabel = BRANCH_LABEL[branch];
  const showBrowser = !isError && !isPending && activeDatasetId && !loading && !fetchError;

  // In error state the sidebar has nothing meaningful to host (no
  // column browser to drive, no Output picker that wouldn't mislead
  // the user given the spec is broken), so we collapse the layout to
  // a single full-width pane and let the empty-state graphic breathe.
  if (isError) {
    return (
      <div className={styles.rootFullPane}>
        <main className={styles.preview}>
          <SplitErrorState />
        </main>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      {/* LEFT — operator chip + Output picker + (error) + column browser */}
      <aside className={styles.about}>
        <header className={styles.aboutHeader}>
          <span className={styles.aboutHeaderIcon}>{renderIconByName('split-columns', 14, '#166534')}</span>
          <span className={styles.aboutHeaderName} title={data.name || 'Split'}>{data.name || 'Split'}</span>
        </header>
        <div className={showBrowser ? styles.aboutBodyFlush : styles.aboutBody}>
          <div className={styles.aboutSection}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
              <span style={{ color: 'var(--ws-text-secondary)' }}>Output:</span>
              <div style={{ position: 'relative', flex: 1 }}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    width: '100%',
                    padding: '2px 8px',
                    background: 'var(--ws-bg-elevated)',
                    border: '1px solid var(--ws-border-strong)',
                    borderRadius: 4,
                    color: 'var(--ws-text)',
                    fontSize: 11.5,
                    fontFamily: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <span>{branchLabel}</span>
                  <ChevronDown size={11} />
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      marginTop: 4,
                      background: 'var(--ws-bg-elevated)',
                      border: '1px solid var(--ws-border-strong)',
                      borderRadius: 4,
                      boxShadow: '0 4px 12px var(--ws-shadow)',
                      zIndex: 20,
                    }}
                  >
                    {(['true', 'false'] as UiBranch[]).map((b) => (
                      <button
                        key={b}
                        type="button"
                        role="menuitem"
                        onClick={() => { setBranch(b); setMenuOpen(false); }}
                        style={{
                          display: 'block',
                          width: '100%',
                          textAlign: 'left',
                          padding: '4px 10px',
                          background: b === branch ? 'var(--ws-bg-subtle)' : 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: 11.5,
                          color: 'var(--ws-text)',
                          fontFamily: 'inherit',
                        }}
                      >
                        {BRANCH_LABEL[b]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

          </div>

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

      {/* RIGHT — preview (or error / pending / loading fallback) */}
      <main className={styles.preview}>
        {isError ? (
          <SplitErrorState />
        ) : isPending || !activeDatasetId ? (
          <SplitPendingState />
        ) : loading ? (
          <div className={styles.fullState}>
            <Loader2 size={16} className={styles.spinner} />
            <span>Loading branch…</span>
          </div>
        ) : fetchError ? (
          <div className={styles.fullState}>
            <div className={styles.fullStateIcon}>{renderIconByName('warning-sign', 28, '#dc2626')}</div>
            <div>Couldn’t load output dataset.</div>
            <div className={styles.errorMsg}>{fetchError}</div>
          </div>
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
                      ? `The ${branchLabel} branch has no schema yet.`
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
                      <div>No rows in the {branchLabel} branch yet</div>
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

/** Empty-state when the artifact has schema errors. Rendered as a
 *  single-pane (no sidebar) so the graphic gets centred breathing
 *  room. Intentionally minimal: a large red glyph + one line. The
 *  detailed per-board diagnosis lives in the Pipeline errors tab. */
function SplitErrorState() {
  return (
    <div className={styles.fullState}>
      {renderIconByName('error', 56, 'currentColor')}
      <div style={{ fontWeight: 500, color: 'var(--ws-text)' }}>
        Unable to preview due to schema errors
      </div>
    </div>
  );
}

function SplitPendingState() {
  return (
    <div className={styles.fullState}>
      <div className={styles.fullStateIcon}>{renderIconByName('th-derived', 28, 'currentColor')}</div>
      <div>Apply the split to preview the output.</div>
    </div>
  );
}
