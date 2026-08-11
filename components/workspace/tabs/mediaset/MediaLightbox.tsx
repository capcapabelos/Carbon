'use client';

// components/workspace/tabs/mediaset/MediaLightbox.tsx
// Full-screen viewer for a single media-set item, opened by clicking a
// gallery card. Renders the item at size per its preview kind (image / pdf
// / video / audio / text), with prev/next navigation, keyboard control
// (Esc, ←/→) and a download action. Bytes come from the same RLS-gated
// endpoint the thumbnails use, so a private bucket is never a problem.
//
// Deliberately stays a dark fullscreen stage regardless of the app theme —
// same register as a photo viewer, not meant to match page chrome — so
// only the chrome buttons move to Carbon `IconButton` (`kind="ghost"` reads
// fine on dark since it's transparent-background); the stage itself keeps
// its own dark styling.

import { useCallback, useEffect } from 'react';
import { IconButton, Tag } from '@carbon/react';
import { Close, ChevronLeft, ChevronRight, Download, Launch } from '@carbon/icons-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { resolveMedia } from '@/lib/media/mediaTypes';
import styles from './dataAssetView.module.css';

export interface LightboxItem {
  mediaItemRid: string;
  path: string;
  mimeType: string;
  timestamp: string;
}

interface MediaLightboxProps {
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

export default function MediaLightbox({ items, index, datasetId, onClose, onIndex }: MediaLightboxProps) {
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
        return <img src={src} alt={item.path} className={styles.lightboxImage} />;
      case 'pdf':
        return <iframe src={src} title={item.path} className={styles.lightboxFrame} />;
      case 'video':
        return <video src={src} controls autoPlay className={styles.lightboxVideo} />;
      case 'audio':
        return (
          <div className={styles.lightboxAudioWrap}>
            {renderIconByName(media.icon, 72, media.color)}
            <audio src={src} controls autoPlay className={styles.lightboxAudio} />
          </div>
        );
      case 'text':
        return <iframe src={src} title={item.path} className={styles.lightboxFrame} />;
      default:
        return (
          <div className={styles.lightboxFallback}>
            {renderIconByName(media.icon, 84, media.color)}
            <div className={styles.lightboxFallbackText}>
              {media.format ? `${media.format} file` : 'File'} — no inline preview
            </div>
            <a href={downloadHref} className={styles.lightboxDownloadBtn}>
              <Download size={14} /> Download to view
            </a>
          </div>
        );
    }
  })();

  return (
    <div className={styles.lightboxOverlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <header className={styles.lightboxHeader}>
        <span className={styles.lightboxHeaderIcon}>{renderIconByName(media.icon, 18, media.color)}</span>
        <span className={styles.lightboxTitle} title={item.path}>{item.path}</span>
        {media.format && <Tag type="gray" size="sm">{media.format}</Tag>}
        <span className={styles.lightboxCount}>{index + 1} / {items.length}</span>
        <span className={styles.lightboxSpacer} />
        <a href={downloadHref} title="Download" className={styles.lightboxIconLink}>
          <Download size={16} />
        </a>
        <a href={src} target="_blank" rel="noreferrer" title="Open in new tab" className={styles.lightboxIconLink}>
          <Launch size={16} />
        </a>
        <IconButton kind="ghost" size="sm" label="Close (Esc)" onClick={onClose} className={styles.lightboxCloseBtn}>
          <Close size={20} />
        </IconButton>
      </header>

      <div className={styles.lightboxStageRow}>
        <button type="button" onClick={goPrev} disabled={!hasPrev} title="Previous (←)" className={styles.lightboxNavBtn}>
          <ChevronLeft size={26} />
        </button>
        <div className={styles.lightboxStage}>{stage}</div>
        <button type="button" onClick={goNext} disabled={!hasNext} title="Next (→)" className={styles.lightboxNavBtn}>
          <ChevronRight size={26} />
        </button>
      </div>

      <footer className={styles.lightboxFooter}>
        <LightboxMeta label="Type" value={media.label} />
        <LightboxMeta label="MIME" value={item.mimeType} />
        <LightboxMeta label="Updated" value={fmtTimestamp(item.timestamp)} />
        <LightboxMeta label="RID" value={item.mediaItemRid} mono />
      </footer>
    </div>
  );
}

function LightboxMeta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <span className={styles.lightboxMeta}>
      <span className={styles.lightboxMetaLabel}>{label}</span>
      <span className={`${styles.lightboxMetaValue} ${mono ? styles.mono : ''}`} title={value}>{value}</span>
    </span>
  );
}
