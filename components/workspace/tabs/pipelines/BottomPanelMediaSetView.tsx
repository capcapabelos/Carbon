'use client';

// components/workspace/tabs/pipelines/BottomPanelMediaSetView.tsx
// Selection-preview surface for a media_set artifact. A "Display media"
// switcher flips between the tabular view (media_reference / media_item_rid /
// timestamp / path columns) and the media view (each item as a thumbnail
// card). Reuses the dataset panel's layout + table CSS so it reads identically
// to the rest of the canvas. UI only — rows are derived from the uploaded file
// metadata; thumbnails come from the session-scoped mediaSetPreviewStore.

import React, { useMemo, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { renderIconByName, renderDataTypeIcon, getTypeLabel } from '../modelmanager/objecttype/IconColorPicker';
import { getMediaSetPreview } from './mediaSetPreviewStore';
import type { PipelineMediaSetNodeData } from './PipelineMediaSetNode';
import styles from './bottomPanelDataset.module.css';
import { renderPreviewCell } from './previewCell';

interface Props {
  nodeId: string;
  data: PipelineMediaSetNodeData;
}

const COLUMNS: { name: string; type: string }[] = [
  { name: 'media_reference', type: 'MediaReference' },
  { name: 'media_item_rid', type: 'string' },
  { name: 'timestamp', type: 'timestamp' },
  { name: 'path', type: 'string' },
];

const typeLabelStyle: React.CSSProperties = {
  fontSize: 9.5,
  fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace",
  fontWeight: 600,
  opacity: 0.65,
  letterSpacing: '0.02em',
  whiteSpace: 'nowrap',
  flexShrink: 0,
};

// Deterministic pseudo-rid so the same item reads stable across renders.
function pseudoRid(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const hex = h.toString(16).padStart(8, '0');
  return `ri.mio.main.media-item.0${hex}-c63b-71ee`;
}

function fmtRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export default function BottomPanelMediaSetView({ nodeId, data }: Props) {
  const { user } = useUser();
  // The two header icons are the real view switcher: grid = gallery cards
  // (non-tabular item preview), table = the columnar rows.
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('table');
  // Foundry "Display media": in TABLE view, render the media_reference cell as
  // an inline thumbnail instead of the raw reference JSON.
  const [displayMedia, setDisplayMedia] = useState(false);
  const [aboutTab, setAboutTab] = useState<'about' | 'schedules'>('about');

  const items = data.items ?? [];
  const preview = getMediaSetPreview(nodeId) ?? [];
  const createdAt = data.createdAt ?? null;

  const rows = useMemo(() => items.map((it, i) => {
    const rid = pseudoRid(it.name + i);
    return {
      media_reference: JSON.stringify({
        mimeType: it.type || 'application/octet-stream',
        reference: { type: 'mediaSetViewItem', mediaItemRid: rid },
      }),
      media_item_rid: rid,
      timestamp: createdAt ?? '',
      path: it.name,
    };
  }), [items, createdAt]);

  const aboutRows: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Type', value: 'Media set' },
    { label: 'Schema', value: data.schemaLabel },
    { label: 'Items', value: items.length },
    { label: 'Updated', value: fmtRelative(createdAt) },
    {
      label: 'Created',
      value: user?.fullName ? `${fmtRelative(createdAt)} by ${user.fullName}` : fmtRelative(createdAt),
    },
  ];

  return (
    <div className={styles.root}>
      {/* LEFT — About / Schedules */}
      <aside className={styles.about}>
        <header className={styles.aboutHeader}>
          <span className={styles.aboutHeaderIcon}>{renderIconByName('media', 14, '#2d72d2')}</span>
          <span className={styles.aboutHeaderName} title={data.name}>{data.name}</span>
        </header>

        <div style={{ display: 'flex', gap: 4, padding: '6px 12px 0' }}>
          {(['about', 'schedules'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setAboutTab(t)}
              style={{
                padding: '5px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                border: 'none', background: 'none', textTransform: 'capitalize',
                color: aboutTab === t ? 'var(--ws-text)' : 'var(--ws-text-tertiary)',
                borderBottom: aboutTab === t ? '2px solid #2d72d2' : '2px solid transparent',
              }}
            >
              {t}
            </button>
          ))}
        </div>

        <div className={styles.aboutBody}>
          {aboutTab === 'about' ? (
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
          ) : (
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 0' }}>
              No schedules for this media set.
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT — Preview with the Display-media switcher */}
      <main className={styles.preview}>
        <header className={styles.previewHeader}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px',
            background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', borderRadius: 4,
            fontSize: 11.5, fontWeight: 600, color: 'var(--ws-text-secondary)',
          }}>
            {renderIconByName('media', 13, 'var(--ws-text-secondary)')}
            Sampling {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
          <span className={styles.previewMetaSpacer} />

          <button
            type="button"
            role="switch"
            aria-checked={displayMedia}
            onClick={() => setDisplayMedia((v) => !v)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8, border: 'none',
              background: 'none', cursor: 'pointer', fontSize: 12, color: 'var(--ws-text-secondary)',
            }}
          >
            <span style={{
              position: 'relative', width: 30, height: 16, borderRadius: 999,
              background: displayMedia ? '#2d72d2' : 'var(--ws-border-strong)', transition: 'background .15s',
            }}>
              <span style={{
                position: 'absolute', top: 2, left: displayMedia ? 16 : 2, width: 12, height: 12,
                borderRadius: '50%', background: '#fff', transition: 'left .15s',
              }} />
            </span>
            Display media
          </button>

          <div style={{ display: 'inline-flex', gap: 2, marginLeft: 10 }}>
            <button
              type="button"
              title="Gallery view"
              onClick={() => setViewMode('grid')}
              style={{
                display: 'inline-flex', padding: 4, borderRadius: 3, border: 'none', cursor: 'pointer',
                background: viewMode === 'grid' ? 'rgba(45,114,210,.10)' : 'transparent',
                color: viewMode === 'grid' ? '#2d72d2' : 'var(--ws-text-tertiary)',
              }}
            >
              {renderIconByName('grid-view', 14, 'currentColor')}
            </button>
            <button
              type="button"
              title="Table view"
              onClick={() => setViewMode('table')}
              style={{
                display: 'inline-flex', padding: 4, borderRadius: 3, border: 'none', cursor: 'pointer',
                background: viewMode === 'table' ? 'rgba(45,114,210,.10)' : 'transparent',
                color: viewMode === 'table' ? '#2d72d2' : 'var(--ws-text-tertiary)',
              }}
            >
              {renderIconByName('th', 14, 'currentColor')}
            </button>
          </div>
        </header>

        <div className={styles.previewTableOuter}>
          {items.length === 0 ? (
            <div className={styles.fullState}>
              <div className={styles.fullStateIcon}>{renderIconByName('media', 28, 'currentColor')}</div>
              <div>No media items in this set yet.</div>
            </div>
          ) : viewMode === 'grid' ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, padding: 16, alignContent: 'flex-start' }}>
              {items.map((it, i) => {
                const url = preview[i]?.url;
                return (
                  <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 150 }}>
                    <div style={{
                      width: 150, height: 150, border: '1px solid var(--ws-border)', borderRadius: 4,
                      background: 'var(--ws-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      overflow: 'hidden',
                    }}>
                      {url ? (
                        <img src={url} alt={it.name} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                      ) : (
                        // No renderable thumbnail (non-image, or bytes gone after
                        // reload) — Foundry-style "Unsupported format" placeholder.
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                          {renderIconByName('media', 38, 'var(--ws-text-quaternary)')}
                          <span style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--ws-text-tertiary)' }}>
                            Unsupported format
                          </span>
                        </div>
                      )}
                    </div>
                    <span style={{
                      fontSize: 12, color: '#2d72d2', maxWidth: 150, overflow: 'hidden',
                      textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }} title={it.name}>{it.name}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={styles.previewTableInner}>
              <table className={styles.previewTable}>
                <thead>
                  <tr>
                    <th className={styles.thNum}>#</th>
                    {COLUMNS.map((col) => (
                      <th key={col.name} className={styles.th}>
                        <span className={styles.thInner}>
                          <span className={styles.thName}>{col.name}</span>
                          <span style={{ ...typeLabelStyle, display: 'inline-flex', alignItems: 'center', gap: 3 }}>{renderDataTypeIcon(col.type, 12, 'currentColor')}{getTypeLabel(col.type)}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => (
                    <tr key={idx} className={idx % 2 === 1 ? styles.trStripe : ''}>
                      <td className={styles.tdNum}>{idx + 1}</td>
                      {COLUMNS.map((col) => {
                        const previewUrl = preview[idx]?.url;
                        if (col.name === 'media_reference' && displayMedia && previewUrl) {
                          return (
                            <td key={col.name} className={styles.td}>
                              <img src={previewUrl} alt="" style={{ height: 28, borderRadius: 2, verticalAlign: 'middle' }} />
                            </td>
                          );
                        }
                        return <td key={col.name} className={styles.td}>{renderPreviewCell((row as Record<string, string>)[col.name])}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
