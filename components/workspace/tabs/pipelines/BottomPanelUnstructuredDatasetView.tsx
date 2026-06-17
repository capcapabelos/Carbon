'use client';

// components/workspace/tabs/pipelines/BottomPanelUnstructuredDatasetView.tsx
// Selection-preview surface for an "unstructured dataset" upload artifact. It
// renders AS IF it were a dataset (About / Columns / Schedules + the input
// files) — but it isn't a first-class dataset, it's an intermediate-style
// upload source. When the file carried a schema (CSV/TSV) the Columns tab
// shows it; for a photo / binary it reads "No schema". Reuses the dataset
// panel CSS so it matches the rest of the canvas.

import React, { useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import type { PipelineMediaSetNodeData } from './PipelineMediaSetNode';
import styles from './bottomPanelDataset.module.css';
import { renderPreviewCell } from './previewCell';

interface Props {
  nodeId: string;
  data: PipelineMediaSetNodeData;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)}KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)}MB`;
  return `${(mb / 1024).toFixed(1)}GB`;
}

function fmtRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'a few seconds ago';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export default function BottomPanelUnstructuredDatasetView({ data }: Props) {
  const { user } = useUser();
  const [tab, setTab] = useState<'about' | 'columns' | 'schedules'>('about');

  const items = data.items ?? [];
  const schema = data.schema ?? [];
  const createdAt = data.createdAt ?? null;
  const by = user?.fullName ? ` by ${user.fullName}` : '';
  // A "Enter data manually" table carries typed rows — preview them as a grid
  // instead of an input-file listing.
  const manualRows = data.manualRows;
  const isManual = Array.isArray(manualRows);

  const aboutRows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Type', value: isManual ? 'Manually entered table' : 'Unstructured dataset' },
    { label: 'Schema', value: schema.length ? `${schema.length} column${schema.length === 1 ? '' : 's'}` : 'No schema' },
    isManual
      ? { label: 'Rows', value: manualRows!.length }
      : { label: 'Files', value: items.length },
    { label: 'Updated', value: `${fmtRelative(createdAt)}${by}` },
    { label: 'Created', value: `${fmtRelative(createdAt)}${by}` },
  ];

  return (
    <div className={styles.root}>
      {/* LEFT — About / Columns / Schedules */}
      <aside className={styles.about}>
        <header className={styles.aboutHeader}>
          <span className={styles.aboutHeaderIcon}>{renderIconByName('th', 14, '#5c7080')}</span>
          <span className={styles.aboutHeaderName} title={data.name}>{data.name}</span>
        </header>

        <div style={{ display: 'flex', gap: 4, padding: '6px 12px 0' }}>
          {(['about', 'columns', 'schedules'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              style={{
                padding: '5px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                border: 'none', background: 'none', textTransform: 'capitalize',
                color: tab === t ? 'var(--ws-text)' : 'var(--ws-text-tertiary)',
                borderBottom: tab === t ? '2px solid #2d72d2' : '2px solid transparent',
              }}
            >
              {t}
            </button>
          ))}
        </div>

        <div className={styles.aboutBody}>
          {tab === 'about' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', marginBottom: 12, fontStyle: 'italic' }}>
                Enter description…
              </div>
              <dl className={styles.aboutGrid}>
                {aboutRows.map((r, i) => (
                  <React.Fragment key={i}>
                    <dt className={styles.aboutLabel}>{r.label}</dt>
                    <dd className={styles.aboutValue}>{r.value}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </>
          )}
          {tab === 'columns' && (
            schema.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', fontStyle: 'italic', padding: '8px 0' }}>
                No schema — this file has no columns to infer.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {schema.map((c) => (
                  <div key={c.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--ws-text)' }}>{c.name}</span>
                    <TypeBadge type={c.type} />
                  </div>
                ))}
              </div>
            )
          )}
          {tab === 'schedules' && (
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 0' }}>
              No schedules for this dataset.
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT — manual rows grid, or the input-file listing */}
      <main className={styles.preview}>
        <header className={styles.previewHeader}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px',
            background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', borderRadius: 4,
            fontSize: 11.5, fontWeight: 600, color: 'var(--ws-text-secondary)',
          }}>
            {renderIconByName('th', 13, 'var(--ws-text-secondary)')}
            {isManual
              ? `Showing ${manualRows!.length} ${manualRows!.length === 1 ? 'row' : 'rows'}`
              : 'No input sampling'}
          </span>
        </header>

        <div className={styles.previewTableOuter}>
          {isManual ? (
            schema.length === 0 ? (
              <div className={styles.fullState}>
                <div className={styles.fullStateIcon}>{renderIconByName('th', 28, 'currentColor')}</div>
                <div>This table has no columns yet.</div>
              </div>
            ) : (
              <div className={styles.previewTableInner}>
                <table className={styles.previewTable}>
                  <thead>
                    <tr>
                      <th className={styles.thNum}>#</th>
                      {schema.map((c) => (
                        <th key={c.name} className={styles.th}>
                          <span className={styles.thInner}>
                            <span className={styles.thName}>{c.name}</span>
                            <TypeBadge type={c.type} />
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {manualRows!.map((row, idx) => (
                      <tr key={idx} className={idx % 2 === 1 ? styles.trStripe : ''}>
                        <td className={styles.tdNum}>{idx + 1}</td>
                        {schema.map((c) => (
                          <td key={c.name} className={styles.td}>{renderPreviewCell(row[c.name])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : items.length === 0 ? (
            <div className={styles.fullState}>
              <div className={styles.fullStateIcon}>{renderIconByName('document', 28, 'currentColor')}</div>
              <div>No files in this dataset yet.</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {items.map((it, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 9, padding: '10px 14px',
                    borderBottom: '1px solid var(--ws-border-subtle)',
                  }}
                >
                  {renderIconByName('document', 16, 'var(--ws-text-tertiary)')}
                  <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>
                    {it.name} <span style={{ color: 'var(--ws-text-tertiary)' }}>({humanSize(it.size)})</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
