'use client';

// components/workspace/tabs/mediaset/MediaLightbox.tsx
// Full-screen viewer for a single media-set item, opened by clicking a gallery
// card. Renders the item at size per its preview kind (image / pdf / video /
// audio / text), with prev/next navigation, keyboard control (Esc, ←/→) and a
// download action. Bytes come from the same RLS-gated endpoint the thumbnails
// use, so a private bucket is never a problem.

import React, { useCallback, useEffect } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { resolveMedia } from '@/lib/media/mediaTypes';

export interface LightboxItem {
  mediaItemRid: string;
  path: string;
  mimeType: string;
  timestamp: string;
}

interface Props {
  items: LightboxItem[];
  index: number;
  datasetId: string;
  onClose: () => void;
  onIndex: (i: number) => void;
}

function itemSrc(datasetId: string, rid: string, downloadName?: string): string {
  const base = `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(rid)}`;
  return downloadName ? `${base}&download=${encodeURIComponent(downloadName)}` : base;
}

function fmtTimestamp(iso: string): string {
  if (!iso) return '—';
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  return t.toLocaleString();
}

export default function MediaLightbox({ items, index, datasetId, onClose, onIndex }: Props) {
  const item = items[index];
  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  const goPrev = useCallback(() => { if (index > 0) onIndex(index - 1); }, [index, onIndex]);
  const goNext = useCallback(() => { if (index < items.length - 1) onIndex(index + 1); }, [index, items.length, onIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, goPrev, goNext]);

  if (!item) return null;

  const media = resolveMedia({ mimeType: item.mimeType, path: item.path });
  const src = itemSrc(datasetId, item.mediaItemRid);
  const downloadHref = itemSrc(datasetId, item.mediaItemRid, item.path);

  const stage = (() => {
    switch (media.previewKind) {
      case 'image':
        return <img src={src} alt={item.path} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 4 }} />;
      case 'pdf':
        return <iframe src={src} title={item.path} style={{ width: '100%', height: '100%', border: 'none', borderRadius: 4, background: '#fff' }} />;
      case 'video':
        return <video src={src} controls autoPlay style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 4, background: '#000' }} />;
      case 'audio':
        return (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
            {renderIconByName(media.icon, 72, media.color)}
            <audio src={src} controls autoPlay style={{ width: 420, maxWidth: '80vw' }} />
          </div>
        );
      case 'text':
        return <iframe src={src} title={item.path} style={{ width: '100%', height: '100%', border: 'none', borderRadius: 4, background: '#fff' }} />;
      default:
        return (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            {renderIconByName(media.icon, 84, media.color)}
            <div style={{ fontSize: 14, color: 'rgba(255,255,255,.7)' }}>
              {media.format ? `${media.format} file` : 'File'} — no inline preview
            </div>
            <a href={downloadHref} style={dlBtn}>
              {renderIconByName('download', 14, '#fff')} Download to view
            </a>
          </div>
        );
    }
  })();

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.82)',
        display: 'flex', flexDirection: 'column',
      }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {/* Top bar */}
      <header style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px',
        color: '#fff', flexShrink: 0,
      }}>
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName(media.icon, 18, media.color)}</span>
        <span style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.path}>
          {item.path}
        </span>
        {media.format && <span style={chip}>{media.format}</span>}
        <span style={{ fontSize: 12, color: 'rgba(255,255,255,.5)' }}>{index + 1} / {items.length}</span>
        <span style={{ flex: 1 }} />
        <a href={downloadHref} title="Download" style={iconBtn}>{renderIconByName('download', 16, '#fff')}</a>
        <a href={src} target="_blank" rel="noreferrer" title="Open in new tab" style={iconBtn}>{renderIconByName('document-open', 16, '#fff')}</a>
        <button type="button" onClick={onClose} title="Close (Esc)" style={iconBtn}>{renderIconByName('cross', 18, '#fff')}</button>
      </header>

      {/* Stage with side navigation */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 8px' }}>
        <button type="button" onClick={goPrev} disabled={!hasPrev} title="Previous (←)" style={{ ...navBtn, opacity: hasPrev ? 1 : 0.25, cursor: hasPrev ? 'pointer' : 'default' }}>
          {renderIconByName('double-chevron-left', 26, '#fff')}
        </button>
        <div style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {stage}
        </div>
        <button type="button" onClick={goNext} disabled={!hasNext} title="Next (→)" style={{ ...navBtn, opacity: hasNext ? 1 : 0.25, cursor: hasNext ? 'pointer' : 'default' }}>
          {renderIconByName('double-chevron-right', 26, '#fff')}
        </button>
      </div>

      {/* Footer metadata */}
      <footer style={{
        display: 'flex', gap: 24, padding: '10px 18px', flexShrink: 0,
        borderTop: '1px solid rgba(255,255,255,.12)', color: 'rgba(255,255,255,.65)', fontSize: 12,
      }}>
        <Meta label="Type" value={media.label} />
        <Meta label="MIME" value={item.mimeType} />
        <Meta label="Updated" value={fmtTimestamp(item.timestamp)} />
        <Meta label="RID" value={item.mediaItemRid} mono />
      </footer>
    </div>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', gap: 6, minWidth: 0 }}>
      <span style={{ color: 'rgba(255,255,255,.4)' }}>{label}</span>
      <span style={{ color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: mono ? 'monospace' : undefined }} title={value}>{value}</span>
    </span>
  );
}

const iconBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32,
  border: 'none', background: 'rgba(255,255,255,.08)', borderRadius: 4, cursor: 'pointer', textDecoration: 'none',
};
const navBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44,
  border: 'none', background: 'rgba(255,255,255,.06)', borderRadius: 6, flexShrink: 0,
};
const chip: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: '#fff',
  background: 'rgba(255,255,255,.14)', borderRadius: 3, padding: '2px 6px', flexShrink: 0,
};
const dlBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '8px 16px', fontSize: 13, fontWeight: 600,
  color: '#fff', background: '#2d72d2', borderRadius: 4, textDecoration: 'none',
};
